// functions/api/wechat/callback.js
// 公众号开发者模式回调
// GET  - 服务器配置校验（签名校验 + echostr 原样返回）
// POST - 关键词自动回复：查 D1 resources，命中回图文卡片（可点击），未命中引导去搜索站
// 所有请求+回复内容落 D1 表 wechat_logs，查询用 GET /api/wechat/logs

function sha1Hex(str) {
  const buf = new TextEncoder().encode(str);
  return crypto.subtle.digest('SHA-1', buf).then(d =>
    Array.from(new Uint8Array(d)).map(b => b.toString(16).padStart(2, '0')).join('')
  );
}

function checkSignature(env, url) {
  const token = env.WECHAT_TOKEN;
  if (!token) return Promise.resolve(false);
  const signature = url.searchParams.get('signature') || '';
  const timestamp = url.searchParams.get('timestamp') || '';
  const nonce = url.searchParams.get('nonce') || '';
  const arr = [token, timestamp, nonce].sort().join('');
  return sha1Hex(arr).then(h => h === signature);
}

function getXmlTag(xml, tag) {
  let m = xml.match(new RegExp('<' + tag + '><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></' + tag + '>'));
  if (!m) m = xml.match(new RegExp('<' + tag + '>([\\s\\S]*?)</' + tag + '>'));
  return m ? m[1] : '';
}

function cdata(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/\]\]>/g, ']]]]><![CDATA[>')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

async function logEvent(env, kind, f) {
  const reply = (f.reply || '').slice(0, 800);
  try {
    console.log(JSON.stringify({ kind, sigOk: f.sigOk, msgType: f.msgType, from: f.fromUser, note: f.note, reply, body: (f.body || '').slice(0, 300) }));
    if (env.RESOURCES_DB) {
      try {
        await env.RESOURCES_DB.prepare(
          'INSERT INTO wechat_logs (kind, sig_ok, msg_type, from_user, body, note, reply) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(
          kind,
          f.sigOk ? 1 : 0,
          (f.msgType || '').slice(0, 20),
          (f.fromUser || '').slice(0, 64),
          (f.body || '').slice(0, 800),
          (f.note || '').slice(0, 300),
          reply
        ).run();
      } catch (colErr) {
        // 旧表没有 reply 列时退回旧插入，迁移语句见 schema-logs.sql
        await env.RESOURCES_DB.prepare(
          'INSERT INTO wechat_logs (kind, sig_ok, msg_type, from_user, body, note) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(
          kind,
          f.sigOk ? 1 : 0,
          (f.msgType || '').slice(0, 20),
          (f.fromUser || '').slice(0, 64),
          (f.body || '').slice(0, 800),
          (f.note || '').slice(0, 300)
        ).run();
      }
    }
  } catch (e) {
    console.log('logEvent failed: ' + (e && e.message));
  }
}

// 日志异步落库，不阻塞微信 5 秒被动回复
function deferLog(context, env, kind, f) {
  const p = logEvent(env, kind, f);
  if (context && typeof context.waitUntil === 'function') {
    try {
      context.waitUntil(p);
      return;
    } catch (e) {}
  }
  p.catch(function () {});
}

// 微信消息 MsgId 缓存：重试时直接返回上次相同回复，避免重复发送
let msgCacheReady = false;
async function ensureMsgCache(env) {
  if (msgCacheReady || !env.RESOURCES_DB) return;
  await env.RESOURCES_DB.prepare(
    'CREATE TABLE IF NOT EXISTS wechat_msg_cache (' +
    'msg_id TEXT PRIMARY KEY, response TEXT NOT NULL, ' +
    "created_at TEXT DEFAULT (datetime('now')))"
  ).run();
  try {
    await env.RESOURCES_DB.prepare(
      "DELETE FROM wechat_msg_cache WHERE created_at < datetime('now', '-3 days')"
    ).run();
  } catch (e) {}
  msgCacheReady = true;
}

async function getCachedReply(env, msgId) {
  if (!msgId || !env.RESOURCES_DB) return '';
  try {
    await ensureMsgCache(env);
    const row = await env.RESOURCES_DB.prepare(
      'SELECT response FROM wechat_msg_cache WHERE msg_id = ?'
    ).bind(msgId).first();
    return row && row.response ? row.response : '';
  } catch (e) {
    return '';
  }
}

async function saveCachedReply(env, msgId, xml) {
  if (!msgId || !env.RESOURCES_DB || !xml) return;
  try {
    await ensureMsgCache(env);
    await env.RESOURCES_DB.prepare(
      'INSERT INTO wechat_msg_cache (msg_id, response) VALUES (?, ?) ON CONFLICT(msg_id) DO NOTHING'
    ).bind(msgId, xml).run();
  } catch (e) {}
}

function textXml(to, from, content) {
  return '<xml>' +
    '<ToUserName><![CDATA[' + cdata(to) + ']]></ToUserName>' +
    '<FromUserName><![CDATA[' + cdata(from) + ']]></FromUserName>' +
    '<CreateTime>' + Math.floor(Date.now() / 1000) + '</CreateTime>' +
    '<MsgType><![CDATA[text]]></MsgType>' +
    '<Content><![CDATA[' + cdata(content) + ']]></Content>' +
    '</xml>';
}

function newsXml(to, from, items) {
  const articles = items.map(function (item) {
    return '<item>' +
      '<Title><![CDATA[' + cdata(item.title) + ']]></Title>' +
      '<Description><![CDATA[' + cdata(item.description) + ']]></Description>' +
      '<PicUrl><![CDATA[' + cdata(item.picUrl) + ']]></PicUrl>' +
      '<Url><![CDATA[' + cdata(item.url) + ']]></Url>' +
      '</item>';
  }).join('');
  return '<xml>' +
    '<ToUserName><![CDATA[' + cdata(to) + ']]></ToUserName>' +
    '<FromUserName><![CDATA[' + cdata(from) + ']]></FromUserName>' +
    '<CreateTime>' + Math.floor(Date.now() / 1000) + '</CreateTime>' +
    '<MsgType><![CDATA[news]]></MsgType>' +
    '<ArticleCount>' + items.length + '</ArticleCount>' +
    '<Articles>' + articles + '</Articles>' +
    '</xml>';
}

function xmlResponse(xml) {
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}

function replyEmpty() {
  return new Response('', { status: 200 });
}

async function finishReply(context, env, msgId, xml, logFields) {
  await saveCachedReply(env, msgId, xml);
  deferLog(context, env, 'post', logFields);
  return xmlResponse(xml);
}

export async function onRequestGet(context) {
  const { env, request } = context;
  const url = new URL(request.url);
  const ok = await checkSignature(env, url);
  deferLog(context, env, 'get', { sigOk: ok, note: ok ? 'verify ok' : 'bad signature' });
  if (!ok) return new Response('fail', { status: 403 });
  return new Response(url.searchParams.get('echostr') || '', { status: 200 });
}

export async function onRequestPost(context) {
  const { env, request } = context;
  const url = new URL(request.url);
  const ok = await checkSignature(env, url);

  const xml = await request.text();
  const msgType = getXmlTag(xml, 'MsgType');
  const from = getXmlTag(xml, 'FromUserName');
  const ghId = getXmlTag(xml, 'ToUserName');       // 公众号原始ID
  const userId = from;                              // 用户openid
  const msgId = getXmlTag(xml, 'MsgId') || getXmlTag(xml, 'MsgID');

  if (!ok) {
    deferLog(context, env, 'post', { sigOk: 0, msgType, fromUser: from, body: xml, note: 'bad signature' });
    return new Response('fail', { status: 403 });
  }

  // 微信超时重试：同一 MsgId 直接返回上次回复
  const cached = await getCachedReply(env, msgId);
  if (cached) {
    deferLog(context, env, 'post', { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'cached reply', reply: '[缓存重放]' });
    return xmlResponse(cached);
  }

  if (msgType === 'event') {
    const event = getXmlTag(xml, 'Event');
    if (event === 'subscribe') {
      const welcome = '欢迎关注实用资源整理站！\n\n' +
        '回复资源名称（如：考研英语、教资、手抄报）即可获取网盘链接；\n' +
        '全站资源搜索：https://www.weiyingjun.top/search/?ch=wechat-welcome\n' +
        '（链接可复制到浏览器打开）';
      const out = textXml(userId, ghId, welcome);
      return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'reply welcome', reply: welcome });
    }
    deferLog(context, env, 'post', { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'empty event=' + event });
    return replyEmpty();
  }

  if (msgType !== 'text') {
    if (!msgType) {
      deferLog(context, env, 'post', { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'empty non-text' });
      return replyEmpty();
    }
    const tip = '暂时只支持发送文字关键词查询资源，例如：考研英语、教资、教材帮。\n全站搜索：https://www.weiyingjun.top/search/?ch=wechat-nontext';
    const out = textXml(userId, ghId, tip);
    return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'reply non-text tip', reply: tip });
  }

  const content = (getXmlTag(xml, 'Content') || '').trim();

  if (!env.RESOURCES_DB) {
    const busy = '系统繁忙，请稍后再试';
    const out = textXml(userId, ghId, busy);
    return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'no db binding', reply: busy });
  }

  const q = content.replace(/[<>]/g, '').trim().slice(0, 60);
  const terms = q.split(/[\s,，、]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 6);
  if (!q || terms.length === 0) {
    const ask = '请输入要查找的资源名称，例如：考研英语、教资、教材帮。\n全站搜索：https://www.weiyingjun.top/search/?ch=wechat-empty';
    const out = textXml(userId, ghId, ask);
    return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'reply empty q', reply: ask });
  }

  const searchUrl = 'https://www.weiyingjun.top/search/?q=' + encodeURIComponent(q) + '&ch=wechat-kw';

  try {
    // 多关键词按 AND 匹配标题/关键词，相关性排序（与搜索页一致的规则）
    const conditions = ["status = 'approved'", 'is_active = 1'];
    const params = [];
    for (const term of terms) {
      const like = '%' + escapeLike(term) + '%';
      conditions.push("(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')");
      params.push(like, like);
    }
    const whole = escapeLike(q);
    const orderBy =
      "CASE WHEN title = ? THEN 0 WHEN title LIKE ? ESCAPE '\\' THEN 1 " +
      "WHEN title LIKE ? ESCAPE '\\' THEN 2 WHEN keywords LIKE ? ESCAPE '\\' THEN 3 ELSE 4 END, " +
      "view_count DESC, created_at DESC";
    const rs = await env.RESOURCES_DB.prepare(
      'SELECT title, link, type FROM resources WHERE ' + conditions.join(' AND ') +
      ' ORDER BY ' + orderBy + ' LIMIT 8'
    ).bind(...params, q, whole + '%', '%' + whole + '%', '%' + whole + '%').all();
    const list = rs.results || [];

    if (list.length === 0) {
      let suggestions = [];
      try {
        const orClause = terms.map(function () {
          return "(title LIKE ? ESCAPE '\\' OR keywords LIKE ? ESCAPE '\\')";
        }).join(' OR ');
        const sugParams = [];
        for (const term of terms) {
          const like = '%' + escapeLike(term) + '%';
          sugParams.push(like, like);
        }
        const sugRows = await env.RESOURCES_DB.prepare(
          "SELECT title FROM resources WHERE status = 'approved' AND is_active = 1 AND (" + orClause + ") " +
          'ORDER BY view_count DESC, created_at DESC LIMIT 20'
        ).bind(...sugParams).all();
        const seen = new Set();
        for (const r of (sugRows.results || [])) {
          const t = String(r.title || '').trim();
          if (!t || seen.has(t)) continue;
          seen.add(t);
          suggestions.push(t);
          if (suggestions.length >= 3) break;
        }
      } catch (e) {}
      let miss = '没有找到「' + q + '」相关资源。\n去搜索站：' + searchUrl + '\n也可以加QQ求资源群 389630567，进群 @机器人 说资源名，帮你找！';
      if (suggestions.length) miss += '\n\n你可能想找：' + suggestions.join('；');
      const out = textXml(userId, ghId, miss);
      return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'reply text miss', reply: miss });
    }

    // 图文消息最多 8 条：第一条带完整列表入口，其余为相关资源
    const more = list.slice(1).map(function (r) { return r.title; }).join('；');
    const items = list.map(function (r, idx) {
      let desc;
      if (idx === 0) {
        desc = (more ? '更多：' + more + '｜' : '') + '完整列表 ' + searchUrl;
      } else {
        desc = '相关资源：' + (r.type || '资源') + '，点击查看';
      }
      return {
        title: r.title,
        description: String(desc).slice(0, 500),
        picUrl: 'https://www.weiyingjun.top/static/logo.png',
        url: r.link
      };
    });
    const out = newsXml(userId, ghId, items);
    return finishReply(context, env, msgId, out, {
      sigOk: 1, msgType, fromUser: userId, body: xml,
      note: 'reply news=' + items.length + ' hits=' + list.length,
      reply: '[图文卡片 x' + items.length + '] ' + list[0].title + ' -> ' + list[0].link
    });
  } catch (err) {
    const fail = '查询失败，请稍后再试';
    const out = textXml(userId, ghId, fail);
    return finishReply(context, env, msgId, out, { sigOk: 1, msgType, fromUser: userId, body: xml, note: 'query error: ' + (err && err.message), reply: fail });
  }
}
