import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { closeDb } from "../db";
import { addAgent } from "../agentStore";
import { saveTask } from "../taskStore";
import { app } from "../server";

const AGENT_HASH = "00" + "a".repeat(64);

describe("Express API integration tests", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...origEnv, DB_PATH: ":memory:", NODE_ENV: "test" };
    closeDb();
  });

  afterEach(() => {
    closeDb();
    process.env = { ...origEnv };
  });

  it("GET /health returns 200 ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("GET /setup/check returns 200 with issues (never 500) when env vars are missing", async () => {
    delete process.env.CSPR_CLOUD_AUTH_TOKEN;
    delete process.env.AGENT_REGISTRY_HASH;

    const res = await request(app).get("/setup/check");
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(Array.isArray(res.body.issues)).toBe(true);
    // VENICE_API_KEY removed — only CSPR_CLOUD_AUTH_TOKEN + AGENT_REGISTRY_HASH missing
    expect(res.body.issues.length).toBeGreaterThanOrEqual(2);
  });

  it("GET /wallet/account-hash converts Casper public key to account hash", async () => {
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);

    const res = await request(app)
      .get("/wallet/account-hash")
      .query({ publicKey: kp.publicKey.toHex() });

    expect(res.status).toBe(200);
    expect(res.body.accountHash).toBe("00" + kp.publicKey.accountHash().toHex());
  });

  it("POST /verify-endpoint blocks SSRF targets", async () => {
    const res = await request(app)
      .post("/verify-endpoint")
      .send({ endpoint: "http://169.254.169.254/latest/meta-data/" });

    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
  });

  it("POST /agents/:hash/rate requires valid Casper wallet signature", async () => {
    addAgent(AGENT_HASH, "https://agent.example.com", "research", "500000000", "on-chain");

    // Unauthenticated rating must fail with 401
    const unauth = await request(app)
      .post(`/agents/${AGENT_HASH}/rate`)
      .send({ rating: 5 });
    expect(unauth.status).toBe(401);

    // Properly signed Casper wallet rating succeeds
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);
    const timestamp = Date.now();
    const msg = `GuildNet Rate Agent:${AGENT_HASH}:5:${timestamp}`;
    const rawSig = kp.sign(new TextEncoder().encode(`Casper Message:\n${msg}`));
    const sigHex = Buffer.from(rawSig).toString("hex");

    const okRes = await request(app)
      .post(`/agents/${AGENT_HASH}/rate`)
      .send({
        rating: 5,
        publicKey: kp.publicKey.toHex(),
        signature: sigHex,
        timestamp,
      });

    expect(okRes.status).toBe(200);
    expect(okRes.body.userRating).toBe(5);
    expect(okRes.body.userRatingCount).toBe(1);

    // GET /agents/:hash/reputation now returns userRating & userRatingCount
    const repRes = await request(app).get(`/agents/${AGENT_HASH}/reputation`);
    expect(repRes.status).toBe(200);
    expect(repRes.body.reputation.userRating).toBe(5);
    expect(repRes.body.reputation.userRatingCount).toBe(1);
  });

  it("POST /x402/prepare requires payerPublicKey and binds authorization.from to the user", async () => {
    const missingPayer = await request(app)
      .post("/x402/prepare")
      .send({ payeeAccountHash: AGENT_HASH });
    expect(missingPayer.status).toBe(400);

    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);
    const expectedFrom = "00" + kp.publicKey.accountHash().toHex();

    const prep = await request(app)
      .post("/x402/prepare")
      .send({
        payerPublicKey: kp.publicKey.toHex(),
        payeeAccountHash: AGENT_HASH,
        amountBaseUnits: "500000000",
      });

    expect(prep.status).toBe(200);
    expect(prep.body.authorization.from).toBe(expectedFrom);
    expect(prep.body.authorization.to).toBe(AGENT_HASH);

    // Submitting with a different publicKey must be rejected
    const other = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);
    const badSubmit = await request(app)
      .post("/x402/submit")
      .send({
        authorization: prep.body.authorization,
        signature: "01" + "a".repeat(128),
        publicKey: other.publicKey.toHex(),
      });
    expect(badSubmit.status).toBe(400);
  });

  it("POST /agent/register/prepare validates price and supports update mode", async () => {
    process.env.AGENT_REGISTRY_HASH = "hash-" + "a".repeat(64);
    const casper = await import("casper-js-sdk");
    const sdk = (casper as any).default ?? casper;
    const kp = sdk.PrivateKey.generate(sdk.KeyAlgorithm.ED25519);

    const badPrice = await request(app)
      .post("/agent/register/prepare")
      .send({
        mode: "register",
        wallet: kp.publicKey.toHex(),
        endpoint: "https://agent.example.com",
        capability: "research",
        price: "not-a-number",
      });
    expect(badPrice.status).toBe(400);

    const updateRes = await request(app)
      .post("/agent/register/prepare")
      .send({
        mode: "update",
        wallet: kp.publicKey.toHex(),
        endpoint: "https://agent-v2.example.com",
        price: "1.5",
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.entryPoint).toBe("update");
  });

  it("GET /tasks returns persisted tasks from SQLite", async () => {
    saveTask({
      taskId: "42",
      description: "Audit DeFi protocol",
      capabilities: ["research", "audit"],
      agentsHired: [AGENT_HASH],
      txHashes: ["tx1"],
      casperExplorerLinks: ["https://testnet.cspr.live/transaction/tx1"],
      onChain: true,
      report: "All clear",
      status: "completed",
      createdAt: Date.now(),
    });

    const res = await request(app).get("/tasks");
    expect(res.status).toBe(200);
    expect(res.body.tasks).toHaveLength(1);
    expect(res.body.tasks[0].taskId).toBe("42");
  });
});
