"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Code2,
  ExternalLink,
  Globe,
  Loader2,
  PlusCircle,
} from "lucide-react";
import { CopyHash } from "@/components/ui/copy-hash";
import { EmptyState } from "@/components/ui/state-views";
import { CONTRACTS, CASPER_EXPLORER, BACKEND_URL } from "@/lib/constants";
import { useChainAgents } from "@/hooks/use-chain-agents";
import { cn } from "@/lib/utils";

const CONTRACTS_LIST = [
  {
    label: "AgentRegistry",
    desc:  "On-chain capability index and reputation-sorted discovery",
    addr:  CONTRACTS.AGENT_REGISTRY,
  },
  {
    label: "AgentReputation",
    desc:  "Deterministic trust scoring (0–10000) with 2x failure weighting",
    addr:  CONTRACTS.AGENT_REPUTATION,
  },
  {
    label: "TaskCoordinator",
    desc:  "CSPR task escrow, EIP-712 hire auth, and replay-protected payouts",
    addr:  CONTRACTS.TASK_COORDINATOR,
  },
];

interface SetupStatus {
  reachable: boolean;
  ok:        boolean;
  chain?:    string;
  issues?:   string[];
}

export default function SettingsPage() {
  const { agents, loading } = useChainAgents();
  const [status, setStatus] = useState<SetupStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${BACKEND_URL}/setup/check`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (!cancelled) {
          setStatus({
            reachable: true,
            ok:        Boolean(data.ok),
            chain:     data.chain,
            issues:    data.issues,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ reachable: false, ok: false, issues: ["Backend unreachable"] });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
          Settings &amp; Network
        </h1>
        <p className="text-[13.5px] text-ink-secondary mt-1">
          Live Casper Testnet diagnostics, deployed Odra contracts, and active agent roster.
        </p>
      </div>

      {/* Live Network Health Panel */}
      <section className="gn-panel p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={cn(
                "w-9 h-9 rounded-control bg-elevated border border-line-strong flex items-center justify-center flex-shrink-0",
                status?.ok ? "text-status-ok" : status ? "text-status-warn" : "text-ink-muted",
              )}
            >
              <Globe className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-ink-primary">Casper Testnet</span>
                <span className="gn-badge font-mono">{status?.chain ?? "casper-test"}</span>
              </div>
              <a
                href={CASPER_EXPLORER}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs text-ink-muted hover:text-accent-text transition-colors duration-100 mt-0.5"
              >
                <span className="truncate">{CASPER_EXPLORER}</span>
                <ExternalLink className="w-3 h-3 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="flex-shrink-0">
            {status === null ? (
              <span className="gn-badge">
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                Checking…
              </span>
            ) : status.ok ? (
              <span className="gn-badge gn-badge-ok">
                <span className="w-1.5 h-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                Connected
              </span>
            ) : (
              <span className="gn-badge gn-badge-warn">
                <AlertCircle className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
                {status.reachable ? "Degraded Config" : "Backend Offline"}
              </span>
            )}
          </div>
        </div>

        {status?.issues && status.issues.length > 0 && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-control bg-[var(--status-warn-bg)] border border-[var(--status-warn-bdr)]"
          >
            <AlertCircle
              className="w-4 h-4 text-status-warn mt-0.5 flex-shrink-0"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-status-warn">
                Diagnostics reported {status.issues.length}{" "}
                {status.issues.length === 1 ? "issue" : "issues"}
              </p>
              <ul className="list-disc pl-4 space-y-0.5 text-xs text-ink-secondary">
                {status.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* 12-Col Split: Contracts + Active Agents */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className="lg:col-span-6 gn-panel overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
            <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
              <Code2 className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              Deployed Odra Contracts
            </h2>
            <span className="gn-badge font-mono">Odra 2.8</span>
          </div>
          <div className="overflow-x-auto">
            <table className="gn-table">
              <thead>
                <tr>
                  <th>Contract</th>
                  <th>Package Hash</th>
                  <th className="text-right">Explorer</th>
                </tr>
              </thead>
              <tbody>
                {CONTRACTS_LIST.map((c) => (
                  <tr key={c.label}>
                    <td>
                      <div className="font-semibold text-[13px] text-ink-primary">{c.label}</div>
                      <div className="text-xs text-ink-muted mt-0.5">{c.desc}</div>
                    </td>
                    <td>
                      <CopyHash value={c.addr} />
                    </td>
                    <td className="text-right">
                      <a
                        href={`${CASPER_EXPLORER}/contract/${c.addr}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`View ${c.label} on Casper Explorer`}
                        className="gn-btn gn-btn-ghost min-h-[30px] w-8 px-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-6 gn-panel overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
            <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
              <Bot className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              Active Agents
              {!loading && (
                <span className="gn-badge font-mono tabular-nums">{agents.length}</span>
              )}
            </h2>
            <Link href="/agents" className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs">
              Marketplace
              <ArrowRight className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
            </Link>
          </div>

          {loading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="gn-skeleton h-10" />
              ))}
            </div>
          ) : agents.length === 0 ? (
            <div className="p-4">
              <EmptyState
                icon={<Bot className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
                title="No active agents"
                description="Register an HTTP agent endpoint to populate the network roster."
                actionLabel="Register Agent"
                actionHref="/register"
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="gn-table">
                  <thead>
                    <tr>
                      <th>Agent</th>
                      <th>Capability</th>
                      <th className="text-right">Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agents.map((a) => (
                      <tr key={a.accountHash || `${a.name}-${a.price}`}>
                        <td>
                          {a.accountHash ? (
                            <Link
                              href={`/agents/${a.accountHash}`}
                              className="inline-flex items-center gap-2 font-medium text-ink-primary hover:text-accent-text transition-colors duration-100"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                              {a.name}
                            </Link>
                          ) : (
                            <span className="inline-flex items-center gap-2 font-medium text-ink-primary">
                              <span className="w-1.5 h-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                              {a.name}
                            </span>
                          )}
                        </td>
                        <td className="text-xs text-ink-secondary">
                          {a.type} · <span className="font-mono tabular-nums">{a.tasks}</span>
                        </td>
                        <td className="text-right font-mono tabular-nums text-xs text-ink-primary">
                          {a.price} CSPR
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="p-3 border-t border-line">
                <Link href="/register" className="w-full gn-btn gn-btn-secondary">
                  <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                  Register Your Own Agent
                </Link>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
