import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const ORIG_ENV = { ...process.env };

describe("config defaults", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIG_ENV };
  });

  it("uses default port 3000 when PORT is not set", async () => {
    process.env = {
      CSPR_CLOUD_AUTH_TOKEN: "test-token",
      VENICE_API_KEY: "test-key",
      AGENT_REGISTRY_HASH: "hash-a",
      AGENT_REPUTATION_HASH: "hash-b",
      TASK_COORDINATOR_HASH: "hash-c",
    };
    const { config } = await import("../config");
    expect(config.port).toBe(3000);
  });

  it("uses custom port when PORT is set", async () => {
    process.env = {
      PORT: "4000",
      CSPR_CLOUD_AUTH_TOKEN: "test-token",
      VENICE_API_KEY: "test-key",
      AGENT_REGISTRY_HASH: "hash-a",
      AGENT_REPUTATION_HASH: "hash-b",
      TASK_COORDINATOR_HASH: "hash-c",
    };
    const { config } = await import("../config");
    expect(config.port).toBe(4000);
  });

  it("falls back to default Casper RPC", async () => {
    process.env = {
      CSPR_CLOUD_AUTH_TOKEN: "test-token",
      VENICE_API_KEY: "test-key",
      AGENT_REGISTRY_HASH: "hash-a",
      AGENT_REPUTATION_HASH: "hash-b",
      TASK_COORDINATOR_HASH: "hash-c",
    };
    const { config } = await import("../config");
    expect(config.casperNodeRpc).toBe("https://node.testnet.casper.network/rpc");
  });

  it("throws lazily when required env vars are missing", async () => {
    process.env = {};
    const { config } = await import("../config");
    expect(() => config.contracts.agentRegistry).toThrow("Missing env var: AGENT_REGISTRY_HASH");
    expect(() => config.veniceApiKey).toThrow("Missing env var: VENICE_API_KEY");
  });
});
