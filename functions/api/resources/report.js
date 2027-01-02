// functions/api/resources/report.js
// POST /api/resources/report - 用户反馈链接失效
import { ensureLinkHealthSchema } from './_linkhealth.js';

async function reporterHash(text) {
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(function (b) {
      return b.toString(16).padStart(2, '0');
    }).join('').slice(0, 32);
  } catch (e) {
    // 极端环境兜底
    let h = 0;
    for (let i = 0; i < text.length; i++) h = ((h << 5) - h + text.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(16);
  }
}

export async function onRequestPost(context) {
  const { env, request } = context;
  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置' }, { status: 500 });
  }

  let body;
  try { body = await request.json(); } catch (e) {
    return Response.json({ success: false, error: '请求格式错误' }, { status: 400 });
  }
  const id = parseInt(body && body.id, 10);
  if (!Number.isFinite(id)) {
    return Response.json({ success: false, error: '缺少资源ID' }, { status: 400 });
  }

  try {
    await ensureLinkHealthSchema(env);
    const row = await env.RESOURCES_DB.prepare(
      "SELECT id, is_active FROM resources WHERE id = ? AND status = 'approved'"
    ).bind(id).first();
    if (!row || Number(row.is_active) !== 1) {
      return Response.json({ success: false, error: '资源不存在或已下架' }, { status: 404 });
    }

    const ip = request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For') || 'unknown';
    const ua = request.headers.get('User-Agent') || '';
    const key = await reporterHash(ip + '|' + ua + '|report');
    await env.RESOURCES_DB.prepare(
      'INSERT OR IGNORE INTO resource_reports (resource_id, reporter_key) VALUES (?, ?)'
    ).bind(id, key).run();

    const cntRow = await env.RESOURCES_DB.prepare(
      'SELECT COUNT(*) as c FROM resource_reports WHERE resource_id = ?'
    ).bind(id).first();
    const count = (cntRow && cntRow.c) || 0;

    await env.RESOURCES_DB.prepare(
      "UPDATE resources SET link_report_count = ?, " +
      "link_status = CASE WHEN ? >= 3 AND link_status = 'ok' THEN 'suspect' ELSE link_status END, " +
      "updated_at = datetime('now') WHERE id = ?"
    ).bind(count, count, id).run();

    return Response.json({
      success: true,
      message: count >= 3 ? '已收到多个失效反馈，管理员会尽快检查更新' : '感谢反馈，管理员会尽快检查更新',
      reported: true
    });
  } catch (e) {
    return Response.json({ success: false, error: '反馈失败，请稍后重试' }, { status: 500 });
  }
}
