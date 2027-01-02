// functions/api/resources/health.js
// GET /api/resources/health - 站点健康检查
import { getWecomWebhook } from './_config.js';

export async function onRequestGet(context) {
  const { env } = context;
  let wecom = false;
  try { wecom = !!(await getWecomWebhook(env)); } catch (e) {}
  const result = {
    success: true,
    time: new Date().toISOString(),
    db: false,
    active: 0,
    pendingLinks: 0,
    env: {
      adminToken: !!env.ADMIN_TOKEN,
      jwtSecret: !!env.JWT_SECRET,
      wechatToken: !!env.WECHAT_TOKEN,
      wecomWebhook: wecom
    }
  };
  if (!env.RESOURCES_DB) {
    result.success = false;
    return Response.json(result, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const activeRow = await env.RESOURCES_DB.prepare(
      "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND is_active = 1"
    ).first();
    result.db = true;
    result.active = (activeRow && activeRow.c) || 0;
    try {
      const pendingRow = await env.RESOURCES_DB.prepare(
        "SELECT COUNT(*) as c FROM resources WHERE status = 'approved' AND link_status IN ('dead', 'suspect')"
      ).first();
      result.pendingLinks = (pendingRow && pendingRow.c) || 0;
    } catch (e) {}
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[resources/health] DB 检查失败:', e && e.message);
    result.success = false;
    return Response.json(result, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
