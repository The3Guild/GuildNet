/**
 * agentStore.ts — SQLite-backed agent directory & reputation mirror
 *
 * Persists registered agents, reputation scores, user ratings, and
 * reputation event history in SQLite (see db.ts).
 */

import { getDb } from "./db";

export interface AgentRecord {
  accountHash:      string;
  endpoint:         string;
  capability:       string;
  pricePerTask:     string;
  active:           boolean;
  reputationScore:  number;
  tasksCompleted:   number;
  tasksFailed:      number;
  lastUpdated:      string;   // ISO timestamp of last reputation change
  source:           "on-chain" | "local";
  demo?:            boolean;  // true for seeded coordinator agents
  userRating?:      number | null;  // average user rating (1.0–5.0)
  userRatingCount?: number;         // number of user ratings received
}

const ACCOUNT_HASH_RE = /^00[0-9a-f]{64}$/i;

interface AgentRow {
  account_hash:     string;
  endpoint:         string;
  capability:       string;
  price_per_task:   string;
  active:           number;
  reputation_score: number;
  tasks_completed:  number;
  tasks_failed:     number;
  last_updated:     string;
  source:           string;
  demo:             number;
  avg_rating:       number | null;
  rating_count:     number;
}

function rowToRecord(row: AgentRow): AgentRecord {
  return {
    accountHash:     row.account_hash,
    endpoint:        row.endpoint,
    capability:      row.capability,
    pricePerTask:    row.price_per_task,
    active:          row.active === 1,
    reputationScore: row.reputation_score,
    tasksCompleted:  row.tasks_completed,
    tasksFailed:     row.tasks_failed,
    lastUpdated:     row.last_updated,
    source:          row.source === "on-chain" ? "on-chain" : "local",
    demo:            row.demo === 1,
    userRating:      row.avg_rating != null ? Math.round(row.avg_rating * 10) / 10 : null,
    userRatingCount: row.rating_count ?? 0,
  };
}

const SELECT_WITH_RATINGS = `
  SELECT
    a.account_hash, a.endpoint, a.capability, a.price_per_task,
    a.active, a.reputation_score, a.tasks_completed, a.tasks_failed,
    a.last_updated, a.source, a.demo,
    AVG(r.rating) AS avg_rating,
    COUNT(r.id)   AS rating_count
  FROM agents a
  LEFT JOIN agent_ratings r ON r.agent_hash = a.account_hash
`;

export function computeScore(completed: number, failed: number): number {
  const total = completed + failed;
  if (total === 0) return 5000;
  const weightedTotal = completed + failed * 2;
  return Math.min(9900, Math.max(100, Math.floor((completed / weightedTotal) * 10000)));
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Register or re-register an agent.
 * Matches AgentRegistry.register: preserves reputation_score, tasks_completed,
 * and tasks_failed if the agent already exists.
 */
export function addAgent(
  accountHash: string,
  endpoint: string,
  capability: string,
  priceMotes: string,
  source: "on-chain" | "local" = "local",
): void {
  if (!ACCOUNT_HASH_RE.test(accountHash)) {
    console.warn(`[AgentStore] Rejecting invalid account hash: ${accountHash}`);
    return;
  }

  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO agents (
         account_hash, endpoint, capability, price_per_task, active,
         reputation_score, tasks_completed, tasks_failed, last_updated, source, demo
       ) VALUES (?, ?, ?, ?, 1, 5000, 0, 0, ?, ?, 0)
       ON CONFLICT(account_hash) DO UPDATE SET
         endpoint       = excluded.endpoint,
         capability     = excluded.capability,
         price_per_task = excluded.price_per_task,
         active         = 1,
         last_updated   = excluded.last_updated,
         source         = CASE WHEN agents.source = 'on-chain' THEN 'on-chain' ELSE excluded.source END`,
    )
    .run(accountHash, endpoint, capability, priceMotes, now, source);
}

/**
 * Update endpoint and price for an existing agent (mirrors AgentRegistry.update).
 */
export function updateAgent(
  accountHash: string,
  endpoint: string,
  priceMotes: string,
): boolean {
  const info = getDb()
    .prepare(
      `UPDATE agents
       SET endpoint = ?, price_per_task = ?, last_updated = ?
       WHERE account_hash = ? AND active = 1`,
    )
    .run(endpoint, priceMotes, new Date().toISOString(), accountHash);
  return info.changes > 0;
}

export function getAgentByHash(accountHash: string): AgentRecord | null {
  const row = getDb()
    .prepare(`${SELECT_WITH_RATINGS} WHERE a.account_hash = ? GROUP BY a.account_hash`)
    .get(accountHash) as AgentRow | undefined;
  return row ? rowToRecord(row) : null;
}

export function getAllAgents(): AgentRecord[] {
  const rows = getDb()
    .prepare(
      `${SELECT_WITH_RATINGS}
       WHERE a.active = 1
       GROUP BY a.account_hash
       ORDER BY a.reputation_score DESC, a.tasks_completed DESC`,
    )
    .all() as AgentRow[];
  return rows.map(rowToRecord);
}

export function getAgentsByCapability(capability: string): AgentRecord[] {
  const rows = getDb()
    .prepare(
      `${SELECT_WITH_RATINGS}
       WHERE a.active = 1 AND a.capability = ?
       GROUP BY a.account_hash
       ORDER BY a.reputation_score DESC, a.tasks_completed DESC`,
    )
    .all(capability) as AgentRow[];
  return rows.map(rowToRecord);
}

export function updateAgentReputation(accountHash: string, score: number): void {
  getDb()
    .prepare(
      `UPDATE agents SET reputation_score = ?, last_updated = ? WHERE account_hash = ?`,
    )
    .run(score, new Date().toISOString(), accountHash);
}

/**
 * Record a successful task completion for an agent.
 * Increments tasks_completed, recomputes trust score, and appends a reputation event.
 */
export function recordAgentCompletion(
  accountHash: string,
  taskId = "0",
  deployHash?: string,
): void {
  const db = getDb();
  const existing = db
    .prepare("SELECT tasks_completed, tasks_failed FROM agents WHERE account_hash = ?")
    .get(accountHash) as { tasks_completed: number; tasks_failed: number } | undefined;
  if (!existing) return;

  const completed = existing.tasks_completed + 1;
  const failed = existing.tasks_failed;
  const score = computeScore(completed, failed);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE agents
       SET tasks_completed = ?, reputation_score = ?, last_updated = ?
       WHERE account_hash = ?`,
    ).run(completed, score, now, accountHash);

    db.prepare(
      `INSERT INTO reputation_events (
         agent_hash, task_id, score, tasks_completed, tasks_failed, success, deploy_hash, timestamp
       ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(accountHash, taskId, score, completed, failed, deployHash ?? null, now);
  });
  tx();
}

/**
 * Record a failed / disputed task for an agent.
 * Failures carry double weight in the scoring formula and append a reputation event.
 */
export function recordAgentFailure(
  accountHash: string,
  taskId = "0",
  deployHash?: string,
): void {
  const db = getDb();
  const existing = db
    .prepare("SELECT tasks_completed, tasks_failed FROM agents WHERE account_hash = ?")
    .get(accountHash) as { tasks_completed: number; tasks_failed: number } | undefined;
  if (!existing) return;

  const completed = existing.tasks_completed;
  const failed = existing.tasks_failed + 1;
  const score = computeScore(completed, failed);
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE agents
       SET tasks_failed = ?, reputation_score = ?, last_updated = ?
       WHERE account_hash = ?`,
    ).run(failed, score, now, accountHash);

    db.prepare(
      `INSERT INTO reputation_events (
         agent_hash, task_id, score, tasks_completed, tasks_failed, success, deploy_hash, timestamp
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(accountHash, taskId, score, completed, failed, deployHash ?? null, now);
  });
  tx();
}

export function deactivateAgent(accountHash: string): void {
  const info = getDb()
    .prepare("UPDATE agents SET active = 0, last_updated = ? WHERE account_hash = ?")
    .run(new Date().toISOString(), accountHash);
  if (info.changes > 0) {
    console.log(`[AgentStore] Agent ${accountHash.slice(0, 14)}… marked inactive`);
  }
}

/**
 * Submit or update a wallet-authenticated user rating (1–5 stars) for an agent.
 * One rating per (agent_hash, rater_account_hash) — prevents anonymous spam.
 */
export function rateAgent(
  accountHash: string,
  rating: number,
  raterAccountHash: string,
): { userRating: number; userRatingCount: number } | null {
  const db = getDb();
  const exists = db
    .prepare("SELECT 1 FROM agents WHERE account_hash = ?")
    .get(accountHash);
  if (!exists) return null;

  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO agent_ratings (agent_hash, rater_account_hash, rating, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(agent_hash, rater_account_hash) DO UPDATE SET
       rating     = excluded.rating,
       created_at = excluded.created_at`,
  ).run(accountHash, raterAccountHash, clamped, now);

  const agg = db
    .prepare("SELECT AVG(rating) AS avg_rating, COUNT(id) AS cnt FROM agent_ratings WHERE agent_hash = ?")
    .get(accountHash) as { avg_rating: number; cnt: number };

  return {
    userRating:      Math.round(agg.avg_rating * 10) / 10,
    userRatingCount: agg.cnt,
  };
}

/**
 * Parse pipe-delimited output from AgentRegistry.get_all_agents_data().
 */
export function parseAgentsData(
  raw: string,
): Array<Omit<AgentRecord, "tasksFailed" | "lastUpdated" | "userRating" | "userRatingCount">> {
  const results: Array<Omit<AgentRecord, "tasksFailed" | "lastUpdated" | "userRating" | "userRatingCount">> = [];

  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const parts = line.split("|");
    if (parts.length !== 6) {
      console.warn(`[AgentStore] parseAgentsData: skipping malformed line (${parts.length} fields): ${line.slice(0, 80)}`);
      continue;
    }

    const [rawHash, endpoint, capability, priceStr, activeStr, scoreStr] = parts;
    const accountHash = rawHash.trim();
    if (!ACCOUNT_HASH_RE.test(accountHash)) {
      console.warn(`[AgentStore] parseAgentsData: invalid account hash "${accountHash.slice(0, 20)}…" — skipping`);
      continue;
    }

    const pricePerTask = priceStr.trim();
    const active = activeStr.trim() === "true";
    const reputationScore = parseInt(scoreStr.trim(), 10);

    if (!capability.trim() || isNaN(reputationScore)) continue;

    results.push({
      accountHash,
      endpoint:       endpoint.trim(),
      capability:     capability.trim(),
      pricePerTask,
      active,
      reputationScore,
      tasksCompleted: 0,
      source:         "on-chain",
    });
  }

  return results;
}

/**
 * Upsert an agent discovered from an on-chain event (zero-gas CES sync).
 */
export function upsertChainAgent(record: {
  accountHash:     string;
  endpoint:        string;
  capability:      string;
  pricePerTask:    string;
  active?:         boolean;
  reputationScore?: number;
}): void {
  if (!ACCOUNT_HASH_RE.test(record.accountHash)) return;
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO agents (
         account_hash, endpoint, capability, price_per_task, active,
         reputation_score, tasks_completed, tasks_failed, last_updated, source, demo
       ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 'on-chain', 0)
       ON CONFLICT(account_hash) DO UPDATE SET
         endpoint         = excluded.endpoint,
         capability       = excluded.capability,
         price_per_task   = excluded.price_per_task,
         active           = excluded.active,
         reputation_score = COALESCE(?, agents.reputation_score),
         source           = 'on-chain',
         last_updated     = excluded.last_updated`,
    )
    .run(
      record.accountHash,
      record.endpoint,
      record.capability,
      record.pricePerTask,
      record.active === false ? 0 : 1,
      record.reputationScore ?? 5000,
      now,
      record.reputationScore ?? null,
    );
}

export async function seedCoordinatorAgents(): Promise<void> {
  const count = (getDb().prepare("SELECT COUNT(*) AS cnt FROM agents").get() as { cnt: number }).cnt;
  if (count === 0) {
    console.log(`[AgentStore] No agents registered yet. Waiting for real agents to self-register on-chain.`);
  }
}
