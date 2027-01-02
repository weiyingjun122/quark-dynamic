// functions/r/[id].js
// 资源详情页：/r/123
import { getResourceStatus } from '../api/resources/_config.js';

function esc(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function clip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function buildSummary(row) {
  const custom = String(row.summary || '').trim();
  if (custom.length >= 20) return custom;
  const type = row.type || '资源';
  const kws = String(row.keywords || '').split(/[,，、\s]+/).filter(Boolean).slice(0, 6);
  const kw = kws.length ? `关键词：${kws.join('、')}。` : '';
  return `本页整理了「${row.title}」相关的${type}资源，${kw}资源通过网盘链接分享，适合需要${type}相关内容的用户。`;
}

function extractCode(link) {
  try {
    const u = new URL(link);
    return u.searchParams.get('pwd') || u.searchParams.get('password') || '';
  } catch (e) {
    return '';
  }
}

function notFound(status) {
  const code = status || 404;
  return new Response(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1.0">' +
    '<meta name="robots" content="noindex,follow"><title>资源不存在 - 实用资源整理站</title>' +
    '<style>body{font-family:"Microsoft YaHei",Arial,sans-serif;background:#f8fafc;color:#334155;padding:60px 20px;text-align:center}' +
    'a{color:#2563eb;text-decoration:none}</style></head><body>' +
    '<h1>资源不存在或已下架</h1><p>该资源可能已被删除、未通过审核，或链接有误。</p>' +
    '<p><a href="/search/">返回资源搜索</a></p></body></html>',
    {
      status: code,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
    }
  );
}

export async function onRequestGet(context) {
  const { env, params } = context;
  const id = parseInt(params.id, 10);

  if (!env.RESOURCES_DB || !Number.isFinite(id)) return notFound(404);

  let row = null;
  try {
    row = await env.RESOURCES_DB.prepare(
      "SELECT * FROM resources WHERE id = ? AND status = 'approved'"
    ).bind(id).first();
  } catch (e) {
    return notFound(500);
  }
  if (!row) return notFound(404);

  let status = { available: false, message: '资源维护中，请稍后再试' };
  try {
    status = await getResourceStatus(env);
  } catch (e) {}

  let related = [];
  try {
    const rel = await env.RESOURCES_DB.prepare(
      "SELECT id, title, type, view_count FROM resources " +
      "WHERE status = 'approved' AND is_active = 1 AND id != ? AND type = ? " +
      "ORDER BY view_count DESC, id DESC LIMIT 6"
    ).bind(id, row.type || '').all();
    related = rel.results || [];
  } catch (e) {}

  if (related.length === 0) {
    try {
      const rel = await env.RESOURCES_DB.prepare(
        "SELECT id, title, type, view_count FROM resources " +
        "WHERE status = 'approved' AND is_active = 1 AND id != ? ORDER BY view_count DESC, id DESC LIMIT 6"
      ).bind(id).all();
      related = rel.results || [];
    } catch (e) {}
  }

  const resourceActive = Number(row.is_active) === 1;
  const available = status.available && resourceActive;
  const summary = buildSummary(row);
  const hasRealSummary = String(row.summary || '').trim().length >= 80;
  const indexable = resourceActive && (Number(row.indexable) === 1 || (row.indexable === undefined && hasRealSummary));
  const type = row.type || '其他';
  const date = String(row.updated_at || row.created_at || '').slice(0, 10);
  const code = extractCode(row.link);
  const tags = String(row.keywords || '').split(/[,，、\s]+/).filter(Boolean).slice(0, 10);
  const canonical = `https://www.weiyingjun.top/r/${id}`;
  const pageTitle = `${row.title} - ${type} - 实用资源整理站`;
  const pageDesc = clip(summary, 150);
  const isQuark = /pan\.quark\.cn/i.test(String(row.link || ''));

  const jsonLd = jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'DigitalDocument',
    name: row.title,
    description: pageDesc,
    url: canonical,
    dateModified: date || undefined,
    keywords: tags.join(','),
    isAccessibleForFree: true
  });

  const tagsHtml = tags.length
    ? tags.map(function (t) { return `<span class="tag">${esc(t)}</span>`; }).join('')
    : `<span class="tag">${esc(type)}</span>`;

  const relatedHtml = related.length
    ? related.map(function (r) {
        return `<a class="rel-item" href="/r/${r.id}">` +
          `<div class="rel-title">${esc(r.title)}</div>` +
          `<div class="rel-meta">${esc(r.type || '其他')}${r.view_count ? ' · ' + r.view_count + ' 次查看' : ''}</div>` +
          `</a>`;
      }).join('')
    : '<div class="empty-rel">暂无相关推荐，去搜索更多资源。</div>';

  const getHtml = available
    ? `<button id="getBtn" class="get-btn" type="button" onclick="handleGet(event)">获取网盘资源</button>` +
      `<p class="get-tip">电脑端会弹出二维码；手机/平板点击后直接打开</p>` +
      `<p class="get-msg" id="getMsg"></p>`
    : resourceActive
      ? `<div class="maintenance-card"><b>资源维护中</b><p>${esc(status.message)}</p></div>` +
        `<p class="get-tip">维护期间暂不提供获取入口，恢复后会第一时间开放。</p>`
      : `<div class="maintenance-card"><b>资源更新中</b><p>该资源链接正在更新，暂不提供获取入口。</p></div>` +
        `<p class="get-tip">链接更新完成后会自动恢复。</p>`;
  const reportHtml = resourceActive
    ? `<button id="reportBtn" class="report-btn" type="button" onclick="reportLink(event)">链接失效？点此反馈</button>` +
      `<p class="report-msg" id="reportMsg"></p>`
    : '';

  const infoRows = [
    ['资源分类', type],
    ['收录时间', date || '未知'],
    ['浏览次数', row.view_count ? row.view_count + ' 次' : '0 次'],
    ['网盘类型', isQuark ? '夸克网盘' : '第三方网盘']
  ];
  if (row.type === '剧本杀') {
    if (row.player_count) infoRows.push(['玩家人数', row.player_count + ' 人本']);
    if (row.genre) infoRows.push(['剧本题材', row.genre]);
  }
  if (code) infoRows.push(['提取码', code]);

  const infoHtml = infoRows.map(function (r) {
    return `<div class="info-row"><span>${esc(r[0])}</span><b>${esc(r[1])}</b></div>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(pageDesc)}">
<meta name="robots" content="${indexable ? 'index,follow' : 'noindex,follow'}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='20' fill='%232563eb'/%3E%3Ctext x='50' y='68' font-size='48' text-anchor='middle' fill='white' font-family='Microsoft YaHei,Arial'%3ES%3C/text%3E%3C/svg%3E">
<meta property="og:type" content="article">
<meta property="og:title" content="${esc(row.title)}">
<meta property="og:description" content="${esc(pageDesc)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:locale" content="zh_CN">
<meta property="og:site_name" content="实用资源整理站">
<script type="application/ld+json">${jsonLd}</script>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Microsoft YaHei",-apple-system,Arial,sans-serif;background:linear-gradient(135deg,#eff6ff 0%,#fafbfe 100%);min-height:100vh;color:#334155;padding-top:56px}
a{text-decoration:none}
.navbar{position:fixed;top:0;left:0;right:0;z-index:1000;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.08);height:56px;display:flex;align-items:center;justify-content:center}
.navbar-inner{width:100%;max-width:900px;display:flex;align-items:center;justify-content:space-between;padding:0 20px}
.navbar-brand{font-size:16px;font-weight:bold;color:#1e90ff}
.navbar-links{display:flex;gap:22px;font-size:14px}
.navbar-links a{color:#334155}
.navbar-links a:hover{color:#2563eb}
.container{max-width:900px;margin:0 auto;padding:28px 16px 60px}
.breadcrumb{font-size:13px;color:#94a3b8;line-height:1.8;margin-bottom:16px;word-break:break-all}
.breadcrumb a{color:#2563eb}
h1{font-size:26px;line-height:1.45;color:#1f2d3d;margin-bottom:12px;word-break:break-word}
.meta{font-size:13px;color:#94a3b8;margin-bottom:12px}
.tags{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:20px}
.tag{font-size:12px;color:#2563eb;background:#eff6ff;padding:4px 10px;border-radius:12px}
.layout{display:grid;grid-template-columns:1fr 300px;grid-template-areas:"main side";gap:20px;align-items:start}
main{grid-area:main;min-width:0}
aside{grid-area:side}
.card{background:#fff;border-radius:12px;padding:20px;margin-bottom:16px;box-shadow:0 2px 8px rgba(31,45,61,.06)}
.card h2{font-size:17px;color:#1f2d3d;margin-bottom:12px}
.summary{font-size:14px;line-height:1.9;color:#475569;white-space:pre-wrap}
.info-row{display:flex;justify-content:space-between;gap:16px;padding:9px 0;border-bottom:1px dashed #eef2f7;font-size:14px}
.info-row:last-child{border-bottom:none}
.info-row span{color:#94a3b8;flex:none}
.info-row b{color:#334155;text-align:right;word-break:break-all}
.get-card{position:sticky;top:72px;background:#fff;border-radius:12px;padding:20px;box-shadow:0 4px 18px rgba(31,45,61,.1);text-align:center}
.get-card h2{font-size:17px;color:#1f2d3d;margin-bottom:6px}
.get-sub{font-size:12px;color:#94a3b8;line-height:1.7;margin-bottom:16px}
.get-btn{display:block;width:100%;padding:13px 16px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;transition:background .2s}
.get-btn:hover{background:#1d4ed8}
.get-tip{font-size:12px;color:#94a3b8;line-height:1.7;margin-top:10px}
.get-msg{font-size:12px;color:#dc2626;line-height:1.6;margin-top:8px;min-height:18px}
.report-btn{margin-top:14px;padding:7px 12px;border:1px solid #e2e8f0;border-radius:7px;background:#fff;color:#64748b;font-size:12px;cursor:pointer;font-family:inherit}
.report-btn:hover{border-color:#fca5a5;color:#dc2626}
.report-btn:disabled{opacity:.6;cursor:default}
.report-msg{font-size:12px;color:#64748b;line-height:1.6;margin-top:6px;min-height:16px}
.maintenance-card{background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:14px;color:#9a3412;font-size:13px;line-height:1.7}
.maintenance-card b{display:block;margin-bottom:4px}
.faq-item{padding:12px 0;border-bottom:1px dashed #eef2f7}
.faq-item:last-child{border-bottom:none;padding-bottom:0}
.faq-q{font-size:14px;font-weight:600;color:#334155;margin-bottom:6px}
.faq-a{font-size:13px;line-height:1.8;color:#64748b}
.rel-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rel-item{display:block;padding:12px;background:#f8fafc;border-radius:8px;border:1px solid #eef2f7;transition:all .2s}
.rel-item:hover{border-color:#bfdbfe;background:#eff6ff}
.rel-title{font-size:13px;color:#1f2d3d;line-height:1.5;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.rel-meta{font-size:11px;color:#94a3b8;margin-top:5px}
.empty-rel{font-size:13px;color:#94a3b8;padding:6px 0}
.disclaimer{font-size:12px;color:#94a3b8;line-height:1.8;text-align:center;margin-top:18px}
.disclaimer a{color:#2563eb}
.qr-mask{position:fixed;inset:0;z-index:2000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(15,23,42,.55)}
.qr-mask.show{display:flex}
.qr-box{position:relative;width:100%;max-width:340px;padding:24px;background:#fff;border-radius:16px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.25)}
.qr-close{position:absolute;top:8px;right:10px;width:32px;height:32px;border:none;background:transparent;color:#94a3b8;font-size:24px;line-height:1;cursor:pointer}
.qr-close:hover{color:#334155}
.qr-title{font-size:16px;font-weight:600;color:#1f2d3d;line-height:1.5;margin:0 24px 16px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
#qrCanvas{display:flex;align-items:center;justify-content:center;min-height:280px;padding:10px}
#qrCanvas canvas,#qrCanvas img{display:block;width:260px;height:260px;background:#fff}
.qr-tip{font-size:14px;color:#1f2d3d;line-height:1.7;margin-top:14px}
.qr-fallback{font-size:13px;color:#64748b;line-height:1.8;padding:20px}
@media (max-width:760px){
  .navbar-links{gap:12px;font-size:12px}
  .container{padding:20px 12px 40px}
  h1{font-size:21px}
  .layout{grid-template-columns:1fr;grid-template-areas:"side" "main"}
  .get-card{position:static;margin-bottom:16px}
  .rel-grid{grid-template-columns:1fr}
  .card{padding:16px}
}
</style>
</head>
<body>
<nav class="navbar">
  <div class="navbar-inner">
    <a href="/" class="navbar-brand">实用资源整理站</a>
    <div class="navbar-links">
      <a href="/">首页</a>
      <a href="/search/">资源搜索</a>
      <a href="/search/submit/">提交资源</a>
      <a href="/blog/">博客</a>
    </div>
  </div>
</nav>

<div class="container">
  <div class="breadcrumb">
    <a href="/">首页</a> / <a href="/search/">资源搜索</a> /
    <a href="/search/?type=${encodeURIComponent(type)}">${esc(type)}</a> /
    <span>${esc(row.title)}</span>
  </div>

  <h1>${esc(row.title)}</h1>
  <div class="meta">${esc(type)}${date ? ' · 更新于 ' + esc(date) : ''}${row.view_count ? ' · ' + row.view_count + ' 次查看' : ''}</div>
  <div class="tags">${tagsHtml}</div>

  <div class="layout">
    <aside>
      <div class="get-card">
        <h2>获取资源</h2>
        <p class="get-sub">${isQuark ? '夸克网盘资源' : '第三方网盘资源'}</p>
        ${getHtml}
        ${reportHtml}
      </div>
    </aside>

    <main>
      <section class="card">
        <h2>资源简介</h2>
        <div class="summary">${esc(summary)}</div>
      </section>

      <section class="card">
        <h2>资源信息</h2>
        ${infoHtml}
      </section>

      <section class="card">
        <h2>常见问题</h2>
        <div class="faq-item">
          <div class="faq-q">这个资源需要付费吗？</div>
          <div class="faq-a">本站只提供资源链接索引，不存储、不上传任何文件。资源本身是否免费，以网盘页面显示为准。</div>
        </div>
        <div class="faq-item">
          <div class="faq-q">链接打不开或提示失效怎么办？</div>
          <div class="faq-a">网盘资源可能被平台下架或临时限制。你可以稍后再试，或通过提交页反馈，我们会尽快更新。</div>
        </div>
        <div class="faq-item">
          <div class="faq-q">手机怎么保存资源？</div>
          <div class="faq-a">手机或平板点击“获取网盘资源”会直接打开链接；电脑端会显示二维码，用手机夸克 App 扫码后点击“保存到网盘”即可。</div>
        </div>
      </section>

      <section class="card">
        <h2>相关推荐</h2>
        <div class="rel-grid">${relatedHtml}</div>
      </section>

      <div class="disclaimer">
        本站为资源链接聚合平台，不参与资源的制作、存储与传播。链接指向第三方平台，与本站无关。<br>
        <a href="/terms.html">用户协议</a> · <a href="/dmca.html">侵权投诉</a> · <a href="/privacy.html">隐私政策</a>
      </div>
    </main>
  </div>
</div>

<div id="qrMask" class="qr-mask" onclick="closeQr(event)">
  <div class="qr-box" onclick="event.stopPropagation()">
    <button class="qr-close" type="button" aria-label="关闭" onclick="closeQr()">×</button>
    <div class="qr-title" id="qrTitle"></div>
    <div id="qrCanvas"></div>
    <p class="qr-tip">打开手机上的夸克 App 扫描二维码，即可查看并保存资源</p>
  </div>
</div>

<script src="/static/qrcode.min.js"></script>
<script>
var RESOURCE_ID = ${Number(row.id)};
var RESOURCE_LINK = ${available ? jsonForScript(row.link || '') : "''"};
var RESOURCE_TITLE = ${jsonForScript(row.title || '')};
var getBusy = false;

function isMobileOrTablet() {
  var ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true;
  return false;
}

function showGetError(text) {
  var el = document.getElementById('getMsg');
  if (el) el.textContent = text || '';
}

function handleGet(e) {
  if (e) e.preventDefault();
  if (getBusy) return false;
  if (!RESOURCE_LINK) {
    showGetError('资源链接为空，请稍后重试');
    return false;
  }

  getBusy = true;
  showGetError('');

  var headers = { 'Content-Type': 'application/json' };
  try {
    var token = localStorage.getItem('user_auth_token');
    if (token) headers['Authorization'] = 'Bearer ' + token;
  } catch (err) {}

  fetch('/api/resources/view', {
    method: 'POST',
    headers: headers,
    body: JSON.stringify({ id: RESOURCE_ID })
  }).then(function(r) {
    if (r.status === 429) {
      return r.json().then(function(data) {
        showGetError((data && data.message) || '今日使用次数已用完，请登录获取更多次数');
        return null;
      });
    }
    return r.json();
  }).then(function(data) {
    getBusy = false;
    if (!data) return;
    if (data.success === false) {
      showGetError(data.message || data.error || '获取失败，请稍后重试');
      return;
    }
    if (isMobileOrTablet()) {
      window.location.href = RESOURCE_LINK;
    } else {
      showQr();
    }
  }).catch(function() {
    getBusy = false;
    showGetError('次数校验失败，请稍后重试');
  });

  return false;
}

function reportLink(e) {
  if (e) e.preventDefault();
  var btn = document.getElementById('reportBtn');
  var msg = document.getElementById('reportMsg');
  if (!btn || btn.disabled) return false;
  btn.disabled = true;
  if (msg) msg.textContent = '正在提交反馈...';
  fetch('/api/resources/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: RESOURCE_ID })
  }).then(function (r) { return r.json(); }).then(function (data) {
    if (msg) msg.textContent = (data && data.message) || (data && data.success ? '感谢反馈' : '反馈失败，请稍后重试');
    btn.textContent = data && data.success ? '已反馈' : '链接失效？点此反馈';
    if (!data || !data.success) btn.disabled = false;
  }).catch(function () {
    if (msg) msg.textContent = '网络异常，请稍后重试';
    btn.disabled = false;
  });
  return false;
}

function showQr() {
  var box = document.getElementById('qrCanvas');
  document.getElementById('qrTitle').textContent = RESOURCE_TITLE;
  box.innerHTML = '';

  if (!RESOURCE_LINK) {
    box.innerHTML = '<div class="qr-fallback">资源链接为空，请稍后重试</div>';
  } else if (typeof QRCode === 'undefined') {
    box.innerHTML = '<div class="qr-fallback">二维码组件加载失败，请刷新页面后重试</div>';
  } else {
    try {
      new QRCode(box, {
        text: RESOURCE_LINK,
        width: 520,
        height: 520,
        correctLevel: QRCode.CorrectLevel.M
      });
      var displaySize = Math.max(180, Math.min(260, window.innerWidth - 96));
      box.style.minHeight = (displaySize + 20) + 'px';
      var nodes = box.querySelectorAll('canvas, img');
      for (var i = 0; i < nodes.length; i++) {
        nodes[i].style.width = displaySize + 'px';
        nodes[i].style.height = displaySize + 'px';
      }
    } catch (err) {
      box.innerHTML = '<div class="qr-fallback">二维码生成失败，请刷新页面后重试</div>';
    }
  }

  document.getElementById('qrMask').classList.add('show');
  document.body.style.overflow = 'hidden';
}

function closeQr(e) {
  if (e && e.target !== e.currentTarget) return;
  document.getElementById('qrMask').classList.remove('show');
  document.body.style.overflow = '';
}

document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape') closeQr();
});
</script>
</body>
</html>`;

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400'
    }
  });
}
