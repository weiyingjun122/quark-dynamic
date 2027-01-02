// functions/api/resources/view.js
// POST /api/resources/view - 增加资源浏览次数（共享搜索次数限制）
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

    // 查询今日已用次数
    const used = await env.RESOURCES_DB.prepare(
      'SELECT search_count FROM search_limits WHERE identifier = ? AND date = ?'
    ).bind(identifier, today).first();

    const usedCount = used?.search_count || 0;

    // 同一标识 10 分钟内重复获取同一资源，不重复扣每日次数
    const recent = await env.RESOURCES_DB.prepare(
      "SELECT 1 AS hit FROM resource_visits WHERE identifier = ? AND resource_id = ? AND last_viewed_at > datetime('now', '-10 minutes')"
    ).bind(identifier, id).first();

    if (!recent && usedCount >= maxLimit) {
      return Response.json({
        success: false,
        error: 'rate_limited',
        message: isLogged ? '今日使用次数已用完' : '未登录用户每日限用' + DAILY_LIMIT_UNLOGGED + '次，请登录获取更多次数',
        remaining: 0
      }, { status: 429 });
    }

    // 更新次数（重复访问不扣次数）
    if (!recent) {
      if (used) {
        await env.RESOURCES_DB.prepare(
          'UPDATE search_limits SET search_count = search_count + 1 WHERE identifier = ? AND date = ?'
        ).bind(identifier, today).run();
      } else {
        await env.RESOURCES_DB.prepare(
          'INSERT INTO search_limits (identifier, date, search_count) VALUES (?, ?, 1)'
        ).bind(identifier, today).run();
      }
    }

    await env.RESOURCES_DB.prepare(
      "INSERT INTO resource_visits (identifier, resource_id, last_viewed_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(identifier, resource_id) DO UPDATE SET last_viewed_at = datetime('now')"
    ).bind(identifier, id).run();

    // 增加资源浏览次数
    await env.RESOURCES_DB.prepare(
      "UPDATE resources SET view_count = view_count + 1 WHERE id = ? AND status = 'approved' AND is_active = 1"
    ).bind(id).run();

    const remaining = Math.max(0, maxLimit - usedCount - (recent ? 0 : 1));

    return Response.json({ success: true, remaining, limit: maxLimit, duplicate: !!recent });

  } catch (err) {
    return Response.json({ success: false, error: '记录失败' });
  }
}
