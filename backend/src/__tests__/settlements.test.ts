import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { closeDb } from "../db";
import { getSettlements, addSettlement, getSettlementsByAgent } from "../settlements";

describe("SQLite-backed settlements", () => {
  beforeEach(() => {
    process.env.DB_PATH = ":memory:";
    closeDb();
  });

  afterEach(() => {
    closeDb();
  });

  it("starts empty and persists escrow + x402 records", () => {
    expect(getSettlements()).toEqual([]);

    addSettlement({
      hash:       "abc123".padEnd(64, "0"),
      from:       "00" + "a".repeat(64),
      to:         "00" + "b".repeat(64),
      amount:     "500000000",
      capability: "research",
      taskId:     "1",
      rail:       "escrow",
    });

    const all = getSettlements();
    expect(all).toHaveLength(1);
    expect(all[0].rail).toBe("escrow");
    expect(all[0].amount).toBe("500000000");
    expect(all[0].timestamp).toBeDefined();
  });

  it("filters settlements by recipient account hash", () => {
    const target = "00" + "c".repeat(64);
    addSettlement({
      hash:       "def456".padEnd(64, "0"),
      from:       "00" + "a".repeat(64),
      to:         target,
      amount:     "100000000",
      capability: "x402-direct",
      taskId:     "user-initiated",
      rail:       "x402",
    });
    addSettlement({
      hash:       "999999".padEnd(64, "0"),
      from:       "00" + "a".repeat(64),
      to:         "00" + "d".repeat(64),
      amount:     "200000000",
      capability: "coding",
      taskId:     "2",
      rail:       "escrow",
    });

    const filtered = getSettlementsByAgent(target);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].to).toBe(target);
    expect(getSettlementsByAgent("00" + "f".repeat(64))).toHaveLength(0);
  });
});
