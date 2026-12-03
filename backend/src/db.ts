/**
 * db.ts — SQLite persistence layer (better-sqlite3)
 *
 * Stores agents, reputation events, user ratings, tasks, settlements,
 * and on-chain event sync cursors.
 *
 * Uses DB_PATH env var (default: backend/data/guildnet.db).
 * Pass DB_PATH=:memory: in tests for full isolation.
 */

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { config } from "./config";

let _db: Database.Database | null = null;
let _dbPath: string | null = null;

function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agents (
      account_hash     TEXT PRIMARY KEY,
      endpoint         TEXT NOT NULL,
      capability       TEXT NOT NULL,
      price_per_task   TEXT NOT NULL,
      active           INTEGER NOT NULL DEFAULT 1,
      reputation_score INTEGER NOT NULL DEFAULT 5000,
      tasks_completed  INTEGER NOT NULL DEFAULT 0,
      tasks_failed     INTEGER NOT NULL DEFAULT 0,
      last_updated     TEXT NOT NULL,
      source           TEXT NOT NULL DEFAULT 'local',
      demo             INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_agents_cap_active
      ON agents(capability, active, reputation_score DESC);

    CREATE TABLE IF NOT EXISTS reputation_events (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_hash      TEXT NOT NULL,
      task_id         TEXT NOT NULL,
      score           INTEGER NOT NULL,
      tasks_completed INTEGER NOT NULL DEFAULT 0,
      tasks_failed    INTEGER NOT NULL DEFAULT 0,
      success         INTEGER NOT NULL,
      deploy_hash     TEXT,
      timestamp       TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rep_events_agent
      ON reputation_events(agent_hash, id DESC);

    CREATE TABLE IF NOT EXISTS agent_ratings (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_hash         TEXT NOT NULL,
      rater_account_hash TEXT NOT NULL,
      rating             INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      created_at         TEXT NOT NULL,
      UNIQUE(agent_hash, rater_account_hash)
    );

    CREATE INDEX IF NOT EXISTS idx_ratings_agent
      ON agent_ratings(agent_hash);

    CREATE TABLE IF NOT EXISTS tasks (
      task_id             TEXT PRIMARY KEY,
      requester           TEXT,
      description         TEXT NOT NULL,
      capabilities_json   TEXT NOT NULL,
      agents_hired_json   TEXT NOT NULL,
      tx_hashes_json      TEXT NOT NULL,
      explorer_links_json TEXT NOT NULL,
      on_chain            INTEGER NOT NULL DEFAULT 0,
      outputs_json        TEXT NOT NULL,
      status              TEXT NOT NULL DEFAULT 'completed',
      created_at          INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_created
      ON tasks(created_at DESC);

    CREATE TABLE IF NOT EXISTS settlements (
      hash       TEXT PRIMARY KEY,
      from_hash  TEXT NOT NULL,
      to_hash    TEXT NOT NULL,
      amount     TEXT NOT NULL,
      capability TEXT NOT NULL,
      task_id    TEXT NOT NULL,
      rail       TEXT NOT NULL DEFAULT 'x402',
      timestamp  TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_settlements_to
      ON settlements(to_hash);

    CREATE TABLE IF NOT EXISTS sync_cursors (
      contract_hash    TEXT PRIMARY KEY,
      last_event_index INTEGER NOT NULL DEFAULT 0,
      updated_at       TEXT NOT NULL
    );
  `);
}

export function getDb(): Database.Database {
  const desiredPath = config.dbPath;
  if (_db && _dbPath === desiredPath) {
    return _db;
  }

  if (_db) {
    try { _db.close(); } catch { /* ignore */ }
    _db = null;
  }

  if (desiredPath !== ":memory:") {
    const dir = path.dirname(desiredPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(desiredPath);
  if (desiredPath !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  db.pragma("foreign_keys = ON");
  initSchema(db);

  _db = db;
  _dbPath = desiredPath;
  return _db;
}

export function closeDb(): void {
  if (_db) {
    try { _db.close(); } catch { /* ignore */ }
    _db = null;
    _dbPath = null;
  }
}

export function getSyncCursor(contractHash: string): number {
  const row = getDb()
    .prepare("SELECT last_event_index FROM sync_cursors WHERE contract_hash = ?")
    .get(contractHash) as { last_event_index: number } | undefined;
  return row?.last_event_index ?? 0;
}

export function setSyncCursor(contractHash: string, lastEventIndex: number): void {
  getDb()
    .prepare(
      `INSERT INTO sync_cursors (contract_hash, last_event_index, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(contract_hash) DO UPDATE SET
         last_event_index = excluded.last_event_index,
         updated_at       = excluded.updated_at`,
    )
    .run(contractHash, lastEventIndex, new Date().toISOString());
}
