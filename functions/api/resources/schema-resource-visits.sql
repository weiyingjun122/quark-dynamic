-- 同一用户/IP 10 分钟内重复访问同一资源不重复扣次数
CREATE TABLE IF NOT EXISTS resource_visits (
  identifier TEXT NOT NULL,
  resource_id INTEGER NOT NULL,
  last_viewed_at TEXT NOT NULL,
  PRIMARY KEY (identifier, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_resource_visits_viewed ON resource_visits(last_viewed_at);
