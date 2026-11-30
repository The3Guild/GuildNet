/**
 * queryTaskId — resolve the on-chain task ID after create_task lands.
 *
 * The TaskCoordinator.task_count named key stores the NEXT task ID to be
 * assigned (i.e. it is incremented after every create_task). So after the
 * user's create_task deploy confirms, the current task ID is task_count - 1.
 *
 * We poll GET /stats (which reads task_count via CSPR.cloud) with a bounded
 * retry until the count has advanced from its last known value, then return
 * task_count - 1 as the confirmed task ID.
 *
 * Falls back to the task count at time of calling minus 1 if polling times out,
 * which will be correct as long as no concurrent task was created between the
 * user signing and us reading.
 */

import { BACKEND_URL } from "./constants";

const MAX_ATTEMPTS    = 20;   // 20 × 3s = 60s maximum wait
const POLL_INTERVAL   = 3000; // ms

async function fetchTaskCount(): Promise<number | null> {
  try {
    const res = await fetch(`${BACKEND_URL}/stats`);
    if (!res.ok) return null;
    const data = await res.json();
    if (typeof data.taskCount === "number") return data.taskCount;
    return null;
  } catch {
    return null;
  }
}

/**
 * Poll the backend until task_count increases past `previousCount`, then
 * return the new task ID (task_count - 1 after the increment).
 *
 * If `previousCount` is not provided, reads the current count first and
 * waits for it to increase by one.
 */
export async function queryContractVar(previousCount?: number): Promise<string> {
  // Read the baseline count before our deploy if not provided
  let baseline = previousCount ?? (await fetchTaskCount()) ?? 0;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL));
    const count = await fetchTaskCount();
    if (count !== null && count > baseline) {
      // task_count is now baseline + 1 (or more if concurrent tasks ran)
      // The task ID our user created is baseline (the value before the increment)
      return String(baseline);
    }
  }

  // Timed out — return the best guess (baseline, which should be our task ID)
  console.warn("[queryTaskId] Timed out waiting for task_count to increase — using baseline as task ID");
  return String(baseline);
}
