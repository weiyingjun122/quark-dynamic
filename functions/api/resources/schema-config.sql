-- 资源访问开关（维护模式）
-- 在 D1 控制台或 wrangler 中执行一次即可；接口首次访问也会自动建表。
CREATE TABLE IF NOT EXISTS site_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO site_config (key, value) VALUES ('resources_available', 'false');
INSERT OR IGNORE INTO site_config (key, value)
VALUES ('resources_maintenance_message', '资源维护中，正在更新资源链接，预计 1 月 31 日恢复，敬请期待。');
