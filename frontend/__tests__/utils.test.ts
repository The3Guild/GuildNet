import { describe, it, expect } from "vitest";
import { cn, shortenAddress, formatExplorerAccount } from "../lib/utils";

describe("cn (className utility)", () => {
  it("merges class names", () => {
    expect(cn("px-4", "py-2")).toBe("px-4 py-2");
  });

  it("handles conditional classes", () => {
    const result = cn("base", false && "hidden", "visible");
    expect(result).toBe("base visible");
  });

  it("handles empty inputs", () => {
    expect(cn()).toBe("");
  });
});

describe("shortenAddress", () => {
  it("shortens long addresses", () => {
    expect(shortenAddress("00abc123def456789")).toBe("00abc1...6789");
  });

  it("returns short addresses unchanged", () => {
    expect(shortenAddress("abc")).toBe("abc");
  });
});

describe("formatExplorerAccount", () => {
  it("converts 00-prefixed 66-char account hashes to account-hash-<64hex>", () => {
    const hash = "00" + "a".repeat(64);
    expect(formatExplorerAccount(hash)).toBe(`account-hash-${"a".repeat(64)}`);
  });

  it("leaves Casper public keys unchanged", () => {
    const pubKey = "01" + "b".repeat(64);
    expect(formatExplorerAccount(pubKey)).toBe(pubKey);
  });
});
