// functions/api/resources/_notify.js
// 企业微信群机器人提醒
import { getWecomWebhook } from './_config.js';

function clip(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export async function sendWecomMarkdown(env, content) {
  const webhook = await getWecomWebhook(env);
  if (!/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=/i.test(webhook)) {
    return { ok: false, skipped: true, error: '未配置企业微信机器人 Webhook' };
  }
  const text = clip(String(content || ''), 3800);
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'markdown', markdown: { content: text } })
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (data && data.errcode === 0) return { ok: true };
    return {
      ok: false,
      error: (data && data.errmsg) || ('HTTP ' + res.status)
    };
  } catch (e) {
    return { ok: false, error: '发送失败：' + (e && e.message ? e.message : '网络异常') };
  }
}

export async function notifyNewlyDead(env, items) {
  if (!items || items.length === 0) return { ok: true, skipped: true };
  const adminUrl = 'https://www.weiyingjun.top/search/admin/';
  const lines = [
    '## ⚠️ 资源失效提醒',
    '本次检测确认失效并已自动下架 **' + items.length + '** 条：'
  ];
  items.slice(0, 15).forEach(function (it) {
    lines.push('> #' + it.id + ' ' + clip(it.title, 45) + (it.reason ? '（' + clip(it.reason, 20) + '）' : ''));
  });
  if (items.length > 15) lines.push('> 其余 ' + (items.length - 15) + ' 条请在后台查看');
  lines.push('');
  lines.push('请及时替换新链接：[进入管理后台](' + adminUrl + ')');
  lines.push('检测时间：' + new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19));
  return sendWecomMarkdown(env, lines.join('\n'));
}
