// functions/api/resources/_dedupe.js
// 重复资源检测：按链接 / 标题归一化分组
const ZW = /[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g;
const SUFFIX_PAREN = /\([^)]*(?:\d+\s*[-~至]\s*\d+\s*人|\d+\s*人|开放|封闭|半开放|完整版|无水印|高清|珍藏版|新版|修订版|电子书|全\d+册|套装|全集|更新版)[^)]*\)/g;
const PLAYER = /\d+\s*[-~至]\s*\d+\s*人\s*(?:开放|封闭|半开放)?\s*本?|\d+\s*人\s*(?:开放|封闭|半开放)?\s*本?/g;
const NOISE = /(?:完整版|无水印|高清|珍藏版|修订版|新版|电子书|套装|全集|全\d+册|全\d+集|共\d+册|更新版|整理版)/g;
const PUNCT = /[^\p{L}\p{N}]+/gu;

export function normalizeTitle(input) {
  let s = String(input || '');
  try { s = s.normalize('NFKC'); } catch (e) {}
  s = s.replace(ZW, '');
  s = s.replace(/（/g, '(').replace(/）/g, ')');
  s = s.replace(SUFFIX_PAREN, '');
  s = s.replace(PLAYER, '');
  s = s.replace(PUNCT, '');
  s = s.replace(NOISE, '');
  return s.toLowerCase();
}

export function findDuplicateGroups(rows) {
  const list = (rows || []).map(function (r) {
    return {
      id: r.id,
      title: r.title,
      type: r.type,
      link: r.link,
      view_count: r.view_count || 0,
      created_at: r.created_at || ''
    };
  });
  const used = new Set();
  const groups = [];

  function addGroup(reason, key, items) {
    items.sort(function (a, b) {
      return (b.view_count - a.view_count) || (a.id - b.id);
    });
    items.forEach(function (r) { used.add(r.id); });
    groups.push({ reason: reason, key: key, items: items });
  }

  const byLink = new Map();
  list.forEach(function (r) {
    const k = String(r.link || '').trim();
    if (!k) return;
    if (!byLink.has(k)) byLink.set(k, []);
    byLink.get(k).push(r);
  });
  byLink.forEach(function (items) {
    if (items.length > 1) addGroup('link', '', items);
  });

  const byNorm = new Map();
  list.forEach(function (r) {
    if (used.has(r.id)) return;
    const k = normalizeTitle(r.title);
    if (!k || k.length < 2) return;
    if (!byNorm.has(k)) byNorm.set(k, []);
    byNorm.get(k).push(r);
  });
  byNorm.forEach(function (items, key) {
    if (items.length > 1) addGroup('title', key, items);
  });

  groups.sort(function (a, b) { return b.items.length - a.items.length || a.items[0].id - b.items[0].id; });
  return groups;
}
