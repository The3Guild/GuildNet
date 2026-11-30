import "dotenv/config";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { config } from "./config";
import { runCoordinator, findAllAgents, queryContractVar, buildDeployJSON, submitSignedDeploy, type SubmitSignedResult } from "./coordinator";
import { runAgent, type Capability } from "./agentRunner";
import { buildProject } from "./builder";
import { getReputation, getReputationEvents } from "./reputation";
import { getSettlements } from "./settlements";

const app = express();
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN
    ? process.env.ALLOWED_ORIGIN.split(",")
    : ["https://guildnet.vercel.app", "http://localhost:3001", "http://localhost:3000"],
  methods: ["GET", "POST"],
}));
app.use(express.json());

const limiter = rateLimit({ windowMs: 60_000, max: 10, standardHeaders: true, legacyHeaders: false });

// ── Routes ────────────────────────────────────────────────────────────────────

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", chain: config.casperChainName, network: "casper" });
});

/**
 * GET /agents
 * Returns all registered agents from the AgentRegistry contract.
 * Includes tasksFailed and lastUpdated from the reputation contract.
 */
app.get("/agents", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const agents = await findAllAgents();

    // Enrich with local reputation data (Odra Mappings are not readable via named keys)
    const enriched = await Promise.all(agents.map(async (agent) => {
      try {
        const rep = await getReputation(agent.accountHash, agent);
        if (!rep) {
          return {
            ...agent,
            reputationScore: null, tasksFailed: null, lastUpdated: null,
            userRating: agent.userRating ?? null, userRatingCount: agent.userRatingCount ?? 0,
          };
        }
        return {
          ...agent,
          reputationScore: rep.score,
          tasksFailed:     rep.tasksFailed,
          lastUpdated:     rep.lastUpdated,
          userRating:      agent.userRating ?? null,
          userRatingCount: agent.userRatingCount ?? 0,
        };
      } catch {
        return {
          ...agent,
          reputationScore: null, tasksFailed: null, lastUpdated: null,
          userRating: agent.userRating ?? null, userRatingCount: agent.userRatingCount ?? 0,
        };
      }
    }));

    res.json({ agents: enriched });
  } catch (err) { next(err); }
});

/**
 * GET /agents/:accountHash/reputation
 * Returns reputation data from the AgentReputation contract for a specific agent.
 */
app.get("/agents/:accountHash/reputation", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { accountHash } = req.params;
    // Look up agent record from local store for reputation data
    const { getAllAgents } = await import("./agentStore");
    const allAgents = getAllAgents();
    const agentRecord = allAgents.find(a => a.accountHash === accountHash) ?? null;
    const [rep, events] = await Promise.all([
      getReputation(accountHash, agentRecord),
      getReputationEvents(accountHash),
    ]);
    res.json({ reputation: rep, events });
  } catch (err) { next(err); }
});

/**
 * POST /agents/:accountHash/rate
 * Submit a user rating (1–5 stars) for an agent.
 * Maintains a running average stored locally.
 */
app.post("/agents/:accountHash/rate", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { accountHash } = req.params;
    const { rating } = req.body as { rating: number };

    if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: "rating must be a number between 1 and 5" });
      return;
    }

    const { rateAgent } = await import("./agentStore");
    const result = rateAgent(accountHash, rating);
    if (!result) {
      res.status(404).json({ error: "Agent not found" });
      return;
    }

    res.json({
      accountHash,
      userRating:      result.userRating,
      userRatingCount: result.userRatingCount,
    });
  } catch (err) { next(err); }
});

/**
 * GET /stats
 * Returns on-chain task count and agent count.
 */
/**
 * GET /setup/check
 * Validates the backend configuration and returns any issues.
 */
app.get("/setup/check", async (_req: Request, res: Response) => {
  const issues: string[] = [];

  // Check coordinator key
  try {
    const fs = await import("fs/promises");
    await fs.access(config.coordinatorKeyPath);
  } catch {
    issues.push(`Coordinator key not found at ${config.coordinatorKeyPath}. Set COORDINATOR_SECRET_KEY_PATH in your .env`);
  }

  // Check required env vars
  if (!config.csprCloudAuthToken || config.csprCloudAuthToken === "your-cspr-cloud-auth-token") {
    issues.push("CSPR_CLOUD_AUTH_TOKEN is missing or still a placeholder");
  }
  if (!config.veniceApiKey || config.veniceApiKey === "your-venice-api-key") {
    issues.push("VENICE_API_KEY is missing or still a placeholder");
  }

  res.json({
    ok: issues.length === 0,
    issues: issues.length > 0 ? issues : undefined,
    coordinatorKeyPath: config.coordinatorKeyPath,
    keyExists: issues.length === 0 || !issues.some(i => i.includes("Coordinator key")),
    casperRpc: config.casperNodeRpc,
    chain: config.casperChainName,
    contracts: {
      agentRegistry: config.contracts.agentRegistry,
      agentReputation: config.contracts.agentReputation,
      taskCoordinator: config.contracts.taskCoordinator,
    },
    x402: {
      facilitatorUrl: config.x402FacilitatorUrl,
      network: config.x402.network,
    },
  });
});

app.get("/stats", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    let chainReadOk = true;
    const [taskCount, agentCount] = await Promise.all([
      queryContractVar("task_count")
        .then(v => v !== undefined ? Number(v) : (chainReadOk = false, 0))
        .catch(() => { chainReadOk = false; return 0; }),
      findAllAgents().then(a => a.length),
    ]);
    res.json({ taskCount, agentCount, chainReadOk });
  } catch (err) { next(err); }
});

/**
 * POST /task
 * Full coordinator loop: discover all agents → hire → Venice AI → complete
 */
// In-memory store for design HTML (keyed by taskId)
const designStore = new Map<string, string>();

/**
 * GET /task/prepare?capabilities=research,risk,audit,report
 *
 * Discovers the top-reputation agent per requested capability and returns
 * the information the frontend needs to build a create_task transaction:
 *   - resolved agents with addresses and prices
 *   - total budget in motes (sum of all agent prices)
 *   - an unsigned create_task deploy JSON ready for CSPR.click signing
 *
 * The frontend signs this deploy, submits it, confirms the task ID, then
 * calls POST /task/execute with that task ID to run the coordinator loop.
 */
app.get("/task/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const capsParam = (req.query.capabilities as string | undefined) ?? "research,risk,audit,report";
    const description = (req.query.description as string | undefined) ?? "";
    const wallet = (req.query.wallet as string | undefined) ?? "";
    const capabilities = capsParam.split(",").map(c => c.trim()).filter(Boolean);

    if (capabilities.length === 0) {
      res.status(400).json({ error: "capabilities is required (comma-separated)" }); return;
    }

    // Discover top agent per capability
    const { getAgentsByCapability } = await import("./agentStore");
    const resolvedAgents: Array<{
      capability:  string;
      accountHash: string;
      endpoint:    string;
      price:       string;
    }> = [];

    for (const cap of capabilities) {
      const found = getAgentsByCapability(cap);
      if (found[0]) {
        resolvedAgents.push({
          capability:  cap,
          accountHash: found[0].accountHash,
          endpoint:    found[0].endpoint,
          price:       found[0].pricePerTask,
        });
      }
    }

    // Total budget = sum of all agent prices (what the user will escrow)
    const totalBudgetMotes = resolvedAgents.reduce(
      (acc, a) => acc + BigInt(a.price),
      BigInt(0),
    );

    // Build unsigned create_task deploy for CSPR.click signing (if wallet provided)
    let deployJSON: object | undefined;
    if (wallet.trim()) {
      let taskCoordinatorHash: string;
      try {
        taskCoordinatorHash = config.contracts.taskCoordinator;
      } catch {
        res.status(503).json({
          error: "Backend not configured: TASK_COORDINATOR_HASH environment variable is missing.",
        });
        return;
      }

      deployJSON = await buildDeployJSON(
        "create_task",
        {
          description:             description || "GuildNet task",
          delegate_to_coordinator: true,
        },
        taskCoordinatorHash,
        wallet,
        undefined,  // payment (gas) — use SDK default
        true,       // legacy Deploy format for CSPR.click
        totalBudgetMotes > 0n ? totalBudgetMotes : config.taskBudgetMotes,
      );
    }

    res.json({
      capabilities,
      resolvedAgents,
      totalBudgetMotes:  String(totalBudgetMotes),
      totalBudgetCspr:   (Number(totalBudgetMotes) / 1e9).toFixed(4),
      agentsFound:       resolvedAgents.length,
      agentsMissing:     capabilities.filter(c => !resolvedAgents.find(a => a.capability === c)),
      deployJSON,       // undefined when no wallet provided
    });
  } catch (err) { next(err); }
});

/**
 * POST /task/execute
 *
 * Runs the coordinator loop for a task that the user has already created
 * on-chain via CSPR.click. The coordinator is a delegated payer — it signs
 * EIP-712 hire_agent authorizations on behalf of the user's escrowed budget.
 *
 * Body: { taskId: string, description: string, capabilities?: string[] }
 *
 * The task must already exist on-chain (created by the user) with
 * coordinator_delegated = true. The coordinator loop skips create_task
 * and proceeds directly to agent discovery → hire → Venice AI → complete.
 */
app.post("/task/execute", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { taskId, description, capabilities } = req.body as {
      taskId:        string;
      description:   string;
      capabilities?: string[];
    };

    if (!taskId?.trim()) {
      res.status(400).json({ error: "taskId is required" }); return;
    }
    if (!description?.trim()) {
      res.status(400).json({ error: "description is required" }); return;
    }

    let parsedTaskId: bigint;
    try {
      parsedTaskId = BigInt(taskId);
    } catch {
      res.status(400).json({ error: `taskId must be a valid integer, got "${taskId}"` }); return;
    }

    const result = await runCoordinator(description, capabilities, parsedTaskId);

    if (result.design) designStore.set(result.taskId.toString(), result.design);

    res.json({
      taskId:              result.taskId,
      agentsHired:         result.agentsHired,
      txHashes:            result.txHashes,
      casperExplorerLinks: result.casperExplorerLinks,
      onChain:             result.onChain,
      research:            result.research,
      riskAnalysis:        result.riskAnalysis,
      coding:              result.coding,
      design:              result.design,
      audit:               result.audit,
      report:              result.report,
    });
  } catch (err) { next(err); }
});

app.post("/task", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { description, capabilities } = req.body as {
      description: string;
      capabilities?: string[];
    };
    if (!description?.trim()) { res.status(400).json({ error: "description is required" }); return; }

    const result = await runCoordinator(description, capabilities);

    // Store design HTML for preview endpoint
    if (result.design) designStore.set(result.taskId.toString(), result.design);

    res.json({
      taskId:              result.taskId,
      agentsHired:         result.agentsHired,
      // x402 deploy hashes — these are the real Casper payment proofs
      txHashes:            result.txHashes,
      casperExplorerLinks: result.casperExplorerLinks,
      onChain:             result.onChain,
      research:            result.research,
      riskAnalysis:        result.riskAnalysis,
      coding:              result.coding,
      design:              result.design,
      audit:               result.audit,
      report:              result.report,
    });
  } catch (err) { next(err); }
});

// Serve design HTML as a live preview page
app.get("/design-preview/:taskId", (req: Request, res: Response) => {
  const html = designStore.get(req.params.taskId);
  if (!html) { res.status(404).send("Design not found"); return; }
  // Ensure it's a complete HTML document
  const full = html.trim().startsWith("<!DOCTYPE") || html.trim().startsWith("<html")
    ? html
    : `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Design Preview</title></head><body>${html}</body></html>`;
  res.setHeader("Content-Type", "text/html");
  res.send(full);
});

/**
 * POST /agent/register/prepare
 * Builds an unsigned deploy JSON for registering or deactivating an agent.
 * The frontend signs + submits it via CSPR.click's send() method.
 *
 * Body: { mode, wallet, endpoint, capability, price }
 * Returns: { deployJSON, contractHash, entryPoint, explorerUrl }
 */
app.post("/agent/register/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { mode, wallet, endpoint, capability, price } = req.body as {
      mode: "register" | "deactivate";
      wallet: string;
      endpoint?: string;
      capability?: string;
      price?: string;
    };

    if (!wallet?.trim()) { res.status(400).json({ error: "wallet is required" }); return; }

    // config.contracts.agentRegistry throws if AGENT_REGISTRY_HASH is not set.
    // Catch it here and return a human-readable 503 instead of a 500 stack trace.
    let agentContractHash: string;
    try {
      agentContractHash = config.contracts.agentRegistry;
    } catch {
      res.status(503).json({
        error: "Backend is not configured: AGENT_REGISTRY_HASH environment variable is missing. " +
               "Set it to the deployed AgentRegistry package hash and restart the server.",
      });
      return;
    }

    if (mode === "deactivate") {
      const deployJSON = await buildDeployJSON("deactivate", {}, agentContractHash, wallet, undefined, true);
      res.json({
        deployJSON,
        entryPoint: "deactivate",
        contractHash: agentContractHash,
        explorerUrl: `https://testnet.cspr.live/contract/${agentContractHash}`,
      });
      return;
    }

    if (!endpoint?.trim()) { res.status(400).json({ error: "endpoint is required for registration" }); return; }
    if (!capability?.trim()) { res.status(400).json({ error: "capability is required for registration" }); return; }

    const priceMotes = price
      ? { type: "U512" as const, value: String(Math.round(parseFloat(price) * 1e9)) }
      : { type: "U512" as const, value: "500000000" };

    const deployJSON = await buildDeployJSON(
      "register",
      { endpoint, capability, price_per_task: priceMotes },
      agentContractHash,
      wallet,
      undefined,
      true,
    );

    res.json({
      deployJSON,
      entryPoint: "register",
      contractHash: agentContractHash,
      explorerUrl: `https://testnet.cspr.live/contract/${agentContractHash}`,
    });
  } catch (err) { next(err); }
});

/**
 * POST /agent/register/submit
 * Submits a user-signed Deploy JSON via the Casper RPC.
 * The frontend uses CSPR.click's sign() to get the signature,
 * then sends the signed JSON here for submission.
 *
 * Body: { signedDeploy: object }
 * Returns: { deployHash, explorerUrl }
 */
app.post("/agent/register/submit", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { signedDeploy, endpoint, capability, price, mode } = req.body as {
      signedDeploy: object;
      endpoint?: string;
      capability?: string;
      price?: string;
      mode?: "register" | "deactivate";
    };
    if (!signedDeploy) { res.status(400).json({ error: "signedDeploy is required" }); return; }

    let result: SubmitSignedResult;
    try {
      result = await submitSignedDeploy(signedDeploy);
    } catch (err) {
      console.error(`[Server] Deploy submission failed: ${err}`);
      res.status(502).json({ error: `On-chain submission failed: ${(err as Error).message}. The transaction was not submitted to the network.` });
      return;
    }

    // Only reject when the deploy actually FAILED on-chain (not merely pending)
    if (result.errorMessage) {
      console.error(`[Server] Deploy ${result.hash} failed on-chain: ${result.errorMessage}`);
      res.status(502).json({ error: `On-chain execution failed: ${result.errorMessage}.` });
      return;
    }

    if (result.confirmed) {
      console.log(`[Server] ✓ Deploy ${result.hash} confirmed on-chain`);
    } else {
      console.log(`[Server] Deploy ${result.hash} accepted but not yet finalized — frontend continues with explorer link`);
    }

    // ── Extract the signing account's public key from the signed object ──
    // Legacy Deploy: header.account
    // TransactionV1:  header.initiatorAddr (or header.account on some SDK versions)
    let accountHash: string | undefined;
    try {
      const sdk = await import("casper-js-sdk").then(m => m.default ?? m);
      const { PublicKey } = sdk;
      const signed = (signedDeploy as any);
      const accountHex = signed?.header?.account
        ?? signed?.header?.initiatorAddr
        ?? signed?.header?.initiator?.publicKey
        ?? signed?.payload?.header?.initiatorAddr
        ?? signed?.payload?.header?.account;
      if (typeof accountHex === "string" && accountHex.length >= 66) {
        accountHash = "00" + PublicKey.fromHex(accountHex).accountHash().toHex();
      }
    } catch (e) {
      console.warn(`[Server] Failed to extract account hash from signed deploy: ${e}`);
    }

    // ── Deactivation: mark the agent inactive in the local store immediately ──
    if (mode === "deactivate" && accountHash && result.confirmed) {
      try {
        const { deactivateAgent } = await import("./agentStore");
        deactivateAgent(accountHash);
      } catch (e) {
        console.warn(`[Server] Failed to deactivate agent locally: ${e}`);
      }
    }

    // ── Registration: store agent in local registry so it shows up in GET /agents ──
    if (mode !== "deactivate" && accountHash && endpoint && capability) {
      try {
        const priceMotes = price
          ? String(Math.round(parseFloat(price) * 1e9))
          : "500000000";
        const { addAgent } = await import("./agentStore");
        addAgent(accountHash, endpoint, capability, priceMotes, "on-chain");
      } catch (e) {
        console.warn(`[Server] Failed to store agent locally: ${e}`);
      }
    }

    res.json({
      deployHash: result.hash,
      confirmed:  result.confirmed,
      explorerUrl: `https://testnet.cspr.live/deploy/${result.hash}`,
      message: result.confirmed
        ? (mode === "deactivate" ? "Agent removed on-chain." : "Agent registered on-chain.")
        : "Deploy submitted — waiting for on-chain confirmation.",
    });
  } catch (err) { next(err); }
});

/**
 * POST /agent/:capability/run
 * Run a single agent for inference via Venice AI.
 * External agents can call this endpoint to run work.
 *
 * Body: { taskId: string, description: string, context?: string }
 */
app.post("/agent/:capability/run", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const capability = req.params.capability as Capability;
    const { taskId, description, context = "" } = req.body as {
      taskId: string; description: string; context?: string;
    };

    if (!["research","risk","report","coding","design","audit"].includes(capability)) {
      res.status(400).json({ error: `Unknown capability: ${capability}` }); return;
    }
    if (!taskId || !description?.trim()) {
      res.status(400).json({ error: "taskId and description are required" }); return;
    }

    const result = await runAgent(capability, BigInt(taskId), description, context);
    res.json({
      capability:     result.capability,
      agentAddress:   result.agentAddress,
      output:         result.output,
    });
  } catch (err) { next(err); }
});

/**
 * POST /api/agents/run
 * Real A2A agent execution endpoint. The coordinator calls this to send work
 * to an agent. The agent processes the work and returns a result.
 *
 * This is the HTTP interface that real external agents implement.
 * Body: { taskId, capability, description, context?, coordinatorUrl? }
 * Returns: { output, capability, agentAddress }
 */
app.post("/api/agents/run", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { taskId, capability, description, context = "" } = req.body as {
      taskId: string;
      capability: string;
      description: string;
      context?: string;
      coordinatorUrl?: string;
    };

    if (!["research","risk","report","coding","design","audit"].includes(capability)) {
      res.status(400).json({ error: `Unknown capability: ${capability}` }); return;
    }
    if (!description?.trim()) {
      res.status(400).json({ error: "description is required" }); return;
    }

    const { runAgent: execAgent } = await import("./agentRunner");
    const result = await execAgent(capability as Capability, BigInt(taskId ?? "0"), description, context);

    res.json({
      output:     result.output,
      capability: result.capability,
      agentAddress: result.agentAddress,
    });
  } catch (err) { next(err); }
});

/**
 * POST /verify-endpoint
 * Probes an agent endpoint to confirm it's reachable and returns a valid response.
 */
app.post("/verify-endpoint", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { endpoint } = req.body as { endpoint: string };
    if (!endpoint?.trim()) { res.status(400).json({ error: "endpoint is required" }); return; }

    // Must be a valid URL
    let url: URL;
    try { url = new URL(endpoint); } catch { res.status(400).json({ ok: false, reason: "Invalid URL" }); return; }
    if (!["http:", "https:"].includes(url.protocol)) {
      res.status(400).json({ ok: false, reason: "URL must be http or https" }); return;
    }

    // Probe with a minimal test task
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const probe = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: "ping", description: "GuildNet endpoint verification" }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!probe.ok) {
        res.json({ ok: false, reason: `Endpoint returned HTTP ${probe.status}` }); return;
      }
      const text = await probe.text().catch(() => "");
      res.json({ ok: true, status: probe.status, preview: text.slice(0, 200) });
    } catch (e: unknown) {
      clearTimeout(timeout);
      const msg = (e as Error).message ?? "Connection failed";
      res.json({ ok: false, reason: msg.includes("abort") ? "Endpoint timed out (>10s)" : msg });
    }
  } catch (err) { next(err); }
});

/**
 * POST /suggest-agents
 * Deterministic routing — reads live capabilities from chain, matches to task keywords.
 */
app.post("/suggest-agents", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { description = "" } = req.body as { description: string };
    const d = description.toLowerCase();

    // Fetch all registered capabilities from local agent store
    let registeredCaps: string[] = [];
    try {
      const { getAllAgents } = await import("./agentStore");
      const agents = getAllAgents();
      const caps = new Set(agents.map(a => a.capability).filter(Boolean));
      registeredCaps = [...caps];
    } catch { registeredCaps = ["research","risk","coding","design","audit","report"]; }

    // Core routing logic
    const hasCoding  = /\b(build|code|implement|write|create|develop|program|script|solidity|smart contract|dapp|app|cli|api|backend|frontend|website|web app|react|next|vue|angular|node|express)\b/.test(d);
    const hasDesign  = /\b(design|ui|ux|interface|layout|figma|wireframe|visual|landing page|dashboard|component|style|theme|css|tailwind)\b/.test(d);
    const hasBiz     = /\b(market|research|analysis|strategy|business|competitor|risk|report|study|survey|industry|trend|startup|investment|growth)\b/.test(d);
    const hasMixed   = hasCoding && hasBiz;

    let base: string[];
    if (hasMixed)        base = hasDesign ? ["research","coding","design","audit","report"] : ["research","coding","audit","report"];
    else if (hasCoding)  base = hasDesign ? ["coding","design","report"] : ["coding","report"];
    else if (hasDesign)  base = ["design","report"];
    else                 base = ["research","risk","audit","report"];

    // Add any registered custom capabilities that match keywords in the description
    const customCaps = registeredCaps.filter(cap =>
      !base.includes(cap) &&
      !["research","risk","coding","design","audit","report"].includes(cap) &&
      d.includes(cap.toLowerCase())
    );
    // Insert custom caps before "report"
    const reportIdx = base.indexOf("report");
    const capabilities = reportIdx >= 0
      ? [...base.slice(0, reportIdx), ...customCaps, ...base.slice(reportIdx)]
      : [...base, ...customCaps];

    // Only keep capabilities that have a registered agent
    const filtered = capabilities.filter(c => registeredCaps.includes(c));
    // Always ensure "report" is last if registered
    if (!filtered.includes("report") && registeredCaps.includes("report")) filtered.push("report");

    res.json({ capabilities: filtered.length > 0 ? filtered : base });
  } catch (err) { next(err); }
});

/**
 * POST /enhance
 * Refine a specific agent output with a follow-up prompt.
 */
app.post("/enhance", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { capability, originalOutput, feedback } = req.body as {
      capability: string; originalOutput: string; feedback: string;
    };
    if (!originalOutput?.trim() || !feedback?.trim()) {
      res.status(400).json({ error: "originalOutput and feedback are required" }); return;
    }
    const { veniceChat } = await import("./agents/venice.js");
    const SYSTEM = `You are a ${capability} specialist. You previously produced an output. The user wants it improved. Apply their feedback precisely and return the complete revised output — no explanations, just the improved content.`;
    const enhanced = await veniceChat(SYSTEM, `Original output:\n${originalOutput}\n\nUser feedback:\n${feedback}\n\nRevised output:`, "mistral-small-3-2-24b-instruct");
    res.json({ enhanced });
  } catch (err) { next(err); }
});

app.post("/build", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { prompt } = req.body as { prompt: string };
    if (!prompt?.trim()) { res.status(400).json({ error: "prompt is required" }); return; }
    const result = await buildProject(prompt);
    // Find single-file HTML output if generated
    const htmlFile = result.files.find(f => f.path.endsWith(".html") && (f.content.includes("<!DOCTYPE") || f.content.includes("<html")));
    res.json({
      success:    result.success,
      outputDir:  result.outputDir,
      previewUrl: result.previewUrl,
      plan:       result.plan,
      html:       htmlFile?.content,
      files:      result.files.map(f => ({ path: f.path, size: f.content.length })),
      buildLog:   result.buildLog.slice(-2000),
    });
  } catch (err) { next(err); }
});

// ── x402 prepare / submit for CSPR.click signing ────────────────────────────

interface ExactCasperAuthorization {
  from:         string;
  to:           string;
  value:        string;
  validAfter:   string;
  validBefore:  string;
  nonce:        string;
}

interface PaymentPayload {
  x402Version: number;
  resource:    { url: string };
  accepted: {
    scheme:            string;
    network:           string;
    asset:             string;
    amount:            string;
    payTo:             string;
    maxTimeoutSeconds: number;
  };
  payload: {
    signature:     string;
    publicKey:     string;
    authorization: ExactCasperAuthorization;
  };
}

interface PaymentRequirements {
  scheme:            string;
  network:           string;
  payTo:             string;
  amount:            string;
  asset:             string;
  maxTimeoutSeconds: number;
  extra: {
    name:     string;
    version:  string;
    decimals: string;
    symbol:   string;
  };
}

interface SettleResult {
  success:      boolean;
  transaction:  string;
  network:      string;
  payer:        string;
  errorReason?: string;
  errorMessage?: string;
}

// In-memory store for pending x402 authorizations (keyed by nonce)
const pendingAuths = new Map<string, ExactCasperAuthorization>();

/**
 * POST /x402/prepare
 * Generates the EIP-712 typed data for the frontend to sign via CSPR.click.
 * Returns SignTypedDataParams matching CSPR.click's expected format.
 */
app.post("/x402/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { payeeAccountHash, amountBaseUnits, resourceUrl } = req.body as {
      payeeAccountHash: string;
      amountBaseUnits?: string;
      resourceUrl?: string;
    };
    if (!payeeAccountHash?.trim()) {
      res.status(400).json({ error: "payeeAccountHash is required" }); return;
    }

    const fs = await import("fs/promises");
    const { PrivateKey, KeyAlgorithm } = await import("casper-js-sdk").then(m => m.default ?? m);
    const pemContent = await fs.readFile(config.coordinatorKeyPath, "utf-8");
    const algo = config.coordinatorKeyAlgo === "secp256k1"
      ? KeyAlgorithm.SECP256K1
      : KeyAlgorithm.ED25519;
    const privateKey = PrivateKey.fromPem(pemContent, algo);
    const payerAccountHash = "00" + privateKey.publicKey.accountHash().toHex();

    const now          = Math.floor(Date.now() / 1000);
    const validAfter   = String(now - 60);
    const validBefore  = String(now + config.x402.timeoutSeconds);
    const nonce        = (await import("crypto")).randomBytes(32).toString("hex");
    const amount       = amountBaseUnits ?? "500000000";

    const authorization: ExactCasperAuthorization = {
      from:        payerAccountHash,
      to:          payeeAccountHash,
      value:       amount,
      validAfter,
      validBefore,
      nonce,
    };

    // Store pending authorization
    pendingAuths.set(nonce, authorization);

    const typedData = {
      domain: {
        name:                   config.x402.tokenName,
        version:                config.x402.tokenVersion,
        chain_name:             config.x402.network,
        contract_package_hash:  config.x402.assetPackage,
      },
      types: {
        EIP712Domain: [
          { name: "name",                   type: "string" },
          { name: "version",                type: "string" },
          { name: "chain_name",             type: "string" },
          { name: "contract_package_hash",  type: "bytes32" },
        ],
        TransferWithAuthorization: [
          { name: "from",        type: "address" },
          { name: "to",          type: "address" },
          { name: "value",       type: "uint256" },
          { name: "validAfter",  type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce",       type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from:        authorization.from,
        to:          authorization.to,
        value:       authorization.value,
        validAfter:  authorization.validAfter,
        validBefore: authorization.validBefore,
        nonce:       authorization.nonce,
      },
    };

    res.json({
      signTypedDataParams: {
        typedData,
        options: {
          domainTypes: [
            { name: "name",                   type: "string" },
            { name: "version",                type: "string" },
            { name: "chain_name",             type: "string" },
            { name: "contract_package_hash",  type: "bytes32" },
          ],
          returnHashArtifacts: true,
        },
      },
      authorization,
      resourceUrl: resourceUrl ?? `https://guildnet.io/agents/pay`,
    });
  } catch (err) { next(err); }
});

/**
 * POST /x402/submit
 * Takes a CSPR.click-signed payload, submits to CSPR.cloud facilitator.
 * Body: { authorization, signature, publicKey, resourceUrl }
 */
app.post("/x402/submit", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { authorization, signature, publicKey: signerPublicKey, resourceUrl } = req.body as {
      authorization: ExactCasperAuthorization;
      signature:     string;
      publicKey:     string;
      resourceUrl?:  string;
    };

    if (!authorization?.nonce || !signature || !signerPublicKey) {
      res.status(400).json({ error: "authorization, signature, and publicKey are required" }); return;
    }

    // Verify the authorization was prepared by us
    const pending = pendingAuths.get(authorization.nonce);
    if (!pending) {
      res.status(400).json({ error: "Unknown authorization nonce — prepare a payment first" }); return;
    }
    pendingAuths.delete(authorization.nonce);

    const paymentPayload: PaymentPayload = {
      x402Version: 2,
      resource:    { url: resourceUrl ?? `https://guildnet.io/agents/pay` },
      accepted: {
        scheme:            "exact",
        network:           config.x402.network,
        asset:             config.x402.assetPackage,
        amount:            authorization.value,
        payTo:             authorization.to,
        maxTimeoutSeconds: config.x402.timeoutSeconds,
      },
      payload: {
        signature,
        publicKey: signerPublicKey,
        authorization,
      },
    };

    const paymentRequirements: PaymentRequirements = {
      scheme:            "exact",
      network:           config.x402.network,
      payTo:             authorization.to,
      amount:            authorization.value,
      asset:             config.x402.assetPackage,
      maxTimeoutSeconds: config.x402.timeoutSeconds,
      extra: {
        name:     config.x402.tokenName,
        version:  config.x402.tokenVersion,
        decimals: String(config.x402.tokenDecimals),
        symbol:   "CSPR",
      },
    };

    // POST to facilitator /verify
    const verifyResult = await fetch(`${config.x402FacilitatorUrl}/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": config.csprCloudAuthToken,
      },
      body: JSON.stringify({ paymentPayload, paymentRequirements }),
    });

    if (!verifyResult.ok) {
      const text = await verifyResult.text().catch(() => "");
      res.status(502).json({ error: `Facilitator /verify failed: ${text}` }); return;
    }

    const verifyData = await verifyResult.json() as { isValid: boolean; invalidReason?: string; invalidMessage?: string };
    if (!verifyData.isValid) {
      res.status(400).json({
        error: `Verification rejected: ${verifyData.invalidReason} — ${verifyData.invalidMessage}`
      }); return;
    }

    // POST to facilitator /settle
    const settleResult = await fetch(`${config.x402FacilitatorUrl}/settle`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": config.csprCloudAuthToken,
      },
      body: JSON.stringify({ paymentPayload, paymentRequirements }),
    });

    if (!settleResult.ok) {
      const text = await settleResult.text().catch(() => "");
      res.status(502).json({ error: `Facilitator /settle failed: ${text}` }); return;
    }

    const settleData = await settleResult.json() as SettleResult;
    if (!settleData.success) {
      res.status(400).json({
        error: `Settlement failed: ${settleData.errorReason} — ${settleData.errorMessage}`
      }); return;
    }

    console.log(`[x402] ✓ CSPR.click-signed payment settled. Deploy: ${settleData.transaction}`);
    console.log(`[x402] Explorer: https://testnet.cspr.live/deploy/${settleData.transaction}`);

    // Persist settlement record
    try {
      const { addSettlement } = await import("./settlements");
      addSettlement({
        hash:       settleData.transaction,
        from:       settleData.payer,
        to:         authorization.to,
        amount:     authorization.value,
        capability: "x402-direct",
        taskId:     "user-initiated",
      });
    } catch (e) {
      console.warn(`[x402] Failed to persist CSPR.click settlement: ${e}`);
    }

    res.json({
      success: true,
      transactionHash: settleData.transaction,
      explorerLink: `https://testnet.cspr.live/deploy/${settleData.transaction}`,
      network: settleData.network,
      payer: settleData.payer,
    });
  } catch (err) { next(err); }
});

/**
 * GET /x402/history
 * Returns all persisted x402 settlement records.
 */
app.get("/x402/history", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const settlements = getSettlements();
    res.json({ settlements, count: settlements.length });
  } catch (err) { next(err); }
});

// ── Error handler ─────────────────────────────────────────────────────────────
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  const stackLines = err.stack?.split("\n").slice(1, 3).join("\n");
  console.error("[Server error]", err.message, stackLines || "");
  res.status(500).json({ error: err.message });
});

app.listen(config.port, async () => {
  console.log(`[GuildNet] Backend running on port ${config.port}`);
  console.log(`[GuildNet] Network: ${config.casperChainName}`);
  console.log(`[GuildNet] TaskCoordinator: ${config.contracts.taskCoordinator}`);
  console.log(`[GuildNet] x402 Facilitator: ${config.x402FacilitatorUrl}`);

  try {
    const { seedCoordinatorAgents } = await import("./agentStore");
    await seedCoordinatorAgents();
  } catch (err) {
    console.warn(`[GuildNet] Agent seeding failed (non-fatal): ${err}`);
  }

  // ── On-chain agent discovery ───────────────────────────────────────────
  // Pull the full agent list from AgentRegistry.get_all_agents_data() and
  // populate the local store. Runs once at startup, then every 5 minutes.
  // Non-fatal — a chain read failure leaves the existing local cache intact.
  async function syncFromChain(): Promise<void> {
    try {
      const { syncAgentsFromChain } = await import("./agentStore");
      const { queryContractView }   = await import("./coordinator");
      const { config: cfg }         = await import("./config");
      const { synced, total } = await syncAgentsFromChain(
        queryContractView,
        cfg.contracts.agentRegistry,
      );
      console.log(`[GuildNet] On-chain sync complete: ${synced} new/updated, ${total} total agents`);
    } catch (err) {
      console.warn(`[GuildNet] On-chain agent sync failed (non-fatal): ${err}`);
    }
  }

  // Initial sync — fire immediately but don't block server startup
  syncFromChain();

  // Periodic refresh every 5 minutes
  const SYNC_INTERVAL_MS = 5 * 60 * 1000;
  setInterval(syncFromChain, SYNC_INTERVAL_MS);
  console.log(`[GuildNet] Agent sync scheduled every ${SYNC_INTERVAL_MS / 60_000} minutes`);
});
