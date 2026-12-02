import { describe, it, expect } from "vitest";
import { buildArgs, buildDeployJSON, computeTaskResultHash } from "../coordinator";
import { sanitizeProjectPath, validateFile } from "../builder";
import { isPrivateOrReservedIp, assertSafeExternalUrl } from "../security";

describe("coordinator real SDK serialization", () => {
  it("builds all CLValue argument types including Key.newKey without throwing", async () => {
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);
    const accountHash = "00" + kp.publicKey.accountHash().toHex();

    const args = buildArgs(sdk, {
      description:             "Analyze Casper RWA",
      task_id:                 42n,
      delegate_to_coordinator: true,
      value:                   { type: "U512", value: "500000000" },
      agent:                   { type: "Key", value: accountHash },
      nonce:                   { type: "ByteArray", value: new Uint8Array(32).fill(0xab) },
      public_key:              { type: "PublicKey", value: kp.publicKey },
      result_hash:             { type: "OptionString", value: "deadbeef" },
    });

    expect(args.getByName("description")).toBeDefined();
    expect(args.getByName("task_id")).toBeDefined();
    expect(args.getByName("delegate_to_coordinator")).toBeDefined();
    expect(args.getByName("agent")).toBeDefined();
    expect(args.getByName("value")).toBeDefined();
    expect(args.getByName("nonce")).toBeDefined();
    expect(args.getByName("public_key")).toBeDefined();
    expect(args.getByName("result_hash")).toBeDefined();
  });

  it("buildDeployJSON uses TransactionV1 with VmCasperV2 object (not string) when transferredValue > 0", async () => {
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);

    const txJson = await buildDeployJSON(
      "create_task",
      { description: "Test", delegate_to_coordinator: true },
      "hash-" + "a".repeat(64),
      kp.publicKey.toHex(),
      2_500_000_000n,
      true, // even if caller asks for legacy, payable must force TransactionV1
      1_000_000_000n,
    ) as any;

    expect(txJson.payload?.fields?.target?.Stored?.runtime).toEqual({
      VmCasperV2: {
        transferred_value: 1_000_000_000,
        seed: null,
      },
    });
  });

  it("computeTaskResultHash hashes all non-empty outputs (never empty string when coding/research exist)", () => {
    const hashCodingOnly = computeTaskResultHash({ coding: "console.log('hi')", report: "" });
    const emptySha256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    expect(hashCodingOnly).toHaveLength(64);
    expect(hashCodingOnly).not.toBe(emptySha256);
  });
});

describe("builder path safety & static import validation", () => {
  it("rejects path traversal, absolute paths, and backslashes", () => {
    expect(sanitizeProjectPath("../../etc/passwd")).toBeNull();
    expect(sanitizeProjectPath("/etc/shadow")).toBeNull();
    expect(sanitizeProjectPath("src\\app\\page.tsx")).toBeNull();
    expect(sanitizeProjectPath("src/app/page.tsx")).toBe("src/app/page.tsx");
  });

  it("detects unresolved relative imports and invalid JSON", () => {
    const allPaths = new Set(["src/app/page.tsx", "package.json"]);
    const brokenTs = validateFile(
      { path: "src/app/page.tsx", content: `import { Foo } from "./missing";\nexport default function Page() { return null; }` },
      allPaths,
    );
    expect(brokenTs.some(i => i.includes("Unresolved relative import"))).toBe(true);

    const badJson = validateFile({ path: "package.json", content: "{bad" }, allPaths);
    expect(badJson.some(i => i.includes("Invalid JSON"))).toBe(true);
  });
});

describe("SSRF protection", () => {
  it("blocks private, loopback, and cloud metadata IPs", () => {
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.10")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("8.8.8.8")).toBe(false);
  });

  it("rejects localhost and metadata URLs", async () => {
    await expect(assertSafeExternalUrl("http://127.0.0.1:3000/secret")).rejects.toThrow();
    await expect(assertSafeExternalUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow();
    await expect(assertSafeExternalUrl("http://localhost:3001/register")).rejects.toThrow();
    await expect(assertSafeExternalUrl("file:///etc/passwd")).rejects.toThrow();
  });
});
