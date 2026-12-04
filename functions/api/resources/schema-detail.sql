-- 资源详情页增强字段（执行一次）
-- summary: 原创简介，SEO 用
-- indexable: 是否允许搜索引擎收录（1=收录，0=noindex）
-- slug: 可选的自定义 URL 标识，当前详情页仍使用 /r/{id}
ALTER TABLE resources ADD COLUMN summary TEXT DEFAULT '';
ALTER TABLE resources ADD COLUMN indexable INTEGER DEFAULT 0;
ALTER TABLE resources ADD COLUMN slug TEXT DEFAULT '';
