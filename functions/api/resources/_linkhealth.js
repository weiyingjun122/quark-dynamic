// functions/api/resources/_linkhealth.js
// 失效链接巡检：字段/表初始化、夸克分享链接有效性检测
import { ensureConfigTable } from './_config.js';

let schemaReady = false;

function utcNow() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export async function ensureLinkHealthSchema(env) {
  if (schemaReady) return;
  const db = env.RESOURCES_DB;

  const cols = await db.prepare('PRAGMA table_info(resources)').all();
  const names = new Set(((cols && cols.results) || []).map(function (r) { return r.name; }));
  const addCols = [
    ["link_status", "TEXT NOT NULL DEFAULT 'ok'"],
    ['fail_count', 'INTEGER NOT NULL DEFAULT 0'],
    ["last_checked_at", "TEXT NOT NULL DEFAULT ''"],
    ["last_error", "TEXT NOT NULL DEFAULT ''"],
    ["dead_at", "TEXT NOT NULL DEFAULT ''"],
    ['link_report_count', 'INTEGER NOT NULL DEFAULT 0']
  ];
  for (const pair of addCols) {
    if (!names.has(pair[0])) {
      try {
        await db.prepare(`ALTER TABLE resources ADD COLUMN ${pair[0]} ${pair[1]}`).run();
      } catch (e) {
        // 并发请求可能已添加该列，忽略
      }
    }
  }

  await db.prepare(
    'CREATE TABLE IF NOT EXISTS resource_reports (' +
    'resource_id INTEGER NOT NULL, ' +
    'reporter_key TEXT NOT NULL, ' +
    "created_at TEXT NOT NULL DEFAULT (datetime('now')), " +
    'PRIMARY KEY (resource_id, reporter_key))'
  ).run();

  await ensureConfigTable(env);

  try {
    await db.prepare(
      'CREATE TABLE IF NOT EXISTS search_limits (' +
      'identifier TEXT NOT NULL, date TEXT NOT NULL, ' +
      'search_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (identifier, date))'
    ).run();
  } catch (e) {}
  try {
    await db.prepare(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_search_limits_identifier_date ON search_limits(identifier, date)'
    ).run();
  } catch (e) {}

  try {
    await db.prepare(
      'CREATE TABLE IF NOT EXISTS search_hot (' +
      'keyword TEXT PRIMARY KEY, ' +
      'search_count INTEGER NOT NULL DEFAULT 0, ' +
      "updated_at TEXT DEFAULT (datetime('now')))"
    ).run();
  } catch (e) {}
  try {
    await db.prepare(
      'CREATE TABLE IF NOT EXISTS wechat_msg_cache (' +
      'msg_id TEXT PRIMARY KEY, ' +
      'response TEXT NOT NULL, ' +
      "created_at TEXT DEFAULT (datetime('now')))"
    ).run();
  } catch (e) {}

  const indexes = [
    "CREATE INDEX IF NOT EXISTS idx_resources_active_search ON resources(status, is_active, type, view_count DESC)",
    "CREATE INDEX IF NOT EXISTS idx_resources_active_view ON resources(status, is_active, view_count DESC, created_at DESC)",
    "CREATE INDEX IF NOT EXISTS idx_resources_player_genre ON resources(status, is_active, player_count, genre)",
    "CREATE INDEX IF NOT EXISTS idx_resource_reports_resource ON resource_reports(resource_id)",
    "CREATE INDEX IF NOT EXISTS idx_resources_link_status ON resources(link_status, is_active, status)"
  ];
  for (const sql of indexes) {
    try { await db.prepare(sql).run(); } catch (e) {}
  }

  schemaReady = true;
}

export function parseQuarkShare(link) {
  const raw = String(link || '').trim();
  if (!/pan\.quark\.cn/i.test(raw)) return null;
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  const m = u.pathname.match(/\/s\/([A-Za-z0-9_-]+)/);
  if (!m) return null;
  const pwd = u.searchParams.get('pwd') || u.searchParams.get('passcode') || '';
  return { pwdId: m[1], passcode: pwd };
}

export async function checkQuarkLink(link) {
  const parsed = parseQuarkShare(link);
  if (!parsed) {
    return { status: 'skipped', reason: '非夸克分享链接，暂不检测' };
  }

  let controller = null;
  let timer = null;
  let signal;
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    signal = AbortSignal.timeout(12000);
  } else if (typeof AbortController !== 'undefined') {
    controller = new AbortController();
    timer = setTimeout(function () { controller.abort(); }, 12000);
    signal = controller.signal;
  }

  try {
    const res = await fetch('https://drive-h.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Referer': 'https://pan.quark.cn/',
        'Origin': 'https://pan.quark.cn'
      },
      body: JSON.stringify({ pwd_id: parsed.pwdId, passcode: parsed.passcode }),
      signal: signal
    });

    let data = null;
    try { data = await res.json(); } catch (e) {}

    if (res.status === 429 || res.status >= 500) {
      return { status: 'error', reason: '检测服务繁忙（' + res.status + '）' };
    }

    if (res.status === 200 && data && data.code === 0 && data.data) {
      const exp = Number(data.data.expired_at || 0);
      if (exp > 0 && exp < Date.now()) {
        return { status: 'dead', reason: '分享链接已过期' };
      }
      return { status: 'ok', reason: '' };
    }

    const msg = String((data && data.message) || '').trim();
    const code = data && data.code;
    if (res.status === 404 || code === 41006 || /不存在|失效|过期|已删除|已取消|违规/.test(msg)) {
      return { status: 'dead', reason: msg || '分享不存在或已失效' };
    }
    return { status: 'error', reason: msg || ('接口异常 code=' + (code || res.status)) };
  } catch (e) {
    return { status: 'error', reason: '网络超时或请求失败' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function evaluateLinkCheck(row, result) {
  const now = utcNow();
  const active = Number(row.is_active) === 1 ? 1 : 0;
  if (result.status === 'ok') {
    // 之前因链接失效被下架的资源，重新检测正常后自动恢复上架
    const restore = (row.link_status === 'dead' || row.link_status === 'suspect') ? 1 : active;
    return {
      link_status: 'ok', fail_count: 0, is_active: restore,
      last_error: '', dead_at: '', last_checked_at: now, newlyDead: false
    };
  }
  if (result.status === 'skipped') {
    return {
      link_status: row.link_status || 'ok', fail_count: Number(row.fail_count) || 0,
      is_active: active, last_error: '', dead_at: row.dead_at || '',
      last_checked_at: now, newlyDead: false
    };
  }
  if (result.status === 'error') {
    return {
      link_status: row.link_status || 'ok', fail_count: Number(row.fail_count) || 0,
      is_active: active, last_error: result.reason || '检测失败', dead_at: row.dead_at || '',
      last_checked_at: now, newlyDead: false
    };
  }
  // 确认失效：连续 2 次检测失败才自动下架，避免误伤
  const fail = (Number(row.fail_count) || 0) + 1;
  if (fail >= 2) {
    return {
      link_status: 'dead', fail_count: fail, is_active: 0,
      last_error: result.reason || '分享链接已失效',
      dead_at: row.dead_at || now, last_checked_at: now,
      newlyDead: active === 1
    };
  }
  return {
    link_status: 'suspect', fail_count: fail, is_active: active,
    last_error: result.reason || '分享链接疑似失效',
    dead_at: '', last_checked_at: now, newlyDead: false
  };
}

export async function runLinkCheckBatch(env, cursor, limit) {
  await ensureLinkHealthSchema(env);
  const batchLimit = Math.min(30, Math.max(1, parseInt(limit, 10) || 20));
  const afterId = Math.max(0, parseInt(cursor, 10) || 0);
  const db = env.RESOURCES_DB;

  const rowsResp = await db.prepare(
    "SELECT id, title, link, type, is_active, link_status, fail_count, dead_at " +
    "FROM resources WHERE status = 'approved' AND is_active = 1 AND id > ? ORDER BY id ASC LIMIT ?"
  ).bind(afterId, batchLimit).all();
  const rows = (rowsResp && rowsResp.results) || [];
  if (rows.length === 0) {
    return { checked: 0, deadFound: 0, suspectFound: 0, errors: 0, skipped: 0, newlyDead: [], lastId: afterId, hasMore: false };
  }

  const outcomes = new Array(rows.length);
  const concurrency = 5;
  let idx = 0;
  async function worker() {
    while (idx < rows.length) {
      const i = idx++;
      const res = await checkQuarkLink(rows[i].link);
      outcomes[i] = res;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  const updateStmt = db.prepare(
    "UPDATE resources SET link_status = ?, fail_count = ?, is_active = ?, last_error = ?, " +
    "dead_at = ?, last_checked_at = ?, updated_at = datetime('now') WHERE id = ?"
  );
  const stmts = [];
  const newlyDead = [];
  let deadFound = 0, suspectFound = 0, errors = 0, skipped = 0;
  for (let i = 0; i < rows.length; i++) {
    const result = outcomes[i];
    const ev = evaluateLinkCheck(rows[i], result);
    if (result.status === 'dead') {
      deadFound++;
      if (ev.link_status === 'suspect') suspectFound++;
    }
    if (result.status === 'error') errors++;
    if (result.status === 'skipped') skipped++;
    if (ev.newlyDead) newlyDead.push({ id: rows[i].id, title: rows[i].title, reason: ev.last_error });
    stmts.push(updateStmt.bind(
      ev.link_status, ev.fail_count, ev.is_active, ev.last_error,
      ev.dead_at, ev.last_checked_at, rows[i].id
    ));
  }
  if (stmts.length > 0) await db.batch(stmts);

  return {
    checked: rows.length,
    deadFound,
    suspectFound,
    errors,
    skipped,
    newlyDead,
    lastId: rows[rows.length - 1].id,
    hasMore: rows.length === batchLimit
  };
}

// 单条重新检测（后台失效列表使用）
export async function recheckSingleLink(env, id) {
  await ensureLinkHealthSchema(env);
  const db = env.RESOURCES_DB;
  const row = await db.prepare(
    "SELECT id, title, link, type, is_active, link_status, fail_count, dead_at " +
    "FROM resources WHERE id = ? AND status = 'approved'"
  ).bind(id).first();
  if (!row) return { success: false, error: '资源不存在' };
  const result = await checkQuarkLink(row.link);
  const ev = evaluateLinkCheck(row, result);
  await db.prepare(
    "UPDATE resources SET link_status = ?, fail_count = ?, is_active = ?, last_error = ?, " +
    "dead_at = ?, last_checked_at = ?, updated_at = datetime('now') WHERE id = ?"
  ).bind(
    ev.link_status, ev.fail_count, ev.is_active, ev.last_error,
    ev.dead_at, ev.last_checked_at, row.id
  ).run();
  return {
    success: true,
    id: row.id,
    title: row.title,
    link_status: ev.link_status,
    fail_count: ev.fail_count,
    is_active: ev.is_active,
    last_error: ev.last_error,
    newlyDead: ev.newlyDead,
    reason: ev.last_error
  };
}

export async function reactivateReplacedLink(env, id, newLink) {
  await ensureLinkHealthSchema(env);
  await env.RESOURCES_DB.prepare(
    "UPDATE resources SET link = ?, is_active = 1, link_status = 'ok', fail_count = 0, " +
    "last_error = '', dead_at = '', " +
    "link_report_count = 0, link_updated_at = datetime('now'), updated_at = datetime('now'), " +
    "last_checked_at = datetime('now') WHERE id = ?"
  ).bind(newLink, id).run();
  try {
    await env.RESOURCES_DB.prepare(
      'DELETE FROM resource_reports WHERE resource_id = ?'
    ).bind(id).run();
  } catch (e) {}
}
