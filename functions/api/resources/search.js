// functions/api/resources/search.js
// GET /api/resources/search?q=关键词&type=类型&player_count=人数&genre=类型&keywords=子标签&page=1&limit=20
import { getTaxonomy, childrenMapOf } from './_types.js';

const CACHE_TTL = 30 * 1000;
const resultCache = new Map();

function cacheGet(key) {
  const hit = resultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL) {
    resultCache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (resultCache.size >= 200) {
    const first = resultCache.keys().next().value;
    resultCache.delete(first);
  }
  resultCache.set(key, { at: Date.now(), value });
}

const RESPONSE_HEADERS = { 'Cache-Control': 'public, max-age=15, stale-while-revalidate=30' };

let hotTableReady = false;
async function ensureHotTable(env) {
  if (hotTableReady) return;
  await env.RESOURCES_DB.prepare(
    'CREATE TABLE IF NOT EXISTS search_hot (' +
    'keyword TEXT PRIMARY KEY, search_count INTEGER NOT NULL DEFAULT 0, ' +
    "updated_at TEXT DEFAULT (datetime('now')))"
  ).run();
  hotTableReady = true;
}

function recordSearchKeyword(env, q, context) {
  if (!q || !env.RESOURCES_DB) return;
  const keyword = String(q).trim().slice(0, 50);
  if (!keyword) return;
  const task = (async function () {
    await ensureHotTable(env);
    await env.RESOURCES_DB.prepare(
      "INSERT INTO search_hot (keyword, search_count, updated_at) VALUES (?, 1, datetime('now')) " +
      "ON CONFLICT(keyword) DO UPDATE SET search_count = search_count + 1, updated_at = datetime('now')"
    ).bind(keyword).run();
  })().catch(function () {});
  if (context && typeof context.waitUntil === 'function') {
    try { context.waitUntil(task); return; } catch (e) {}
  }
}

export async function onRequestGet(context) {
  const { env, request } = context;

  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, error: '数据库未配置', results: [] }, { status: 500 });
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 100);
  const type = url.searchParams.get('type') || '';
  const playerCount = url.searchParams.get('player_count') || '';
  const genre = url.searchParams.get('genre') || '';
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
  const limit = Math.min(50, Math.max(1, parseInt(url.searchParams.get('limit') || '20')));
  const offset = (page - 1) * limit;

  function escapeLike(s) {
    return String(s).replace(/[\\%_]/g, '\\$&');
  }

  const cacheKey = url.pathname + url.search;
  const cached = cacheGet(cacheKey);
  if (cached) {
    if (q && page === 1 && cached.total > 0) recordSearchKeyword(env, q, context);
    return Response.json(cached, { headers: { ...RESPONSE_HEADERS, 'X-Cache': 'HIT' } });
  }

  try {
    let results = [];
    let total = 0;

    // 构建WHERE条件
    let conditions = ["status = 'approved'", "is_active = 1"];
    let params = [];

    if (type && type !== '全部') {
      const children = childrenMapOf(await getTaxonomy(env))[type];
      if (children) {
        // 带子标签的分类（语文阅读/兴趣技能/电子书）：指定子标签则精确匹配，否则聚合全部子标签
        const child = url.searchParams.get('keywords') || '';
        if (child && child !== '全部' && children.includes(child)) {
          conditions.push("type = ?");
          params.push(child);
        } else {
          conditions.push(`type IN (${children.map(() => '?').join(', ')})`);
          params.push(...children);
        }
      } else {
        conditions.push("type = ?");
        params.push(type);
      }
    }

    if (playerCount && playerCount !== '全部') {
      conditions.push("player_count = ?");
      params.push(parseInt(playerCount));
    }

    if (genre && genre !== '全部') {
      conditions.push("genre = ?");
      params.push(genre);
    }

    const baseConditions = conditions.slice();
    const baseParams = params.slice();
    let terms = [];

    if (q) {
      // 空格/逗号分隔多个关键词，按 AND 匹配标题或关键词，最多 8 个词
      terms = q.split(/[\s,，、]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8);
      for (const term of terms) {
        const like = `%${escapeLike(term)}%`;
        conditions.push("(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')");
        params.push(like, like);
      }
    }

    const whereClause = conditions.join(' AND ');

    const countResult = await env.RESOURCES_DB.prepare(
      `SELECT COUNT(*) as total FROM resources WHERE ${whereClause}`
    ).bind(...params).first();
    total = countResult?.total || 0;

    let orderBy = 'view_count DESC, created_at DESC';
    let orderParams = [];
    if (q) {
      const whole = escapeLike(q);
      orderBy =
        "CASE WHEN title = ? THEN 0 " +
        "WHEN title LIKE ? ESCAPE '\\' THEN 1 " +
        "WHEN title LIKE ? ESCAPE '\\' THEN 2 " +
        "WHEN keywords LIKE ? ESCAPE '\\' THEN 3 ELSE 4 END, " +
        "view_count DESC, created_at DESC";
      orderParams = [q, `${whole}%`, `%${whole}%`, `%${whole}%`];
    }

    const stmt = env.RESOURCES_DB.prepare(
      `SELECT id, title, link, type, keywords, source, view_count, created_at, player_count, genre FROM resources WHERE ${whereClause} ORDER BY ${orderBy} LIMIT ? OFFSET ?`
    );
    results = await stmt.bind(...params, ...orderParams, limit, offset).all();

    // 无结果时给出相近/部分匹配的搜索建议
    let suggestions = [];
    if (total === 0 && terms.length > 0) {
      try {
        const orClause = terms.map(function () {
          return "(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')";
        }).join(' OR ');
        const sugParams = baseParams.slice();
        terms.forEach(function (term) {
          const like = `%${escapeLike(term)}%`;
          sugParams.push(like, like);
        });
        const sugRows = await env.RESOURCES_DB.prepare(
          `SELECT title FROM resources WHERE ${baseConditions.join(' AND ')} AND (${orClause}) ` +
          "ORDER BY view_count DESC, created_at DESC LIMIT 30"
        ).bind(...sugParams).all();
        const seen = new Set();
        for (const r of (sugRows && sugRows.results) || []) {
          const t = String(r.title || '').trim();
          if (!t || seen.has(t)) continue;
          seen.add(t);
          suggestions.push(t);
          if (suggestions.length >= 5) break;
        }
      } catch (e) {}
    }

    // 分类/筛选条件导致无结果时，计算清除筛选后的命中数，供前端提示
    let fallbackTotal = 0;
    if (total === 0 && q && terms.length > 0 && baseConditions.length > 2) {
      try {
        const fbConds = ["status = 'approved'", 'is_active = 1'];
        const fbParams = [];
        for (const term of terms) {
          const like = `%${escapeLike(term)}%`;
          fbConds.push("(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')");
          fbParams.push(like, like);
        }
        const fbRow = await env.RESOURCES_DB.prepare(
          `SELECT COUNT(*) as total FROM resources WHERE ${fbConds.join(' AND ')}`
        ).bind(...fbParams).first();
        fallbackTotal = (fbRow && fbRow.total) || 0;
      } catch (e) {}
    }

    const payload = {
      success: true,
      results: results.results || [],
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      suggestions,
      fallbackTotal
    };
    if (q && page === 1 && total > 0) recordSearchKeyword(env, q, context);
    cacheSet(cacheKey, payload);
    return Response.json(payload, { headers: { ...RESPONSE_HEADERS, 'X-Cache': 'MISS' } });

  } catch (err) {
    console.error('[resources/search] 搜索失败:', err && err.message);
    return Response.json({ success: false, error: '搜索失败', results: [] }, { status: 500 });
  }
}
