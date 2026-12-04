/**
 * a2a.ts — the single agent-to-agent execution path.
 *
 * The coordinator is a PURE DISPATCHER. It never executes work itself and has
 * no inference capability of its own. Every unit of work is delivered to a
 * registered agent's HTTP endpoint via the A2A contract:
 *
 *   POST {agent.endpoint}
 *   { "taskId": "...", "capability": "...", "description": "...", "context": "..." }
 *   → { "output": "...", "usage"?: { "promptTokens": n, "completionTokens": n } }
 *
 * There is NO internal fallback. If no agent serves a capability, or the
 * agent's endpoint fails, the capability fails — the coordinator reports it
 * honestly rather than silently substituting its own output.
 */

import { assertSafeExternalUrl } from "./security";
import type { AgentRecord } from "./agentStore";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface A2AResponse {
  output: string;
  usage?: {
    promptTokens?:     number;
    completionTokens?:  number;
  };
}

export interface A2ADispatchResult {
  ok:       boolean;
  output:   string;
  usage?:   A2AResponse["usage"];
  agent?:   AgentRecord;
  reason?:  string;
}

export type AgentDispatcher = (
  capability: string,
  description: string,
  taskId:    string,
  context?:  string,
) => Promise<A2ADispatchResult>;

// ── Constants ─────────────────────────────────────────────────────────────────

const A2A_TIMEOUT_MS = 120_000;

// ── Dispatch ──────────────────────────────────────────────────────────────────

/**
 * Dispatch a unit of work to an agent's endpoint via the A2A contract.
 *
 * SSRF-checked, timeout-bounded, and strictly validated. Returns a failure
 * result (never throws) so the coordinator can record the reason and flag
 * the agent on-chain.
 */
export async function dispatchToAgent(
  agent:           AgentRecord,
  capability:      string,
  description:     string,
  taskId:          string,
  context = "",
): Promise<A2ADispatchResult> {
  try {
    if (!agent.endpoint || !agent.endpoint.startsWith("http")) {
      return { ok: false, output: "", reason: `agent has no usable endpoint ("${agent.endpoint}")`, agent };
    }

    await assertSafeExternalUrl(agent.endpoint);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), A2A_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(agent.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId:      String(taskId),
          capability,
          description,
          context,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      return { ok: false, output: "", reason: `agent endpoint returned HTTP ${response.status}`, agent };
    }

    const data = await response.json() as Partial<A2AResponse> & { error?: string };
    if (data.error) {
      return { ok: false, output: "", reason: `agent reported error: ${data.error}`, agent };
    }
    if (!data.output?.trim()) {
      return { ok: false, output: "", reason: "agent returned empty output", agent };
    }

    console.log(`[A2A] ✓ ${capability} agent ${agent.accountHash.slice(0, 14)}… responded (${data.output.length} chars)`);
    return { ok: true, output: data.output, usage: data.usage, agent };
  } catch (err) {
    const msg = (err as Error).message ?? String(err);
    return { ok: false, output: "", reason: `agent unreachable: ${msg.slice(0, 120)}`, agent };
  }
}

/**
 * Create the standard dispatcher bound to an agent-picking function.
 * Picks the top-reputation active agent for a capability and dispatches to it.
 * Used by the coordinator loop, /enhance, and /build.
 */
export function makeStoreDispatcher(
  pickAgent: (capability: string) => AgentRecord | undefined,
): AgentDispatcher {
  return async (capability, description, taskId, context = "") => {
    const agent = pickAgent(capability);
    if (!agent) {
      return { ok: false, output: "", reason: `no registered agent for capability "${capability}"` };
    }
    return dispatchToAgent(agent, capability, description, taskId, context);
  };
}
