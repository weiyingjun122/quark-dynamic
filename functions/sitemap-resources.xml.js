// functions/sitemap-resources.xml.js
// 动态资源 sitemap：只输出 resources.indexable = 1 的已通过资源
function xmlEsc(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export async function onRequestGet(context) {
  const { env } = context;

  if (!env.RESOURCES_DB) {
    return new Response('database not configured', { status: 500 });
  }

  let hasIndexable = false;
  try {
    const cols = await env.RESOURCES_DB.prepare('PRAGMA table_info(resources)').all();
    hasIndexable = (cols.results || []).some(function (c) { return c.name === 'indexable'; });
  } catch (e) {}

  let rows = [];
  if (hasIndexable) {
    try {
      const result = await env.RESOURCES_DB.prepare(
        "SELECT id, updated_at FROM resources WHERE status = 'approved' AND is_active = 1 AND indexable = 1 " +
        "ORDER BY id DESC LIMIT 50000"
      ).all();
      rows = result.results || [];
    } catch (e) {}
  }

  const urls = rows.map(function (r) {
    const lastmod = String(r.updated_at || '').slice(0, 10);
    return '<url><loc>https://www.weiyingjun.top/r/' + Number(r.id) + '</loc>' +
      (lastmod ? '<lastmod>' + xmlEsc(lastmod) + '</lastmod>' : '') +
      '<changefreq>weekly</changefreq><priority>0.6</priority></url>';
  }).join('');

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    '<!-- 只有 resources.indexable = 1 的资源会出现在这里 -->' +
    urls +
    '</urlset>';

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600, s-maxage=1800'
    }
  });
}
