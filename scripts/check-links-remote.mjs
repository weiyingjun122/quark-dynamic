// 定时巡检线上资源链接（由 GitHub Actions 调用）
const BASE = (process.env.SITE_BASE || 'https://www.weiyingjun.top').replace(/\/$/, '');
const TOKEN = process.env.ADMIN_TOKEN || 'wyj122731';

async function main() {
  let cursor = 0;
  let total = 0;
  let newDead = 0;
  let errors = 0;
  let hasMore = true;
  let rounds = 0;

  while (hasMore && rounds < 500) {
    rounds++;
    const res = await fetch(BASE + '/api/resources/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + TOKEN
      },
      body: JSON.stringify({ action: 'check_links', cursor, limit: 30 })
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok || !data || !data.success) {
      throw new Error('check_links failed: HTTP ' + res.status + ' ' + ((data && data.error) || ''));
    }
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
