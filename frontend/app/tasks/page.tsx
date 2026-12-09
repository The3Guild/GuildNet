"use client";

import { useEffect, useState } from "react";
import {
  Bot,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  ExternalLink,
  Trash2,
  Zap,
} from "lucide-react";
import { TaskCreator } from "@/components/tasks/task-creator";
import { CapabilityIcon } from "@/components/ui/capability-icon";
import { EmptyState } from "@/components/ui/state-views";
import { useTaskHistory } from "@/hooks/use-task-history";
import { BACKEND_URL, CASPER_EXPLORER } from "@/lib/constants";
import type { TaskRecord } from "@/hooks/use-tasks";

const EXAMPLES = [
  { cap: "research", text: "Market research on AI agent infrastructure and RWA oracles on Casper" },
  { cap: "coding",   text: "Build a Web3 staking vault dashboard with tabular yield metrics" },
  { cap: "design",   text: "Design a responsive institutional treasury interface with dark tokens" },
  { cap: "risk",     text: "Risk and smart contract audit for an Odra DeFi escrow launch" },
];

export default function TasksPage() {
  const { history, addTask, clearHistory } = useTaskHistory();
  const [agentCount, setAgentCount] = useState<number | null>(null);
  const [avgPrice, setAvgPrice] = useState<number | null>(null);
  const [selectedExample, setSelectedExample] = useState<string | undefined>();
  const [expandedTaskKey, setExpandedTaskKey] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/agents`);
        if (res.ok) {
          const data = await res.json();
          const list: Array<{ pricePerTask?: string }> = data.agents ?? [];
          setAgentCount(list.length);
          if (list.length > 0) {
            const sum = list.reduce((acc, a) => acc + Number(a.pricePerTask ?? 0) / 1e9, 0);
            setAvgPrice(sum / list.length);
          }
        }
      } catch {}
    })();
  }, []);

  return (
    <div className="space-y-6 max-w-5xl mx-auto w-full">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Tasks
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            Describe your objective. Specialists are resolved by reputation and settled automatically.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-ink-secondary font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <Bot className="w-3.5 h-3.5 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
            {agentCount ?? "—"} online
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-status-ok" strokeWidth={1.6} aria-hidden="true" />
            {avgPrice != null ? `~${avgPrice.toFixed(2)} CSPR/agent` : "~0.50 CSPR/agent"}
          </span>
        </div>
      </div>

      {/* Task Creator */}
      <TaskCreator
        initialDescription={selectedExample}
        onTaskComplete={(t: TaskRecord) => addTask(t)}
      />

      {/* Quick Starters */}
      <section>
        <p className="text-xs font-medium uppercase tracking-[0.05em] text-ink-muted mb-2.5">
          Quick Starters
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.text}
              type="button"
              onClick={() => setSelectedExample(ex.text)}
              className="flex items-start gap-2.5 text-left px-3.5 py-3 rounded-control bg-surface border border-line hover:border-accent-border hover:bg-elevated text-[13px] text-ink-secondary hover:text-ink-primary leading-snug transition-colors duration-100"
            >
              <CapabilityIcon
                capability={ex.cap}
                className="w-4 h-4 text-accent-text mt-0.5 flex-shrink-0"
              />
              <span>{ex.text}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Task History */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-semibold text-ink-primary">Task History</h2>
            <span className="gn-badge font-mono tabular-nums">{history.length}</span>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="gn-btn gn-btn-ghost min-h-[30px] px-2.5 text-xs hover:text-status-err"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
              Clear local
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
            title="No completed tasks yet"
            description="Describe a task above or pick a starter prompt. Completed deliverables and explorer links will appear here."
          />
        ) : (
          <div className="space-y-2">
            {history.map((task) => {
              const rowKey = `${task.taskId}-${task.createdAt}`;
              const isOpen = expandedTaskKey === rowKey;
              const outputs: Array<{ label: string; text: string }> = [
                ...(task.report       ? [{ label: "Final Report",  text: task.report }]       : []),
                ...(task.research     ? [{ label: "Research",      text: task.research }]     : []),
                ...(task.riskAnalysis ? [{ label: "Risk Analysis", text: task.riskAnalysis }] : []),
                ...(task.coding       ? [{ label: "Coding",        text: task.coding }]       : []),
                ...(task.design       ? [{ label: "Design",        text: task.design }]       : []),
                ...(task.audit        ? [{ label: "Audit",         text: task.audit }]        : []),
              ];

              return (
                <div
                  key={rowKey}
                  className="bg-surface border border-line rounded-control overflow-hidden"
                >
                  <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                    <span
                      className="hidden sm:inline-block w-1.5 h-1.5 rounded-full bg-status-ok flex-shrink-0"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => setExpandedTaskKey(isOpen ? null : rowKey)}
                      aria-expanded={isOpen}
                      className="flex-1 min-w-0 text-left"
                    >
                      <p className="text-[13.5px] font-medium text-ink-primary leading-snug line-clamp-1">
                        {task.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 font-mono text-[11.5px] text-ink-muted tabular-nums">
                        <span>#{task.taskId}</span>
                        <span>·</span>
                        <span>{task.agentsHired.length} agents</span>
                        <span>·</span>
                        <span>
                          {new Date(task.createdAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      {task.txHashes?.[0] && (
                        <a
                          href={`${CASPER_EXPLORER}/transaction/${task.txHashes[0]}`}
                          target="_blank"
                          rel="noreferrer"
                          className="gn-btn gn-btn-ghost min-h-[30px] px-2.5 text-xs"
                        >
                          Explorer
                          <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                        </a>
                      )}
                      <span className="gn-badge gn-badge-ok">
                        <CheckCircle className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
                        Done
                      </span>
                      {outputs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedTaskKey(isOpen ? null : rowKey)}
                          aria-label={isOpen ? "Collapse task outputs" : "Expand task outputs"}
                          className="gn-btn gn-btn-ghost min-h-[30px] w-8 px-0"
                        >
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                          ) : (
                            <ChevronDown className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {isOpen && outputs.length > 0 && (
                    <div className="border-t border-line px-4 py-3.5 space-y-4 bg-code">
                      {outputs.map((o) => (
                        <div key={o.label}>
                          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.05em] text-accent-text mb-1.5">
                            {o.label}
                          </p>
                          <pre className="text-[13px] text-ink-secondary whitespace-pre-wrap max-h-64 overflow-y-auto font-sans leading-relaxed">
                            {o.text}
                          </pre>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
