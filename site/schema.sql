-- Patchline D1 schema. Apply once: wrangler d1 execute patchline --remote --file schema.sql
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('pending','active','unsubscribed')),
  token TEXT NOT NULL UNIQUE,
  stack_json TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT,
  confirmed_at TEXT,
  confirm_code TEXT,     -- added Nov 29, 2026 (the Worker adds these columns itself if missing)
  confirm_expires TEXT
);
CREATE INDEX IF NOT EXISTS idx_sub_status ON subscribers(status);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS publishes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sha TEXT NOT NULL,
  run_id TEXT,
  date TEXT NOT NULL,
  sig TEXT NOT NULL UNIQUE,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS sends (
  date TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  recipients INTEGER DEFAULT 0,
  sent_at TEXT
);
CREATE TABLE IF NOT EXISTS email_days (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS attempts (
  ip_hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts ON attempts(ip_hash, kind, created_at);
-- Sponsors (2026-11-29). The Worker also creates these itself on first use (ensureSponsorSchema).
CREATE TABLE IF NOT EXISTS sponsor_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL UNIQUE, payment_intent TEXT, livemode INTEGER,
  buyer_email TEXT, buyer_name TEXT, amount INTEGER, currency TEXT,
  sponsor_name TEXT, sponsor_url TEXT, sponsor_line TEXT,
  status TEXT NOT NULL CHECK (status IN ('paid','approved','declined','refunded')),
  start TEXT, end TEXT, review_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sponsor_status ON sponsor_orders(status, start);
CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
