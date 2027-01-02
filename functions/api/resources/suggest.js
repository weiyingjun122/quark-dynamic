// functions/api/resources/suggest.js
// GET /api/resources/suggest?q=关键词 - 搜索框输入联想
const CACHE_TTL = 60 * 1000;
const cache = new Map();

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

export async function onRequestGet(context) {
  const { env, request } = context;
  if (!env.RESOURCES_DB) {
    return Response.json({ success: false, suggestions: [] }, { status: 500 });
  }
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  if (!q) {
    return Response.json({ success: true, suggestions: [] }, { headers: { 'Cache-Control': 'public, max-age=60' } });
  }
  const limit = Math.min(10, Math.max(1, parseInt(url.searchParams.get('limit') || '8', 10) || 8));

  const key = q + '|' + limit;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    return Response.json(hit.value, { headers: { 'Cache-Control': 'public, max-age=60' } });
  }

  try {
    const terms = q.split(/[\s,，、]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 4);
    const conditions = ["status = 'approved'", 'is_active = 1'];
    const params = [];
    for (const term of terms) {
      const like = `%${escapeLike(term)}%`;
      conditions.push("(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    const whole = escapeLike(q);
    const rows = await env.RESOURCES_DB.prepare(
      "SELECT title FROM resources WHERE " + conditions.join(' AND ') +
      " ORDER BY CASE WHEN title = ? THEN 0 WHEN title LIKE ? ESCAPE '\\' THEN 1 " +
      "WHEN title LIKE ? ESCAPE '\\' THEN 2 ELSE 3 END, view_count DESC, created_at DESC LIMIT 40"
    ).bind(...params, q, `${whole}%`, `%${whole}%`).all();

    const seen = new Set();
    const suggestions = [];
    for (const r of (rows && rows.results) || []) {
      const t = String(r.title || '').trim();
      if (!t || seen.has(t)) continue;
      seen.add(t);
      suggestions.push(t);
      if (suggestions.length >= limit) break;
    }

    const payload = { success: true, suggestions: suggestions };
    if (cache.size >= 200) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value: payload });
    return Response.json(payload, { headers: { 'Cache-Control': 'public, max-age=60' } });
  } catch (e) {
    return Response.json({ success: false, suggestions: [] }, { status: 500 });
  }
}
