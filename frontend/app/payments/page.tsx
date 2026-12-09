"use client";

import { useEffect, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CreditCard,
  ExternalLink,
  Receipt,
  Wallet,
} from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { CopyHash } from "@/components/ui/copy-hash";
import { EmptyState, ErrorState } from "@/components/ui/state-views";
import { CASPER_EXPLORER, BACKEND_URL } from "@/lib/constants";
import { shortenAddress, cn } from "@/lib/utils";

interface Settlement {
  hash:       string;
  from:       string;
  to:         string;
  amount:     string;
  capability: string;
  taskId:     string;
  rail?:      "escrow" | "x402";
  timestamp:  string;
}

type DirectionFilter = "all" | "out" | "in";

export default function PaymentsPage() {
  const { connected, accountHash, connect } = useWallet();
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dirFilter, setDirFilter] = useState<DirectionFilter>("all");
  const [reloadTick, setReloadTick] = useState(0);

  function loadHistory() {
    setLoading(true);
    setError(null);
    setReloadTick((t) => t + 1);
  }

  useEffect(() => {
    let cancelled = false;
    fetch(`${BACKEND_URL}/x402/history`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!cancelled) setSettlements(data.settlements ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError((e as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  // Match against derived Casper account hash ("00<64hex>"), NOT public key ("01...")
  const walletHashLower = accountHash.toLowerCase();

  const visibleRows = settlements.filter((s) => {
    if (!walletHashLower || dirFilter === "all") return true;
    if (dirFilter === "out") return s.from.toLowerCase() === walletHashLower;
    return s.to.toLowerCase() === walletHashLower;
  });

  const totalOut = settlements
    .filter((s) => !walletHashLower || s.from.toLowerCase() === walletHashLower)
    .reduce((sum, x) => sum + parseFloat(x.amount || "0") / 1e9, 0);

  const uniqueAgents = new Set(settlements.map((s) => s.to)).size;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Payments
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            Auditable escrow and gasless x402 facilitator settlements on Casper Testnet.
          </p>
        </div>

        {connected ? (
          <div
            role="group"
            aria-label="Filter payments by direction"
            className="inline-flex items-center p-0.5 rounded-control bg-canvas border border-line gap-0.5"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "out", label: "Outgoing" },
                { id: "in",  label: "Incoming" },
              ] as Array<{ id: DirectionFilter; label: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={dirFilter === f.id}
                onClick={() => setDirFilter(f.id)}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-medium transition-colors duration-100",
                  dirFilter === f.id
                    ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                    : "text-ink-secondary hover:text-ink-primary",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        ) : (
          <button type="button" onClick={connect} className="gn-btn gn-btn-secondary">
            <Wallet className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            Connect Wallet to Filter
          </button>
        )}
      </div>

      {/* 3-Cell Hairline Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 bg-surface border border-line rounded-panel overflow-hidden">
        <div className="px-5 py-4 border-b sm:border-b-0 sm:border-r border-line flex flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">
            {walletHashLower ? "Your Total Spent" : "Total Network Volume"}
          </span>
          <span className="font-mono tabular-nums text-2xl font-semibold tracking-[-0.02em] text-ink-primary">
            {`${totalOut.toFixed(2)} CSPR`}
          </span>
        </div>
        <div className="px-5 py-4 border-b sm:border-b-0 sm:border-r border-line flex flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">Transactions</span>
          <span className="font-mono tabular-nums text-2xl font-semibold tracking-[-0.02em] text-ink-primary">
            {settlements.length}
          </span>
        </div>
        <div className="px-5 py-4 flex flex-col gap-1">
          <span className="text-xs font-medium text-ink-muted">Agents Paid</span>
          <span className="font-mono tabular-nums text-2xl font-semibold tracking-[-0.02em] text-ink-primary">
            {uniqueAgents}
          </span>
        </div>
      </div>

      {/* Settlement Ledger */}
      {loading ? (
        <div className="gn-panel p-4 space-y-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="gn-skeleton h-11" />
          ))}
        </div>
      ) : error ? (
        <ErrorState
          title="Could not load settlements"
          description={error}
          onRetry={loadHistory}
        />
      ) : visibleRows.length === 0 ? (
        <EmptyState
          icon={<Receipt className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
          title="No transactions yet"
          description="Submit a task or send a direct x402 payment to an agent to see verified on-chain settlements here."
          actionLabel="Create a Task"
          actionHref="/tasks"
        />
      ) : (
        <section className="gn-panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5 border-b border-line">
            <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              Settlement Ledger
            </h2>
            {walletHashLower && (
              <span className="font-mono text-[11.5px] text-ink-muted">
                Account {shortenAddress(accountHash)}
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="gn-table">
              <thead>
                <tr>
                  <th>Counterparty</th>
                  <th>Rail</th>
                  <th>Capability</th>
                  <th>Tx Hash</th>
                  <th>Time</th>
                  <th className="text-right">Amount (CSPR)</th>
                  <th className="text-right">Explorer</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((s) => {
                  const isPayer = Boolean(
                    walletHashLower && s.from.toLowerCase() === walletHashLower,
                  );
                  const isPayee = Boolean(
                    walletHashLower && s.to.toLowerCase() === walletHashLower,
                  );
                  const amountCSPR = (parseFloat(s.amount || "0") / 1e9).toFixed(2);
                  const explorerPath = s.rail === "escrow" ? "transaction" : "deploy";

                  return (
                    <tr key={s.hash}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className={isPayer ? "text-status-err" : "text-status-ok"}>
                            {isPayer ? (
                              <ArrowUpRight className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                            ) : (
                              <ArrowDownLeft className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                            )}
                          </span>
                          <span className="font-mono text-xs text-ink-primary whitespace-nowrap">
                            {isPayer
                              ? `Paid ${shortenAddress(s.to)}`
                              : isPayee
                                ? `Received from ${shortenAddress(s.from)}`
                                : `${shortenAddress(s.from)} → ${shortenAddress(s.to)}`}
                          </span>
                        </div>
                      </td>
                      <td>
                        {s.rail ? (
                          <span
                            className={cn("gn-badge", s.rail === "x402" && "gn-badge-accent")}
                          >
                            {s.rail}
                          </span>
                        ) : (
                          <span className="text-ink-muted">—</span>
                        )}
                      </td>
                      <td className="capitalize text-ink-secondary text-xs">
                        {s.capability || "—"}
                      </td>
                      <td>
                        <CopyHash value={s.hash} display={`${s.hash.slice(0, 12)}…`} />
                      </td>
                      <td className="font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap">
                        {s.timestamp
                          ? new Date(s.timestamp).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td
                        className={cn(
                          "text-right font-mono tabular-nums font-semibold whitespace-nowrap",
                          isPayer
                            ? "text-status-err"
                            : isPayee
                              ? "text-status-ok"
                              : "text-ink-primary",
                        )}
                      >
                        {isPayer ? "−" : isPayee ? "+" : ""}
                        {amountCSPR}
                      </td>
                      <td className="text-right">
                        <a
                          href={`${CASPER_EXPLORER}/${explorerPath}/${s.hash}`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label="View settlement on Casper Explorer"
                          className="gn-btn gn-btn-ghost min-h-[30px] w-8 px-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
