/**
 * reputation.ts — Trust Ledger (SQLite-backed + synced from on-chain CES events)
 */

import { getDb } from "./db";
import { getAgentByHash, type AgentRecord } from "./agentStore";

// ── Types ────────────────────────────────────────────────────────────────────

export interface ReputationData {
  tasksCompleted:  number;
  tasksFailed:     number;
  score:           number;
  lastUpdated:     string; // ISO timestamp
  userRating:      number | null;
  userRatingCount: number;
}

export interface ReputationEvent {
  agent:           string;
  taskId:          string;
  score:           number;
  tasksCompleted?: number;
  tasksFailed?:    number;
  success:         boolean;
  deployHash?:     string;
  timestamp:       string;
}

// ── Queries ──────────────────────────────────────────────────────────────────

/**
 * Get reputation data (including user ratings) for an agent.
 */
export async function getReputation(
  agentHash: string,
  agentRecord?: AgentRecord | null,
): Promise<ReputationData | null> {
  const rec = agentRecord ?? getAgentByHash(agentHash);
  if (!rec) return null;

  return {
    tasksCompleted:  rec.tasksCompleted,
    tasksFailed:     rec.tasksFailed,
    score:           rec.reputationScore,
    lastUpdated:     rec.lastUpdated ?? new Date(0).toISOString(),
    userRating:      rec.userRating ?? null,
    userRatingCount: rec.userRatingCount ?? 0,
  };
}

/**
 * Get persisted reputation event history for an agent (newest first).
 */
export async function getReputationEvents(
  agentHash: string,
  limit = 50,
): Promise<ReputationEvent[]> {
  const rows = getDb()
    .prepare(
      `SELECT agent_hash, task_id, score, tasks_completed, tasks_failed, success, deploy_hash, timestamp
       FROM reputation_events
       WHERE agent_hash = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(agentHash, limit) as Array<{
      agent_hash:      string;
      task_id:         string;
      score:           number;
      tasks_completed: number;
      tasks_failed:    number;
      success:         number;
      deploy_hash:     string | null;
      timestamp:       string;
    }>;

  return rows.map(r => ({
    agent:          r.agent_hash,
    taskId:         r.task_id,
    score:          r.score,
    tasksCompleted: r.tasks_completed,
    tasksFailed:    r.tasks_failed,
    success:        r.success === 1,
    deployHash:     r.deploy_hash ?? undefined,
    timestamp:      r.timestamp,
  }));
}

/**
 * Record a reputation event decoded from on-chain CES events or local execution.
 */
export function recordReputationEvent(ev: ReputationEvent): void {
  getDb()
    .prepare(
      `INSERT INTO reputation_events (
         agent_hash, task_id, score, tasks_completed, tasks_failed, success, deploy_hash, timestamp
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ev.agent,
      ev.taskId,
      ev.score,
      ev.tasksCompleted ?? 0,
      ev.tasksFailed ?? 0,
      ev.success ? 1 : 0,
      ev.deployHash ?? null,
      ev.timestamp,
    );
}
