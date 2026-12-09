"use client";

import { AlertCircle, Check, Copy, ExternalLink, Loader2, LogOut, Wallet } from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { shortenAddress } from "@/lib/utils";
import { CASPER_EXPLORER } from "@/lib/constants";

export function WalletConnect() {
  const {
    connected,
    address,
    connecting,
    sdkReady,
    error,
    connect,
    disconnect,
    copyAddress,
    copied,
  } = useWallet();

  if (error) {
    return (
      <div
        role="alert"
        className="flex items-center gap-2 h-[34px] px-2.5 rounded-control border border-[var(--status-err-bdr)] bg-[var(--status-err-bg)]"
      >
        <AlertCircle className="w-3.5 h-3.5 text-status-err flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
        <span className="text-xs text-status-err max-w-[140px] truncate">{error}</span>
      </div>
    );
  }

  if (!sdkReady) {
    return (
      <button
        type="button"
        disabled
        aria-busy="true"
        className="gn-btn gn-btn-secondary min-h-[34px] px-3 text-xs"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.6} aria-hidden="true" />
        <span>Loading...</span>
      </button>
    );
  }

  if (!connected) {
    return (
      <button
        type="button"
        onClick={connect}
        disabled={connecting}
        aria-busy={connecting || undefined}
        className="gn-btn gn-btn-primary min-h-[34px] px-3 text-xs"
      >
        {connecting ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.7} aria-hidden="true" />
        ) : (
          <Wallet className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
        )}
        <span className="hidden sm:inline">{connecting ? "Connecting..." : "Connect Wallet"}</span>
      </button>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5 h-[34px] px-2.5 rounded-control border border-line-strong bg-surface font-mono text-xs text-ink-primary max-w-[200px] sm:max-w-none">
      <span className="w-1.5 h-1.5 rounded-full bg-status-ok flex-shrink-0" aria-hidden="true" />
      <span title={address} className="tabular-nums truncate">
        {shortenAddress(address)}
      </span>
      <button
        type="button"
        onClick={copyAddress}
        aria-label={copied ? "Address copied" : "Copy wallet address"}
        title="Copy address"
        className="w-6 h-6 inline-flex items-center justify-center rounded text-ink-muted hover:text-ink-primary hover:bg-hover transition-colors duration-100 flex-shrink-0"
      >
        {copied ? (
          <Check className="w-3.5 h-3.5 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
        ) : (
          <Copy className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
        )}
      </button>
      <a
        href={`${CASPER_EXPLORER}/account/${address}`}
        target="_blank"
        rel="noreferrer"
        aria-label="View account on Casper Explorer"
        title="View on Explorer"
        className="hidden sm:inline-flex w-6 h-6 items-center justify-center rounded text-ink-muted hover:text-ink-primary hover:bg-hover transition-colors duration-100 flex-shrink-0"
      >
        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
      </a>
      <button
        type="button"
        onClick={disconnect}
        aria-label="Disconnect wallet"
        title="Disconnect"
        className="w-6 h-6 inline-flex items-center justify-center rounded text-ink-muted hover:text-status-err hover:bg-hover transition-colors duration-100 flex-shrink-0"
      >
        <LogOut className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
      </button>
    </div>
  );
}
