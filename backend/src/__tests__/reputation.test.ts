import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { closeDb } from "../db";
import {
  addAgent,
  updateAgent,
  deactivateAgent,
  getAllAgents,
  getAgentByHash,
  recordAgentCompletion,
  recordAgentFailure,
  rateAgent,
  computeScore,
  parseAgentsData,
} from "../agentStore";
import { getReputation, getReputationEvents } from "../reputation";

const AGENT_1 = "00" + "a".repeat(64);
const AGENT_2 = "00" + "b".repeat(64);
const RATER_1 = "00" + "1".repeat(64);
const RATER_2 = "00" + "2".repeat(64);

describe("SQLite-backed agentStore & reputation", () => {
  beforeEach(() => {
    process.env.DB_PATH = ":memory:";
    closeDb();
  });

  afterEach(() => {
    closeDb();
  });

  it("computes reputation score matching on-chain formula", () => {
    expect(computeScore(0, 0)).toBe(5000);
    expect(computeScore(3, 0)).toBe(9900);
    expect(computeScore(1, 1)).toBe(3333);
    expect(computeScore(0, 10)).toBe(100);
    expect(computeScore(5, 2)).toBe(5555);
  });

  it("preserves reputation & completion counts on re-registration", () => {
    addAgent(AGENT_1, "https://agent1.example.com", "research", "500000000", "on-chain");
    recordAgentCompletion(AGENT_1, "7", "tx-hash-7");

    // Re-register with new endpoint and price — score and tasksCompleted must NOT reset
    addAgent(AGENT_1, "https://agent1-v2.example.com", "research", "750000000", "on-chain");

    const rec = getAgentByHash(AGENT_1);
    expect(rec).not.toBeNull();
    expect(rec!.endpoint).toBe("https://agent1-v2.example.com");
    expect(rec!.pricePerTask).toBe("750000000");
    expect(rec!.tasksCompleted).toBe(1);
    expect(rec!.reputationScore).toBe(9900);
  });

  it("supports updateAgent and deactivateAgent", () => {
    addAgent(AGENT_1, "https://old.example.com", "risk", "500000000", "on-chain");
    expect(updateAgent(AGENT_1, "https://new.example.com", "900000000")).toBe(true);
    expect(getAgentByHash(AGENT_1)!.endpoint).toBe("https://new.example.com");

    deactivateAgent(AGENT_1);
    expect(getAllAgents().find(a => a.accountHash === AGENT_1)).toBeUndefined();
  });

  it("records completion & failure events and returns them in getReputationEvents", async () => {
    addAgent(AGENT_1, "https://agent1.example.com", "audit", "500000000", "on-chain");
    recordAgentCompletion(AGENT_1, "1", "deploy-1");
    recordAgentFailure(AGENT_1, "2", "deploy-2");

    const rep = await getReputation(AGENT_1);
    expect(rep).not.toBeNull();
    expect(rep!.tasksCompleted).toBe(1);
    expect(rep!.tasksFailed).toBe(1);
    expect(rep!.score).toBe(3333);

    const events = await getReputationEvents(AGENT_1);
    expect(events).toHaveLength(2);
    expect(events[0].taskId).toBe("2");
    expect(events[0].success).toBe(false);
    expect(events[1].taskId).toBe("1");
    expect(events[1].success).toBe(true);
  });

  it("deduplicates ratings per wallet and exposes userRating via getReputation", async () => {
    addAgent(AGENT_1, "https://agent1.example.com", "coding", "500000000", "on-chain");
    const r1 = rateAgent(AGENT_1, 5, RATER_1);
    expect(r1).toEqual({ userRating: 5, userRatingCount: 1 });

    // Same wallet updating rating overwrites instead of spamming count
    const r1Updated = rateAgent(AGENT_1, 3, RATER_1);
    expect(r1Updated).toEqual({ userRating: 3, userRatingCount: 1 });

    // Second distinct wallet adds to average: (3 + 5) / 2 = 4.0
    const r2 = rateAgent(AGENT_1, 5, RATER_2);
    expect(r2).toEqual({ userRating: 4, userRatingCount: 2 });

    const rep = await getReputation(AGENT_1);
    expect(rep!.userRating).toBe(4);
    expect(rep!.userRatingCount).toBe(2);
  });

  it("parses pipe-delimited get_all_agents_data output safely", () => {
    const raw = [
      `${AGENT_1}|https://a1.ai|research|500000000|true|8500`,
      `bad-hash|https://bad.ai|research|500000000|true|5000`,
      `${AGENT_2}|https://a2.ai|risk|1000000000|false|4200`,
    ].join("\n");
    const parsed = parseAgentsData(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].accountHash).toBe(AGENT_1);
    expect(parsed[0].reputationScore).toBe(8500);
    expect(parsed[1].active).toBe(false);
  });
});
