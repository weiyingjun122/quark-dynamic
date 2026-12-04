// functions/api/resources/status.js
// GET /api/resources/status - 查询资源获取入口是否开放
import { getResourceStatus } from './_config.js';

export async function onRequestGet(context) {
  const { env } = context;

  if (!env.RESOURCES_DB) {
    return Response.json(
      { success: false, available: false, message: '数据库未配置' },
      { status: 500 }
    );
  }

  try {
    const status = await getResourceStatus(env);
    return Response.json(
      { success: true, available: status.available, message: status.message },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return Response.json(
      { success: false, available: false, message: '资源状态获取失败' },
      { status: 500 }
    );
  }
}
