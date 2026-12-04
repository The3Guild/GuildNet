/**
 * coordinator.ts — GuildNet orchestration loop (Casper)
 *
 * Payment rail architecture (no double-payment):
 * - Task execution uses native CSPR escrow inside TaskCoordinator:
 *     create_task (user-funded TransactionV1) → hire_agent (GuildNet EIP-712)
 *     → A2A agent execution → complete_task (refund + AgentReputation)
 * - Direct user-to-agent WCSPR payments use CSPR.cloud x402 Facilitator
 *   explicitly via /x402/prepare → CSPR.click → /x402/submit (see x402.ts).
 *
 * EXECUTION MODEL: The coordinator is a pure dispatcher. It has NO inference
 * capability of its own — every unit of work is dispatched to a registered
 * agent's endpoint via a2a.ts. Capabilities with no registered agent fail
 * honestly and are reported in `failedCapabilities`.
 */

import crypto from "crypto";
import { config } from "./config";
import { csproCloudGet } from "./chain";
import {
  signTaskCoordinatorAuth,
  loadCoordinatorKey,
  type ExactCasperAuthorization,
} from "./x402";
import { dispatchToAgent } from "./a2a";
import { withRetry } from "./casperHandler";
import { addSettlement } from "./settlements";
import { getSyncCursor, setSyncCursor } from "./db";
import { saveTask } from "./taskStore";
import { recordReputationEvent } from "./reputation";
import {
  getAllAgents,
  getAgentsByCapability,
  recordAgentCompletion,
  recordAgentFailure,
  upsertChainAgent,
  deactivateAgent,
  updateAgentReputation,
  type AgentRecord,
} from "./agentStore";

// ── Lazy SDK import ───────────────────────────────────────────────────────────

let _sdk: any = null;

async function getSdk() {
  if (!_sdk) {
    const casperSdk = await import("casper-js-sdk");
    _sdk = (casperSdk as any).default ?? casperSdk;
  }
  return _sdk;
}

export { loadCoordinatorKey } from "./x402";

// ── Read-only on-chain queries (0 gas) ────────────────────────────────────────

export async function queryContractVar(varName: string): Promise<bigint | undefined> {
  const contractHash = config.contracts.taskCoordinator.replace(/^hash-/i, "");

  // Attempt 1 — direct Casper RPC via queryLatestGlobalState
  try {
    const sdk = await getSdk();
    const { RpcClient } = sdk;
    const { AxiosHandler } = await import("./casperHandler");
    const rpc = new RpcClient(new AxiosHandler(config.casperNodeRpc));
    const result = await rpc.queryLatestGlobalState(`hash-${contractHash}`, [varName]);
    const clv = result.storedValue?.clValue;
    if (clv?.ui64 !== undefined) {
      return BigInt(clv.ui64.toString());
    }
  } catch (err) {
    console.warn(`[Coordinator] RPC queryContractVar(${varName}) failed: ${err}`);
  }

  // Attempt 2 — CSPR.cloud named-keys API fallback
  try {
    const data = await csproCloudGet(
      `/contracts/${contractHash}/named-keys`,
    ) as { data?: Array<{ name: string; value: string }> };
    for (const entry of data.data ?? []) {
      if (entry.name === varName) {
        const parsed = JSON.parse(entry.value ?? "{}");
        const raw = parsed.parsed ?? parsed.parse ?? parsed.value;
        if (raw !== undefined) {
          return BigInt(String(raw));
        }
      }
    }
  } catch (err) {
    console.warn(`[Coordinator] CSPR.cloud queryContractVar(${varName}) failed: ${err}`);
  }

  return undefined;
}

/**
 * Resolve the active contract entity hash for an Odra contract package via
 * CSPR.cloud `/contract-packages/{hash}` (0 gas).
 */
async function resolveContractEntityHash(packageHash: string): Promise<string | null> {
  const clean = packageHash.replace(/^hash-/i, "").replace(/^package-/i, "");
  try {
    const data = await csproCloudGet(`/contract-packages/${clean}`) as any;
    const pkg = data?.data ?? data;
    const latest = pkg?.latest_version_contract_hash
      ?? pkg?.contract_hash
      ?? pkg?.contractHash
      ?? pkg?.versions?.[pkg.versions.length - 1]?.contract_hash;
    if (typeof latest === "string" && latest.length >= 64) {
      return latest.replace(/^hash-/i, "");
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

/**
 * Zero-gas on-chain event sync via Odra's Casper Event Standard (CES)
 * `events_length` and `events` dictionary URefs.
 *
 * Replaces the previous gas-burning `queryContractView` (which spent 2 CSPR
 * every 5 minutes and could not parse `runtime::ret()` transforms).
 */
export async function syncChainEventsFromRpc(): Promise<{ synced: number; total: number }> {
  let synced = 0;

  try {
    const registryPkg = config.contracts.agentRegistry.replace(/^hash-/i, "");
    const repPkg = config.contracts.agentReputation.replace(/^hash-/i, "");

    const [regEntity, repEntity] = await Promise.all([
      resolveContractEntityHash(registryPkg),
      resolveContractEntityHash(repPkg),
    ]);

    const sdk = await getSdk();
    const { RpcClient } = sdk;
    const { AxiosHandler } = await import("./casperHandler");
    const rpc = new RpcClient(new AxiosHandler(config.casperNodeRpc));

    if (regEntity) {
      synced += await syncContractCesEvents(rpc, regEntity, "registry");
    }
    if (repEntity) {
      synced += await syncContractCesEvents(rpc, repEntity, "reputation");
    }
  } catch (err) {
    console.warn(`[Coordinator] Zero-gas CES sync skipped (non-fatal): ${(err as Error).message}`);
  }

  return { synced, total: getAllAgents().length };
}

async function syncContractCesEvents(
  rpc: any,
  entityHash: string,
  kind: "registry" | "reputation",
): Promise<number> {
  let processed = 0;
  try {
    const lenRes = await rpc.queryLatestGlobalState(`hash-${entityHash}`, ["events_length"]);
    const rawLen = lenRes?.storedValue?.clValue?.ui32 ?? lenRes?.storedValue?.clValue?.ui64;
    if (rawLen === undefined) return 0;

    const totalEvents = Number(rawLen.toString());
    const cursor = getSyncCursor(entityHash);
    if (totalEvents <= cursor) return 0;

    const stateRootRes = await rpc.getStateRootHashLatest();
    const stateRootHash = stateRootRes?.stateRootHash?.toHex?.() ?? stateRootRes?.stateRootHash;
    if (!stateRootHash) return 0;

    // Fetch up to 50 new events per sync cycle to keep startup fast
    const end = Math.min(totalEvents, cursor + 50);
    for (let idx = cursor; idx < end; idx++) {
      try {
        const item = await rpc.getDictionaryItemByName(
          stateRootHash,
          `hash-${entityHash}`,
          "events",
          String(idx),
        );
        const bytesHex: string | undefined = item?.storedValue?.clValue?.bytes;
        if (bytesHex) {
          applyCesEventBytes(kind, bytesHex);
          processed++;
        }
      } catch {
        break;
      }
    }

    if (processed > 0) {
      setSyncCursor(entityHash, cursor + processed);
    }
  } catch {
    // Non-fatal: contract may not be reachable or dictionary not yet created
  }
  return processed;
}

/**
 * Best-effort CES binary event decoder for GuildNet events.
 * Odra CES payloads begin with a length-prefixed UTF-8 event name ("event_<Name>").
 */
export function applyCesEventBytes(kind: "registry" | "reputation", bytesHex: string): void {
  const buf = Buffer.from(bytesHex, "hex");
  if (buf.length < 8) return;

  let offset = 0;
  // Odra wraps CES event payload in a CLBytes length prefix (u32 LE)
  const outerLen = buf.readUInt32LE(offset);
  if (outerLen + 4 === buf.length) offset += 4;

  const readString = (): string | null => {
    if (offset + 4 > buf.length) return null;
    const len = buf.readUInt32LE(offset);
    offset += 4;
    if (offset + len > buf.length) return null;
    const str = buf.subarray(offset, offset + len).toString("utf8");
    offset += len;
    return str;
  };

  const readAddressHex = (): string | null => {
    if (offset + 33 > buf.length) return null;
    const tag = buf[offset];
    const hash = buf.subarray(offset + 1, offset + 33).toString("hex");
    offset += 33;
    return `${tag === 0 ? "00" : "01"}${hash}`;
  };

  const readU512 = (): string | null => {
    if (offset + 1 > buf.length) return null;
    const len = buf[offset];
    offset += 1;
    if (offset + len > buf.length) return null;
    let val = 0n;
    for (let i = len - 1; i >= 0; i--) {
      val = (val << 8n) | BigInt(buf[offset + i]);
    }
    offset += len;
    return val.toString();
  };

  const eventName = readString();
  if (!eventName) return;

  if (kind === "registry") {
    if (eventName === "event_AgentRegistered") {
      const agent = readAddressHex();
      const endpoint = readString();
      const capability = readString();
      const price = readU512();
      if (agent && endpoint && capability && price) {
        upsertChainAgent({ accountHash: agent, endpoint, capability, pricePerTask: price, active: true });
      }
    } else if (eventName === "event_AgentDeactivated") {
      const agent = readAddressHex();
      if (agent) deactivateAgent(agent);
    } else if (eventName === "event_ReputationUpdated") {
      const agent = readAddressHex();
      if (agent && offset + 4 <= buf.length) {
        const score = buf.readUInt32LE(offset);
        updateAgentReputation(agent, score);
      }
    }
  } else if (kind === "reputation" && eventName === "event_ReputationRecorded") {
    const agent = readAddressHex();
    if (!agent || offset + 8 + 4 + 8 + 8 > buf.length) return;
    const taskId = buf.readBigUInt64LE(offset).toString(); offset += 8;
    const score = buf.readUInt32LE(offset); offset += 4;
    const tasksCompleted = Number(buf.readBigUInt64LE(offset)); offset += 8;
    const tasksFailed = Number(buf.readBigUInt64LE(offset)); offset += 8;
    updateAgentReputation(agent, score);
    recordReputationEvent({
      agent,
      taskId,
      score,
      tasksCompleted,
      tasksFailed,
      success: tasksFailed === 0 || score >= 5000,
      timestamp: new Date().toISOString(),
    });
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TaskResult {
  taskId:              string;
  research?:           string;
  riskAnalysis?:       string;
  coding?:             string;
  design?:             string;
  audit?:              string;
  report:              string;
  customOutputs?:      Record<string, string>;
  failedCapabilities?: Array<{ capability: string; reason: string }>;
  agentsHired:         string[];
  txHashes:            string[];
  casperExplorerLinks: string[];
  onChain:             boolean;
}

// ── Agent discovery ───────────────────────────────────────────────────────────

export async function findAllAgents(): Promise<AgentRecord[]> {
  return getAllAgents();
}

async function findAgents(capability: string): Promise<AgentRecord[]> {
  const all = getAgentsByCapability(capability);
  const external = all.filter(a => a.source === "on-chain");
  if (external.length > 0) {
    console.log(`[Coordinator] ${capability}: ${external.length} on-chain agent(s) available`);
    return external;
  }
  return all;
}

// ── Build runtime args helper ─────────────────────────────────────────────────

export type ArgValue =
  | string
  | bigint
  | boolean
  | { type: "U512"; value: string }
  | { type: "Key"; value: string }
  | { type: "ByteArray"; value: Uint8Array }
  | { type: "Bytes"; value: Uint8Array }
  | { type: "PublicKey"; value: any }
  | { type: "OptionString"; value: string | null };

function normalizeAccountHashKey(raw: string): string {
  const clean = raw.trim().replace(/^account-hash-/i, "");
  const hex64 = clean.length === 66 && clean.startsWith("00") ? clean.slice(2) : clean;
  return `account-hash-${hex64}`;
}

function buildCLBytesArg(sdk: any, value: Uint8Array): any {
  const { CLValue, CLValueParser } = sdk;
  // Casper Bytes (List<U8> / CLBytes): try CLValueParser or ByteArray fallback
  const tag = 16;
  const len = value.length;
  const buf = new Uint8Array(1 + 4 + len);
  buf[0] = tag;
  new DataView(buf.buffer).setUint32(1, len, true);
  buf.set(value, 5);
  if (CLValueParser?.fromBytes) {
    try {
      return CLValueParser.fromBytes(buf).result;
    } catch {
      // fall through
    }
  }
  return CLValue.newCLByteArray(value);
}

export function buildArgs(
  sdk: any,
  namedArgs: Record<string, ArgValue>,
): any {
  const { Args, CLValue, Key, CLTypeString } = sdk;
  const args = Args.fromMap({});
  for (const [k, v] of Object.entries(namedArgs)) {
    if (typeof v === "string") {
      args.insert(k, CLValue.newCLString(v));
    } else if (typeof v === "bigint") {
      args.insert(k, CLValue.newCLUint64(v));
    } else if (typeof v === "boolean") {
      args.insert(k, CLValue.newCLValueBool(v));
    } else if (typeof v === "object" && "type" in v) {
      switch (v.type) {
        case "U512":
          args.insert(k, CLValue.newCLUInt512(v.value));
          break;
        case "Key":
          args.insert(k, CLValue.newCLKey(Key.newKey(normalizeAccountHashKey(v.value))));
          break;
        case "ByteArray":
          args.insert(k, CLValue.newCLByteArray(v.value));
          break;
        case "Bytes":
          args.insert(k, buildCLBytesArg(sdk, v.value));
          break;
        case "PublicKey":
          args.insert(k, CLValue.newCLPublicKey(v.value));
          break;
        case "OptionString":
          args.insert(
            k,
            CLValue.newCLOption(
              v.value !== null ? CLValue.newCLString(v.value) : null,
              CLTypeString,
            ),
          );
          break;
      }
    }
  }
  return args;
}

// ── VmCasperV2 runtime patch for payable entry points ─────────────────────────

function patchRuntimeForPayable(
  builder: any,
  transferredValueMotes: bigint,
): void {
  const target = builder._invocationTarget ?? builder._transactionInvocationTarget;
  if (!target?.stored?.runtime) return;

  const runtime = target.stored.runtime;
  const tv = transferredValueMotes;

  runtime.toBytes = function () {
    const variantBytes = new Uint8Array(10);
    variantBytes[0] = 0x01; // VmCasperV2 tag
    const view = new DataView(variantBytes.buffer);
    const val = BigInt(tv);
    view.setUint32(1, Number(val & 0xffffffffn), true);
    view.setUint32(5, Number(val >> 32n), true);

    const result = new Uint8Array(4 + 2 + 4 + variantBytes.length);
    const rv = new DataView(result.buffer);
    rv.setUint32(0, 1, true);
    rv.setUint16(4, 0, true);
    rv.setUint32(6, 10, true);
    result.set(variantBytes, 10);
    return result;
  };

  // Return a plain object (NOT a double-encoded JSON string)
  runtime.toJSON = function () {
    return {
      VmCasperV2: {
        transferred_value: Number(tv),
        seed: null,
      },
    };
  };
}

// ── Build an unsigned deploy / TransactionV1 JSON for wallet signing ──────────

export async function buildDeployJSON(
  entryPoint: string,
  namedArgs: Record<string, ArgValue>,
  contractHash: string,
  initiatorPublicKeyHex: string,
  paymentMotes?: bigint,
  legacy?: boolean,
  transferredValue?: bigint,
): Promise<object> {
  const sdk = await getSdk();
  const { PublicKey, ContractCallBuilder } = sdk;

  const args = buildArgs(sdk, namedArgs);
  const cleanHash = contractHash.replace(/^hash-/i, "").replace(/^package-/i, "");

  const builder = new ContractCallBuilder()
    .from(PublicKey.fromHex(initiatorPublicKeyHex))
    .chainName(config.casperChainName)
    .payment(Number(paymentMotes ?? config.taskBudgetMotes), 1)
    .byPackageHash(cleanHash)
    .entryPoint(entryPoint)
    .runtimeArgs(args);

  // Payable calls MUST use TransactionV1 (legacy Casper 1.5 Deploy cannot attach transferred_value)
  const useLegacy = transferredValue && transferredValue > 0n ? false : Boolean(legacy);

  if (transferredValue && transferredValue > 0n) {
    patchRuntimeForPayable(builder, transferredValue);
  }

  const tx = useLegacy ? builder.buildFor1_5() : builder.build();
  return tx.toJSON();
}

// ── On-chain contract calls (casper-js-sdk) ────────────────────────────────────

export async function callContractEntry(
  entryPoint: string,
  namedArgs: Record<string, ArgValue>,
  paymentMotes?: bigint,
  contractOverride?: string,
  transferredValue?: bigint,
): Promise<string> {
  const sdk = await getSdk();
  const { RpcClient, Transaction } = sdk;
  const { AxiosHandler } = await import("./casperHandler");

  const { key } = await loadCoordinatorKey();
  const rpc = new RpcClient(new AxiosHandler(config.casperNodeRpc));

  const contractHash = (contractOverride ?? config.contracts.taskCoordinator).replace(/^hash-/i, "");

  const entityHash = await resolveContractEntityHash(contractHash);
  if (!entityHash) {
    console.warn(`[Coordinator] Pre-flight check could not resolve package ${contractHash.slice(0, 16)}… via CSPR.cloud — proceeding with RPC call`);
  }

  const payment = paymentMotes ?? config.taskBudgetMotes;
  const deployJSON = await buildDeployJSON(
    entryPoint,
    namedArgs,
    contractHash,
    key.publicKey.toHex(),
    payment,
    false,
    transferredValue,
  );

  const transaction = Transaction.fromJSON(deployJSON);
  transaction.sign(key);

  const result = await withRetry(
    () => rpc.putTransaction(transaction) as Promise<{ transactionHash: { toHex(): string } }>,
    `putTransaction(${entryPoint})`,
    3,
    3000,
  );
  const hash = result.transactionHash.toHex();

  console.log(`[Coordinator] ✓ ${entryPoint} → ${hash}`);
  await waitForTransaction(rpc, hash);
  return hash;
}

async function pollDeployConfirmation(
  rpc: { getDeploy(h: string): Promise<unknown> },
  hash: string,
): Promise<{ confirmed: boolean; errorMessage?: string }> {
  const MAX_ATTEMPTS = 20;
  const POLL_INTERVAL_MS = 4000;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    try {
      const info = await rpc.getDeploy(hash) as any;
      const exec = info.executionInfo;
      if (exec?.blockHeight && exec.blockHeight > 0) {
        return { confirmed: true, errorMessage: exec.executionResult?.errorMessage };
      }
      const v1 = info.executionResultsV1;
      if (Array.isArray(v1) && v1.length > 0) {
        const failure = v1[0].result?.failure;
        return { confirmed: true, errorMessage: failure ? failure.errorMessage : undefined };
      }
    } catch {
      // Transient RPC error — keep polling
    }
  }
  return { confirmed: false };
}

export interface SubmitSignedResult {
  hash:          string;
  confirmed:     boolean;
  errorMessage?: string;
}

export async function submitSignedDeploy(signedDeployJSON: object): Promise<SubmitSignedResult> {
  const sdk = await getSdk();
  const { Deploy, Transaction, RpcClient } = sdk;
  const { AxiosHandler } = await import("./casperHandler");
  const rpc = new RpcClient(new AxiosHandler(config.casperNodeRpc));

  const json = signedDeployJSON as any;
  const isLegacyDeploy = !!(json.body && json.header && json.approvals);

  if (isLegacyDeploy) {
    const deploy = Deploy.fromJSON(signedDeployJSON);
    const result = await withRetry(
      () => rpc.putDeploy(deploy) as Promise<{ deployHash: { toHex(): string } }>,
      "putDeploy(signed)",
      3,
      3000,
    );
    const hash = result.deployHash.toHex();
    const { confirmed, errorMessage } = await pollDeployConfirmation(rpc, hash);
    return { hash, confirmed, errorMessage };
  }

  const transaction = Transaction.fromJSON(signedDeployJSON);
  const result = await withRetry(
    () => rpc.putTransaction(transaction) as Promise<{ transactionHash: { toHex(): string } }>,
    "putTransaction(signed)",
    3,
    3000,
  );
  const hash = result.transactionHash.toHex();
  const { confirmed, errorMessage } = await pollTransactionConfirmation(rpc, hash);
  return { hash, confirmed, errorMessage };
}

async function pollTransactionConfirmation(
  rpc: { getTransactionByTransactionHash(h: string): Promise<unknown> },
  hash: string,
): Promise<{ confirmed: boolean; errorMessage?: string }> {
  const MAX_ATTEMPTS = 20;
  const POLL_INTERVAL_MS = 4000;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    try {
      const info = await rpc.getTransactionByTransactionHash(hash) as any;
      const exec = info.executionInfo;
      if (exec?.blockHeight && exec.blockHeight > 0 && exec.executionResult) {
        return { confirmed: true, errorMessage: exec.executionResult.errorMessage };
      }
    } catch {
      // Continue polling
    }
  }
  return { confirmed: false };
}

async function waitForTransaction(
  rpc: { getTransactionByTransactionHash(h: string): Promise<unknown> },
  hash: string,
): Promise<void> {
  const MAX_ATTEMPTS = 60;
  const POLL_INTERVAL_MS = 4000;

  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));
    try {
      const info = await rpc.getTransactionByTransactionHash(hash) as any;
      const exec = info.executionInfo;
      if (exec?.blockHeight && exec.blockHeight > 0 && exec.executionResult) {
        if (exec.executionResult.errorMessage) {
          throw new Error(`Casper transaction failed on-chain: ${exec.executionResult.errorMessage}`);
        }
        return;
      }
    } catch (e) {
      const msg = (e as Error).message ?? "";
      if (msg.startsWith("Casper transaction failed")) throw e;
    }
  }
  throw new Error(`Transaction ${hash} not confirmed after ${(MAX_ATTEMPTS * POLL_INTERVAL_MS) / 1000}s`);
}

// ── Agent execution: A2A dispatch ONLY (no internal inference) ─────────────────

/**
 * Dispatch work to the capability's top agent. Never substitutes output of
 * its own. Returns { ok, output } — failures are recorded by the caller in
 * result.failedCapabilities and the agent is flagged on-chain (if hired).
 */
async function callAgent(
  capability:      string,
  taskDescription: string,
  taskId:          bigint,
  context = "",
  agent?:          AgentRecord,
): Promise<{ ok: boolean; output: string; reason: string }> {
  if (!agent) {
    const reason = `no registered agent for capability "${capability}"`;
    console.warn(`[Coordinator] ✗ ${reason}`);
    return { ok: false, output: "", reason };
  }

  const dispatch = await dispatchToAgent(agent, capability, taskDescription, String(taskId), context);
  if (!dispatch.ok) {
    console.warn(`[Coordinator] ✗ A2A ${capability} failed: ${dispatch.reason}`);
    return { ok: false, output: "", reason: dispatch.reason ?? "unknown" };
  }
  return { ok: true, output: dispatch.output, reason: "" };
}

// ── Single-rail on-chain hire & escrow payout (NO duplicate x402 payment) ────

async function hireAgentOnChain(
  agent:  AgentRecord,
  taskId: bigint,
  result: TaskResult,
): Promise<boolean> {
  try {
    await getSdk();
    const coordinator = await loadCoordinatorKey();

    const now         = Math.floor(Date.now() / 1000);
    const validAfter  = String(now - 60);
    const validBefore = String(now + config.x402.timeoutSeconds);
    const nonce       = crypto.randomBytes(32).toString("hex");

    const authorization: ExactCasperAuthorization = {
      from:        coordinator.accountHash,
      to:          agent.accountHash,
      value:       agent.pricePerTask,
      validAfter,
      validBefore,
      nonce,
    };

    // Sign with the TaskCoordinator's exact EIP-712 domain ("GuildNet") & TransferAuthorization struct
    const { signature: sigHex } = await signTaskCoordinatorAuth(authorization);
    const sigBytes = new Uint8Array(Buffer.from(sigHex, "hex"));

    const nonceBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      nonceBytes[i] = parseInt(nonce.slice(i * 2, i * 2 + 2), 16);
    }

    const hireHash = await callContractEntry("hire_agent", {
      task_id:      taskId,
      agent:        { type: "Key", value: agent.accountHash },
      value:        { type: "U512", value: agent.pricePerTask },
      valid_after:  BigInt(validAfter),
      valid_before: BigInt(validBefore),
      nonce:        { type: "ByteArray", value: nonceBytes },
      public_key:   { type: "PublicKey", value: coordinator.publicKey },
      signature:    { type: "Bytes", value: sigBytes },
    });

    result.agentsHired.push(agent.accountHash);
    result.txHashes.push(hireHash);
    result.casperExplorerLinks.push(`https://testnet.cspr.live/transaction/${hireHash}`);

    addSettlement({
      hash:       hireHash,
      from:       coordinator.accountHash,
      to:         agent.accountHash,
      amount:     agent.pricePerTask,
      capability: agent.capability,
      taskId:     String(taskId),
      rail:       "escrow",
    });

    return true;
  } catch (err) {
    console.warn(`[Coordinator] hire_agent for ${agent.capability} failed (non-fatal): ${err}`);
    return false;
  }
}

/**
 * Flag a hired agent as failed on a completed task (on-chain + SQLite).
 */
export async function flagAgentFailureOnChain(
  taskId: bigint,
  agentAccountHash: string,
): Promise<{ txHash?: string; onChain: boolean }> {
  let txHash: string | undefined;
  let onChain = false;

  try {
    txHash = await callContractEntry("flag_agent_failure", {
      task_id: taskId,
      agent:   { type: "Key", value: agentAccountHash },
    });
    onChain = true;
  } catch (err) {
    console.warn(`[Coordinator] flag_agent_failure failed on-chain (recording locally): ${err}`);
  }

  recordAgentFailure(agentAccountHash, String(taskId), txHash);
  return { txHash, onChain };
}

// ── Complete task on-chain ───────────────────────────────────────────────────

async function completeTaskOnChain(
  taskId:              bigint,
  resultHash:          string | null,
  succeededAgents:     AgentRecord[],
  failedHiredAgents:   AgentRecord[],
): Promise<void> {
  let completeHash: string | undefined;
  try {
    completeHash = await callContractEntry("complete_task", {
      task_id:     taskId,
      result_hash: { type: "OptionString", value: resultHash },
    });
    console.log(`[Coordinator] Task ${taskId} completed on-chain. Result hash: ${resultHash}`);
  } catch (err) {
    console.warn(`[Coordinator] complete_task failed (non-fatal): ${err}`);
  }

  for (const agent of succeededAgents) {
    recordAgentCompletion(agent.accountHash, String(taskId), completeHash);
  }

  for (const agent of failedHiredAgents) {
    await flagAgentFailureOnChain(taskId, agent.accountHash);
  }
}

// ── Audit verdict parsing ─────────────────────────────────────────────────────

interface AuditVerdict {
  verdict:        "PASS" | "FAIL" | "NEEDS_REVISION";
  findings:       string[];
  // Optional per-capability verdicts. If absent, the top-level verdict applies
  // to all hired non-audit agents.
  agentVerdicts?: Record<string, "PASS" | "FAIL" | "NEEDS_REVISION">;
}

/**
 * Parse the audit agent's structured JSON response.
 * Accepts three shapes to be robust against minor agent formatting variations:
 *   1. { verdict, findings, agentVerdicts? }                  (canonical)
 *   2. { verdict, findings: "string" }                        (loose)
 *   3. Free-text with PASS/FAIL/NEEDS_REVISION anywhere       (fallback)
 * Returns null only when the audit output is entirely unparseable.
 */
function parseAuditVerdict(raw: string): AuditVerdict | null {
  // Strip markdown fences
  const cleaned = raw.replace(/^```[a-z]*\n?/gm, "").replace(/^```\n?/gm, "").trim();

  // Attempt JSON parse (may be wrapped in prose — find the first {...})
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      const v = String(obj.verdict ?? "").toUpperCase();
      if (v === "PASS" || v === "FAIL" || v === "NEEDS_REVISION") {
        const findings = Array.isArray(obj.findings)
          ? (obj.findings as string[]).map(String)
          : typeof obj.findings === "string"
            ? [obj.findings]
            : [];
        const agentVerdicts = obj.agentVerdicts && typeof obj.agentVerdicts === "object"
          ? (obj.agentVerdicts as Record<string, string>)
          : undefined;
        return {
          verdict: v as AuditVerdict["verdict"],
          findings,
          agentVerdicts: agentVerdicts as AuditVerdict["agentVerdicts"],
        };
      }
    } catch { /* fall through */ }
  }

  // Plain-text fallback: scan for verdict keyword
  const upper = cleaned.toUpperCase();
  if (upper.includes("FAIL"))              return { verdict: "FAIL", findings: [cleaned.slice(0, 300)] };
  if (upper.includes("NEEDS_REVISION"))    return { verdict: "NEEDS_REVISION", findings: [cleaned.slice(0, 300)] };
  if (upper.includes("PASS"))             return { verdict: "PASS", findings: [] };

  return null;
}



export function computeTaskResultHash(result: Pick<TaskResult, "research" | "riskAnalysis" | "coding" | "design" | "audit" | "report" | "customOutputs">): string {
  const payload = JSON.stringify({
    research:      result.research || undefined,
    riskAnalysis:  result.riskAnalysis || undefined,
    coding:        result.coding || undefined,
    design:        result.design || undefined,
    audit:         result.audit || undefined,
    report:        result.report || undefined,
    customOutputs: result.customOutputs && Object.keys(result.customOutputs).length > 0
      ? result.customOutputs
      : undefined,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

// ── Main orchestration loop ───────────────────────────────────────────────────

let _nextTaskId = 0n;

export async function runCoordinator(
  taskDescription: string,
  capabilities: string[] = ["research", "risk", "audit", "report"],
  preCreatedTaskId?: bigint,
  lockedAgents?: Array<{ capability: string; accountHash: string; endpoint: string; price: string }>,
): Promise<TaskResult> {
  const result: TaskResult = {
    taskId:              "",
    report:              "",
    agentsHired:         [],
    txHashes:            [],
    casperExplorerLinks: [],
    onChain:             false,
  };

  let TASK_ID: bigint;
  let onChain = false;

  if (preCreatedTaskId !== undefined) {
    TASK_ID = preCreatedTaskId;
    onChain = true;
    result.onChain = true;
    console.log(`[Coordinator] Using pre-created task ID ${TASK_ID} (user-funded, delegated)`);
  } else {
    try {
      TASK_ID = (await queryContractVar("task_count")) ?? _nextTaskId++;
    } catch {
      TASK_ID = _nextTaskId++;
    }

    try {
      const createHash = await withRetry(
        () => callContractEntry("create_task", {
          description:             taskDescription,
          delegate_to_coordinator: true,
        }, config.taskBudgetMotes, undefined, config.taskBudgetMotes),
        "create_task",
        2,
        5000,
      );
      result.casperExplorerLinks.push(`https://testnet.cspr.live/transaction/${createHash}`);
      onChain = true;
      result.onChain = true;
    } catch (err) {
      console.warn(`[Coordinator] create_task failed — proceeding without on-chain task: ${err}`);
    }
  }

  result.taskId = String(TASK_ID);

  // Discover best agent per capability — or use the locked set from the
  // prepare session (which has already been endpoint-probed and budgeted).
  const agentMap: Partial<Record<string, AgentRecord>> = {};

  if (lockedAgents && lockedAgents.length > 0) {
    // Use the locked set directly — no re-discovery, no race condition
    for (const la of lockedAgents) {
      const record = getAllAgents().find(a => a.accountHash === la.accountHash);
      if (record) {
        agentMap[la.capability] = record;
      } else {
        // Agent deregistered between prepare and execute — skip gracefully
        console.warn(`[Coordinator] Locked agent ${la.accountHash.slice(0, 14)}… for "${la.capability}" no longer in store — skipping`);
      }
    }
    console.log(`[Coordinator] Using ${Object.keys(agentMap).length} locked agent(s) from session`);
  } else {
    // No session — discover fresh from the store
    await Promise.all(capabilities.map(async cap => {
      const found = await findAgents(cap);
      if (found[0]) agentMap[cap] = found[0];
    }));
  }

  const succeededAgents: AgentRecord[] = [];
  const failedHiredAgents: AgentRecord[] = [];
  const failedCapabilities: Array<{ capability: string; reason: string }> = [];

  // Helper: hire BEFORE executing; only credit completion when hire & execution
  // both succeeded. Execution is A2A-only — no internal inference fallback.
  async function hireAndExecute(cap: string, context = ""): Promise<string> {
    const agent = agentMap[cap];
    let hired = false;
    if (agent && onChain) {
      hired = await hireAgentOnChain(agent, TASK_ID, result);
    }
    const dispatch = await callAgent(cap, taskDescription, TASK_ID, context, agent);
    if (dispatch.ok) {
      if (agent && hired) succeededAgents.push(agent);
      return dispatch.output;
    }

    failedCapabilities.push({ capability: cap, reason: dispatch.reason });
    if (agent && hired) failedHiredAgents.push(agent);
    return "";
  }

  // Wave 1: independent capabilities (parallel)
  const dependents = ["risk", "audit", "report"];
  const wave1 = capabilities.filter(c => !dependents.includes(c));

  if (wave1.length) {
    const outputs = await Promise.all(wave1.map(c => hireAndExecute(c, "")));
    for (let i = 0; i < wave1.length; i++) {
      const cap = wave1[i];
      const output = outputs[i];
      if (!output) continue;
      if (cap === "research")     result.research = output;
      else if (cap === "coding") result.coding   = output;
      else if (cap === "design") result.design   = output;
      else {
        result.customOutputs = result.customOutputs ?? {};
        result.customOutputs[cap] = output;
      }
    }
  }

  // Wave 2: risk (depends on research)
  if (capabilities.includes("risk")) {
    result.riskAnalysis = await hireAndExecute("risk", (result.research ?? "").slice(0, 1500));
  }

  // Wave 3: audit (depends on research + risk)
  if (capabilities.includes("audit")) {
    const ctx = [result.research?.slice(0, 600), result.riskAnalysis?.slice(0, 600)]
      .filter(Boolean).join("\n\n");
    result.audit = await hireAndExecute("audit", ctx);
  }

  // Wave 4: report (depends on all above)
  if (capabilities.includes("report")) {
    const ctx = [
      result.research?.slice(0, 1000),
      result.riskAnalysis?.slice(0, 800),
      result.audit?.slice(0, 500),
      ...(result.customOutputs ? Object.entries(result.customOutputs).map(([k, v]) => `[${k}]\n${v.slice(0, 500)}`) : []),
    ].filter(Boolean).join("\n\n");
    result.report = await hireAndExecute("report", ctx);
  }

  if (failedCapabilities.length > 0) {
    result.failedCapabilities = failedCapabilities;
    console.warn(`[Coordinator] ${failedCapabilities.length}/${capabilities.length} capabilities failed: ${failedCapabilities.map(f => f.capability).join(", ")}`);
  }

  // ── Apply audit verdict to per-agent completion/failure records ───────────
  // If an audit agent ran and returned a parseable verdict, that verdict gates
  // which agents receive record_completion vs flag_agent_failure on-chain.
  if (result.audit) {
    const verdict = parseAuditVerdict(result.audit);
    if (verdict) {
      console.log(`[Coordinator] Audit verdict: ${verdict.verdict} — ${verdict.findings.slice(0, 2).join("; ")}`);

      if (verdict.verdict === "FAIL") {
        // All non-audit hired agents are marked failed — move succeeded → failed
        const auditCap = "audit";
        const toFlag = succeededAgents.filter(a => a.capability !== auditCap);
        const auditAgent = succeededAgents.find(a => a.capability === auditCap);

        succeededAgents.length = 0;
        if (auditAgent) succeededAgents.push(auditAgent); // audit agent did its job
        failedHiredAgents.push(...toFlag);

        result.failedCapabilities = [
          ...(result.failedCapabilities ?? []),
          ...toFlag.map(a => ({
            capability: a.capability,
            reason:     `audit verdict FAIL: ${verdict.findings[0] ?? "quality below threshold"}`,
          })),
        ];
        console.warn(`[Coordinator] Audit FAIL — flagging ${toFlag.length} agent(s) on-chain`);

      } else if (verdict.agentVerdicts) {
        // Per-capability verdicts: demote individual failed agents
        for (const [cap, capVerdict] of Object.entries(verdict.agentVerdicts)) {
          if (capVerdict === "FAIL") {
            const idx = succeededAgents.findIndex(a => a.capability === cap);
            if (idx !== -1) {
              const [agent] = succeededAgents.splice(idx, 1);
              failedHiredAgents.push(agent);
              result.failedCapabilities = [
                ...(result.failedCapabilities ?? []),
                { capability: cap, reason: `audit verdict FAIL for ${cap}` },
              ];
            }
          }
        }
      }
      // PASS or NEEDS_REVISION with no per-agent demotions: all succeeded agents keep their completion
    } else {
      console.warn("[Coordinator] Audit agent responded but verdict could not be parsed — using A2A success as fallback");
    }
  }

  // Nothing delivered at all — close the task with NO result hash so the
  // user's unspent escrow is refunded. Do not fabricate a report.
  const nothingDelivered =
    !result.research && !result.riskAnalysis && !result.coding &&
    !result.design && !result.audit && !result.report &&
    !result.customOutputs;

  if (nothingDelivered) {
    console.error("[Coordinator] ✗ No capability delivered — closing task with refund, no result stored");
    if (onChain) {
      await completeTaskOnChain(TASK_ID, null, [], failedHiredAgents);
    }
    result.onChain = onChain;

    // Persist the failed task for history
    try {
      saveTask({
        taskId:              result.taskId,
        description:         taskDescription,
        capabilities,
        agentsHired:         result.agentsHired,
        txHashes:            result.txHashes,
        casperExplorerLinks: result.casperExplorerLinks,
        onChain:             result.onChain,
        status:              "completed",
        createdAt:           Date.now(),
        // No outputs — every capability failed
      });
    } catch (e) {
      console.warn(`[Coordinator] Failed to persist task: ${e}`);
    }

    return result;
  }

  // Complete on-chain + update reputation
  if (onChain) {
    const resultHash = computeTaskResultHash(result);
    await completeTaskOnChain(TASK_ID, resultHash, succeededAgents, failedHiredAgents);
  }

  // Persist task to SQLite
  try {
    saveTask({
      taskId:              result.taskId,
      description:         taskDescription,
      capabilities,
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
      customOutputs:       result.customOutputs,
      status:              "completed",
      createdAt:           Date.now(),
    });
  } catch (e) {
    console.warn(`[Coordinator] Failed to persist task: ${e}`);
  }

  return result;
}
