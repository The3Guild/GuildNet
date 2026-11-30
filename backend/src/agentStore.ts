import fs from "fs";
import path from "path";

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
  userRating?:      number;   // average user rating (1.0–5.0)
  userRatingCount?: number;   // number of user ratings received
}

const STORE_PATH = path.resolve(__dirname, "..", "data", "agents.json");
const ACCOUNT_HASH_RE = /^00[0-9a-f]{64}$/i;

let agents: Map<string, AgentRecord> = new Map();
let loaded = false;

function loadLocal(): void {
  if (loaded) return;
  try {
    const dir = path.dirname(STORE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(STORE_PATH)) {
      const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf-8"));
      let removed = 0;
      for (const [k, v] of Object.entries(raw)) {
        const rec = v as AgentRecord;
        if (!ACCOUNT_HASH_RE.test(rec.accountHash || k)) {
          removed++;
          continue;
        }
        agents.set(k, {
          ...rec,
          source:     rec.source ?? "local",
          tasksFailed: rec.tasksFailed ?? 0,
          lastUpdated: rec.lastUpdated ?? new Date(0).toISOString(),
        });
      }
      if (removed > 0) {
        console.warn(`[AgentStore] Removed ${removed} agents with invalid account hashes`);
        saveLocal();
      }
    }
  } catch (e) {
    console.warn(`[AgentStore] Failed to load local cache: ${e}`);
  }
  loaded = true;
}

function saveLocal(): void {
  try {
    const obj: Record<string, AgentRecord> = {};
    for (const [k, v] of agents) obj[k] = v;
    const dir = path.dirname(STORE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(obj, null, 2));
  } catch (e) {
    console.warn(`[AgentStore] Failed to save local cache: ${e}`);
  }
}

/**
 * On-chain agent discovery via AgentRegistry.get_all_agents_data().
 *
 * The contract returns a pipe-delimited string of all registered agents,
 * which syncAgentsFromChain() parses and upserts here. The local cache
 * persists across requests; new on-chain registrations are picked up by
 * the periodic sync (see server.ts).
 *
 * Discovery runs at backend startup and every 5 minutes thereafter.
 */

// ── Public API ──────────────────────────────────────────────────────────────

export function addAgent(
  accountHash: string,
  endpoint: string,
  capability: string,
  priceMotes: string,
  source: "on-chain" | "local" = "local",
): void {
  loadLocal();
  if (!ACCOUNT_HASH_RE.test(accountHash)) {
    console.warn(`[AgentStore] Rejecting invalid account hash: ${accountHash}`);
    return;
  }
  agents.set(accountHash, {
    accountHash,
    endpoint,
    capability,
    pricePerTask: priceMotes,
    active: true,
    reputationScore: 5000,
    tasksCompleted: 0,
    tasksFailed: 0,
    lastUpdated: new Date().toISOString(),
    source,
  });
  saveLocal();
}

export function getAllAgents(): AgentRecord[] {
  loadLocal();
  return Array.from(agents.values())
    .filter(a => a.active)
    .sort((a, b) => b.reputationScore - a.reputationScore);
}

export function getAgentsByCapability(capability: string): AgentRecord[] {
  loadLocal();
  return Array.from(agents.values())
    .filter(a => a.active && a.capability === capability)
    .sort((a, b) => b.reputationScore - a.reputationScore);
}

export function updateAgentReputation(accountHash: string, score: number): void {
  loadLocal();
  const agent = agents.get(accountHash);
  if (agent) {
    agent.reputationScore = score;
    agent.lastUpdated = new Date().toISOString();
    agents.set(accountHash, agent);
    saveLocal();
  }
}

function computeScore(completed: number, failed: number): number {
  const total = completed + failed;
  if (total === 0) return 5000;
  const weightedTotal = completed + failed * 2;
  return Math.min(9900, Math.max(100, Math.floor((completed / weightedTotal) * 10000)));
}

/**
 * Record a successful task completion for an agent.
 * Increments tasksCompleted, recomputes the trust score, and persists.
 */
export function recordAgentCompletion(accountHash: string): void {
  loadLocal();
  const agent = agents.get(accountHash);
  if (agent) {
    agent.tasksCompleted += 1;
    agent.reputationScore = computeScore(agent.tasksCompleted, agent.tasksFailed);
    agent.lastUpdated = new Date().toISOString();
    agents.set(accountHash, agent);
    saveLocal();
  }
}

/**
 * Record a failed / disputed task for an agent.
 * Increments tasksFailed, recomputes the trust score, and persists.
 * Failures carry double weight in the scoring formula.
 */
export function recordAgentFailure(accountHash: string): void {
  loadLocal();
  const agent = agents.get(accountHash);
  if (agent) {
    agent.tasksFailed += 1;
    agent.reputationScore = computeScore(agent.tasksCompleted, agent.tasksFailed);
    agent.lastUpdated = new Date().toISOString();
    agents.set(accountHash, agent);
    saveLocal();
  }
}

/**
 * Mark an agent as inactive in the local store.
 * Called after a successful on-chain deactivate() transaction so the agent
 * stops appearing in discovery immediately — without waiting for the next
 * 5-minute chain sync cycle.
 */
export function deactivateAgent(accountHash: string): void {
  loadLocal();
  const agent = agents.get(accountHash);
  if (agent) {
    agent.active = false;
    agent.lastUpdated = new Date().toISOString();
    agents.set(accountHash, agent);
    saveLocal();
    console.log(`[AgentStore] Agent ${accountHash.slice(0, 14)}… marked inactive`);
  }
}

/**
 * Submit a user rating (1–5 stars) for an agent.
 * Maintains a running average stored locally (not on-chain).
 */
export function rateAgent(
  accountHash: string,
  rating: number,
): { userRating: number; userRatingCount: number } | null {
  loadLocal();
  const agent = agents.get(accountHash);
  if (!agent) return null;

  const clamped = Math.max(1, Math.min(5, Math.round(rating)));
  const prevCount = agent.userRatingCount ?? 0;
  const prevTotal = (agent.userRating ?? 0) * prevCount;
  const newCount = prevCount + 1;
  const newRating = Math.round(((prevTotal + clamped) / newCount) * 10) / 10;

  agent.userRating = newRating;
  agent.userRatingCount = newCount;
  agents.set(accountHash, agent);
  saveLocal();

  return { userRating: newRating, userRatingCount: newCount };
}

/**
 * Parse the pipe-delimited string returned by AgentRegistry.get_all_agents_data().
 *
 * Contract format (one agent per line):
 *   accountHash|endpoint|capability|price_per_task|active|reputation_score
 *
 * Returns an array of partial AgentRecord objects (chain-side fields only).
 * Local-only fields (tasksFailed, lastUpdated, userRating, userRatingCount)
 * are NOT set here — they are preserved from the existing store in
 * syncAgentsFromChain().
 */
export function parseAgentsData(raw: string): Array<Omit<AgentRecord, "tasksFailed" | "lastUpdated" | "userRating" | "userRatingCount">> {
  const results: Array<Omit<AgentRecord, "tasksFailed" | "lastUpdated" | "userRating" | "userRatingCount">> = [];

  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const parts = line.split("|");
    // Expect exactly 6 pipe-separated fields
    if (parts.length !== 6) {
      console.warn(`[AgentStore] parseAgentsData: skipping malformed line (${parts.length} fields): ${line.slice(0, 80)}`);
      continue;
    }

    const [rawHash, endpoint, capability, priceStr, activeStr, scoreStr] = parts;

    // Normalise account hash — the contract prefixes with "00" already, but
    // validate the full format before accepting
    const accountHash = rawHash.trim();
    if (!ACCOUNT_HASH_RE.test(accountHash)) {
      console.warn(`[AgentStore] parseAgentsData: invalid account hash "${accountHash.slice(0, 20)}…" — skipping`);
      continue;
    }

    const pricePerTask     = priceStr.trim();
    const active           = activeStr.trim() === "true";
    const reputationScore  = parseInt(scoreStr.trim(), 10);

    if (!capability.trim()) {
      console.warn(`[AgentStore] parseAgentsData: empty capability for ${accountHash.slice(0, 14)}… — skipping`);
      continue;
    }
    if (isNaN(reputationScore)) {
      console.warn(`[AgentStore] parseAgentsData: invalid score "${scoreStr}" for ${accountHash.slice(0, 14)}… — skipping`);
      continue;
    }

    results.push({
      accountHash,
      endpoint:        endpoint.trim(),
      capability:      capability.trim(),
      pricePerTask,
      active,
      reputationScore,
      tasksCompleted:  0,   // will be overridden from local store if present
      source:          "on-chain",
    });
  }

  return results;
}

/**
 * Sync the local agent store from AgentRegistry.get_all_agents_data() on-chain.
 *
 * Strategy:
 *   - For each agent returned by the contract, upsert into the local store.
 *   - If the agent already exists locally, preserve tasksFailed, lastUpdated,
 *     tasksCompleted, userRating, and userRatingCount (local-only fields).
 *   - Agents absent from the chain response are NOT removed — they may be
 *     newly registered agents not yet reflected in the query.
 *   - On-chain active=false is respected: existing local records are marked
 *     inactive.
 *
 * @param queryContractViewFn — injected so this module stays free of circular
 *   imports with coordinator.ts (which imports from agentStore.ts).
 */
export async function syncAgentsFromChain(
  queryContractViewFn: (entryPoint: string, contractHash: string) => Promise<string | undefined>,
  registryContractHash: string,
): Promise<{ synced: number; total: number }> {
  loadLocal();

  let raw: string | undefined;
  try {
    raw = await queryContractViewFn("get_all_agents_data", registryContractHash);
  } catch (err) {
    console.warn(`[AgentStore] syncAgentsFromChain: query failed — ${(err as Error).message}`);
    return { synced: 0, total: agents.size };
  }

  if (!raw || !raw.trim()) {
    console.log("[AgentStore] syncAgentsFromChain: no agents returned from chain (registry may be empty)");
    return { synced: 0, total: agents.size };
  }

  const chainRecords = parseAgentsData(raw);
  let synced = 0;

  for (const chainRec of chainRecords) {
    const existing = agents.get(chainRec.accountHash);

    agents.set(chainRec.accountHash, {
      // Chain-authoritative fields
      accountHash:      chainRec.accountHash,
      endpoint:         chainRec.endpoint,
      capability:       chainRec.capability,
      pricePerTask:     chainRec.pricePerTask,
      active:           chainRec.active,
      reputationScore:  chainRec.reputationScore,
      source:           "on-chain",
      // Local-only fields: preserve existing values, fall back to defaults
      tasksCompleted:   existing?.tasksCompleted   ?? 0,
      tasksFailed:      existing?.tasksFailed       ?? 0,
      lastUpdated:      existing?.lastUpdated       ?? new Date().toISOString(),
      userRating:       existing?.userRating,
      userRatingCount:  existing?.userRatingCount   ?? 0,
    });
    synced++;
  }

  if (synced > 0) {
    saveLocal();
    console.log(`[AgentStore] syncAgentsFromChain: upserted ${synced} agent(s) from chain`);
  }

  return { synced, total: agents.size };
}

/**
 * Seed empty state on startup.
 * Real agents register themselves via POST /agent/register/prepare + /submit.
 * No synthetic/demo agents are created — the system starts empty.
 */
export async function seedCoordinatorAgents(): Promise<void> {
  loadLocal();
  if (agents.size === 0) {
    console.log(`[AgentStore] No agents registered. Waiting for real agents to self-register on-chain.`);
  }
}

// Auto-load local store on module import
loadLocal();
