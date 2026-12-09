"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  Terminal,
  Wallet,
  Wand2,
} from "lucide-react";
import { CAPABILITIES, BACKEND_URL, CASPER_EXPLORER } from "@/lib/constants";
import { useWallet } from "@/hooks/use-wallet";
import { useClickRef } from "@/contexts/click-context";
import { CapabilityIcon } from "@/components/ui/capability-icon";
import { cn } from "@/lib/utils";
import type { TaskRecord } from "@/hooks/use-tasks";

// ── Types ─────────────────────────────────────────────────────────────────────

interface ResolvedAgent {
  capability:  string;
  accountHash: string;
  endpoint:    string;
  price:       string;
}

interface PrepareResult {
  sessionId:        string;
  capabilities:     string[];
  resolvedAgents:   ResolvedAgent[];
  totalBudgetMotes: string;
  totalBudgetCspr:  string;
  agentsFound:      number;
  agentsMissing:    string[];
  deployJSON?:      object;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const PIPELINE_LABELS: Record<string, string> = {
  signing:  "Sign on-chain",
  creating: "Confirm escrow",
  research: "Research",
  risk:     "Risk",
  coding:   "Coding",
  design:   "Design",
  audit:    "Audit",
  report:   "Report",
};

const OUTPUT_LABELS: Record<string, string> = {
  research:     "Research",
  riskAnalysis: "Risk Analysis",
  coding:       "Live App",
  design:       "Design Preview",
  audit:        "Audit",
  report:       "Final Report",
};

// ── Component props ───────────────────────────────────────────────────────────

interface Props {
  onTaskComplete?:     (task: TaskRecord) => void;
  initialDescription?: string;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function TaskCreator({ onTaskComplete, initialDescription }: Props) {
  const [description, setDescription] = useState(initialDescription ?? "");
  const [prevInitial, setPrevInitial] = useState(initialDescription);

  if (initialDescription && initialDescription !== prevInitial) {
    setPrevInitial(initialDescription);
    setDescription(initialDescription);
  }

  const [capabilities, setCapabilities] = useState<string[]>([
    "research",
    "risk",
    "audit",
    "report",
  ]);
  const [autoMode, setAutoMode] = useState(true);
  const [suggesting, setSuggesting] = useState(false);
  const [step, setStep] = useState("idle");
  const [result, setResult] = useState<TaskRecord | null>(null);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<string | null>("report");
  const [enhancing, setEnhancing] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [enhanced, setEnhanced] = useState<Record<string, string>>({});
  const [prepareData, setPrepareData] = useState<PrepareResult | null>(null);
  const [taskDeployHash, setTaskDeployHash] = useState<string>("");

  const { connected, address, connect } = useWallet();
  const { clickRef } = useClickRef();

  const busy = step !== "idle" && step !== "done" && step !== "error";
  const pipelineKeys = ["signing", "creating", ...capabilities];
  const stepIndex = pipelineKeys.indexOf(step);

  // ── Capability suggestion ─────────────────────────────────────────────────

  async function suggestAgents() {
    if (!description.trim()) return;
    setSuggesting(true);
    try {
      const res = await fetch(`${BACKEND_URL}/suggest-agents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description }),
      });
      const data = await res.json();
      if (data.capabilities) setCapabilities(data.capabilities);
    } catch {
      /* non-fatal */
    } finally {
      setSuggesting(false);
    }
  }

  // ── Main flow ─────────────────────────────────────────────────────────────

  async function handleSubmit() {
    if (!description.trim() || busy) return;
    if (!connected) {
      connect();
      return;
    }
    if (!clickRef) {
      setError("CSPR.click wallet not ready — please reconnect");
      return;
    }

    let activeCaps = capabilities;
    if (autoMode) {
      setSuggesting(true);
      try {
        const res = await fetch(`${BACKEND_URL}/suggest-agents`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ description }),
        });
        const data = await res.json();
        if (data.capabilities?.length) {
          activeCaps = data.capabilities;
          setCapabilities(activeCaps);
        }
      } catch {
        /* non-fatal, use default caps */
      } finally {
        setSuggesting(false);
      }
    }

    setResult(null);
    setError("");
    setEnhanced({});
    setPrepareData(null);
    setTaskDeployHash("");

    try {
      setStep("signing");
      const prepareUrl = new URL(`${BACKEND_URL}/task/prepare`);
      prepareUrl.searchParams.set("capabilities", activeCaps.join(","));
      prepareUrl.searchParams.set("description", description);
      prepareUrl.searchParams.set("wallet", address);

      const prepRes = await fetch(prepareUrl.toString());
      if (!prepRes.ok) {
        const err = await prepRes.json().catch(() => ({ error: prepRes.statusText }));
        throw new Error(err.error ?? prepRes.statusText);
      }
      const prepare: PrepareResult = await prepRes.json();
      setPrepareData(prepare);
      if (!prepare.deployJSON) {
        throw new Error("Backend did not return an unsigned deploy — check server configuration");
      }
      if (prepare.agentsFound === 0) {
        throw new Error(
          "No agents are registered on-chain yet. Register an agent first, then create a task.",
        );
      }

      const signResult = await clickRef.sign(prepare.deployJSON, address);
      if (!signResult) throw new Error("No response from wallet — try again");
      if (signResult.cancelled) {
        // Wallet rejection is not an error — return quietly to idle
        setStep("idle");
        return;
      }
      if (signResult.error) throw new Error(signResult.error);

      const signedDeploy = signResult.deploy ?? signResult.transaction;
      if (!signedDeploy) throw new Error("Wallet returned no signed deploy");

      setStep("creating");
      const submitRes = await fetch(`${BACKEND_URL}/task/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signedDeploy }),
      });

      if (!submitRes.ok) {
        const err = await submitRes.json().catch(() => ({ error: submitRes.statusText }));
        throw new Error(err.error ?? submitRes.statusText);
      }

      const submitData = await submitRes.json();
      const deployHash: string = submitData.deployHash;
      const taskId: string = submitData.taskId;
      if (!deployHash || taskId === undefined) {
        throw new Error("No deploy hash or taskId returned from submission");
      }
      setTaskDeployHash(deployHash);

      const pKeys = ["signing", "creating", ...activeCaps];
      let si = 2;
      let ticker: ReturnType<typeof setInterval> | undefined;
      let data: Omit<TaskRecord, "description" | "status" | "createdAt">;

      try {
        ticker = setInterval(() => {
          si = Math.min(si + 1, pKeys.length - 1);
          setStep(pKeys[si]);
        }, 14_000);

        setStep(activeCaps[0] ?? "creating");

        const execRes = await fetch(`${BACKEND_URL}/task/execute`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskId: String(taskId),
            description,
            capabilities: activeCaps,
            sessionId: prepare.sessionId,
          }),
          signal: AbortSignal.timeout(300_000),
        });

        if (!execRes.ok) {
          const err = await execRes.json().catch(() => ({ error: execRes.statusText }));
          throw new Error(err.error ?? execRes.statusText);
        }
        data = await execRes.json();
      } finally {
        if (ticker) clearInterval(ticker);
      }

      const record: TaskRecord = {
        ...data,
        description,
        status: "completed",
        createdAt: Date.now(),
      };
      setResult(record);
      setStep("done");
      onTaskComplete?.(record);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setStep("error");
    }
  }

  // ── Enhance ───────────────────────────────────────────────────────────────

  async function handleEnhance(key: string) {
    const fb = feedback[key];
    if (!fb?.trim() || !result) return;
    const original = result[key as keyof TaskRecord] as string;
    setEnhancing(key);
    try {
      const res = await fetch(`${BACKEND_URL}/enhance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ capability: key, originalOutput: original, feedback: fb }),
        signal: AbortSignal.timeout(120_000),
      });
      const data = await res.json();
      if (data.enhanced) setEnhanced((prev) => ({ ...prev, [key]: data.enhanced }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setEnhancing(null);
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <section className="gn-panel overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-line">
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
          <h2 className="text-[13px] font-semibold text-ink-primary">Create On-Chain Task</h2>
        </div>

        <div
          role="group"
          aria-label="Agent selection mode"
          className="inline-flex items-center p-0.5 rounded-control bg-canvas border border-line gap-0.5"
        >
          <button
            type="button"
            aria-pressed={autoMode}
            onClick={() => setAutoMode(true)}
            className={cn(
              "px-2.5 py-1 rounded text-xs font-medium transition-colors duration-100",
              autoMode
                ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                : "text-ink-secondary hover:text-ink-primary",
            )}
          >
            Auto-select
          </button>
          <button
            type="button"
            aria-pressed={!autoMode}
            onClick={() => setAutoMode(false)}
            className={cn(
              "px-2.5 py-1 rounded text-xs font-medium transition-colors duration-100",
              !autoMode
                ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                : "text-ink-secondary hover:text-ink-primary",
            )}
          >
            Manual
          </button>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {/* Capability Selector */}
        {(!autoMode || suggesting || step !== "idle") && (
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs font-medium text-ink-secondary">
                Capabilities {autoMode ? "(auto-routed)" : "(select one or more)"}
              </span>
              {autoMode && description.trim() && step === "idle" && (
                <button
                  type="button"
                  onClick={suggestAgents}
                  disabled={suggesting}
                  className="inline-flex items-center gap-1 text-xs text-accent-text hover:underline"
                >
                  {suggesting ? (
                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                  )}
                  Re-suggest
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {CAPABILITIES.map((cap) => {
                const active = capabilities.includes(cap);
                return (
                  <button
                    key={cap}
                    type="button"
                    disabled={busy || autoMode}
                    onClick={() =>
                      !autoMode &&
                      setCapabilities((prev) =>
                        active && prev.length > 1
                          ? prev.filter((c) => c !== cap)
                          : active
                            ? prev
                            : [...prev, cap],
                      )
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-control border text-xs font-medium capitalize transition-colors duration-100 min-h-[34px]",
                      active
                        ? "bg-accent-subtle border-accent-border text-accent-text"
                        : "bg-elevated border-line text-ink-secondary hover:border-line-strong hover:text-ink-primary",
                      autoMode && "cursor-default",
                    )}
                  >
                    <CapabilityIcon capability={cap} className="w-3.5 h-3.5" />
                    {cap}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Budget Preview */}
        {prepareData && step !== "error" && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 rounded-control bg-accent-subtle border border-accent-border text-xs">
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums font-semibold text-accent-text">
              <Wallet className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
              {prepareData.totalBudgetCspr} CSPR
            </span>
            <span className="text-ink-secondary">escrowed on-chain</span>
            <span className="text-ink-muted hidden sm:inline">·</span>
            <span className="text-ink-secondary font-mono tabular-nums">
              {prepareData.agentsFound} agent{prepareData.agentsFound !== 1 ? "s" : ""} resolved
            </span>
            {prepareData.agentsMissing.length > 0 && (
              <>
                <span className="text-ink-muted hidden sm:inline">·</span>
                <span className="text-status-warn">
                  {prepareData.agentsMissing.join(", ")} unavailable
                </span>
              </>
            )}
          </div>
        )}

        {/* Prompt Input */}
        <div className="space-y-2">
          <label htmlFor="task-creator-desc" className="block text-xs font-medium text-ink-secondary">
            Task Specification
          </label>
          <textarea
            id="task-creator-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleSubmit();
            }}
            placeholder="Describe what you want the specialist agents to research, audit, design, or build..."
            rows={3}
            disabled={busy}
            className="gn-input resize-y min-h-[92px] leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-ink-muted">
              {connected
                ? "Flow: Resolve agents → Sign CSPR.click deploy → Settle x402 → Execute A2A (⌘+Enter)"
                : "Connect CSPR.click wallet to escrow CSPR on Casper Testnet."}
            </p>

            {!connected ? (
              <button
                type="button"
                onClick={connect}
                className="gn-btn gn-btn-primary"
              >
                <Wallet className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
                Connect Wallet to Run
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!description.trim() || busy}
                aria-busy={busy || suggesting || undefined}
                className="gn-btn gn-btn-primary"
              >
                {busy || suggesting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    Executing...
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
                    Sign &amp; Execute Task
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Live Pipeline Progress */}
        {busy && (
          <div className="gn-panel-elevated p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-ink-primary">Live Execution Pipeline</span>
              {taskDeployHash && (
                <a
                  href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-accent-text hover:underline"
                >
                  View deploy
                  <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                </a>
              )}
            </div>

            <div className="flex gap-1">
              {pipelineKeys.map((key, i) => {
                const isActive = key === step;
                const isDone = i < stepIndex;
                return (
                  <div key={key} className="flex-1 h-[3px] rounded-full bg-line overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width,background-color] duration-300 ease-gn-out",
                        isDone ? "w-full bg-status-ok" : isActive ? "w-full bg-accent" : "w-0",
                      )}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {pipelineKeys.map((key, i) => {
                const isActive = key === step;
                const isDone = i < stepIndex;
                return (
                  <span
                    key={key}
                    className={cn(
                      "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-badge border text-xs font-medium",
                      isDone
                        ? "bg-[var(--status-ok-bg)] border-[var(--status-ok-bdr)] text-status-ok"
                        : isActive
                          ? "bg-accent-subtle border-accent-border text-accent-text"
                          : "bg-surface border-line text-ink-muted",
                    )}
                  >
                    {isActive ? (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    ) : isDone ? (
                      <CheckCircle className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
                    ) : null}
                    {PIPELINE_LABELS[key] ?? key}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Error */}
        {step === "error" && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)]"
          >
            <AlertCircle
              className="w-4 h-4 text-status-err mt-0.5 flex-shrink-0"
              strokeWidth={1.6}
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="text-[13px] text-status-err">{error}</p>
              {taskDeployHash && (
                <a
                  href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-mono text-accent-text hover:underline"
                >
                  View partial deploy
                  <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        )}

        {/* Results */}
        {step === "done" && result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-control bg-[var(--status-ok-bg)] border border-[var(--status-ok-bdr)]">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle className="w-4 h-4 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
                <span className="text-[13px] font-semibold text-status-ok">
                  Task #{result.taskId} completed
                </span>
                <span className="text-xs text-ink-secondary font-mono tabular-nums">
                  {result.agentsHired.length} agents hired
                </span>
                {result.onChain && <span className="gn-badge gn-badge-ok">on-chain</span>}
              </div>
              {taskDeployHash && (
                <a
                  href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-mono text-status-ok hover:underline"
                >
                  Deploy
                  <ExternalLink className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                </a>
              )}
            </div>

            {result.failedCapabilities && result.failedCapabilities.length > 0 && (
              <div className="p-3 rounded-control bg-[var(--status-warn-bg)] border border-[var(--status-warn-bdr)] space-y-1.5">
                <p className="text-xs font-semibold text-status-warn inline-flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                  {result.failedCapabilities.length} capabilit
                  {result.failedCapabilities.length > 1 ? "ies" : "y"} unavailable
                </p>
                {result.failedCapabilities.map((f) => (
                  <div key={f.capability} className="flex items-start gap-2 text-xs">
                    <span className="text-status-warn capitalize font-medium flex-shrink-0">
                      {f.capability}
                    </span>
                    <span className="text-ink-secondary">{f.reason}</span>
                  </div>
                ))}
                <p className="text-xs text-ink-muted pt-1">
                  Register missing capabilities on{" "}
                  <Link href="/register" className="text-accent-text hover:underline">
                    /register
                  </Link>
                  .
                </p>
              </div>
            )}

            {(["research", "riskAnalysis", "coding", "design", "audit", "report"] as const).map(
              (key) => {
                const val = enhanced[key] ?? result[key];
                if (!val) return null;
                const isOpen = expanded === key;
                const isHtml =
                  key === "design" ||
                  (key === "coding" && (val.includes("<!DOCTYPE") || val.includes("<html")));

                return (
                  <div key={key} className="border border-line rounded-control overflow-hidden bg-surface">
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : key)}
                      aria-expanded={isOpen}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 bg-elevated hover:bg-hover text-left transition-colors duration-100"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-ink-primary">
                          {OUTPUT_LABELS[key]}
                        </span>
                        {enhanced[key] && <span className="gn-badge gn-badge-accent">enhanced</span>}
                      </div>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-ink-muted" strokeWidth={1.6} aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-ink-muted" strokeWidth={1.6} aria-hidden="true" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="border-t border-line">
                        {isHtml ? (
                          <div>
                            <div className="flex items-center justify-between px-3.5 py-2 bg-code border-b border-line">
                              <span className="text-xs text-ink-secondary">
                                {key === "coding"
                                  ? "Live app — isolated preview"
                                  : "Live design preview"}
                              </span>
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const b = new Blob([val], { type: "text/html" });
                                    const a = document.createElement("a");
                                    a.href = URL.createObjectURL(b);
                                    a.download = `${key}-output.html`;
                                    a.click();
                                  }}
                                  className="text-xs text-ink-secondary hover:text-ink-primary"
                                >
                                  Download
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const b = new Blob([val], { type: "text/html" });
                                    window.open(URL.createObjectURL(b), "_blank");
                                  }}
                                  className="text-xs text-accent-text hover:underline"
                                >
                                  Fullscreen
                                </button>
                              </div>
                            </div>
                            <iframe
                              srcDoc={val}
                              className="w-full border-0 h-[36vh] sm:h-[520px] bg-code"
                              sandbox="allow-scripts allow-forms allow-popups"
                              title={key}
                            />
                          </div>
                        ) : (
                          <div
                            className={cn(
                              "px-4 py-3.5 max-h-[480px] overflow-y-auto leading-relaxed",
                              key === "coding" || (key === "report" && val.includes("// === FILE:"))
                                ? "font-mono text-xs text-ink-primary bg-code whitespace-pre"
                                : "text-[13.5px] text-ink-secondary whitespace-pre-wrap",
                            )}
                          >
                            {val}
                          </div>
                        )}

                        <div className="px-3.5 py-3 flex flex-col sm:flex-row gap-2 border-t border-line bg-surface">
                          <label htmlFor={`enhance-${key}`} className="sr-only">
                            Request improvements for {OUTPUT_LABELS[key]}
                          </label>
                          <input
                            id={`enhance-${key}`}
                            type="text"
                            value={feedback[key] ?? ""}
                            onChange={(e) =>
                              setFeedback((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            placeholder="Request a targeted revision from this agent..."
                            className="gn-input flex-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleEnhance(key)}
                            disabled={!feedback[key]?.trim() || enhancing === key}
                            aria-busy={enhancing === key || undefined}
                            className="gn-btn gn-btn-secondary text-xs"
                          >
                            {enhancing === key ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                            )}
                            Enhance
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              },
            )}
          </div>
        )}
      </div>
    </section>
  );
}
