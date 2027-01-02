// functions/api/resources/_notify.js
// 企业微信群机器人提醒
import { getWecomWebhook } from './_config.js';

function clip(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export async function sendWecomMarkdown(env, content) {
  const webhook = await getWecomWebhook(env);
  if (!/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=/i.test(webhook)) {
    return { ok: false, skipped: true, error: '未配置企业微信机器人 Webhook' };
  }
  const text = clip(String(content || ''), 3800);
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'markdown', markdown: { content: text } })
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (data && data.errcode === 0) return { ok: true };
    return {
      ok: false,
      error: (data && data.errmsg) || ('HTTP ' + res.status)
    };
  } catch (e) {
    return { ok: false, error: '发送失败：' + (e && e.message ? e.message : '网络异常') };
  }
}

export async function notifyNewlyDead(env, items) {
  if (!items || items.length === 0) return { ok: true, skipped: true };
  const adminUrl = 'https://www.weiyingjun.top/search/admin/';
  const lines = [
    '## ⚠️ 资源失效提醒',
    '本次检测确认失效并已自动下架 **' + items.length + '** 条：'
  ];
  items.slice(0, 15).forEach(function (it) {
    lines.push('> #' + it.id + ' ' + clip(it.title, 45) + (it.reason ? '（' + clip(it.reason, 20) + '）' : ''));
  });
  if (items.length > 15) lines.push('> 其余 ' + (items.length - 15) + ' 条请在后台查看');
  lines.push('');
  lines.push('请及时替换新链接：[进入管理后台](' + adminUrl + ')');
  lines.push('检测时间：' + new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19));
  return sendWecomMarkdown(env, lines.join('\n'));
}

export async function sendDeadSummary(env) {
  const db = env.RESOURCES_DB;
  if (!db) return { ok: false, error: '数据库未配置' };
  const activeRow = await db.prepare(
    "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND is_active = 1"
  ).first();
  const deadRow = await db.prepare(
    "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND link_status = 'dead'"
  ).first();
  const suspectActiveRow = await db.prepare(
    "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND link_status = 'suspect' AND is_active = 1"
  ).first();
  const suspectHiddenRow = await db.prepare(
    "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND link_status = 'suspect' AND is_active = 0"
  ).first();
  const rows = await db.prepare(
    "SELECT id, title, link_status, fail_count FROM resources " +
    "WHERE status = 'approved' AND link_status IN ('dead', 'suspect') " +
    "ORDER BY CASE link_status WHEN 'dead' THEN 0 ELSE 1 END, id DESC LIMIT 10"
  ).all();
  const list = (rows && rows.results) || [];
  const pending = (deadRow && deadRow.c || 0) + (suspectActiveRow && suspectActiveRow.c || 0) + (suspectHiddenRow && suspectHiddenRow.c || 0);
  const adminUrl = 'https://www.weiyingjun.top/search/admin/';
  const lines = [
    '## 📋 资源巡检每日汇总',
    '当前生效资源：**' + (activeRow && activeRow.c || 0) + '** 条',
    '已下架失效：**' + (deadRow && deadRow.c || 0) + '** 条',
    '仍上架疑似失效：**' + (suspectActiveRow && suspectActiveRow.c || 0) + '** 条',
    '已下架待更新：**' + (suspectHiddenRow && suspectHiddenRow.c || 0) + '** 条',
    '待处理合计：**' + pending + '** 条'
  ];
  if (list.length) {
    lines.push('');
    lines.push('待处理列表（前 ' + list.length + ' 条）：');
    list.forEach(function (it) {
      lines.push('> #' + it.id + ' ' + clip(it.title, 42) + '（' + (it.link_status === 'dead' ? '已失效' : '疑似失效') + '）');
    });
  }
  lines.push('');
  lines.push('[进入管理后台处理](' + adminUrl + ')');
  lines.push('生成时间：' + new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19));
  return sendWecomMarkdown(env, lines.join('\n'));
}
