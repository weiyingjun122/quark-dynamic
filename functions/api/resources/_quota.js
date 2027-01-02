// functions/api/resources/_quota.js
// 每日次数配置与用户识别（统一规则，避免各接口不一致）
export const DAILY_LIMIT_UNLOGGED = 2;
export const DAILY_LIMIT_LOGGED = 3;
export const VIP_LIMITS = { weiyingjun: 100 };

export function getBeijingDate() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  return now.toISOString().split('T')[0];
}

export function resolveQuota(request) {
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
    const ip = request.headers.get('CF-Connecting-IP') ||
      request.headers.get('X-Forwarded-For') || 'unknown';
    identifier = 'ip:' + ip;
  }
  const maxLimit = isLogged
    ? (VIP_LIMITS[username] || DAILY_LIMIT_LOGGED)
    : DAILY_LIMIT_UNLOGGED;
  return { identifier, isLogged, username, maxLimit };
}

// 每日次数表：使用带联合主键的 quota_daily，原子更新避免并发重复扣次数
let quotaReady = false;

export async function ensureQuotaTables(env) {
  if (quotaReady) return;
  const db = env.RESOURCES_DB;
  await db.prepare(
    'CREATE TABLE IF NOT EXISTS quota_daily (' +
    'identifier TEXT NOT NULL, date TEXT NOT NULL, ' +
    'search_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (identifier, date))'
  ).run();
  // 兼容旧表：首次访问时迁移当天已用次数（保留最大值）
  try {
    await db.prepare(
      'INSERT OR IGNORE INTO quota_daily (identifier, date, search_count) ' +
      'SELECT identifier, date, MAX(search_count) FROM search_limits GROUP BY identifier, date'
    ).run();
  } catch (e) {}
  quotaReady = true;
}
