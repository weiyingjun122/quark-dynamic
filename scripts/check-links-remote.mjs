// 定时巡检线上资源链接（由 GitHub Actions 调用）
const BASE = (process.env.SITE_BASE || 'https://www.weiyingjun.top').replace(/\/$/, '');
const TOKEN = process.env.ADMIN_TOKEN;
if (!TOKEN) {
  console.error('缺少 ADMIN_TOKEN 环境变量');
  process.exit(1);
}

async function postCheck(cursor, limit) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(function () { controller.abort(); }, 45000);
      let res;
      try {
        res = await fetch(BASE + '/api/resources/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + TOKEN
          },
          body: JSON.stringify({ action: 'check_links', cursor, limit }),
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }
      let data = null;
      try { data = await res.json(); } catch (e) {}
      if (!res.ok || !data || !data.success) {
        throw new Error('HTTP ' + res.status + ' ' + ((data && data.error) || ''));
      }
      return data;
    } catch (e) {
      lastErr = e;
      console.log(`batch retry ${attempt}/4 failed: ${e && e.message ? e.message : e}`);
      if (attempt < 4) await new Promise(function (r) { setTimeout(r, 2000 * attempt); });
    }
  }
  throw lastErr;
}

async function main() {
  let cursor = 0;
  let total = 0;
  let newDead = 0;
  let errors = 0;
  let hasMore = true;
  let rounds = 0;

  while (hasMore && rounds < 500) {
    rounds++;
    const data = await postCheck(cursor, 30);
    total += data.checked || 0;
    newDead += (data.newlyDead || []).length;
    errors += data.errors || 0;
    cursor = data.lastId || cursor;
    hasMore = !!data.hasMore;
    console.log(`batch ${rounds}: checked=${total}, newlyDead=${newDead}, errors=${errors}, cursor=${cursor}, hasMore=${hasMore}`);
  }
  console.log(`done: checked=${total}, newlyDead=${newDead}, errors=${errors}`);
}

main().catch(function (e) {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
