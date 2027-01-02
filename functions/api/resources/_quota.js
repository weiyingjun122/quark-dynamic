// functions/api/resources/_quota.js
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
