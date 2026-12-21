import "dotenv/config";
import crypto from "crypto";
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { config } from "./config";
import {
  runCoordinator,
  findAllAgents,
  queryContractVar,
  buildDeployJSON,
  submitSignedDeploy,
  syncChainEventsFromRpc,
  flagAgentFailureOnChain,
  type SubmitSignedResult,
} from "./coordinator";
import { buildProject } from "./builder";
import { getReputation, getReputationEvents } from "./reputation";
import { addSettlement, getSettlements } from "./settlements";
import {
  addAgent,
  updateAgent,
  deactivateAgent,
  getAllAgents,
  getAgentByHash,
  getAgentsByCapability,
  rateAgent,
  seedCoordinatorAgents,
} from "./agentStore";
import { getTasks, getTaskById } from "./taskStore";
import {
  assertSafeExternalUrl,
  verifyCasperMessageSignature,
} from "./security";
import {
  buildFacilitatorSignTypedDataParams,
  facilitatorPost,
  isValidAccountHash,
  publicKeyToAccountHash,
  type ExactCasperAuthorization,
  type PaymentPayload,
  type PaymentRequirements,
  type SettleResult,
} from "./x402";

export const app = express();
app.use(cors({
  origin: process.env.ALLOWED_ORIGIN
    ? process.env.ALLOWED_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
    : ["https://guildnet.site", "https://www.guildnet.site", "http://localhost:3001", "http://localhost:3000"],
  methods: ["GET", "POST"],
}));
app.use(express.json({ limit: "2mb" }));

const limiter = rateLimit({
  windowMs: 60_000,
  max: process.env.NODE_ENV === "test" ? 1000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function safeConfigRead(getter: () => string): string | null {
  try {
    return getter();
  } catch {
    return null;
  }
}

function parsePriceMotes(price?: string): string | null {
  if (price === undefined || price === "") return "500000000";
  const parsed = Number(price);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return String(Math.round(parsed * 1e9));
}

function parsePositiveBigInt(value: string): bigint | null {
  if (!/^\d+$/.test(value.trim())) return null;
  try {
    return BigInt(value.trim());
  } catch {
    return null;
  }
}

// ── Bounded in-memory stores ──────────────────────────────────────────────────

const MAX_DESIGN_ENTRIES = 50;
const designStore = new Map<string, string>();
function saveDesignPreview(taskId: string, html: string) {
  if (designStore.size >= MAX_DESIGN_ENTRIES) {
    const oldest = designStore.keys().next().value;
    if (oldest !== undefined) designStore.delete(oldest);
  }
  designStore.set(taskId, html);
}

interface PendingX402Auth {
  authorization:  ExactCasperAuthorization;
  payerPublicKey: string;
  resourceUrl:    string;
  createdAt:      number;
}
const pendingAuths = new Map<string, PendingX402Auth>();
function pruneExpiredAuths() {
  const cutoff = Date.now() - (config.x402.timeoutSeconds + 60) * 1000;
  for (const [nonce, entry] of pendingAuths) {
    if (entry.createdAt < cutoff) pendingAuths.delete(nonce);
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", chain: config.casperChainName, network: "casper" });
});

app.get("/setup/check", async (_req: Request, res: Response) => {
  const issues: string[] = [];

  try {
    const fs = await import("fs/promises");
    await fs.access(config.coordinatorKeyPath);
  } catch {
    issues.push(`Coordinator key not found at ${config.coordinatorKeyPath}. Set COORDINATOR_SECRET_KEY_PATH in your .env`);
  }

  const csprToken = safeConfigRead(() => config.csprCloudAuthToken);
  if (!csprToken || csprToken === "your-cspr-cloud-auth-token") {
    issues.push("CSPR_CLOUD_AUTH_TOKEN is missing or still a placeholder");
  }


  const agentRegistry   = safeConfigRead(() => config.contracts.agentRegistry);
  const agentReputation = safeConfigRead(() => config.contracts.agentReputation);
  const taskCoordinator = safeConfigRead(() => config.contracts.taskCoordinator);

  if (!agentRegistry)   issues.push("AGENT_REGISTRY_HASH is missing");
  if (!agentReputation) issues.push("AGENT_REPUTATION_HASH is missing");
  if (!taskCoordinator) issues.push("TASK_COORDINATOR_HASH is missing");

  res.json({
    ok:                 issues.length === 0,
    issues:             issues.length > 0 ? issues : undefined,
    coordinatorKeyPath: config.coordinatorKeyPath,
    keyExists:          !issues.some(i => i.includes("Coordinator key")),
    casperRpc:          config.casperNodeRpc,
    chain:              config.casperChainName,
    contracts: {
      agentRegistry,
      agentReputation,
      taskCoordinator,
    },
    x402: {
      facilitatorUrl: config.x402FacilitatorUrl,
      network:        config.x402.network,
    },
  });
});

/**
 * GET /wallet/account-hash?publicKey=01...
 * Converts a Casper public key hex to its "00<64hex>" account hash so the
 * frontend can accurately match wallet ownership against settlements/agents.
 */
app.get("/wallet/account-hash", async (req: Request, res: Response) => {
  const publicKey = String(req.query.publicKey ?? "").trim();
  if (!publicKey) {
    res.status(400).json({ error: "publicKey query param is required" });
    return;
  }
  try {
    const accountHash = await publicKeyToAccountHash(publicKey);
    res.json({ publicKey, accountHash });
  } catch {
    res.status(400).json({ error: "Invalid Casper publicKey hex" });
  }
});

app.get("/agents", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const agents = await findAllAgents();
    const enriched = await Promise.all(agents.map(async (agent) => {
      try {
        const rep = await getReputation(agent.accountHash, agent);
        return {
          ...agent,
          reputationScore: rep ? rep.score : null,
          tasksFailed:     rep ? rep.tasksFailed : null,
          lastUpdated:     rep ? rep.lastUpdated : null,
          userRating:      rep?.userRating ?? agent.userRating ?? null,
          userRatingCount: rep?.userRatingCount ?? agent.userRatingCount ?? 0,
        };
      } catch {
        return {
          ...agent,
          reputationScore: null,
          tasksFailed:     null,
          lastUpdated:     null,
          userRating:      agent.userRating ?? null,
          userRatingCount: agent.userRatingCount ?? 0,
        };
      }
    }));

    res.json({ agents: enriched });
  } catch (err) { next(err); }
});

app.get("/agents/:accountHash/reputation", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { accountHash } = req.params;
    const agentRecord = getAgentByHash(accountHash);
    const [rep, events] = await Promise.all([
      getReputation(accountHash, agentRecord),
      getReputationEvents(accountHash),
    ]);
    res.json({ reputation: rep, events });
  } catch (err) { next(err); }
});

/**
 * POST /agents/:accountHash/rate
 * Wallet-authenticated user rating (1–5 stars).
 * Requires { rating, publicKey, signature, timestamp } where signature signs:
 *   `GuildNet Rate Agent:${accountHash}:${rating}:${timestamp}`
 */
app.post("/agents/:accountHash/rate", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { accountHash } = req.params;
    const { rating, publicKey, signature, timestamp } = req.body as {
      rating:     number;
      publicKey?: string;
      signature?: string;
      timestamp?: number;
    };

    if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) {
      res.status(400).json({ error: "rating must be a number between 1 and 5" });
      return;
    }

    if (!publicKey?.trim() || !signature?.trim() || typeof timestamp !== "number") {
      res.status(401).json({ error: "Wallet authentication required: publicKey, signature, and timestamp must be provided" });
      return;
    }

    const ageMs = Math.abs(Date.now() - timestamp);
    if (ageMs > 10 * 60 * 1000) {
      res.status(401).json({ error: "Rating signature expired — please sign again" });
      return;
    }

    const expectedMessage = `GuildNet Rate Agent:${accountHash}:${Math.round(rating)}:${timestamp}`;
    const verified = await verifyCasperMessageSignature(publicKey, expectedMessage, signature);
    if (!verified.valid || !verified.accountHash) {
      res.status(401).json({ error: "Invalid wallet signature" });
      return;
    }

    const result = rateAgent(accountHash, rating, verified.accountHash);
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

app.get("/stats", async (_req: Request, res: Response, next: NextFunction) => {
  try {
    let chainReadOk = true;
    const [taskCount, agentCount] = await Promise.all([
      queryContractVar("task_count")
        .then(v => (v !== undefined ? Number(v) : ((chainReadOk = false), 0)))
        .catch(() => { chainReadOk = false; return 0; }),
      findAllAgents().then(a => a.length),
    ]);
    res.json({ taskCount, agentCount, chainReadOk });
  } catch (err) { next(err); }
});

// ── Tasks ─────────────────────────────────────────────────────────────────────

app.get("/tasks", (_req: Request, res: Response, next: NextFunction) => {
  try {
    const tasks = getTasks(50);
    res.json({ tasks, count: tasks.length });
  } catch (err) { next(err); }
});

app.get("/tasks/:taskId", (req: Request, res: Response, next: NextFunction) => {
  try {
    const task = getTaskById(req.params.taskId);
    if (!task) { res.status(404).json({ error: "Task not found" }); return; }
    res.json({ task });
  } catch (err) { next(err); }
});

/**
 * GET /task/prepare?capabilities=research,risk,audit,report&description=...&wallet=01...
 */

// ── Session store for locked agent sets ──────────────────────────────────────
// Maps sessionId → { agents, expiresAt }. Entries expire after 10 minutes.
interface PrepareSession {
  agents:    Array<{ capability: string; accountHash: string; endpoint: string; price: string }>;
  expiresAt: number;
}
const prepareSessions = new Map<string, PrepareSession>();

function cleanExpiredSessions(): void {
  const now = Date.now();
  for (const [id, s] of prepareSessions) {
    if (s.expiresAt < now) prepareSessions.delete(id);
  }
}

/**
 * GET /task/prepare
 *
 * 1. Resolves top-reputation agent per capability from the registry.
 * 2. Filters to only capabilities that have an active registered agent.
 * 3. Probes each agent's endpoint (HEAD or POST ping) to confirm reachability.
 * 4. Stores the resolved+probed set in a 10-minute session and returns a
 *    sessionId that POST /task/execute uses to hire exactly these agents.
 * 5. Builds and returns an unsigned create_task TransactionV1 for CSPR.click.
 */
app.get("/task/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    cleanExpiredSessions();

    const capsParam   = (req.query.capabilities as string | undefined) ?? "research,risk,audit,report";
    const description = (req.query.description  as string | undefined) ?? "";
    const wallet      = (req.query.wallet        as string | undefined) ?? "";
    const capabilities = capsParam.split(",").map(c => c.trim()).filter(Boolean);

    if (capabilities.length === 0) {
      res.status(400).json({ error: "capabilities is required (comma-separated)" });
      return;
    }

    // ── Resolve agents ────────────────────────────────────────────────────────
    const candidateAgents: Array<{
      capability:  string;
      accountHash: string;
      endpoint:    string;
      price:       string;
    }> = [];

    for (const cap of capabilities) {
      const found = getAgentsByCapability(cap);
      if (found[0]) {
        candidateAgents.push({
          capability:  cap,
          accountHash: found[0].accountHash,
          endpoint:    found[0].endpoint,
          price:       found[0].pricePerTask,
        });
      }
    }

    // ── Probe agent endpoints (parallel, 8s timeout each) ────────────────────
    const { assertSafeExternalUrl } = await import("./security");
    const probeResults = await Promise.all(
      candidateAgents.map(async a => {
        try {
          await assertSafeExternalUrl(a.endpoint);
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 8_000);
          try {
            const r = await fetch(a.endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ taskId: "0", capability: "ping", description: "GuildNet probe", context: "" }),
              signal: ctrl.signal,
            });
            clearTimeout(t);
            // Any HTTP response (even 404/500) means the endpoint is reachable
            return { agent: a, reachable: true, status: r.status };
          } catch {
            clearTimeout(t);
            return { agent: a, reachable: false, status: 0 };
          }
        } catch {
          return { agent: a, reachable: false, status: 0 };
        }
      }),
    );

    const resolvedAgents = probeResults
      .filter(p => p.reachable)
      .map(p => p.agent);

    const unreachableAgents = probeResults
      .filter(p => !p.reachable)
      .map(p => ({ capability: p.agent.capability, reason: "endpoint unreachable at prepare time" }));

    const totalBudgetMotes = resolvedAgents.reduce(
      (acc, a) => acc + BigInt(a.price),
      0n,
    );

    // ── Create session ────────────────────────────────────────────────────────
    const sessionId = crypto.randomUUID();
    prepareSessions.set(sessionId, {
      agents:    resolvedAgents,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    // ── Build unsigned deploy ─────────────────────────────────────────────────
    let deployJSON: object | undefined;
    if (wallet.trim()) {
      const taskCoordinatorHash = safeConfigRead(() => config.contracts.taskCoordinator);
      if (!taskCoordinatorHash) {
        res.status(503).json({ error: "Backend not configured: TASK_COORDINATOR_HASH missing." });
        return;
      }
      deployJSON = await buildDeployJSON(
        "create_task",
        { description: description || "GuildNet task", delegate_to_coordinator: true },
        taskCoordinatorHash,
        wallet,
        undefined,
        false,
        totalBudgetMotes > 0n ? totalBudgetMotes : config.taskBudgetMotes,
      );
    }

    res.json({
      sessionId,
      capabilities,
      resolvedAgents,
      unreachableAgents,
      totalBudgetMotes:  String(totalBudgetMotes),
      totalBudgetCspr:   (Number(totalBudgetMotes) / 1e9).toFixed(4),
      agentsFound:       resolvedAgents.length,
      agentsMissing:     [
        ...capabilities.filter(c => !candidateAgents.find(a => a.capability === c)),
        ...unreachableAgents.map(u => u.capability),
      ],
      deployJSON,
    });
  } catch (err) { next(err); }
});


/**
 * POST /task/submit
 * Dedicated submission endpoint for user-signed `create_task` transactions.
 * Reads `task_count` BEFORE submission so it returns the exact created `taskId`
 * (eliminating the off-by-one bug and 60s frontend poll hang).
 */
app.post("/task/submit", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { signedDeploy } = req.body as { signedDeploy?: object };
    if (!signedDeploy) {
      res.status(400).json({ error: "signedDeploy is required" });
      return;
    }

    const countBefore = (await queryContractVar("task_count").catch(() => undefined)) ?? 0n;

    let result: SubmitSignedResult;
    try {
      result = await submitSignedDeploy(signedDeploy);
    } catch (err) {
      res.status(502).json({
        error: `On-chain submission failed: ${(err as Error).message}`,
      });
      return;
    }

    if (result.errorMessage) {
      res.status(502).json({ error: `On-chain execution failed: ${result.errorMessage}` });
      return;
    }

    // Confirm exact task ID: task_count after confirm is countBefore + 1 → our ID is countBefore
    let taskId = countBefore;
    if (result.confirmed) {
      const countAfter = await queryContractVar("task_count").catch(() => undefined);
      if (countAfter !== undefined && countAfter > countBefore) {
        taskId = countAfter - 1n;
      }
    }

    res.json({
      deployHash:  result.hash,
      confirmed:   result.confirmed,
      taskId:      String(taskId),
      explorerUrl: `https://testnet.cspr.live/transaction/${result.hash}`,
    });
  } catch (err) { next(err); }
});

app.post("/task/execute", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { taskId, description, capabilities, sessionId } = req.body as {
      taskId:        string;
      description:   string;
      capabilities?: string[];
      sessionId?:    string;
    };

    if (!taskId?.trim()) {
      res.status(400).json({ error: "taskId is required" }); return;
    }
    if (!description?.trim()) {
      res.status(400).json({ error: "description is required" }); return;
    }

    const parsedTaskId = parsePositiveBigInt(taskId);
    if (parsedTaskId === null) {
      res.status(400).json({ error: `taskId must be a non-negative integer, got "${taskId}"` }); return;
    }

    // Resolve the locked agent set from the prepare session (if provided).
    // This ensures the agents hired are exactly the ones whose endpoints were
    // probed and budgeted at prepare time — no race condition.
    let lockedAgents: PrepareSession["agents"] | undefined;
    if (sessionId) {
      cleanExpiredSessions();
      const session = prepareSessions.get(sessionId);
      if (!session) {
        res.status(410).json({ error: "Session expired or not found — call GET /task/prepare again to get a fresh session" });
        return;
      }
      lockedAgents = session.agents;
      prepareSessions.delete(sessionId); // consume — single-use
    }

    const result = await runCoordinator(description, capabilities, parsedTaskId, lockedAgents);
    if (result.design) saveDesignPreview(result.taskId, result.design);

    res.json(result);
  } catch (err) { next(err); }
});

app.post("/task", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { description, capabilities } = req.body as {
      description:   string;
      capabilities?: string[];
    };
    if (!description?.trim()) {
      res.status(400).json({ error: "description is required" });
      return;
    }

    const result = await runCoordinator(description, capabilities);
    if (result.design) saveDesignPreview(result.taskId, result.design);

    res.json(result);
  } catch (err) { next(err); }
});

/**
 * POST /task/:taskId/flag-failure
 * Dispute endpoint wiring TaskCoordinator.flag_agent_failure + SQLite reputation penalty.
 */
app.post("/task/:taskId/flag-failure", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const parsedTaskId = parsePositiveBigInt(req.params.taskId);
    if (parsedTaskId === null) {
      res.status(400).json({ error: "Invalid taskId" });
      return;
    }
    const { agentAccountHash } = req.body as { agentAccountHash?: string };
    if (!agentAccountHash || !isValidAccountHash(agentAccountHash)) {
      res.status(400).json({ error: "Valid agentAccountHash (00 + 64 hex) is required" });
      return;
    }

    const result = await flagAgentFailureOnChain(parsedTaskId, agentAccountHash);
    res.json({
      taskId:      String(parsedTaskId),
      agent:       agentAccountHash,
      onChain:     result.onChain,
      txHash:      result.txHash,
      explorerUrl: result.txHash ? `https://testnet.cspr.live/transaction/${result.txHash}` : undefined,
    });
  } catch (err) { next(err); }
});

// Serve design HTML in a strictly sandboxed opaque origin (prevents XSS against backend origin)
app.get("/design-preview/:taskId", (req: Request, res: Response) => {
  const html = designStore.get(req.params.taskId);
  if (!html) { res.status(404).send("Design not found"); return; }
  const full = html.trim().startsWith("<!DOCTYPE") || html.trim().startsWith("<html")
    ? html
    : `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Design Preview</title></head><body>${html}</body></html>`;
  res.setHeader("Content-Security-Policy", "sandbox allow-scripts allow-forms");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(full);
});

// ── Agent Registration / Update / Deactivation ────────────────────────────────

app.post("/agent/register/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { mode, wallet, endpoint, capability, price } = req.body as {
      mode:        "register" | "update" | "deactivate";
      wallet:      string;
      endpoint?:   string;
      capability?: string;
      price?:      string;
    };

    if (!wallet?.trim()) { res.status(400).json({ error: "wallet is required" }); return; }

    const agentContractHash = safeConfigRead(() => config.contracts.agentRegistry);
    if (!agentContractHash) {
      res.status(503).json({
        error: "Backend is not configured: AGENT_REGISTRY_HASH environment variable is missing.",
      });
      return;
    }

    if (mode === "deactivate") {
      const deployJSON = await buildDeployJSON("deactivate", {}, agentContractHash, wallet, undefined, true);
      res.json({
        deployJSON,
        entryPoint:   "deactivate",
        contractHash: agentContractHash,
        explorerUrl:  `https://testnet.cspr.live/contract/${agentContractHash}`,
      });
      return;
    }

    if (!endpoint?.trim()) { res.status(400).json({ error: "endpoint is required" }); return; }
    if (endpoint.includes("|") || endpoint.includes("\n")) {
      res.status(400).json({ error: "endpoint must not contain '|' or newline characters" });
      return;
    }

    const priceMotesStr = parsePriceMotes(price);
    if (!priceMotesStr) {
      res.status(400).json({ error: "price must be a positive number (CSPR)" });
      return;
    }
    const priceMotes = { type: "U512" as const, value: priceMotesStr };

    if (mode === "update") {
      const deployJSON = await buildDeployJSON(
        "update",
        { endpoint: endpoint.trim(), price_per_task: priceMotes },
        agentContractHash,
        wallet,
        undefined,
        true,
      );
      res.json({
        deployJSON,
        entryPoint:   "update",
        contractHash: agentContractHash,
        explorerUrl:  `https://testnet.cspr.live/contract/${agentContractHash}`,
      });
      return;
    }

    if (!capability?.trim()) { res.status(400).json({ error: "capability is required for registration" }); return; }
    if (capability.includes("|") || capability.includes("\n")) {
      res.status(400).json({ error: "capability must not contain '|' or newline characters" });
      return;
    }

    const deployJSON = await buildDeployJSON(
      "register",
      { endpoint: endpoint.trim(), capability: capability.trim(), price_per_task: priceMotes },
      agentContractHash,
      wallet,
      undefined,
      true,
    );

    res.json({
      deployJSON,
      entryPoint:   "register",
      contractHash: agentContractHash,
      explorerUrl:  `https://testnet.cspr.live/contract/${agentContractHash}`,
    });
  } catch (err) { next(err); }
});

app.post("/agent/register/submit", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { signedDeploy, endpoint, capability, price, mode } = req.body as {
      signedDeploy: object;
      endpoint?:    string;
      capability?:  string;
      price?:       string;
      mode?:        "register" | "update" | "deactivate";
    };
    if (!signedDeploy) { res.status(400).json({ error: "signedDeploy is required" }); return; }

    let result: SubmitSignedResult;
    try {
      result = await submitSignedDeploy(signedDeploy);
    } catch (err) {
      res.status(502).json({ error: `On-chain submission failed: ${(err as Error).message}` });
      return;
    }

    if (result.errorMessage) {
      res.status(502).json({ error: `On-chain execution failed: ${result.errorMessage}.` });
      return;
    }

    let accountHash: string | undefined;
    try {
      const signed = signedDeploy as any;
      const accountHex = signed?.header?.account
        ?? signed?.header?.initiatorAddr
        ?? signed?.header?.initiator?.publicKey
        ?? signed?.payload?.initiator_addr?.PublicKey
        ?? signed?.payload?.header?.initiatorAddr
        ?? signed?.payload?.header?.account;
      if (typeof accountHex === "string" && accountHex.length >= 66) {
        accountHash = await publicKeyToAccountHash(accountHex);
      }
    } catch (e) {
      console.warn(`[Server] Failed to extract account hash from signed deploy: ${e}`);
    }

    if (mode === "deactivate" && accountHash) {
      deactivateAgent(accountHash);
    } else if (mode === "update" && accountHash && endpoint) {
      const priceMotesStr = parsePriceMotes(price) ?? "500000000";
      updateAgent(accountHash, endpoint.trim(), priceMotesStr);
    } else if (mode === "register" && accountHash && endpoint && capability) {
      const priceMotesStr = parsePriceMotes(price) ?? "500000000";
      addAgent(accountHash, endpoint.trim(), capability.trim(), priceMotesStr, "on-chain");
    }

    const message = result.confirmed
      ? mode === "deactivate"
        ? "Agent removed on-chain."
        : mode === "update"
        ? "Agent updated on-chain."
        : "Agent registered on-chain."
      : "Deploy submitted — waiting for on-chain confirmation.";

    res.json({
      deployHash:  result.hash,
      confirmed:   result.confirmed,
      explorerUrl: `https://testnet.cspr.live/deploy/${result.hash}`,
      message,
    });
  } catch (err) { next(err); }
});

// ── Endpoint Verification// ── Endpoint Verification (SSRF-protected + matches A2A contract) ────────────

app.post("/verify-endpoint", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { endpoint } = req.body as { endpoint: string };
    if (!endpoint?.trim()) { res.status(400).json({ error: "endpoint is required" }); return; }

    try {
      await assertSafeExternalUrl(endpoint.trim());
    } catch (e) {
      res.status(400).json({ ok: false, reason: (e as Error).message });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const probe = await fetch(endpoint.trim(), {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId:      "0",
          capability:  "ping",
          description: "GuildNet endpoint verification",
          context:     "",
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!probe.ok) {
        res.json({ ok: false, reason: `Endpoint returned HTTP ${probe.status}` });
        return;
      }
      const text = await probe.text().catch(() => "");
      let hasOutputField = false;
      try {
        const parsed = JSON.parse(text);
        hasOutputField = typeof parsed?.output === "string";
      } catch { /* non-JSON preview still reported */ }

      res.json({
        ok: true,
        status: probe.status,
        contractMatched: hasOutputField,
        preview: text.slice(0, 200),
      });
    } catch (e: unknown) {
      clearTimeout(timeout);
      const msg = (e as Error).message ?? "Connection failed";
      res.json({ ok: false, reason: msg.includes("abort") ? "Endpoint timed out (>10s)" : msg });
    }
  } catch (err) { next(err); }
});

// ── Routing, Enhance & Safe Builder ───────────────────────────────────────────

app.post("/suggest-agents", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { description = "" } = req.body as { description: string };
    const d = description.toLowerCase();

    // Only capabilities that have at least one active registered agent.
    // If the store is empty, return an empty list rather than fabricating
    // capabilities that cannot be served.
    const agents = getAllAgents();
    const registeredCaps = [...new Set(agents.map(a => a.capability).filter(Boolean))];

    if (registeredCaps.length === 0) {
      res.json({ capabilities: [], message: "No agents are registered. Register at least one agent first." });
      return;
    }

    const hasCoding = /\b(build|code|implement|write|create|develop|program|script|solidity|smart contract|dapp|app|cli|api|backend|frontend|website|web app|react|next|vue|angular|node|express)\b/.test(d);
    const hasDesign = /\b(design|ui|ux|interface|layout|figma|wireframe|visual|landing page|dashboard|component|style|theme|css|tailwind)\b/.test(d);
    const hasBiz    = /\b(market|research|analysis|strategy|business|competitor|risk|report|study|survey|industry|trend|startup|investment|growth)\b/.test(d);
    const hasMixed  = hasCoding && hasBiz;

    let base: string[];
    if (hasMixed)       base = hasDesign ? ["research", "coding", "design", "audit", "report"] : ["research", "coding", "audit", "report"];
    else if (hasCoding) base = hasDesign ? ["coding", "design", "report"] : ["coding", "report"];
    else if (hasDesign) base = ["design", "report"];
    else                base = ["research", "risk", "audit", "report"];

    // Add custom registered capabilities that match task keywords
    const customCaps = registeredCaps.filter(
      cap =>
        !base.includes(cap) &&
        !["research", "risk", "coding", "design", "audit", "report"].includes(cap) &&
        d.includes(cap.toLowerCase()),
    );
    const reportIdx = base.indexOf("report");
    const capabilities = reportIdx >= 0
      ? [...base.slice(0, reportIdx), ...customCaps, ...base.slice(reportIdx)]
      : [...base, ...customCaps];

    // Filter to only capabilities with a live registered agent — strictly.
    // Never return a capability the system cannot serve.
    const serveable = capabilities.filter(c => registeredCaps.includes(c));
    if (!serveable.includes("report") && registeredCaps.includes("report")) serveable.push("report");

    res.json({ capabilities: serveable });
  } catch (err) { next(err); }
});

app.post("/enhance", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { capability, originalOutput, feedback } = req.body as {
      capability: string; originalOutput: string; feedback: string;
    };
    if (!originalOutput?.trim() || !feedback?.trim()) {
      res.status(400).json({ error: "originalOutput and feedback are required" });
      return;
    }

    // Dispatch to the top agent for this capability.
    // The description is the enhancement prompt; context is the original output.
    const { getAgentsByCapability } = await import("./agentStore");
    const { dispatchToAgent } = await import("./a2a");
    const agents = getAgentsByCapability(capability);
    if (!agents[0]) {
      res.status(503).json({ error: `No registered agent for capability "${capability}" — cannot enhance` });
      return;
    }
    const dispatch = await dispatchToAgent(
      agents[0],
      capability,
      `Revise the following output according to this feedback. Return ONLY the revised content.\n\nFeedback: ${feedback}\n\nRevised output:`,
      "enhance",
      originalOutput.slice(0, 4000),
    );
    if (!dispatch.ok) {
      res.status(502).json({ error: `Agent failed to enhance: ${dispatch.reason}` });
      return;
    }
    res.json({ enhanced: dispatch.output });
  } catch (err) { next(err); }
});

app.post("/build", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { prompt } = req.body as { prompt: string };
    if (!prompt?.trim()) { res.status(400).json({ error: "prompt is required" }); return; }

    // Build requires coding, design, audit, and report agents.
    const { getAgentsByCapability } = await import("./agentStore");
    const { makeStoreDispatcher } = await import("./a2a");
    const neededCaps = ["coding", "design", "audit", "report"] as const;
    const missingCaps = neededCaps.filter(c => getAgentsByCapability(c).length === 0);
    if (missingCaps.length > 0) {
      res.status(503).json({
        error: `Build requires registered agents for: ${missingCaps.join(", ")}. Register agents for these capabilities first.`,
      });
      return;
    }

    const dispatch = makeStoreDispatcher(cap => getAgentsByCapability(cap)[0]);
    const result = await buildProject(prompt, dispatch);
    res.json({
      success:  result.success,
      plan:     result.plan,
      html:     result.html,
      files:    result.files.map(f => ({ path: f.path, size: f.content.length, content: f.content })),
      buildLog: result.buildLog.slice(-2000),
      attempts: result.attempts,
    });
  } catch (err) { next(err); }
});

// ── Direct x402 Facilitator Payments (user-signed via CSPR.click) ────────────

app.post("/x402/prepare", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    pruneExpiredAuths();

    const { payerPublicKey, payeeAccountHash, amountBaseUnits, resourceUrl } = req.body as {
      payerPublicKey?:  string;
      payeeAccountHash: string;
      amountBaseUnits?: string;
      resourceUrl?:     string;
    };

    if (!payerPublicKey?.trim()) {
      res.status(400).json({ error: "payerPublicKey is required (connected user's Casper public key)" });
      return;
    }
    if (!payeeAccountHash?.trim() || !isValidAccountHash(payeeAccountHash.trim())) {
      res.status(400).json({ error: "Valid payeeAccountHash (00 + 64 hex) is required" });
      return;
    }

    let payerAccountHash: string;
    try {
      payerAccountHash = await publicKeyToAccountHash(payerPublicKey.trim());
    } catch {
      res.status(400).json({ error: "Invalid payerPublicKey hex" });
      return;
    }

    const amount = amountBaseUnits ?? "500000000";
    if (!/^\d+$/.test(amount) || BigInt(amount) <= 0n) {
      res.status(400).json({ error: "amountBaseUnits must be a positive integer string" });
      return;
    }

    const now         = Math.floor(Date.now() / 1000);
    const validAfter  = String(now - 60);
    const validBefore = String(now + config.x402.timeoutSeconds);
    const nonce       = crypto.randomBytes(32).toString("hex");
    const resolvedUrl = resourceUrl ?? "https://guildnet.io/agents/pay";

    const authorization: ExactCasperAuthorization = {
      from:        payerAccountHash,
      to:          payeeAccountHash.trim(),
      value:       amount,
      validAfter,
      validBefore,
      nonce,
    };

    pendingAuths.set(nonce, {
      authorization,
      payerPublicKey: payerPublicKey.trim(),
      resourceUrl:    resolvedUrl,
      createdAt:      Date.now(),
    });

    res.json({
      signTypedDataParams: buildFacilitatorSignTypedDataParams(authorization),
      authorization,
      resourceUrl:         resolvedUrl,
    });
  } catch (err) { next(err); }
});

app.post("/x402/submit", limiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    pruneExpiredAuths();

    const { authorization, signature, publicKey: signerPublicKey } = req.body as {
      authorization?: { nonce?: string };
      signature?:     string;
      publicKey?:     string;
    };

    const nonce = authorization?.nonce;
    if (!nonce || !signature || !signerPublicKey) {
      res.status(400).json({ error: "authorization.nonce, signature, and publicKey are required" });
      return;
    }

    const pending = pendingAuths.get(nonce);
    if (!pending) {
      res.status(400).json({ error: "Unknown or expired authorization nonce — prepare a payment first" });
      return;
    }

    if (signerPublicKey.trim().toLowerCase() !== pending.payerPublicKey.toLowerCase()) {
      res.status(400).json({ error: "Signing publicKey does not match prepared payerPublicKey" });
      return;
    }

    // Consume nonce and always use server-stored authorization (prevents tampering)
    pendingAuths.delete(nonce);
    const auth = pending.authorization;

    const paymentPayload: PaymentPayload = {
      x402Version: 2,
      resource:    { url: pending.resourceUrl },
      accepted: {
        scheme:            "exact",
        network:           config.x402.network,
        asset:             config.x402.assetPackage,
        amount:            auth.value,
        payTo:             auth.to,
        maxTimeoutSeconds: config.x402.timeoutSeconds,
      },
      payload: {
        signature,
        publicKey:     signerPublicKey.trim(),
        authorization: auth,
      },
    };

    const paymentRequirements: PaymentRequirements = {
      scheme:            "exact",
      network:           config.x402.network,
      payTo:             auth.to,
      amount:            auth.value,
      asset:             config.x402.assetPackage,
      maxTimeoutSeconds: config.x402.timeoutSeconds,
      extra: {
        name:     config.x402.tokenName,
        version:  config.x402.tokenVersion,
        decimals: String(config.x402.tokenDecimals),
        symbol:   "WCSPR",
      },
    };

    let verifyData: { isValid: boolean; invalidReason?: string; invalidMessage?: string };
    try {
      verifyData = await facilitatorPost("/verify", { paymentPayload, paymentRequirements }) as any;
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
      return;
    }

    if (!verifyData.isValid) {
      res.status(400).json({
        error: `Verification rejected: ${verifyData.invalidReason} — ${verifyData.invalidMessage}`,
      });
      return;
    }

    let settleData: SettleResult;
    try {
      settleData = await facilitatorPost("/settle", { paymentPayload, paymentRequirements }) as SettleResult;
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
      return;
    }

    if (!settleData.success) {
      res.status(400).json({
        error: `Settlement failed: ${settleData.errorReason} — ${settleData.errorMessage}`,
      });
      return;
    }

    addSettlement({
      hash:       settleData.transaction,
      from:       settleData.payer || auth.from,
      to:         auth.to,
      amount:     auth.value,
      capability: "x402-direct",
      taskId:     "user-initiated",
      rail:       "x402",
    });

    res.json({
      success:         true,
      transactionHash: settleData.transaction,
      explorerLink:    `https://testnet.cspr.live/deploy/${settleData.transaction}`,
      network:         settleData.network,
      payer:           settleData.payer || auth.from,
    });
  } catch (err) { next(err); }
});

app.get("/x402/history", (_req: Request, res: Response, next: NextFunction) => {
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

// ── Boot (skipped when imported in tests) ─────────────────────────────────────

if (require.main === module) {
  app.listen(config.port, async () => {
    console.log(`[GuildNet] Backend running on port ${config.port}`);
    console.log(`[GuildNet] Network: ${config.casperChainName}`);
    console.log(`[GuildNet] TaskCoordinator: ${safeConfigRead(() => config.contracts.taskCoordinator) ?? "(unset)"}`);
    console.log(`[GuildNet] x402 Facilitator: ${config.x402FacilitatorUrl}`);
    console.log(`[GuildNet] SQLite DB: ${config.dbPath}`);

    try {
      await seedCoordinatorAgents();
    } catch (err) {
      console.warn(`[GuildNet] Agent seeding failed (non-fatal): ${err}`);
    }

    // Zero-gas CES event sync from Casper RPC at startup and every 5 minutes
    const runSync = async () => {
      try {
        const { synced, total } = await syncChainEventsFromRpc();
        if (synced > 0) {
          console.log(`[GuildNet] CES event sync complete: ${synced} new event(s), ${total} active agent(s)`);
        }
      } catch (err) {
        console.warn(`[GuildNet] On-chain event sync failed (non-fatal): ${err}`);
      }
    };

    runSync();
    const SYNC_INTERVAL_MS = 5 * 60 * 1000;
    setInterval(runSync, SYNC_INTERVAL_MS);
  });
}
