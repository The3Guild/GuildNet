import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { AgentCard } from "@/components/agents/agent-card";
import { PayAgent } from "@/components/payments/pay-agent";
import PaymentsPage from "@/app/payments/page";

const AGENT_HASH = "00" + "a".repeat(64);
const USER_PUBKEY = "01" + "b".repeat(64);
const USER_HASH = "00" + "c".repeat(64);

const mockSignTypedData = vi.fn();
const mockConnect = vi.fn();

vi.mock("@/hooks/use-wallet", () => ({
  useWallet: () => ({
    connected:     true,
    address:       USER_PUBKEY,
    accountHash:   USER_HASH,
    connecting:    false,
    sdkReady:      true,
    error:         null,
    copied:        false,
    connect:       mockConnect,
    disconnect:    vi.fn(),
    copyAddress:   vi.fn(),
    signTypedData: mockSignTypedData,
    signMessage:   vi.fn(),
  }),
}));

describe("Frontend components & pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("AgentCard renders Elite reputation, user rating, and links to agent profile", () => {
    render(
      <AgentCard
        name="Research Agent"
        type="Research"
        description="Deep market analysis"
        price={0.5}
        rating={4.8}
        ratingCount={5}
        tasks={12}
        reputationScore={9200}
        status="online"
        skills={["Market Research", "Data Analysis"]}
        accountHash={AGENT_HASH}
        source="on-chain"
      />,
    );

    expect(screen.getByText("Research Agent")).toBeTruthy();
    expect(screen.getByText("Elite")).toBeTruthy();
    expect(screen.getByText("4.8")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Research Agent" });
    expect(link.getAttribute("href")).toBe(`/agents/${AGENT_HASH}`);
  });

  it("PayAgent sends payerPublicKey to /x402/prepare and settles signed payment", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          signTypedDataParams: { typedData: {} },
          authorization: {
            from: USER_HASH,
            to: AGENT_HASH,
            value: "500000000",
            validAfter: "0",
            validBefore: "9999999999",
            nonce: "d".repeat(64),
          },
          resourceUrl: `https://guildnet.io/agents/pay/${AGENT_HASH}`,
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          success: true,
          transactionHash: "e".repeat(64),
          explorerLink: `https://testnet.cspr.live/deploy/${"e".repeat(64)}`,
        }),
      });
    vi.stubGlobal("fetch", fetchMock);
    mockSignTypedData.mockResolvedValueOnce({ cancelled: false, signatureHex: "01" + "f".repeat(128) });

    render(
      <PayAgent
        agentAccountHash={AGENT_HASH}
        agentName="Research Agent"
        amountMotes="500000000"
        amountLabel="0.5 WCSPR"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Pay 0\.5 WCSPR/i }));

    await waitFor(() => {
      expect(screen.getByText("Payment settled!")).toBeTruthy();
    });

    const firstBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(firstBody.payerPublicKey).toBe(USER_PUBKEY);
    expect(firstBody.payeeAccountHash).toBe(AGENT_HASH);
  });

  it("PaymentsPage matches settlements against connected wallet accountHash (not publicKey)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          settlements: [
            {
              hash:       "1".repeat(64),
              from:       USER_HASH,
              to:         AGENT_HASH,
              amount:     "500000000",
              capability: "research",
              taskId:     "1",
              rail:       "escrow",
              timestamp:  new Date().toISOString(),
            },
          ],
        }),
      }),
    );

    render(<PaymentsPage />);

    await waitFor(() => {
      expect(screen.getByText("0.50 CSPR")).toBeTruthy();
    });
    expect(screen.getByText(/Paid 00aaaa/i)).toBeTruthy();
    expect(screen.getByText("escrow")).toBeTruthy();
  });
});
