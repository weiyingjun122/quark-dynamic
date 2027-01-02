// functions/api/resources/admin.js
// 管理员操作：审核/删除资源 + 分类配置管理 + 资源访问开关
import { DEFAULT_TABS, invalidateTypes, ensureTypesTable } from './_types.js';
import { getResourceStatus, setResourceStatus, getWecomWebhook, setSiteConfig } from './_config.js';
import { ensureLinkHealthSchema, checkQuarkLink, runLinkCheckBatch, reactivateReplacedLink, recheckSingleLink } from './_linkhealth.js';
import { sendWecomMarkdown, notifyNewlyDead, sendDeadSummary } from './_notify.js';
import { findDuplicateGroups } from './_dedupe.js';

function checkAuth(request, env) {
  const authHeader = request.headers.get('Authorization');
  const adminToken = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : '';
  if (!adminToken) return false;
  return authHeader === `Bearer ${adminToken}`;
}

function err(msg) {
  return Response.json({ success: false, error: msg });
}

export async function onRequestGet(context) {
  const { env, request } = context;

  if (!checkAuth(request, env)) {
    return Response.json({ success: false, error: '未授权' }, { status: 401 });
  }

  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置' });
  }

  const url = new URL(request.url);

  // 资源访问开关状态 + 企业微信提醒配置
  if (url.searchParams.get('list') === 'config') {
    try {
      const status = await getResourceStatus(env);
      const webhook = await getWecomWebhook(env);
      return Response.json({
        success: true,
        available: status.available,
        message: status.message,
        wecom_configured: !!webhook
      });
    } catch (e) {
      return Response.json({ success: false, error: '读取配置失败' });
    }
  }

  // 失效待更新列表（含疑似失效）
  if (url.searchParams.get('list') === 'dead' || url.searchParams.get('status') === 'dead') {
    try {
      await ensureLinkHealthSchema(env);
      const deadLimit = Math.min(parseInt(url.searchParams.get('limit') || '100', 10) || 100, 500);
      const deadPage = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
      const deadOffset = (deadPage - 1) * deadLimit;
      const whereDead = "status = 'approved' AND link_status IN ('dead', 'suspect')";
      const rows = await env.RESOURCES_DB.prepare(
        "SELECT id, title, link, type, status, is_active, link_status, fail_count, last_checked_at, " +
        "last_error, dead_at, link_report_count, player_count, genre, view_count " +
        `FROM resources WHERE ${whereDead} ` +
        "ORDER BY CASE link_status WHEN 'dead' THEN 0 ELSE 1 END, dead_at DESC, id DESC LIMIT ? OFFSET ?"
      ).bind(deadLimit, deadOffset).all();
      const countRow = await env.RESOURCES_DB.prepare(
        `SELECT COUNT(*) as total FROM resources WHERE ${whereDead}`
      ).first();
      return Response.json({
        success: true,
        results: rows.results || [],
        total: (countRow && countRow.total) || 0,
        page: deadPage
      });
    } catch (e) {
      return Response.json({ success: false, error: '读取失效列表失败' });
    }
  }

  // 重复资源检测
  if (url.searchParams.get('list') === 'duplicates') {
    try {
      await ensureLinkHealthSchema(env);
      const rows = await env.RESOURCES_DB.prepare(
        "SELECT id, title, type, link, view_count, created_at FROM resources " +
        "WHERE status = 'approved' AND is_active = 1 ORDER BY id ASC"
      ).all();
      const groups = findDuplicateGroups((rows && rows.results) || []);
      return Response.json({
        success: true,
        groups: groups,
        total: groups.length,
        activeCount: ((rows && rows.results) || []).length
      });
    } catch (e) {
      return Response.json({ success: false, error: '重复检测失败' });
    }
  }

  // 分类配置列表（含停用项）
  if (url.searchParams.get('list') === 'types') {
    const query = () => env.RESOURCES_DB.prepare(
      "SELECT id, name, parent, grp, sort, enabled FROM resource_types ORDER BY CASE WHEN parent = '' THEN 0 ELSE 1 END, parent, sort, id"
    ).all();
    try {
      const rows = await query();
      return Response.json({ success: true, results: rows.results || [] });
    } catch (e) {
      try {
        await ensureTypesTable(env);
        const rows = await query();
        return Response.json({ success: true, results: rows.results || [] });
      } catch (e2) {
        return Response.json({ success: false, error: '查询失败' });
      }
    }
  }

  // 资源分类下拉选项
  if (url.searchParams.get('list') === 'resource_types') {
    try {
      const rows = await env.RESOURCES_DB.prepare(
        "SELECT DISTINCT type FROM resources WHERE type IS NOT NULL AND type != '' ORDER BY type"
      ).all();
      return Response.json({ success: true, results: ((rows && rows.results) || []).map(function (r) { return r.type; }) });
    } catch (e) {
      return Response.json({ success: false, error: '读取分类失败' });
    }
  }

  const status = url.searchParams.get('status') || 'pending';
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '200'), 500);
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
  const offset = (page - 1) * limit;
  const q = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const typeFilter = (url.searchParams.get('type') || '').trim().slice(0, 30);

  try {
    const conds = ['status = ?'];
    const params = [status];
    if (q) {
      const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
      conds.push("(title LIKE ? ESCAPE '\\' OR link LIKE ? ESCAPE '\\' OR CAST(id AS TEXT) = ?)");
      params.push(like, like, q);
    }
    if (typeFilter) {
      conds.push('type = ?');
      params.push(typeFilter);
    }
    const where = conds.join(' AND ');

    const results = await env.RESOURCES_DB.prepare(
      "SELECT id, title, link, type, keywords, source, status, submitted_by, email, " +
      "player_count, genre, view_count, is_active, link_status, link_updated_at, created_at, updated_at " +
      `FROM resources WHERE ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
    ).bind(...params, limit, offset).all();

    const countResult = await env.RESOURCES_DB.prepare(
      `SELECT COUNT(*) as total FROM resources WHERE ${where}`
    ).bind(...params).first();
    const total = countResult?.total || 0;

    return Response.json({
      success: true,
      results: results.results || [],
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    });

  } catch (err) {
    console.error('[resources/admin] 列表查询失败:', err && err.message);
    return Response.json({ success: false, error: '查询失败' });
  }
}

export async function onRequestPost(context) {
  const { env, request } = context;

  if (!checkAuth(request, env)) {
    return Response.json({ success: false, error: '未授权' }, { status: 401 });
  }

  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置' });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ success: false, error: '请求格式错误' });
  }

  const { action, id, status } = body;

  if (!action) {
    return Response.json({ success: false, error: '缺少参数' });
  }
  if ((action === 'update_status' || action === 'delete') && !id) {
    return Response.json({ success: false, error: '缺少参数' });
  }

  try {
    // ---- 失效链接批量巡检（后台循环或外部定时任务调用） ----
    if (action === 'check_links') {
      const result = await runLinkCheckBatch(env, body.cursor || 0, body.limit || 20);
      // 顺手清理过期记录，避免巡检/访问记录无限增长
      try {
        await env.RESOURCES_DB.prepare(
          "DELETE FROM resource_visits WHERE last_viewed_at < datetime('now', '-7 days')"
        ).run();
      } catch (e) {}
      try {
        await env.RESOURCES_DB.prepare(
          "DELETE FROM resource_reports WHERE created_at < datetime('now', '-90 days')"
        ).run();
      } catch (e) {}
      try {
        await env.RESOURCES_DB.prepare(
          "DELETE FROM wechat_logs WHERE created_at < datetime('now', '-90 days')"
        ).run();
      } catch (e) {}
      try {
        await env.RESOURCES_DB.prepare(
          "DELETE FROM wechat_msg_cache WHERE created_at < datetime('now', '-3 days')"
        ).run();
      } catch (e) {}
      let notify = null;
      if (result.newlyDead && result.newlyDead.length > 0) {
        notify = await notifyNewlyDead(env, result.newlyDead);
      }
      return Response.json({
        success: true,
        checked: result.checked,
        deadFound: result.deadFound,
        suspectFound: result.suspectFound,
        errors: result.errors,
        skipped: result.skipped,
        newlyDead: result.newlyDead,
        lastId: result.lastId,
        hasMore: result.hasMore,
        notify: notify
      });
    }

    // ---- 单条重新检测 ----
    if (action === 'recheck_link') {
      const rid = parseInt(body.id, 10);
      if (!Number.isFinite(rid)) return err('缺少资源ID');
      const r = await recheckSingleLink(env, rid);
      if (!r.success) return err(r.error || '检测失败');
      if (r.newlyDead) {
        r.notify = await notifyNewlyDead(env, [{ id: r.id, title: r.title, reason: r.last_error }]);
      }
      let msg = '链接正常';
      if (r.link_status === 'suspect') msg = '疑似失效（' + r.fail_count + '/2），再次失败将自动下架';
      else if (r.link_status === 'dead') msg = r.newlyDead ? '确认失效，已自动下架' : '仍然失效';
      else if (r.link_status === 'ok') msg = '链接正常，已恢复健康状态';
      return Response.json({
        success: true,
        message: msg,
        id: r.id,
        link_status: r.link_status,
        fail_count: r.fail_count,
        is_active: r.is_active,
        last_error: r.last_error,
        newlyDead: r.newlyDead,
        notify: r.notify || null
      });
    }

    // ---- 企业微信巡检每日汇总 ----
    if (action === 'send_dead_summary') {
      await ensureLinkHealthSchema(env);
      const r = await sendDeadSummary(env);
      if (!r.ok) return err(r.error || '发送失败');
      return Response.json({ success: true, message: '巡检汇总已发送' });
    }

    // ---- 编辑资源信息 ----
    if (action === 'update_resource') {
      const rid = parseInt(body.id, 10);
      if (!Number.isFinite(rid)) return err('缺少资源ID');
      const row = await env.RESOURCES_DB.prepare(
        "SELECT id, title, link, type, keywords FROM resources WHERE id = ?"
      ).bind(rid).first();
      if (!row) return err('资源不存在');

      const title = String(body.title !== undefined ? body.title : row.title).trim();
      const type = String(body.type !== undefined ? body.type : row.type).trim() || '其他';
      const keywords = String(body.keywords !== undefined ? body.keywords : (row.keywords || '')).trim();
      const newLink = String(body.link !== undefined ? body.link : row.link).trim();
      if (!title || title.length > 200) return err('标题需为 1-200 个字符');
      if (type.length > 20) return err('分类不能超过20个字符');
      if (keywords.length > 500) return err('关键词不能超过500个字符');
      if (!/^https?:\/\//i.test(newLink) || newLink.length > 1000) return err('链接格式错误，需以 http(s):// 开头');

      const linkChanged = newLink !== String(row.link || '');
      if (linkChanged) {
        const check = await checkQuarkLink(newLink);
        if (check.status === 'dead') return err('新链接检测未通过：' + (check.reason || '链接无效'));
        await ensureLinkHealthSchema(env);
        await env.RESOURCES_DB.prepare(
          "UPDATE resources SET title = ?, type = ?, keywords = ?, link = ?, is_active = 1, " +
          "link_status = 'ok', fail_count = 0, last_error = '', dead_at = '', link_report_count = 0, " +
          "link_updated_at = datetime('now'), updated_at = datetime('now') WHERE id = ?"
        ).bind(title, type, keywords, newLink, rid).run();
        try {
          await env.RESOURCES_DB.prepare('DELETE FROM resource_reports WHERE resource_id = ?').bind(rid).run();
        } catch (e) {}
      } else {
        await env.RESOURCES_DB.prepare(
          "UPDATE resources SET title = ?, type = ?, keywords = ?, updated_at = datetime('now') WHERE id = ?"
        ).bind(title, type, keywords, rid).run();
      }
      return Response.json({ success: true, message: linkChanged ? '资源已更新，链接已重新启用' : '资源信息已更新' });
    }

    // ---- 替换失效资源链接并恢复上架 ----
    if (action === 'replace_link') {
      const rid = parseInt(body.id, 10);
      const newLink = String(body.link || '').trim();
      if (!Number.isFinite(rid) || !newLink) return err('缺少资源ID或新链接');
      if (!/^https?:\/\//i.test(newLink)) return err('链接格式错误，需以 http(s):// 开头');
      if (newLink.length > 1000) return err('链接过长');
      const row = await env.RESOURCES_DB.prepare(
        "SELECT id, status FROM resources WHERE id = ?"
      ).bind(rid).first();
      if (!row) return err('资源不存在');
      const check = await checkQuarkLink(newLink);
      if (check.status === 'dead') {
        return err('新链接检测未通过：' + (check.reason || '链接无效'));
      }
      await reactivateReplacedLink(env, rid, newLink);
      let msg = '链接已替换并恢复正常';
      if (check.status === 'error') {
        msg += '（检测服务暂时异常，未能验证：' + (check.reason || '未知错误') + '）';
      }
      return Response.json({ success: true, message: msg, link_status: check.status });
    }

    // ---- 忽略失效资源（不再出现在待更新列表） ----
    if (action === 'ignore_link') {
      const rid = parseInt(body.id, 10);
      if (!Number.isFinite(rid)) return err('缺少资源ID');
      await ensureLinkHealthSchema(env);
      await env.RESOURCES_DB.prepare(
        "UPDATE resources SET link_status = 'ignored', is_active = 0, updated_at = datetime('now') WHERE id = ?"
      ).bind(rid).run();
      return Response.json({ success: true, message: '已忽略并保持下架' });
    }

    // ---- 企业微信机器人 Webhook 配置 ----
    if (action === 'set_wecom_webhook') {
      const webhook = String(body.webhook || '').trim();
      if (!/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[A-Za-z0-9-]+$/i.test(webhook)) {
        return err('Webhook 格式不正确，应为 https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...');
      }
      await setSiteConfig(env, 'wecom_webhook', webhook);
      return Response.json({ success: true, message: '企业微信 Webhook 已保存' });
    }

    if (action === 'send_wecom_test') {
      const r = await sendWecomMarkdown(
        env,
        '## ✅ 企业微信提醒配置成功\n资源失效提醒已接入，检测到资源失效会自动下架并在这里通知。'
      );
      if (!r.ok) return err(r.error || '发送失败');
      return Response.json({ success: true, message: '测试消息已发送' });
    }

    // ---- 重复资源合并（保留 1 条，停用其余） ----
    if (action === 'merge_duplicates') {
      const keepId = parseInt(body.keepId, 10);
      const ids = (Array.isArray(body.ids) ? body.ids : [])
        .map(function (x) { return parseInt(x, 10); })
        .filter(Number.isFinite);
      if (!Number.isFinite(keepId) || ids.length === 0) return err('缺少参数');
      const keepRow = await env.RESOURCES_DB.prepare(
        'SELECT id, is_active FROM resources WHERE id = ?'
      ).bind(keepId).first();
      if (!keepRow || Number(keepRow.is_active) !== 1) return err('保留的资源不存在或未启用');
      const disableIds = Array.from(new Set(ids.filter(function (x) { return x !== keepId; })));
      if (disableIds.length === 0) return err('请至少选择一条需要停用的重复资源');
      const stmt = env.RESOURCES_DB.prepare(
        "UPDATE resources SET is_active = 0, updated_at = datetime('now') WHERE id = ? AND is_active = 1"
      );
      await env.RESOURCES_DB.batch(disableIds.map(function (x) { return stmt.bind(x); }));
      return Response.json({ success: true, message: '已保留 #' + keepId + '，停用 ' + disableIds.length + ' 条重复资源' });
    }

    // ---- 初始化/补齐新增字段与索引 ----
    if (action === 'ensure_schema') {
      await ensureLinkHealthSchema(env);
      return Response.json({ success: true, message: '数据库结构已更新' });
    }

    // ---- 批量启用/禁用资源 ----
    if (action === 'set_resources_active') {
      const ids = (Array.isArray(body.ids) ? body.ids : [])
        .map(function (x) { return parseInt(x, 10); })
        .filter(Number.isFinite);
      if (ids.length === 0) return err('缺少资源ID');
      if (ids.length > 500) return err('单次最多 500 条');
      const active = (body.active === true || body.active === 'true' || body.active === 1) ? 1 : 0;
      const stmt = env.RESOURCES_DB.prepare(
        "UPDATE resources SET is_active = ?, updated_at = datetime('now') WHERE id = ?"
      );
      await env.RESOURCES_DB.batch(ids.map(function (id) { return stmt.bind(active, id); }));
      return Response.json({ success: true, message: active ? '已启用 ' + ids.length + ' 条资源' : '已停用 ' + ids.length + ' 条资源', updated: ids.length, active: active });
    }

    // ---- 资源访问总开关 ----
    if (action === 'set_resource_status') {
      const available = body.available === true || body.available === 'true' || body.available === 1;
      const result = await setResourceStatus(env, available, body.message);
      return Response.json({
        success: true,
        message: available ? '资源访问已恢复' : '资源已切换为维护模式',
        available: result.available,
        maintenance_message: result.message
      });
    }

    // ---- 分类配置管理 ----
    if (action === 'type_init') {
      await ensureTypesTable(env);
      const cnt = await env.RESOURCES_DB.prepare("SELECT COUNT(*) as c FROM resource_types").first();
      if (cnt && cnt.c > 0) {
        return err('分类表已有数据，未执行初始化');
      }
      let topIndex = 0;
      for (const tab of DEFAULT_TABS) {
        topIndex++;
        await env.RESOURCES_DB.prepare(
          "INSERT INTO resource_types (name, parent, grp, sort, enabled) VALUES (?, '', ?, ?, 1)"
        ).bind(tab.name, tab.grp || 1, topIndex).run();
        let i = 0;
        for (const child of tab.children) {
          i++;
          await env.RESOURCES_DB.prepare(
            "INSERT INTO resource_types (name, parent, grp, sort, enabled) VALUES (?, ?, 0, ?, 1)"
          ).bind(child, tab.name, i).run();
        }
      }
      invalidateTypes();
      return Response.json({ success: true, message: '默认分类已初始化' });
    }

    if (action === 'type_add') {
      const name = String(body.name || '').trim();
      const parent = String(body.parent || '').trim();
      if (!name || name.length > 20) return err('分类名需为 1-20 个字符');
      if (name === '全部') return err('不能使用"全部"作为分类名');
      const dup = await env.RESOURCES_DB.prepare("SELECT id FROM resource_types WHERE name = ?").bind(name).first();
      if (dup) return err('分类名已存在：' + name);
      if (parent) {
        if (parent === name) return err('所属分类不能是自身');
        const p = await env.RESOURCES_DB.prepare("SELECT id FROM resource_types WHERE name = ? AND parent = ''").bind(parent).first();
        if (!p) return err('所属分类不存在：' + parent);
      }
      let sort = parseInt(body.sort, 10);
      if (!Number.isFinite(sort)) {
        const row = await env.RESOURCES_DB.prepare("SELECT MAX(sort) as m FROM resource_types WHERE parent = ?").bind(parent).first();
        sort = (row && row.m ? row.m : 0) + 1;
      }
      const grp = parent ? 0 : (Number.isFinite(parseInt(body.grp, 10)) ? parseInt(body.grp, 10) : 1);
      await env.RESOURCES_DB.prepare(
        "INSERT INTO resource_types (name, parent, grp, sort, enabled) VALUES (?, ?, ?, ?, 1)"
      ).bind(name, parent, grp, sort).run();
      invalidateTypes();
      return Response.json({ success: true, message: '已添加分类：' + name });
    }

    if (action === 'type_update') {
      const row = await env.RESOURCES_DB.prepare("SELECT * FROM resource_types WHERE id = ?").bind(id).first();
      if (!row) return err('分类不存在');

      const sets = [];
      const vals = [];

      if (body.name !== undefined) {
        const name = String(body.name).trim();
        if (!name || name.length > 20) return err('分类名需为 1-20 个字符');
        if (name !== row.name) {
          const dup = await env.RESOURCES_DB.prepare("SELECT id FROM resource_types WHERE name = ?").bind(name).first();
          if (dup) return err('分类名已存在：' + name);
          sets.push('name = ?'); vals.push(name);
        }
      }
      if (body.sort !== undefined) {
        const sort = parseInt(body.sort, 10);
        if (!Number.isFinite(sort)) return err('排序需为数字');
        sets.push('sort = ?'); vals.push(sort);
      }
      if (body.grp !== undefined && !row.parent) {
        const grp = parseInt(body.grp, 10);
        if (!Number.isFinite(grp)) return err('分组需为数字');
        sets.push('grp = ?'); vals.push(grp);
      }
      if (body.enabled !== undefined) {
        sets.push('enabled = ?'); vals.push(body.enabled ? 1 : 0);
      }
      if (sets.length === 0) return err('没有要更新的字段');

      sets.push("updated_at = datetime('now')");
      await env.RESOURCES_DB.prepare(
        `UPDATE resource_types SET ${sets.join(', ')} WHERE id = ?`
      ).bind(...vals, id).run();

      if (body.name !== undefined && String(body.name).trim() !== row.name && !row.parent) {
        await env.RESOURCES_DB.prepare(
          "UPDATE resource_types SET parent = ?, updated_at = datetime('now') WHERE parent = ?"
        ).bind(String(body.name).trim(), row.name).run();
      }
      invalidateTypes();
      return Response.json({ success: true, message: '分类已更新' });
    }

    if (action === 'type_reorder') {
      const ids = (Array.isArray(body.ids) ? body.ids : [])
        .map(x => parseInt(x, 10)).filter(Number.isFinite);
      if (ids.length === 0) return err('缺少排序列表');
      const rows = await env.RESOURCES_DB.prepare(
        `SELECT id, parent FROM resource_types WHERE id IN (${ids.map(() => '?').join(', ')})`
      ).bind(...ids).all();
      const list = rows.results || [];
      if (list.length !== ids.length) return err('排序列表包含无效分类');
      if (list.some(r => r.parent !== list[0].parent)) return err('只能在同一层级内排序');
      await env.RESOURCES_DB.batch(
        ids.map((id, i) => env.RESOURCES_DB.prepare(
          "UPDATE resource_types SET sort = ?, updated_at = datetime('now') WHERE id = ?"
        ).bind(i + 1, id))
      );
      invalidateTypes();
      return Response.json({ success: true, message: '排序已更新' });
    }

    if (action === 'type_delete') {
      const row = await env.RESOURCES_DB.prepare("SELECT * FROM resource_types WHERE id = ?").bind(id).first();
      if (!row) return err('分类不存在');
      if (!row.parent) {
        await env.RESOURCES_DB.prepare("DELETE FROM resource_types WHERE parent = ?").bind(row.name).run();
      }
      await env.RESOURCES_DB.prepare("DELETE FROM resource_types WHERE id = ?").bind(id).run();
      invalidateTypes();
      return Response.json({ success: true, message: '已删除分类' + (row.parent ? '' : '及其子标签') });
    }

    // ---- 批量导入（本地工具入库，按 link 去重，单次最多 200 条）----
    if (action === 'import') {
      const rows = Array.isArray(body.items) ? body.items : [];
      if (rows.length === 0) return err('缺少 items');
      if (rows.length > 200) return err('单次最多 200 条，当前 ' + rows.length + ' 条');

      const bad = [];
      const norm = rows.map((r, i) => {
        const title = String(r.title || '').trim();
        const link = String(r.link || '').trim();
        const type = String(r.type || '其他').trim() || '其他';
        const status = ['approved', 'rejected', 'pending'].includes(r.status)
          ? r.status : 'approved';
        if (!title || title.length > 200) bad.push(`#${i + 1} 标题为空或超过200字符`);
        if (!/^https?:\/\//.test(link)) bad.push(`#${i + 1} 链接非法`);
        if (type.length > 20) bad.push(`#${i + 1} 分类超过20字符`);
        return {
          title: title.slice(0, 200),
          link,
          type,
          status,
          keywords: String(r.keywords || '').slice(0, 500),
          source: String(r.source || 'user').slice(0, 20) || 'user',
          submitted_by: String(r.submitted_by || 'weiyingjun').slice(0, 50),
        };
      });
      if (bad.length) return err('数据校验失败：' + bad.slice(0, 5).join('；'));

      // 按 link 去重（跳过库里已有的链接）
      const links = norm.map(r => r.link);
      const existed = await env.RESOURCES_DB.prepare(
        `SELECT link FROM resources WHERE link IN (${links.map(() => '?').join(',')})`
      ).bind(...links).all();
      const dupSet = new Set(((existed && existed.results) || []).map(r => r.link));
      const todo = norm.filter(r => !dupSet.has(r.link));

      if (todo.length > 0) {
        const insertStmt = env.RESOURCES_DB.prepare(
          'INSERT INTO resources (title, link, type, keywords, source, status, submitted_by, ' +
          'created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, datetime(\'now\'), datetime(\'now\'))'
        );
        await env.RESOURCES_DB.batch(todo.map(r => insertStmt.bind(
          r.title, r.link, r.type, r.keywords, r.source, r.status, r.submitted_by
        )));
      }

      return Response.json({
        success: true,
        received: norm.length,
        inserted: todo.length,
        skipped: dupSet.size,
        skipped_links: [...dupSet].slice(0, 500),
      });
    }

    // ---- 资源审核 ----
    if (action === 'update_status' && status) {
      if (!['approved', 'rejected', 'pending'].includes(status)) {
        return Response.json({ success: false, error: '无效的状态' });
      }

      const resource = await env.RESOURCES_DB.prepare(
        "SELECT submitted_by FROM resources WHERE id = ?"
      ).bind(id).first();

      await env.RESOURCES_DB.prepare(
        "UPDATE resources SET status = ?, updated_at = datetime('now') WHERE id = ?"
      ).bind(status, id).run();

      if (status === 'approved' && resource && resource.submitted_by && !resource.submitted_by.startsWith('ip:')) {
        const user = await env.RESOURCES_DB.prepare(
          "SELECT id FROM users WHERE username = ?"
        ).bind(resource.submitted_by).first();
        if (user) {
          await env.RESOURCES_DB.prepare("UPDATE users SET points = points + 1 WHERE id = ?").bind(user.id).run();
          await env.RESOURCES_DB.prepare(
            "INSERT INTO points_log (user_id, change_amount, change_type, description) VALUES (?, 1, 'approved', '资源审核通过 +1')"
          ).bind(user.id).run();
        }
      }

      return Response.json({ success: true, message: `资源已更新为 ${status}` });
    }

    if (action === 'delete') {
      await env.RESOURCES_DB.prepare("DELETE FROM resources WHERE id = ?").bind(id).run();
      return Response.json({ success: true, message: '资源已删除' });
    }

    return Response.json({ success: false, error: '未知操作' });

  } catch (err) {
    console.error('[resources/admin] 操作失败:', err && err.message);
    return Response.json({ success: false, error: '操作失败' });
  }
}
