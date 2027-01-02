// functions/api/resources/hot-keywords.js
// GET /api/resources/hot-keywords - 热门搜索词（达到最低搜索次数且当前有结果的词）
const DEFAULTS = ['考研', '教资', '四六级', 'PPT模板', '少儿', '剧本杀'];
const MIN_HOT_COUNT = 3;
let cache = { at: 0, data: null };
const TTL = 5 * 60 * 1000;

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

async function hasActiveResult(db, keyword) {
  try {
    const terms = String(keyword).split(/[\s,，、]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 6);
    if (!terms.length) return false;
    const conds = ["status = 'approved'", 'is_active = 1'];
    const params = [];
    for (const term of terms) {
      const like = '%' + escapeLike(term) + '%';
      conds.push("(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    const row = await db.prepare(
      'SELECT 1 AS ok FROM resources WHERE ' + conds.join(' AND ') + ' LIMIT 1'
    ).bind(...params).first();
    return !!(row && row.ok);
  } catch (e) {
    return false;
  }
}

export async function onRequestGet(context) {
  const { env } = context;
  if (!env.RESOURCES_DB) {
    return Response.json({ success: true, keywords: DEFAULTS });
  }
  if (cache.data && Date.now() - cache.at < TTL) {
    return Response.json({ success: true, keywords: cache.data }, { headers: { 'Cache-Control': 'public, max-age=300' } });
  }
  let keywords = [];
  try {
    const rows = await env.RESOURCES_DB.prepare(
      'SELECT keyword FROM search_hot WHERE search_count >= ? ORDER BY search_count DESC, updated_at DESC LIMIT 30'
    ).bind(MIN_HOT_COUNT).all();
    const candidates = ((rows && rows.results) || []).map(function (r) { return r.keyword; }).filter(Boolean);
    for (const kw of candidates) {
      if (await hasActiveResult(env.RESOURCES_DB, kw)) {
        keywords.push(kw);
        if (keywords.length >= 8) break;
      }
    }
  } catch (e) {}
  if (keywords.length === 0) keywords = DEFAULTS;
  cache = { at: Date.now(), data: keywords };
  return Response.json({ success: true, keywords }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
