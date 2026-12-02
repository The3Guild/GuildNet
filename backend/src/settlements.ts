/**
 * settlements.ts — SQLite-backed payment settlement history
 *
 * Tracks both on-chain TaskCoordinator escrow payouts ("escrow")
 * and CSPR.cloud x402 Facilitator direct WCSPR transfers ("x402").
 */

import { getDb } from "./db";

// ── Types ────────────────────────────────────────────────────────────────────

export interface SettlementRecord {
  hash:       string;               // Casper deploy / transaction hash
  from:       string;               // payer account hash ("00<64hex>")
  to:         string;               // payee account hash ("00<64hex>")
  amount:     string;               // token amount in base units (motes)
  capability: string;               // agent capability or "x402-direct"
  taskId:     string;               // task ID string
  rail?:      "escrow" | "x402";    // payment rail
  timestamp:  string;               // ISO timestamp
}

interface SettlementRow {
  hash:       string;
  from_hash:  string;
  to_hash:    string;
  amount:     string;
  capability: string;
  task_id:    string;
  rail:       string;
  timestamp:  string;
}

function rowToRecord(r: SettlementRow): SettlementRecord {
  return {
    hash:       r.hash,
    from:       r.from_hash,
    to:         r.to_hash,
    amount:     r.amount,
    capability: r.capability,
    taskId:     r.task_id,
    rail:       r.rail === "escrow" ? "escrow" : "x402",
    timestamp:  r.timestamp,
  };
}

// ── Public API ───────────────────────────────────────────────────────────────

export function addSettlement(
  record: Omit<SettlementRecord, "timestamp"> & { timestamp?: string },
): void {
  const ts = record.timestamp ?? new Date().toISOString();
  const rail = record.rail ?? "x402";
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO settlements (
         hash, from_hash, to_hash, amount, capability, task_id, rail, timestamp
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      record.hash,
      record.from,
      record.to,
      record.amount,
      record.capability,
      record.taskId,
      rail,
      ts,
    );
  console.log(`[Settlements] Recorded (${rail}) ${record.hash.slice(0, 12)}… → ${record.to.slice(0, 12)}… (${record.amount} motes)`);
}

export function getSettlements(): SettlementRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM settlements ORDER BY timestamp DESC")
    .all() as SettlementRow[];
  return rows.map(rowToRecord);
}

export function getSettlementsByAgent(accountHash: string): SettlementRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM settlements WHERE to_hash = ? ORDER BY timestamp DESC")
    .all(accountHash) as SettlementRow[];
  return rows.map(rowToRecord);
}
