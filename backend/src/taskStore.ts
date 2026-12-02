/**
 * taskStore.ts — SQLite-backed task history persistence
 */

import { getDb } from "./db";

export interface PersistedTask {
  taskId:              string;
  requester?:          string;
  description:         string;
  capabilities:        string[];
  agentsHired:         string[];
  txHashes:            string[];
  casperExplorerLinks: string[];
  onChain:             boolean;
  research?:           string;
  riskAnalysis?:       string;
  coding?:             string;
  design?:             string;
  audit?:              string;
  report?:             string;
  customOutputs?:      Record<string, string>;
  status:              "completed" | "running" | "error";
  createdAt:           number;
}

interface TaskRow {
  task_id:             string;
  requester:           string | null;
  description:         string;
  capabilities_json:   string;
  agents_hired_json:   string;
  tx_hashes_json:      string;
  explorer_links_json: string;
  on_chain:            number;
  outputs_json:        string;
  status:              string;
  created_at:          number;
}

function rowToTask(r: TaskRow): PersistedTask {
  const outputs = JSON.parse(r.outputs_json || "{}") as Record<string, any>;
  return {
    taskId:              r.task_id,
    requester:           r.requester ?? undefined,
    description:         r.description,
    capabilities:        JSON.parse(r.capabilities_json || "[]"),
    agentsHired:         JSON.parse(r.agents_hired_json || "[]"),
    txHashes:            JSON.parse(r.tx_hashes_json || "[]"),
    casperExplorerLinks: JSON.parse(r.explorer_links_json || "[]"),
    onChain:             r.on_chain === 1,
    research:            outputs.research,
    riskAnalysis:        outputs.riskAnalysis,
    coding:              outputs.coding,
    design:              outputs.design,
    audit:               outputs.audit,
    report:              outputs.report,
    customOutputs:       outputs.customOutputs,
    status:              (r.status as PersistedTask["status"]) ?? "completed",
    createdAt:           r.created_at,
  };
}

export function saveTask(task: PersistedTask): void {
  const outputs = {
    research:      task.research,
    riskAnalysis:  task.riskAnalysis,
    coding:        task.coding,
    design:        task.design,
    audit:         task.audit,
    report:        task.report,
    customOutputs: task.customOutputs,
  };
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO tasks (
         task_id, requester, description, capabilities_json,
         agents_hired_json, tx_hashes_json, explorer_links_json,
         on_chain, outputs_json, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      task.taskId,
      task.requester ?? null,
      task.description,
      JSON.stringify(task.capabilities),
      JSON.stringify(task.agentsHired),
      JSON.stringify(task.txHashes),
      JSON.stringify(task.casperExplorerLinks),
      task.onChain ? 1 : 0,
      JSON.stringify(outputs),
      task.status,
      task.createdAt,
    );
}

export function getTasks(limit = 50): PersistedTask[] {
  const rows = getDb()
    .prepare("SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?")
    .all(limit) as TaskRow[];
  return rows.map(rowToTask);
}

export function getTaskById(taskId: string): PersistedTask | null {
  const row = getDb()
    .prepare("SELECT * FROM tasks WHERE task_id = ?")
    .get(taskId) as TaskRow | undefined;
  return row ? rowToTask(row) : null;
}
