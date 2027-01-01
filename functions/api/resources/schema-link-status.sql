-- 资源链接是否生效：1=生效，0=失效/待更新
-- 新记录默认生效；存量记录执行一次 UPDATE 置为失效，再由批量更新脚本置为生效
ALTER TABLE resources ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE resources ADD COLUMN link_updated_at TEXT DEFAULT '';
UPDATE resources SET is_active = 0;
