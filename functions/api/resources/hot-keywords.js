// functions/api/resources/hot-keywords.js
// GET /api/resources/hot-keywords - 热门搜索词
const DEFAULTS = ['考研', '教资', '四六级', 'PPT模板', '少儿', '剧本杀'];
let cache = { at: 0, data: null };
const TTL = 5 * 60 * 1000;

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
      'SELECT keyword FROM search_hot WHERE search_count > 0 ORDER BY search_count DESC, updated_at DESC LIMIT 10'
    ).all();
    keywords = ((rows && rows.results) || []).map(function (r) { return r.keyword; }).filter(Boolean);
  } catch (e) {}
  if (keywords.length === 0) keywords = DEFAULTS;
  cache = { at: Date.now(), data: keywords };
  return Response.json({ success: true, keywords }, { headers: { 'Cache-Control': 'public, max-age=300' } });
}
