// functions/api/resources/view.js
// POST /api/resources/view - 增加资源浏览次数（共享搜索次数限制）
import { ensureQuotaTables } from './_quota.js';

let visitsReady = false;

async function ensureVisitsTable(env) {
  if (visitsReady) return;
  await env.RESOURCES_DB.prepare(
    'CREATE TABLE IF NOT EXISTS resource_visits (' +
    'identifier TEXT NOT NULL, ' +
    'resource_id INTEGER NOT NULL, ' +
    'last_viewed_at TEXT NOT NULL, ' +
    'PRIMARY KEY (identifier, resource_id))'
  ).run();
  await env.RESOURCES_DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_resource_visits_viewed ON resource_visits(last_viewed_at)'
  ).run();
  visitsReady = true;
}

export async function onRequestPost(context) {
  const { env, request } = context;

  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置' });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ success: false, error: '请求格式错误' });
  }

  const { id } = body;
  if (!id) {
    return Response.json({ success: false, error: '缺少资源ID' });
  }

  // 仅允许生效资源被获取
  try {
    const resource = await env.RESOURCES_DB.prepare(
      "SELECT is_active FROM resources WHERE id = ? AND status = 'approved'"
    ).bind(id).first();
    if (!resource || Number(resource.is_active) !== 1) {
      return Response.json({
        success: false,
        error: 'resource_inactive',
        message: '该资源链接正在更新，暂不可用'
      }, { status: 404 });
    }
  } catch (e) {
    return Response.json({ success: false, error: '资源查询失败' }, { status: 500 });
  }

  // 次数限制：未登录3次/天，登录5次/天，VIP用户自定义（北京时间UTC+8）
  const DAILY_LIMIT_UNLOGGED = 3;
  const DAILY_LIMIT_LOGGED = 5;
  const VIP_LIMITS = { weiyingjun: 100 };
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const today = now.toISOString().split('T')[0];

  // 获取用户标识
  let identifier = '';
  let isLogged = false;
  let username = '';
  const authHeader = request.headers.get('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.slice(7);
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1]));
        if (payload.id) {
          identifier = 'user:' + payload.id;
          username = payload.username || '';
          isLogged = true;
        }
      }
    } catch (e) {}
  }
  if (!identifier) {
    identifier = 'ip:' + (request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown');
  }

  const maxLimit = isLogged ? (VIP_LIMITS[username] || DAILY_LIMIT_LOGGED) : DAILY_LIMIT_UNLOGGED;

  try {
    await ensureVisitsTable(env);
    await ensureQuotaTables(env);

    const placeholder = '1970-01-01 00:00:00';
    await env.RESOURCES_DB.prepare(
      'INSERT OR IGNORE INTO resource_visits (identifier, resource_id, last_viewed_at) VALUES (?, ?, ?)'
    ).bind(identifier, id, placeholder).run();

    // 原子抢占本次 10 分钟窗口：并发双击只有一个请求能推进时间
    const claim = await env.RESOURCES_DB.prepare(
      "UPDATE resource_visits SET last_viewed_at = datetime('now') " +
      "WHERE identifier = ? AND resource_id = ? AND last_viewed_at <= datetime('now', '-10 minutes')"
    ).bind(identifier, id).run();
    const claimed = !!(claim && claim.meta && claim.meta.changes > 0);

    if (!claimed) {
      const usedRow = await env.RESOURCES_DB.prepare(
        'SELECT search_count FROM quota_daily WHERE identifier = ? AND date = ?'
      ).bind(identifier, today).first();
      const remaining = Math.max(0, maxLimit - (usedRow?.search_count || 0));
      await env.RESOURCES_DB.prepare(
        "UPDATE resources SET view_count = view_count + 1 WHERE id = ? AND status = 'approved' AND is_active = 1"
      ).bind(id).run();
      return Response.json({ success: true, remaining, limit: maxLimit, duplicate: true });
    }

    await env.RESOURCES_DB.prepare(
      'INSERT OR IGNORE INTO quota_daily (identifier, date, search_count) VALUES (?, ?, 0)'
    ).bind(identifier, today).run();

    // 原子扣次数：次数已达上限时 changes = 0
    const consume = await env.RESOURCES_DB.prepare(
      'UPDATE quota_daily SET search_count = search_count + 1 ' +
      'WHERE identifier = ? AND date = ? AND search_count < ?'
    ).bind(identifier, today, maxLimit).run();
    const charged = !!(consume && consume.meta && consume.meta.changes > 0);

    if (!charged) {
      // 次数不足，撤销刚才占用，避免下次误判为 10 分钟内重复访问
      await env.RESOURCES_DB.prepare(
        'UPDATE resource_visits SET last_viewed_at = ? WHERE identifier = ? AND resource_id = ?'
      ).bind(placeholder, identifier, id).run();
      return Response.json({
        success: false,
        error: 'rate_limited',
        message: isLogged ? '今日使用次数已用完' : '未登录用户每日限用' + DAILY_LIMIT_UNLOGGED + '次，请登录获取更多次数',
        remaining: 0,
        limit: maxLimit
      }, { status: 429 });
    }

    // 增加资源浏览次数
    await env.RESOURCES_DB.prepare(
      "UPDATE resources SET view_count = view_count + 1 WHERE id = ? AND status = 'approved' AND is_active = 1"
    ).bind(id).run();

    const usedRow = await env.RESOURCES_DB.prepare(
      'SELECT search_count FROM quota_daily WHERE identifier = ? AND date = ?'
    ).bind(identifier, today).first();
    const remaining = Math.max(0, maxLimit - (usedRow?.search_count || 0));

    return Response.json({ success: true, remaining, limit: maxLimit, duplicate: false });

  } catch (err) {
    return Response.json({ success: false, error: '记录失败' });
  }
}
