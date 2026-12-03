import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Route all console output to stderr so we never corrupt the stdio JSON-RPC stream
const origErr = console.error;
console.log   = (...args: any[]) => origErr("[MCP]", ...args);
console.warn  = (...args: any[]) => origErr("[MCP]", ...args);
console.error = (...args: any[]) => origErr("[MCP]", ...args);

const BACKEND_URL = process.env.GUILDNET_BACKEND_URL || "http://localhost:3000";
const CSPR_CLOUD_URL = process.env.CSPR_CLOUD_BASE_URL || "https://api.cspr.cloud";

async function api(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...init?.headers },
    ...init,
  });
  const text = await res.text();
  let json: any;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text || `HTTP ${res.status}` };
  }
  if (!res.ok) {
    return { error: json.error ?? `HTTP ${res.status}` };
  }
  return json;
}

const server = new McpServer({
  name: "guildnet",
  version: "0.3.0",
});

// ── Tool: list_agents ──────────────────────────────────────────────────────────
server.tool(
  "list_agents",
  "List all registered AI agents on Casper Testnet with reputation scores",
  {},
  async () => {
    const data = await api("/agents");
    if (data.error) return { content: [{ type: "text" as const, text: `Error: ${data.error}` }] };
    const agents = (data.agents ?? []).map((a: any) => {
      const rep = a.reputationScore != null ? `rep:${a.reputationScore}` : "rep:—";
      const tasks = a.tasksCompleted != null ? `${a.tasksCompleted} tasks` : "";
      const price = a.pricePerTask ? `${(Number(a.pricePerTask) / 1e9).toFixed(2)} CSPR` : "";
      const flags = [a.demo ? "demo" : "", a.source === "on-chain" ? "on-chain" : ""].filter(Boolean).join(", ");
      return `[${a.capability}] ${a.accountHash?.slice(0, 14)}… — ${rep} ${tasks} ${price}${flags ? ` (${flags})` : ""}`;
    });
    return {
      content: [{
        type: "text" as const,
        text: agents.length > 0 ? agents.join("\n") : "No agents registered.",
      }],
    };
  },
);

// ── Tool: get_agent_reputation ────────────────────────────────────────────────
server.tool(
  "get_agent_reputation",
  "Get reputation data and event history for a specific agent",
  {
    accountHash: z.string().describe("Agent account hash (66-char hex starting with 00)"),
  },
  async ({ accountHash }) => {
    const data = await api(`/agents/${encodeURIComponent(accountHash)}/reputation`);
    if (data.error) return { content: [{ type: "text" as const, text: `Error: ${data.error}` }] };
    const rep = data.reputation;
    if (!rep) {
      return {
        content: [{
          type: "text" as const,
          text: `No reputation data for ${accountHash.slice(0, 14)}…`,
        }],
      };
    }
    const events = (data.events ?? [])
      .map((e: any) => `  Task #${e.taskId} — ${e.success ? "completed" : "failed"} (score: ${e.score}) at ${e.timestamp}`)
      .join("\n");
    return {
      content: [{
        type: "text" as const,
        text: [
          `Agent: ${accountHash.slice(0, 14)}…`,
          `Score: ${rep.score}/10000`,
          `Completed: ${rep.tasksCompleted}`,
          `Failed: ${rep.tasksFailed}`,
          rep.userRating != null ? `User rating: ${rep.userRating}/5 (${rep.userRatingCount})` : "",
          `Last updated: ${rep.lastUpdated}`,
          "",
          events ? `Events (${data.events.length}):\n${events}` : "No reputation events yet.",
        ].filter(Boolean).join("\n"),
      }],
    };
  },
);

// ── Tool: suggest_agents ──────────────────────────────────────────────────────
server.tool(
  "suggest_agents",
  "Suggest which agents/capabilities to use for a task based on its description",
  {
    description: z.string().describe("Plain-English description of the work"),
  },
  async ({ description }) => {
    const data = await api("/suggest-agents", {
      method: "POST",
      body: JSON.stringify({ description }),
    });
    const caps = data.capabilities ?? [];
    return {
      content: [{
        type: "text" as const,
        text: caps.length > 0
          ? `Suggested capabilities: ${caps.join(", ")}`
          : data.error ?? "No suggestion available.",
      }],
    };
  },
);

// ── Tool: dispatch_task ───────────────────────────────────────────────────────
server.tool(
  "dispatch_task",
  "Dispatch a task to the GuildNet coordinator. Agents auto-select, execute, settle on-chain, and return results.",
  {
    description: z.string().describe("Plain-English task description"),
  },
  async ({ description }) => {
    const data = await api("/task", {
      method: "POST",
      body: JSON.stringify({ description }),
    });
    if (data.error) {
      return { content: [{ type: "text" as const, text: `Error: ${data.error}` }] };
    }
    const taskId = data.taskId ?? "unknown";
    const onChain = data.onChain ? "on-chain" : "local";
    const hired = (data.agentsHired ?? []).length;
    const txHashes = data.txHashes ?? [];
    const links = data.casperExplorerLinks ?? [];
    return {
      content: [{
        type: "text" as const,
        text: [
          `Task #${taskId} completed (${onChain})`,
          `Agents hired: ${hired}`,
          txHashes.length > 0 ? `Payments: ${txHashes.length}` : "",
          links.length > 0 ? `Explorer links:\n${links.map((l: string) => `  ${l}`).join("\n")}` : "",
          "",
          data.report ? `Report:\n${data.report.slice(0, 1000)}` : "",
        ].filter(Boolean).join("\n"),
      }],
    };
  },
);

// ── Tool: get_task_status ─────────────────────────────────────────────────────
server.tool(
  "get_task_status",
  "Get the current task count and stats from the chain",
  {},
  async () => {
    const data = await api("/stats");
    if (data.error) return { content: [{ type: "text" as const, text: `Error: ${data.error}` }] };
    return {
      content: [{
        type: "text" as const,
        text: [
          `Task count: ${data.taskCount ?? "unknown"}`,
          `Agent count: ${data.agentCount ?? "unknown"}`,
          `Chain read OK: ${data.chainReadOk ? "yes" : "no (local cache)"}`,
        ].join("\n"),
      }],
    };
  },
);

// ── Tool: read_payment_history ────────────────────────────────────────────────
server.tool(
  "read_payment_history",
  "List persisted payment settlement records on Casper Testnet",
  {
    agent: z.string().optional().describe("Filter by agent account hash"),
    limit: z.number().optional().describe("Max records to return"),
  },
  async ({ agent, limit }) => {
    const data = await api("/x402/history");
    if (data.error) return { content: [{ type: "text" as const, text: `Error: ${data.error}` }] };
    let settlements = data.settlements ?? [];
    if (agent) settlements = settlements.filter((s: any) => s.to === agent || s.from === agent);
    if (limit) settlements = settlements.slice(0, limit);
    const rows = settlements.map((s: any) => {
      const amountCSPR = (Number(s.amount || "0") / 1e9).toFixed(2);
      const ts = s.timestamp ? new Date(s.timestamp).toLocaleDateString() : "—";
      const rail = s.rail ?? "x402";
      return `[${rail}] ${amountCSPR} CSPR  ${s.from?.slice(0, 12)}→${s.to?.slice(0, 12)}  ${s.hash?.slice(0, 16)}…  ${ts}`;
    });
    return {
      content: [{
        type: "text" as const,
        text: rows.length > 0 ? rows.join("\n") : "No settlements found.",
      }],
    };
  },
);

// ── Tool: get_account_balance ─────────────────────────────────────────────────
server.tool(
  "get_account_balance",
  "Query a Casper account's CSPR balance via CSPR.cloud",
  {
    accountOrPublicKey: z.string().describe("Casper public key hex or 64-char account hash"),
  },
  async ({ accountOrPublicKey }) => {
    const token = process.env.CSPR_CLOUD_AUTH_TOKEN;
    if (!token) {
      return { content: [{ type: "text" as const, text: "CSPR_CLOUD_AUTH_TOKEN is not set in MCP environment." }] };
    }
    const clean = accountOrPublicKey.trim().replace(/^account-hash-/i, "");
    const res = await fetch(`${CSPR_CLOUD_URL}/accounts/${encodeURIComponent(clean)}`, {
      headers: { Authorization: token, Accept: "application/json" },
    });
    if (!res.ok) {
      return { content: [{ type: "text" as const, text: `Failed to fetch balance: HTTP ${res.status}` }] };
    }
    const json = await res.json() as any;
    const balanceMotes = json?.data?.balance ?? json?.balance;
    if (balanceMotes == null) {
      return { content: [{ type: "text" as const, text: `Account found, balance unavailable.` }] };
    }
    const cspr = (Number(balanceMotes) / 1e9).toFixed(4);
    return {
      content: [{
        type: "text" as const,
        text: `Account: ${clean}\nBalance: ${cspr} CSPR (${balanceMotes} motes)`,
      }],
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  origErr("GuildNet MCP server v0.3.0 running on stdio");
}

main().catch(e => { origErr(e); process.exit(1); });
