"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  CreditCard,
  ExternalLink,
  ShieldCheck,
  Star,
} from "lucide-react";
import { useAgentReputation } from "@/hooks/use-agent-reputation";
import { useWallet } from "@/hooks/use-wallet";
import { PayAgent } from "@/components/payments/pay-agent";
import { CopyHash } from "@/components/ui/copy-hash";
import { CASPER_EXPLORER, BACKEND_URL } from "@/lib/constants";
import { shortenAddress, formatExplorerAccount, cn } from "@/lib/utils";

function getRepLevel(score: number) {
  if (score >= 8000) return { label: "Elite",   color: "text-status-ok",   badge: "gn-badge-ok",     barClass: "rep-excellent", ring: "#34D399" };
  if (score >= 6500) return { label: "Trusted", color: "text-[#84CC16]",   badge: "gn-badge-ok",     barClass: "rep-good",      ring: "#84CC16" };
  if (score >= 5000) return { label: "Neutral", color: "text-accent-text", badge: "gn-badge-accent", barClass: "rep-neutral",   ring: "#F59E0B" };
  if (score >= 3000) return { label: "Risky",   color: "text-[#FB923C]",   badge: "gn-badge-warn",   barClass: "rep-poor",      ring: "#FB923C" };
  return { label: "Poor", color: "text-status-err", badge: "gn-badge-err", barClass: "rep-bad", ring: "#F87171" };
}

function getCurrentTimestamp(): number {
  return new Date().getTime();
}

export default function AgentTrustPage() {
  const params = useParams();
  const hash = params?.hash as string;
  const { reputation, setReputation, events, loading, error } = useAgentReputation(hash);
  const { connected, address, connect, signMessage } = useWallet();

  const [hoveredStar, setHoveredStar] = useState(0);
  const [selectedRating, setSelectedRating] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);

  const score = reputation?.score ?? 5000;
  const scorePercent = Math.round((score / 10000) * 100);
  const rep = getRepLevel(score);

  const userRating = reputation?.userRating ?? null;
  const userRatingCount = reputation?.userRatingCount ?? 0;

  async function submitRating(starValue: number) {
    if (!hash || submitting) return;
    if (!connected || !address) {
      connect();
      return;
    }

    setSubmitting(true);
    setRatingError(null);
    try {
      const timestamp = getCurrentTimestamp();
      const message = `GuildNet Rate Agent:${hash}:${starValue}:${timestamp}`;
      const signature = await signMessage(message);
      if (!signature) {
        // User declined signing — return quietly
        return;
      }

      const res = await fetch(`${BACKEND_URL}/agents/${hash}/rate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rating: starValue,
          publicKey: address,
          signature,
          timestamp,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const updated = await res.json();
      setSelectedRating(starValue);
      setSubmitted(true);
      setReputation((prev) =>
        prev
          ? {
              ...prev,
              userRating: updated.userRating,
              userRatingCount: updated.userRatingCount,
            }
          : prev,
      );
    } catch (e) {
      setRatingError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="gn-skeleton h-12 w-72" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 gn-skeleton h-64" />
          <div className="lg:col-span-5 gn-skeleton h-64" />
        </div>
        <div className="gn-skeleton h-56" />
      </div>
    );
  }

  const tasksCompleted = reputation?.tasksCompleted ?? 0;
  const tasksFailed = reputation?.tasksFailed ?? 0;
  const totalTasks = tasksCompleted + tasksFailed;
  const successRate = totalTasks > 0 ? Math.round((tasksCompleted / totalTasks) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start gap-3">
        <Link
          href="/agents"
          aria-label="Back to Agent Marketplace"
          className="gn-btn gn-btn-secondary w-9 h-9 px-0 flex-shrink-0"
        >
          <ArrowLeft className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
              Agent Trust Profile
            </h1>
            <span className={cn("gn-badge", rep.badge)}>{rep.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-1.5">
            {hash && <CopyHash value={hash} />}
            <a
              href={`${CASPER_EXPLORER}/account/${formatExplorerAccount(hash ?? "")}`}
              target="_blank"
              rel="noreferrer"
              className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs"
            >
              Explorer
              <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-warn-bg)] border border-[var(--status-warn-bdr)] text-xs text-status-warn"
        >
          <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" strokeWidth={1.6} aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      {/* 12-Col Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 7: Reputation Overview + 4-Cell Stat Strip */}
        <section className="lg:col-span-7 gn-panel overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
            <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              On-Chain Reputation
            </h2>
            <span className="font-mono text-[11.5px] text-ink-muted">AgentReputation contract</span>
          </div>

          <div className="p-5 space-y-5">
            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div
                className="relative w-32 h-32 flex-shrink-0"
                aria-label={`Reputation score ${score} out of 10000`}
              >
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    stroke="rgba(243,239,232,0.08)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    stroke={rep.ring}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={`${(scorePercent * 2.64).toFixed(1)} 264`}
                    className="transition-[stroke-dasharray] duration-500 ease-gn-out"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-mono tabular-nums text-2xl font-semibold text-ink-primary">
                    {score.toLocaleString()}
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted">/ 10,000</span>
                </div>
              </div>

              <div className="flex-1 text-center sm:text-left space-y-2.5 w-full">
                <div>
                  <div className={cn("text-lg font-semibold", rep.color)}>{rep.label} Standing</div>
                  <p className="text-[13px] text-ink-secondary mt-0.5">
                    Verifiable score updated automatically after each on-chain task completion.
                  </p>
                </div>
                <div className="rep-bar-track max-w-sm mx-auto sm:mx-0">
                  <div className={cn("rep-bar-fill", rep.barClass)} style={{ width: `${scorePercent}%` }} />
                </div>
                <p className="font-mono text-[11.5px] text-ink-muted">
                  score = completions / (completions + failures × 2) × 10000
                </p>
              </div>
            </div>

            {/* 4-cell breakdown strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 border border-line rounded-control overflow-hidden bg-elevated">
              {[
                { label: "Completed",    value: String(tasksCompleted), cls: "text-status-ok" },
                { label: "Failed",       value: String(tasksFailed),    cls: tasksFailed > 0 ? "text-status-err" : "text-ink-primary" },
                { label: "Success Rate", value: `${successRate}%`,      cls: "text-ink-primary" },
                { label: "Events",       value: String(events.length),  cls: "text-ink-primary" },
              ].map((stat, idx) => (
                <div
                  key={stat.label}
                  className={cn(
                    "px-3.5 py-3 border-line",
                    idx < 3 && "sm:border-r",
                    idx % 2 === 0 && "border-r",
                    idx < 2 && "border-b sm:border-b-0",
                  )}
                >
                  <span className="block text-[11.5px] text-ink-muted">{stat.label}</span>
                  <span className={cn("block font-mono tabular-nums text-lg font-semibold mt-1", stat.cls)}>
                    {stat.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Right 5: Direct x402 Payment + Wallet Rating */}
        <div className="lg:col-span-5 space-y-4">
          {hash && (
            <section className="gn-panel overflow-hidden">
              <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
                <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
                  Direct x402 Payment
                </h2>
                <span className="gn-badge gn-badge-accent">WCSPR</span>
              </div>
              <div className="p-4 space-y-3">
                <p className="text-[13px] text-ink-secondary leading-relaxed">
                  Send a gasless EIP-712{" "}
                  <code className="font-mono text-xs text-ink-primary">TransferWithAuthorization</code>{" "}
                  directly via the CSPR.cloud facilitator.
                </p>
                <div className="flex items-center justify-between px-3 py-2 rounded-control bg-elevated border border-line text-xs">
                  <span className="text-ink-muted">Simulated transfer</span>
                  <span className="font-mono tabular-nums font-semibold text-ink-primary">
                    0.50 WCSPR · 0 gas
                  </span>
                </div>
                <PayAgent
                  agentAccountHash={hash}
                  agentName={shortenAddress(hash)}
                  amountMotes="500000000"
                  amountLabel="0.5 WCSPR"
                />
              </div>
            </section>
          )}

          <section className="gn-panel overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
              <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
                <Star className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
                User Rating
              </h2>
              {userRating != null && (
                <span className="font-mono tabular-nums text-xs text-ink-secondary">
                  {userRating.toFixed(1)} ({userRatingCount})
                </span>
              )}
            </div>

            <div className="p-4 space-y-3">
              {submitted ? (
                <div className="flex items-center gap-2 text-status-ok text-[13px] font-medium">
                  <Check className="w-4 h-4" strokeWidth={1.7} aria-hidden="true" />
                  Wallet-signed {selectedRating}/5 rating saved.
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-ink-secondary">
                    {connected
                      ? "Sign with wallet to rate this agent"
                      : "Connect wallet to submit a rating"}
                  </p>
                  <div className="inline-flex items-center gap-0.5" role="group" aria-label="Rate 1 to 5 stars">
                    {[1, 2, 3, 4, 5].map((star) => {
                      const lit = star <= (hoveredStar || selectedRating || Math.round(userRating ?? 0));
                      return (
                        <button
                          key={star}
                          type="button"
                          disabled={submitting}
                          aria-label={`Rate ${star} out of 5`}
                          onMouseEnter={() => setHoveredStar(star)}
                          onMouseLeave={() => setHoveredStar(0)}
                          onClick={() => submitRating(star)}
                          className={cn(
                            "w-9 h-9 inline-flex items-center justify-center rounded-control transition-transform duration-100 hover:scale-105 disabled:opacity-50",
                            lit ? "text-accent-text" : "text-ink-muted hover:text-ink-secondary",
                          )}
                        >
                          <Star
                            className={cn("w-5 h-5", lit && "fill-current")}
                            strokeWidth={1.6}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {ratingError && (
                <p role="alert" className="text-xs text-status-err">
                  {ratingError}
                </p>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Reputation Event History Table */}
      <section className="gn-panel overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
          <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
            <Activity className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
            Reputation Event History
          </h2>
          <span className="gn-badge font-mono tabular-nums">{events.length} events</span>
        </div>

        {events.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="gn-table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Outcome</th>
                  <th>Timestamp</th>
                  <th className="text-right">Deploy</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={`${ev.taskId}-${i}`}>
                    <td className="font-mono tabular-nums">#{ev.taskId}</td>
                    <td>
                      <span className={cn("gn-badge", ev.success ? "gn-badge-ok" : "gn-badge-err")}>
                        {ev.success ? "Completed" : "Failed"}
                      </span>
                    </td>
                    <td className="font-mono text-xs text-ink-secondary tabular-nums">
                      {new Date(ev.timestamp).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="text-right">
                      {ev.deployHash ? (
                        <a
                          href={`${CASPER_EXPLORER}/deploy/${ev.deployHash}`}
                          target="_blank"
                          rel="noreferrer"
                          className="gn-btn gn-btn-ghost min-h-[28px] px-2 font-mono text-xs"
                        >
                          {shortenAddress(ev.deployHash)}
                          <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="text-ink-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-ink-primary">No reputation events yet</p>
            <p className="text-xs text-ink-secondary mt-1">
              On-chain events appear automatically after tasks are completed.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
