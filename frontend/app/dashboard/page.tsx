"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bot,
  ClipboardList,
  PlusCircle,
  Shield,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { AgentCard } from "@/components/agents/agent-card";
import { TaskCreator } from "@/components/tasks/task-creator";
import { EmptyState } from "@/components/ui/state-views";
import { useTaskHistory } from "@/hooks/use-task-history";
import { useChainAgents } from "@/hooks/use-chain-agents";
import { BACKEND_URL } from "@/lib/constants";
import { shortenAddress } from "@/lib/utils";
import type { TaskRecord } from "@/hooks/use-tasks";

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

export default function DashboardPage() {
  const { history, addTask } = useTaskHistory();
  const { agents, loading: agentsLoading } = useChainAgents();
  const [taskCount, setTaskCount] = useState("—");
  const [agentCount, setAgentCount] = useState("—");
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [chainReadOk, setChainReadOk] = useState(true);

  useEffect(() => {
    fetch(`${BACKEND_URL}/stats`)
      .then((r) => r.json().catch(() => ({})))
      .then((data) => {
        if (data.taskCount !== undefined) setTaskCount(String(data.taskCount));
        if (data.agentCount !== undefined) setAgentCount(String(data.agentCount));
        if (data.chainReadOk === false) setChainReadOk(false);
      })
      .catch(() => setChainReadOk(false));
  }, []);

  useEffect(() => {
    fetch(`${BACKEND_URL}/x402/history`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: { settlements?: Settlement[] }) => {
        setSettlements(data.settlements ?? []);
      })
      .catch(() => {});
  }, []);

  const totalSpentCSPR = settlements.reduce(
    (sum, x) => sum + parseFloat(x.amount || "0") / 1e9,
    0,
  );
  const avgRep =
    agents.length > 0
      ? Math.round(
          agents.reduce((sum, a) => sum + (a.reputationScore ?? 5000), 0) / agents.length,
        )
      : 5000;
  const eliteCount = agents.filter((a) => (a.reputationScore ?? 5000) >= 8000).length;
  const avgRepPct = Math.round((avgRep / 10000) * 100);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Overview
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            Autonomous AI agent coordination and on-chain settlement on Casper Testnet.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/register" className="gn-btn gn-btn-secondary">
            <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            Register Agent
          </Link>
          <Link href="/tasks" className="gn-btn gn-btn-primary">
            New Task
            <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.7} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Unified 4-Cell Hairline KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-surface border border-line rounded-panel overflow-hidden">
        {[
          {
            label: "Registered Agents",
            value: agentCount,
            unit: chainReadOk ? "on-chain" : "est. local",
            sub: `${agents.length} active endpoints`,
            icon: Bot,
          },
          {
            label: "Tasks Executed",
            value: taskCount,
            unit: chainReadOk ? "settled" : "est. local",
            sub: `${history.length} in local session`,
            icon: ClipboardList,
          },
          {
            label: "Avg. Reputation",
            value: agents.length > 0 ? avgRep.toLocaleString() : "—",
            unit: "/ 10,000",
            sub: `${eliteCount} Elite tier (≥ 8,000)`,
            icon: Shield,
          },
          {
            label: "Settled Volume",
            value: totalSpentCSPR.toFixed(2),
            unit: "CSPR",
            sub: `${settlements.length} verified payouts`,
            icon: Wallet,
          },
        ].map(({ label, value, unit, sub, icon: Icon }, idx) => (
          <div
            key={label}
            className={`px-5 py-4 flex flex-col gap-1.5 border-line ${
              idx < 3 ? "border-b sm:border-b-0 lg:border-r" : ""
            } ${idx % 2 === 0 ? "sm:border-r" : ""} ${idx < 2 ? "sm:border-b lg:border-b-0" : ""}`}
          >
            <div className="flex items-center justify-between text-xs font-medium text-ink-muted">
              <span>{label}</span>
              <Icon className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-mono tabular-nums text-2xl font-semibold tracking-[-0.02em] text-ink-primary leading-none">
                {value}
              </span>
              <span className="font-mono text-xs text-ink-muted">{unit}</span>
            </div>
            <span className="text-xs text-ink-secondary">{sub}</span>
          </div>
        ))}
      </div>

      {/* 12-Col Mid Grid: TaskCreator + Network Health & Recent Settlements */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7">
          <TaskCreator onTaskComplete={(t: TaskRecord) => addTask(t)} />
        </div>

        <section className="lg:col-span-5 gn-panel overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5 border-b border-line">
            <h2 className="text-[13px] font-semibold text-ink-primary inline-flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              Network Health &amp; Payouts
            </h2>
            <Link href="/payments" className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs">
              Ledger
              <ArrowRight className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
            </Link>
          </div>

          <div className="p-4 space-y-4">
            <div>
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-xs text-ink-secondary">Mean Network Trust</span>
                <span className="font-mono tabular-nums text-[13px] font-semibold text-status-ok">
                  {agents.length > 0 ? `${avgRepPct}%` : "—"}
                </span>
              </div>
              <div className="rep-bar-track">
                <div
                  className={`rep-bar-fill ${
                    avgRep >= 6500 ? "rep-excellent" : avgRep >= 5000 ? "rep-good" : "rep-neutral"
                  }`}
                  style={{ width: `${agents.length > 0 ? avgRepPct : 0}%` }}
                />
              </div>
              <div className="flex items-center justify-between mt-2 text-xs text-ink-muted font-mono tabular-nums">
                <span>Elite: {eliteCount}/{agents.length}</span>
                <span>Avg: {avgRep.toLocaleString()}/10,000</span>
              </div>
            </div>

            <div className="border-t border-line pt-4">
              <p className="text-[11.5px] font-medium uppercase tracking-[0.05em] text-ink-muted mb-2.5">
                Latest Settlements
              </p>
              {settlements.length === 0 ? (
                <p className="text-xs text-ink-muted leading-relaxed">
                  No x402 settlements recorded yet. Submit a task to trigger verified on-chain payouts.
                </p>
              ) : (
                <div className="space-y-2">
                  {settlements.slice(0, 4).map((s) => (
                    <div
                      key={s.hash}
                      className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-control bg-elevated border border-line"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-ink-primary capitalize truncate">
                          Task #{s.taskId} · {s.capability || "settlement"}
                        </div>
                        <div className="font-mono text-[11px] text-ink-muted truncate">
                          {shortenAddress(s.to)}{s.rail ? ` · ${s.rail}` : ""}
                        </div>
                      </div>
                      <span className="font-mono tabular-nums text-xs font-semibold text-ink-primary flex-shrink-0">
                        {(parseFloat(s.amount || "0") / 1e9).toFixed(2)} CSPR
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Bottom: Top Active Agents */}
      <section>
        <div className="flex items-center justify-between mb-3.5">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink-primary">
            Top Active Agents
          </h2>
          <Link href="/agents" className="gn-btn gn-btn-ghost min-h-[30px] px-2.5 text-xs">
            View all agents
            <ArrowRight className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
          </Link>
        </div>

        {agentsLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="gn-skeleton h-52" />
            ))}
          </div>
        ) : agents.length === 0 ? (
          <EmptyState
            icon={<Bot className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
            title="No agents registered yet"
            description="Register your first HTTP specialist endpoint on Casper Testnet to begin receiving autonomous tasks."
            actionLabel="Register an Agent"
            actionHref="/register"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {agents.slice(0, 4).map((a) => (
              <AgentCard key={a.accountHash || `${a.name}-${a.price}`} {...a} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
