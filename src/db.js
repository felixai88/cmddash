import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config, mediaDir } from './config.js';

fs.mkdirSync(mediaDir, { recursive: true });
const sqlite = new DatabaseSync(path.join(config.dataDir, 'mycmd.db'));
sqlite.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  pass TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','approver','member')), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, brief TEXT NOT NULL, strategy TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns ON DELETE CASCADE,
  format TEXT NOT NULL, platforms TEXT NOT NULL, scheduled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('producing','review','approved','publishing','published','partial','failed','rejected')),
  plan TEXT NOT NULL, design TEXT, copy TEXT, media TEXT NOT NULL DEFAULT '[]', approval TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns ON DELETE CASCADE,
  post_id INTEGER REFERENCES posts ON DELETE CASCADE, agent TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','review','approved','failed')),
  version INTEGER NOT NULL DEFAULT 1, note TEXT, error TEXT,
  approved_by TEXT, approved_at INTEGER, approved_hash TEXT, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS media_files (
  file TEXT PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE, sha256 TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS publications (
  id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES posts ON DELETE CASCADE, platform TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('publishing','published','failed','unknown')),
  simulated INTEGER NOT NULL, approval_hash TEXT NOT NULL, publish_id TEXT, remote_id TEXT, url TEXT, error TEXT,
  started_at INTEGER NOT NULL, published_at INTEGER, UNIQUE (post_id, platform));
CREATE TABLE IF NOT EXISTS metrics (
  publication_id INTEGER NOT NULL REFERENCES publications ON DELETE CASCADE, at INTEGER NOT NULL,
  views INTEGER NOT NULL, reach INTEGER, likes INTEGER NOT NULL, comments INTEGER NOT NULL,
  shares INTEGER NOT NULL, saves INTEGER, PRIMARY KEY (publication_id, at));
CREATE TABLE IF NOT EXISTS insights (id INTEGER PRIMARY KEY, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  platform TEXT PRIMARY KEY, account_id TEXT NOT NULL, username TEXT NOT NULL, access TEXT NOT NULL,
  refresh TEXT, expires_at INTEGER NOT NULL, connected_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, message TEXT NOT NULL, post_id INTEGER);
CREATE INDEX IF NOT EXISTS tasks_queue ON tasks (status, id);
CREATE INDEX IF NOT EXISTS tasks_post ON tasks (post_id);
CREATE INDEX IF NOT EXISTS posts_due ON posts (status, scheduled_at);
`);

const cache = new Map();
const stmt = (sql) => {
  if (!cache.has(sql)) cache.set(sql, sqlite.prepare(sql));
  return cache.get(sql);
};

export const db = {
  get: (sql, ...args) => stmt(sql).get(...args),
  all: (sql, ...args) => stmt(sql).all(...args),
  run: (sql, ...args) => stmt(sql).run(...args),
  tx(fn) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  },
};

const POST_JSON = ['platforms', 'plan', 'design', 'copy', 'media', 'approval'];
export function readPost(row) {
  if (!row) return null;
  const out = { ...row };
  for (const k of POST_JSON) out[k] = row[k] ? JSON.parse(row[k]) : null;
  return out;
}
export const getPost = (id) => readPost(db.get('SELECT * FROM posts WHERE id = ?', id));
export const postTasks = (id) => db.all('SELECT * FROM tasks WHERE post_id = ? ORDER BY id', id);

export function getSetting(key, fallback) {
  const row = db.get('SELECT value FROM settings WHERE key = ?', key);
  return row ? JSON.parse(row.value) : fallback;
}
export function setSetting(key, value) {
  db.run('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));
}

const DEFAULT_BRAND = {
  name: 'Brand Anda', about: '', tone: 'Hangat, jelas, dan percaya diri', audience: '',
  avoid: '', hashtags: '', colors: ['#283548', '#3B6FD4', '#F2B84B'],
};
export const getBrand = () => ({ ...DEFAULT_BRAND, ...getSetting('brand', {}) });
