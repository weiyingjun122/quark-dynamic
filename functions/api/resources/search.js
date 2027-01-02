// functions/api/resources/search.js
// GET /api/resources/search?q=关键词&type=类型&player_count=人数&genre=类型&keywords=子标签&page=1&limit=20
import { getTaxonomy, childrenMapOf } from './_types.js';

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

    if (q) {
      // 空格/逗号分隔多个关键词，按 AND 匹配标题或关键词，最多 8 个词
      const terms = q.split(/[\s,，、]+/).map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 8);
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

    return Response.json({
      success: true,
      results: results.results || [],
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    });

  } catch (err) {
    return Response.json({ success: false, error: '搜索失败', results: [] }, { status: 500 });
  }
}
