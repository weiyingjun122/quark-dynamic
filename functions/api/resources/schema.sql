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
  link_status TEXT NOT NULL DEFAULT 'ok',
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  dead_at TEXT NOT NULL DEFAULT '',
  link_report_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_resources_status ON resources(status);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(type);
CREATE INDEX IF NOT EXISTS idx_resources_created_at ON resources(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_view_count ON resources(view_count DESC);
CREATE INDEX IF NOT EXISTS idx_resources_active_search ON resources(status, is_active, type, view_count DESC);
CREATE INDEX IF NOT EXISTS idx_resources_active_view ON resources(status, is_active, view_count DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_player_genre ON resources(status, is_active, player_count, genre);

-- 同一用户/IP 10 分钟内重复访问同一资源不重复扣次数
CREATE TABLE IF NOT EXISTS resource_visits (
  identifier TEXT NOT NULL,
  resource_id INTEGER NOT NULL,
  last_viewed_at TEXT NOT NULL,
  PRIMARY KEY (identifier, resource_id)
);
CREATE INDEX IF NOT EXISTS idx_resource_visits_viewed ON resource_visits(last_viewed_at);

-- 每日次数原子计数表
CREATE TABLE IF NOT EXISTS quota_daily (
  identifier TEXT NOT NULL,
  date TEXT NOT NULL,
  search_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (identifier, date)
);

-- 用户失效反馈
CREATE TABLE IF NOT EXISTS resource_reports (
  resource_id INTEGER NOT NULL,
  reporter_key TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (resource_id, reporter_key)
);
CREATE INDEX IF NOT EXISTS idx_resource_reports_resource ON resource_reports(resource_id);

-- 热门搜索词统计
CREATE TABLE IF NOT EXISTS search_hot (
  keyword TEXT PRIMARY KEY,
  search_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- 公众号消息回复缓存（微信重试时避免重复回复）
CREATE TABLE IF NOT EXISTS wechat_msg_cache (
  msg_id TEXT PRIMARY KEY,
  response TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
