// functions/api/resources/_config.js
// 资源访问总开关：维护期/分享链接失效时，统一关闭“获取资源”入口
const DEFAULT_MESSAGE = '资源维护中，正在更新资源链接，预计 1 月 31 日恢复，敬请期待。';
const CACHE_TTL = 30 * 1000;
let cache = { at: 0, value: null };

export function invalidateResourceStatus() {
  cache = { at: 0, value: null };
}

export async function ensureConfigTable(env) {
  await env.RESOURCES_DB.prepare(
    'CREATE TABLE IF NOT EXISTS site_config (' +
    'key TEXT PRIMARY KEY, ' +
    "value TEXT NOT NULL DEFAULT '', " +
    "updated_at TEXT DEFAULT (datetime('now')))"
  ).run();
}

async function loadConfig(env) {
  const rows = await env.RESOURCES_DB.prepare(
    "SELECT key, value FROM site_config WHERE key IN ('resources_available', 'resources_maintenance_message')"
  ).all();
  const map = {};
  (rows.results || []).forEach(function (r) {
    map[r.key] = r.value;
  });
  return map;
}

export async function getResourceStatus(env) {
  if (cache.value && Date.now() - cache.at < CACHE_TTL) return cache.value;

  let map = {};
  try {
    map = await loadConfig(env);
  } catch (e) {
    // 表不存在时自动建表，并默认进入维护状态，避免把用户带到失效链接
    try {
      await ensureConfigTable(env);
      await env.RESOURCES_DB.prepare(
        "INSERT OR IGNORE INTO site_config (key, value) VALUES " +
        "('resources_available', 'false'), ('resources_maintenance_message', ?)"
      ).bind(DEFAULT_MESSAGE).run();
      map = await loadConfig(env);
    } catch (e2) {
      map = {};
    }
  }

  // 只有显式写入 true 才开放；读不到配置时默认关闭，防止死链
  const available = map.resources_available === 'true';
  const value = {
    available: available,
    message: map.resources_maintenance_message || DEFAULT_MESSAGE
  };
  cache = { at: Date.now(), value: value };
  return value;
}

export async function setResourceStatus(env, available, message) {
  await ensureConfigTable(env);
  const msg = String(message || DEFAULT_MESSAGE).slice(0, 200);
  const pairs = [
    ['resources_available', available ? 'true' : 'false'],
    ['resources_maintenance_message', msg]
  ];
  for (let i = 0; i < pairs.length; i++) {
    await env.RESOURCES_DB.prepare(
      "INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
    ).bind(pairs[i][0], pairs[i][1]).run();
  }
  invalidateResourceStatus();
  return { available: !!available, message: msg };
}

// 通用站点配置读写（企业微信 webhook 等）
export async function getSiteConfig(env, key, fallback) {
  try {
    const row = await env.RESOURCES_DB.prepare(
      'SELECT value FROM site_config WHERE key = ?'
    ).bind(key).first();
    if (row && row.value !== undefined && row.value !== null) return row.value;
  } catch (e) {
    // 表不存在时自动建表后重试
    try {
      await ensureConfigTable(env);
      const row = await env.RESOURCES_DB.prepare(
        'SELECT value FROM site_config WHERE key = ?'
      ).bind(key).first();
      if (row && row.value !== undefined && row.value !== null) return row.value;
    } catch (e2) {}
  }
  return fallback;
}

export async function setSiteConfig(env, key, value) {
  await ensureConfigTable(env);
  await env.RESOURCES_DB.prepare(
    "INSERT INTO site_config (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
    "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
  ).bind(key, String(value === undefined || value === null ? '' : value)).run();
}

export async function getWecomWebhook(env) {
  const fromEnv = env && env.WECOM_WEBHOOK ? String(env.WECOM_WEBHOOK).trim() : '';
  if (fromEnv) return fromEnv;
  const fromDb = await getSiteConfig(env, 'wecom_webhook', '');
  return String(fromDb || '').trim();
}
