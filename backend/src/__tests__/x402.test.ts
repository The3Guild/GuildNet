import { describe, it, expect } from "vitest";
import {
  buildEIP712Digest,
  buildTaskCoordinatorDigest,
  buildFacilitatorSignTypedDataParams,
  publicKeyToAccountHash,
  type ExactCasperAuthorization,
} from "../x402";

const PKG_HASH = "bc9399e8f9555d9c7da371edefef3e958e882e914f38dc7f5ce146b197167b53";
const WCSPR_PKG = "3d80df21ba4ee4d66a2a1f60c32570dd5685e4b279f6538162a5fd1314847c1e";

const sampleAuth: ExactCasperAuthorization = {
  from:        "00" + "a".repeat(64),
  to:          "00" + "b".repeat(64),
  value:       "1000000000",
  validAfter:  "1700000000",
  validBefore: "1700000300",
  nonce:       "c".repeat(64),
};

describe("buildTaskCoordinatorDigest (GuildNet contract domain)", () => {
  it("returns a deterministic 32-byte digest matching casper-eip-712", () => {
    const a = buildTaskCoordinatorDigest(sampleAuth, "casper-test", PKG_HASH);
    const b = buildTaskCoordinatorDigest(sampleAuth, "casper-test", `hash-${PKG_HASH}`);
    expect(a).toBeInstanceOf(Buffer);
    expect(a.length).toBe(32);
    expect(a.equals(b)).toBe(true);
  });

  it("produces a different digest from the WCSPR facilitator domain", () => {
    const coordDigest = buildTaskCoordinatorDigest(sampleAuth, "casper-test", PKG_HASH);
    const x402Digest = buildEIP712Digest(sampleAuth, "Wrapped CSPR", "1", "casper:casper-test", WCSPR_PKG);
    expect(coordDigest.equals(x402Digest)).toBe(false);
  });

  it("changes when nonce, value, or contract package hash changes", () => {
    const base = buildTaskCoordinatorDigest(sampleAuth, "casper-test", PKG_HASH);
    const diffNonce = buildTaskCoordinatorDigest({ ...sampleAuth, nonce: "d".repeat(64) }, "casper-test", PKG_HASH);
    const diffVal   = buildTaskCoordinatorDigest({ ...sampleAuth, value: "2000000000" }, "casper-test", PKG_HASH);
    const diffPkg   = buildTaskCoordinatorDigest(sampleAuth, "casper-test", "1".repeat(64));
    expect(base.equals(diffNonce)).toBe(false);
    expect(base.equals(diffVal)).toBe(false);
    expect(base.equals(diffPkg)).toBe(false);
  });
});

describe("buildEIP712Digest (WCSPR facilitator domain)", () => {
  it("returns a 32-byte deterministic buffer", () => {
    const a = buildEIP712Digest(sampleAuth, "Wrapped CSPR", "1", "casper:casper-test", WCSPR_PKG);
    const b = buildEIP712Digest(sampleAuth, "Wrapped CSPR", "1", "casper:casper-test", WCSPR_PKG);
    expect(a).toBeInstanceOf(Buffer);
    expect(a.length).toBe(32);
    expect(a.equals(b)).toBe(true);
  });

  it("builds valid CSPR.click signTypedData params", () => {
    const params = buildFacilitatorSignTypedDataParams(sampleAuth);
    expect(params.typedData.primaryType).toBe("TransferWithAuthorization");
    expect(params.typedData.message.from).toBe(sampleAuth.from);
    expect(params.options.domainTypes).toHaveLength(4);
  });
});

describe("publicKeyToAccountHash", () => {
  it("converts a Casper Ed25519 public key to 00-prefixed 66-char account hash", async () => {
    const sdk = await import("casper-js-sdk");
    const { PrivateKey, KeyAlgorithm } = (sdk as any).default ?? sdk;
    const key = PrivateKey.generate(KeyAlgorithm.ED25519);
    const hash = await publicKeyToAccountHash(key.publicKey.toHex());
    expect(hash).toMatch(/^00[0-9a-f]{64}$/);
  });
});
