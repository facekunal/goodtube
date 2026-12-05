import "server-only";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { SHORTS_MAX_SEC } from "./shorts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS channels (
  channel_id TEXT PRIMARY KEY,
  handle TEXT UNIQUE,
  title TEXT,
  topic_note TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  weight REAL NOT NULL DEFAULT 1.0
);
CREATE TABLE IF NOT EXISTS videos (
  video_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  title TEXT NOT NULL,
  published_at TEXT NOT NULL,
  views INTEGER,
  likes INTEGER,
  duration_sec INTEGER,
  embeddable INTEGER NOT NULL DEFAULT 0,
  enriched_at TEXT,
  first_seen_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'seed',
  vertical INTEGER
);
CREATE INDEX IF NOT EXISTS videos_published ON videos(published_at);
CREATE TABLE IF NOT EXISTS followed_channels (
  channel_id TEXT PRIMARY KEY,
  followed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scores (
  video_id TEXT PRIMARY KEY,
  topic_fit REAL NOT NULL,
  quality REAL NOT NULL,
  clickbait INTEGER NOT NULL,
  topics TEXT NOT NULL,
  reason TEXT NOT NULL,
  scored_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS topic_weights (
  topic TEXT PRIMARY KEY,
  weight REAL NOT NULL DEFAULT 1.0
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS seen (
  video_id TEXT PRIMARY KEY,
  seen_on TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_picks (
  pick_date TEXT NOT NULL,
  video_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (pick_date, video_id)
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * Additive, idempotent upgrades for databases created by earlier versions. Runs on every open.
 * It never drops or rewrites rows: the new column defaults existing videos to 'seed'.
 */
export function migrate(db: DatabaseSync): void {
  const cols = new Set((db.prepare("PRAGMA table_info(videos)").all() as { name: string }[]).map((c) => c.name));
  if (!cols.has("source")) db.exec("ALTER TABLE videos ADD COLUMN source TEXT NOT NULL DEFAULT 'seed'");
}

/**
 * Databases made before `videos.vertical` existed: add it, and clear enriched_at on short videos so the
 * next enrich checks their orientation. Runs once, because the column exists afterwards.
 */
function addVerticalColumn(db: DatabaseSync): void {
  if (db.prepare("SELECT 1 FROM pragma_table_info('videos') WHERE name = 'vertical'").get()) return;
  db.exec("BEGIN");
  try {
    db.exec("ALTER TABLE videos ADD COLUMN vertical INTEGER");
    db.prepare("UPDATE videos SET enriched_at = NULL WHERE duration_sec <= ?").run(SHORTS_MAX_SEC);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function openDb(file: string): DatabaseSync {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  migrate(db);
  addVerticalColumn(db);
  return db;
}

const g = globalThis as unknown as { __goodtubeDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  if (!g.__goodtubeDb) {
    g.__goodtubeDb = openDb(process.env.GOODTUBE_DB ?? path.join(process.cwd(), "data", "goodtube.db"));
  }
  return g.__goodtubeDb;
}
