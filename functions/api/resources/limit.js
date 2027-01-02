// functions/api/resources/limit.js
// GET /api/resources/limit - 查询当前剩余次数（不消耗）
import { ensureQuotaTables, resolveQuota, getBeijingDate } from './_quota.js';

export async function onRequestGet(context) {
  const { env, request } = context;

  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置' });
  }

  const today = getBeijingDate();
  const { identifier, maxLimit } = resolveQuota(request);

  try {
    await ensureQuotaTables(env);
    const used = await env.RESOURCES_DB.prepare(
      'SELECT search_count FROM quota_daily WHERE identifier = ? AND date = ?'
    ).bind(identifier, today).first();

    const usedCount = used?.search_count || 0;
    const remaining = Math.max(0, maxLimit - usedCount);

    return Response.json({ success: true, remaining, limit: maxLimit });

  } catch (err) {
    console.error('[resources/limit] 查询失败:', err && err.message);
    return Response.json({ success: false, error: '查询失败' });
  }
}
