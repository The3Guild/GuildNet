"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle, CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { BACKEND_URL } from "@/lib/constants";

interface PayAgentProps {
  agentAccountHash: string;
  agentName:        string;
  amountMotes:      string;
  amountLabel:      string;
  onSuccess?:       (explorerLink: string) => void;
}

export function PayAgent({
  agentAccountHash,
  agentName,
  amountMotes,
  amountLabel,
  onSuccess,
}: PayAgentProps) {
  const { connected, address, connect, signTypedData } = useWallet();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    success: boolean;
    explorerLink?: string;
    error?: string;
  } | null>(null);

  async function handlePay() {
    if (!connected || !signTypedData) {
      connect();
      return;
    }
    setLoading(true);
    setResult(null);

    try {
      const prepRes = await fetch(`${BACKEND_URL}/x402/prepare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          payerPublicKey:   address,
          payeeAccountHash: agentAccountHash,
          amountBaseUnits:  amountMotes,
          resourceUrl:      `https://guildnet.io/agents/pay/${agentAccountHash}`,
        }),
      });
      if (!prepRes.ok) {
        const err = await prepRes.json().catch(() => ({}));
        throw new Error(err.error ?? `Prepare failed: ${prepRes.status}`);
      }
      const prepData = await prepRes.json();

      const signed = await signTypedData(prepData.signTypedDataParams);
      if (!signed || signed.cancelled || !signed.signatureHex) {
        throw new Error("Signing was rejected or cancelled");
      }

      const submitRes = await fetch(`${BACKEND_URL}/x402/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorization: prepData.authorization,
          signature:     signed.signatureHex,
          publicKey:     address,
          resourceUrl:   prepData.resourceUrl,
        }),
      });
      if (!submitRes.ok) {
        const err = await submitRes.json().catch(() => ({}));
        throw new Error(err.error ?? `Submit failed: ${submitRes.status}`);
      }
      const submitData = await submitRes.json();

      const link =
        submitData.explorerLink ??
        `https://testnet.cspr.live/deploy/${submitData.transactionHash}`;
      setResult({ success: true, explorerLink: link });
      onSuccess?.(link);
    } catch (e) {
      setResult({ success: false, error: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={handlePay}
        disabled={loading}
        aria-busy={loading || undefined}
        className="w-full gn-btn gn-btn-primary min-h-[40px] text-[13px]"
      >
        {loading ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            Processing…
          </>
        ) : (
          <>
            <CreditCard className="w-4 h-4" strokeWidth={1.7} aria-hidden="true" />
            Pay {amountLabel} to {agentName}
          </>
        )}
      </button>

      {result?.success && result.explorerLink && (
        <div className="flex items-start gap-2.5 p-3 rounded-control bg-[var(--status-ok-bg)] border border-[var(--status-ok-bdr)]">
          <CheckCircle className="w-4 h-4 text-status-ok mt-0.5 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-status-ok">Payment settled!</p>
            <a
              href={result.explorerLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-mono text-accent-text hover:underline mt-0.5"
            >
              View on explorer
              <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      {result?.error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)]"
        >
          <AlertCircle className="w-4 h-4 text-status-err mt-0.5 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <p className="text-xs text-status-err">{result.error}</p>
        </div>
      )}
    </div>
  );
}
