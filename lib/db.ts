import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

let _db: Database.Database | null = null

function getDb(): Database.Database {
  if (_db) return _db
  const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
  fs.mkdirSync(DATA_DIR, { recursive: true })
  _db = new Database(path.join(DATA_DIR, 'copilot.db'))
  _db.pragma('journal_mode = WAL')
  _db.pragma('foreign_keys = ON')
  _db.exec(`
    CREATE TABLE IF NOT EXISTS ssh_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clusters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ip TEXT NOT NULL,
      ssh_user TEXT NOT NULL DEFAULT 'ubuntu',
      ssh_key_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  try { _db.exec(`ALTER TABLE clusters ADD COLUMN node_ips TEXT DEFAULT '[]'`) } catch { /* already exists */ }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS node_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id TEXT NOT NULL,
      node_name TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      memory_pct INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_node_metrics_cluster_ts
      ON node_metrics(cluster_id, timestamp);
  `)
  try { _db.exec(`ALTER TABLE node_metrics ADD COLUMN cpu_pct INTEGER`) } catch { /* already exists */ }
  try { _db.exec(`ALTER TABLE node_metrics ADD COLUMN disk_pct INTEGER`) } catch { /* already exists */ }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS notification_config (
      config_key TEXT PRIMARY KEY,
      config_value TEXT NOT NULL
    );
  `)
  _db.exec(`
    CREATE TABLE IF NOT EXISTS alert_incidents (
      id TEXT PRIMARY KEY,
      cluster_id TEXT NOT NULL,
      type TEXT NOT NULL,
      entity TEXT NOT NULL,
      fired_at INTEGER NOT NULL,
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_alert_incidents_cluster
      ON alert_incidents(cluster_id, resolved_at);
  `)
  return _db
}

const db = new Proxy({} as Database.Database, {
  get(_, prop) {
    return Reflect.get(getDb(), prop as string)
  },
})

export default db
