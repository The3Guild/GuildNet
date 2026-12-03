/**
 * x402.ts — Casper EIP-712 signing & x402 Facilitator client
 *
 * Explicitly separates the two distinct EIP-712 domains:
 *
 * 1. TaskCoordinator (on-chain native CSPR escrow):
 *    - Domain:  { name: "GuildNet", version: "1", chain_name, contract_package_hash: <TaskCoordinator> }
 *    - Struct:  TransferAuthorization(bytes32 from,bytes32 to,uint256 value,uint64 valid_after,uint64 valid_before,bytes32 nonce)
 *    - Computed via @casper-ecosystem/casper-eip-712 to match smart-contract/src/x402.rs byte-for-byte.
 *
 * 2. CSPR.cloud x402 Facilitator (direct CEP-18 WCSPR transfer):
 *    - Domain:  { name: "Wrapped CSPR", version: "1", chain_name: "casper:casper-test", contract_package_hash: <WCSPR> }
 *    - Struct:  TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)
 *    - Used for optional direct user-to-agent payments via /x402/prepare → CSPR.click → /x402/submit.
 */

import crypto from "crypto";
import { keccak_256 } from "@noble/hashes/sha3";
import {
  CASPER_DOMAIN_TYPES,
  TransferAuthorizationTypes,
  buildDomain,
  hashTypedData,
} from "@casper-ecosystem/casper-eip-712";
import { config } from "./config";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ExactCasperAuthorization {
  from:         string;   // payer account-hash  "00<64 hex>"
  to:           string;   // payee account-hash  "00<64 hex>"
  value:        string;   // token amount in base units (decimal string)
  validAfter:   string;   // unix seconds (string)
  validBefore:  string;   // unix seconds (string)
  nonce:        string;   // 32-byte random hex (64 chars)
}

export interface ExactCasperPayload {
  signature:     string;  // 65-byte EIP-712 sig hex (130 chars)
  publicKey:     string;  // full Casper pubkey hex with algo prefix
  authorization: ExactCasperAuthorization;
}

export interface PaymentPayload {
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
  payload: ExactCasperPayload;
}

export interface PaymentRequirements {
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

export interface SettleResult {
  success:       boolean;
  transaction:   string;
  network:       string;
  payer:         string;
  errorReason?:  string;
  errorMessage?: string;
}

export interface SignedAuthorization {
  signature:     string;
  publicKey:     string;
  authorization: ExactCasperAuthorization;
}

export interface SettleX402Result {
  hash:        string;
  from:        string;
  to:          string;
  amount:      string;
  resourceUrl: string;
}

// ── Validation & encoding helpers ────────────────────────────────────────────

const ACCOUNT_HASH_RE = /^00[0-9a-f]{64}$/i;

export function isValidAccountHash(hash: string): boolean {
  return ACCOUNT_HASH_RE.test(hash);
}

function keccak256(data: Buffer): Buffer {
  return Buffer.from(keccak_256(data));
}

function stripAccountPrefix(value: string): string {
  const clean = value.replace(/^0x/i, "").replace(/^account-hash-/i, "");
  return clean.length === 66 && clean.startsWith("00") ? clean.slice(2) : clean;
}

function encodeBytes32(value: string): Buffer {
  const hex = value.replace(/^0x/i, "");
  return Buffer.from(hex.padStart(64, "0"), "hex");
}

function encodeUint256(value: string): Buffer {
  const n = BigInt(value);
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex");
}

function encodeAddress(value: string): Buffer {
  return Buffer.from(stripAccountPrefix(value).padStart(64, "0"), "hex");
}

/**
 * Convert a Casper public key hex ("01..." or "02...") to a "00<64hex>" account hash.
 */
export async function publicKeyToAccountHash(publicKeyHex: string): Promise<string> {
  const casper = await import("casper-js-sdk");
  const { PublicKey } = (casper as any).default ?? casper;
  const pubKey = PublicKey.fromHex(publicKeyHex.trim());
  return "00" + pubKey.accountHash().toHex();
}

// ── Coordinator key loading ──────────────────────────────────────────────────

interface CoordinatorKey {
  key:         any;
  publicKey:   any;
  accountHash: string; // "00" + 64 hex
}

let _cachedKey: CoordinatorKey | null = null;

export async function loadCoordinatorKey(): Promise<CoordinatorKey> {
  if (_cachedKey) return _cachedKey;

  const casper = await import("casper-js-sdk");
  const { KeyAlgorithm, PrivateKey } = (casper as any).default ?? casper;
  const fs = await import("fs/promises");

  let pem: string;
  try {
    pem = await fs.readFile(config.coordinatorKeyPath, "utf-8");
  } catch {
    throw new Error(
      `[x402] Coordinator key not found at ${config.coordinatorKeyPath}. Generate one with: casper-client keygen ${config.coordinatorKeyPath.replace("/secret_key.pem", "")}`,
    );
  }
  const algo = config.coordinatorKeyAlgo === "secp256k1"
    ? KeyAlgorithm.SECP256K1
    : KeyAlgorithm.ED25519;
  let key: any;
  try {
    key = PrivateKey.fromPem(pem, algo);
  } catch {
    throw new Error(`[x402] Failed to parse coordinator key at ${config.coordinatorKeyPath} as ${config.coordinatorKeyAlgo}`);
  }

  const accountHash = "00" + key.publicKey.accountHash().toHex();
  _cachedKey = { key, publicKey: key.publicKey, accountHash };
  return _cachedKey;
}

export async function getPayerAccountHash(): Promise<string> {
  const { accountHash } = await loadCoordinatorKey();
  return accountHash;
}

// ── 1. TaskCoordinator EIP-712 digest & signing (matches smart-contract/src/x402.rs) ──

/**
 * Compute the exact 32-byte EIP-712 digest verified by `TaskCoordinator.hire_agent`
 * (`smart-contract/src/x402.rs`).
 */
export function buildTaskCoordinatorDigest(
  auth: ExactCasperAuthorization,
  chainName: string = config.casperChainName,
  taskCoordinatorPackageHash?: string,
): Buffer {
  const pkgHex = (taskCoordinatorPackageHash ?? config.contracts.taskCoordinator)
    .replace(/^hash-/i, "")
    .replace(/^package-/i, "")
    .replace(/^0x/i, "")
    .padStart(64, "0");

  const fromHex  = "0x" + stripAccountPrefix(auth.from).padStart(64, "0");
  const toHex    = "0x" + stripAccountPrefix(auth.to).padStart(64, "0");
  const nonceHex = "0x" + auth.nonce.replace(/^0x/i, "").padStart(64, "0");

  const raw = hashTypedData(
    buildDomain("GuildNet", "1", chainName, "0x" + pkgHex),
    TransferAuthorizationTypes,
    "TransferAuthorization",
    {
      from:         fromHex,
      to:           toHex,
      value:        BigInt(auth.value),
      valid_after:  BigInt(auth.validAfter),
      valid_before: BigInt(auth.validBefore),
      nonce:        nonceHex,
    },
    { domainTypes: CASPER_DOMAIN_TYPES },
  );

  return Buffer.from(raw);
}

/**
 * Sign a `TaskCoordinator.hire_agent` TransferAuthorization using the coordinator key.
 */
export async function signTaskCoordinatorAuth(
  auth: ExactCasperAuthorization,
  taskCoordinatorPackageHash?: string,
): Promise<SignedAuthorization> {
  const { key, publicKey } = await loadCoordinatorKey();
  const digest = buildTaskCoordinatorDigest(auth, config.casperChainName, taskCoordinatorPackageHash);
  const signature = await key.signAndAddAlgorithmBytes(digest);

  return {
    signature:     Buffer.from(signature).toString("hex"),
    publicKey:     publicKey.toHex(),
    authorization: auth,
  };
}

// ── 2. CSPR.cloud x402 Facilitator (CEP-18 WCSPR) digest & signing ──────────

/**
 * Compute the EIP-712 typed-data hash for CSPR.cloud x402 Facilitator
 * (Wrapped CSPR `TransferWithAuthorization`).
 */
export function buildEIP712Digest(
  auth:          ExactCasperAuthorization,
  tokenName?:    string,
  tokenVersion?: string,
  network?:      string,
  assetPackage?: string,
): Buffer {
  const DOMAIN_TYPE_HASH = keccak256(
    Buffer.from(
      "EIP712Domain(string name,string version,string chain_name,bytes32 contract_package_hash)",
    ),
  );

  const assetHex = (assetPackage ?? config.x402.assetPackage).replace(/^0x/i, "").padStart(64, "0");
  const resolvedName    = tokenName    ?? config.x402.tokenName;
  const resolvedVersion = tokenVersion ?? config.x402.tokenVersion;
  const resolvedNetwork = network      ?? config.x402.network;

  const domainSeparator = keccak256(
    Buffer.concat([
      DOMAIN_TYPE_HASH,
      keccak256(Buffer.from(resolvedName)),
      keccak256(Buffer.from(resolvedVersion)),
      keccak256(Buffer.from(resolvedNetwork)),
      Buffer.from(assetHex, "hex"),
    ]),
  );

  const TYPE_HASH = keccak256(
    Buffer.from(
      "TransferWithAuthorization(address from,address to,uint256 value," +
      "uint256 validAfter,uint256 validBefore,bytes32 nonce)",
    ),
  );

  const messageHash = keccak256(
    Buffer.concat([
      TYPE_HASH,
      encodeAddress(auth.from),
      encodeAddress(auth.to),
      encodeUint256(auth.value),
      encodeUint256(auth.validAfter),
      encodeUint256(auth.validBefore),
      encodeBytes32(auth.nonce),
    ]),
  );

  return keccak256(
    Buffer.concat([
      Buffer.from("1901", "hex"),
      domainSeparator,
      messageHash,
    ]),
  );
}

/**
 * Sign a CSPR.cloud x402 Facilitator WCSPR authorization with the coordinator key.
 */
export async function signAuthorization(
  auth: ExactCasperAuthorization,
): Promise<SignedAuthorization> {
  const { key, publicKey } = await loadCoordinatorKey();

  const digest = buildEIP712Digest(
    auth,
    config.x402.tokenName,
    config.x402.tokenVersion,
    config.x402.network,
    config.x402.assetPackage,
  );
  const signature = await key.signAndAddAlgorithmBytes(digest);

  return {
    signature:     Buffer.from(signature).toString("hex"),
    publicKey:     publicKey.toHex(),
    authorization: auth,
  };
}

/**
 * Build CSPR.click `SignTypedDataParams` for a user-signed x402 WCSPR transfer.
 */
export function buildFacilitatorSignTypedDataParams(authorization: ExactCasperAuthorization) {
  const domainTypes = [
    { name: "name",                  type: "string" },
    { name: "version",               type: "string" },
    { name: "chain_name",            type: "string" },
    { name: "contract_package_hash", type: "bytes32" },
  ];

  return {
    typedData: {
      domain: {
        name:                  config.x402.tokenName,
        version:               config.x402.tokenVersion,
        chain_name:            config.x402.network,
        contract_package_hash: config.x402.assetPackage,
      },
      types: {
        EIP712Domain: domainTypes,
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
    },
    options: {
      domainTypes,
      returnHashArtifacts: true,
    },
  };
}

// ── Facilitator HTTP calls ────────────────────────────────────────────────────

export async function facilitatorPost(endpoint: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${config.x402FacilitatorUrl}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": config.csprCloudAuthToken,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`x402 facilitator ${endpoint} returned HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

/**
 * Execute a coordinator-funded x402 WCSPR payment via the CSPR.cloud facilitator.
 * Note: Not called inside the native CSPR escrow loop (avoids double payment).
 */
export async function settleX402Payment(
  payeeAccountHash: string,
  amountBaseUnits: string,
  resourceUrl: string,
): Promise<SettleX402Result> {
  if (!isValidAccountHash(payeeAccountHash)) {
    throw new Error(
      `[x402] Invalid payTo account-hash: "${payeeAccountHash}" — must be "00" followed by 64 hex chars`,
    );
  }

  const coordinator = await loadCoordinatorKey();
  const payerAccountHash = coordinator.accountHash;
  const payerPublicKey   = coordinator.publicKey.toHex();

  const now         = Math.floor(Date.now() / 1000);
  const validAfter  = String(now - 60);
  const validBefore = String(now + config.x402.timeoutSeconds);
  const nonce       = crypto.randomBytes(32).toString("hex");

  const authorization: ExactCasperAuthorization = {
    from: payerAccountHash,
    to:   payeeAccountHash,
    value: amountBaseUnits,
    validAfter,
    validBefore,
    nonce,
  };

  const { signature: sigHex } = await signAuthorization(authorization);

  const paymentRequirements: PaymentRequirements = {
    scheme:            "exact",
    network:           config.x402.network,
    payTo:             payeeAccountHash,
    amount:            amountBaseUnits,
    asset:             config.x402.assetPackage,
    maxTimeoutSeconds: config.x402.timeoutSeconds,
    extra: {
      name:     config.x402.tokenName,
      version:  config.x402.tokenVersion,
      decimals: String(config.x402.tokenDecimals),
      symbol:   "WCSPR",
    },
  };

  const paymentPayload: PaymentPayload = {
    x402Version: 2,
    resource:    { url: resourceUrl },
    accepted: {
      scheme:            "exact",
      network:           config.x402.network,
      asset:             config.x402.assetPackage,
      amount:            amountBaseUnits,
      payTo:             payeeAccountHash,
      maxTimeoutSeconds: config.x402.timeoutSeconds,
    },
    payload: {
      signature: sigHex,
      publicKey: payerPublicKey,
      authorization,
    },
  };

  const verifyResult = await facilitatorPost("/verify", {
    paymentPayload,
    paymentRequirements,
  }) as { isValid: boolean; invalidReason?: string; invalidMessage?: string };

  if (!verifyResult.isValid) {
    throw new Error(
      `[x402] Facilitator /verify rejected: ${verifyResult.invalidReason} — ${verifyResult.invalidMessage}`,
    );
  }

  const settleResult = await facilitatorPost("/settle", {
    paymentPayload,
    paymentRequirements,
  }) as SettleResult;

  if (!settleResult.success) {
    throw new Error(
      `[x402] Settlement failed: ${settleResult.errorReason} — ${settleResult.errorMessage}`,
    );
  }

  return {
    hash:        settleResult.transaction,
    from:        payerAccountHash,
    to:          payeeAccountHash,
    amount:      amountBaseUnits,
    resourceUrl,
  };
}
