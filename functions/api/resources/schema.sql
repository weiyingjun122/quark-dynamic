-- 资源表
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  link TEXT NOT NULL,
  type TEXT DEFAULT '其他',
  keywords TEXT DEFAULT '',
  source TEXT DEFAULT 'user',
  status TEXT DEFAULT 'pending',
  submitted_by TEXT DEFAULT '',
  email TEXT DEFAULT '',
  view_count INTEGER DEFAULT 0,
  player_count INTEGER,
  genre TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  link_updated_at TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_resources_status ON resources(status);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(type);
CREATE INDEX IF NOT EXISTS idx_resources_created_at ON resources(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_view_count ON resources(view_count DESC);

-- 同一用户/IP 10 分钟内重复访问同一资源不重复扣次数
CREATE TABLE IF NOT EXISTS resource_visits (
  identifier TEXT NOT NULL,
  resource_id INTEGER NOT NULL,
  last_viewed_at TEXT NOT NULL,
  PRIMARY KEY (identifier, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_resource_visits_viewed ON resource_visits(last_viewed_at);
