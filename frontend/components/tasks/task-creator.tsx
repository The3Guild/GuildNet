"use client";

import { useState } from "react";
import {
  Send, Sparkles, Loader2, CheckCircle, ChevronDown, ChevronUp,
  AlertCircle, Wand2, RefreshCw, Wallet, ExternalLink, ArrowRight,
} from "lucide-react";
import { CAPABILITIES, BACKEND_URL, CASPER_EXPLORER } from "@/lib/constants";
import { useWallet } from "@/hooks/use-wallet";
import { useClickRef } from "@/contexts/click-context";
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
  signing:  "Signing on-chain",
  creating: "Confirming task",
  research: "Research",
  risk:     "Risk",
  coding:   "Coding",
  design:   "Design",
  audit:    "Audit",
  report:   "Report",
};

const OUTPUT_LABELS: Record<string, string> = {
  research:    "Research",
  riskAnalysis: "Risk Analysis",
  coding:      "Live App",
  design:      "Design Preview",
  audit:       "Audit",
  report:      "Final Report",
};

// ── Component props ───────────────────────────────────────────────────────────

interface Props {
  onTaskComplete?:    (task: TaskRecord) => void;
  initialDescription?: string;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function TaskCreator({ onTaskComplete, initialDescription }: Props) {
  const [description,  setDescription]  = useState(initialDescription ?? "");
  const [prevInitial,  setPrevInitial]  = useState(initialDescription);

  if (initialDescription && initialDescription !== prevInitial) {
    setPrevInitial(initialDescription);
    setDescription(initialDescription);
  }
  const [capabilities, setCapabilities] = useState<string[]>(["research", "risk", "audit", "report"]);
  const [autoMode,     setAutoMode]     = useState(true);
  const [suggesting,   setSuggesting]   = useState(false);
  const [step,         setStep]         = useState("idle");
  const [result,       setResult]       = useState<TaskRecord | null>(null);
  const [error,        setError]        = useState("");
  const [expanded,     setExpanded]     = useState<string | null>("report");
  const [enhancing,    setEnhancing]    = useState<string | null>(null);
  const [feedback,     setFeedback]     = useState<Record<string, string>>({});
  const [enhanced,     setEnhanced]     = useState<Record<string, string>>({});
  const [prepareData,  setPrepareData]  = useState<PrepareResult | null>(null);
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
    } catch { /* non-fatal */ } finally { setSuggesting(false); }
  }

  // ── Main flow ─────────────────────────────────────────────────────────────

  async function handleSubmit() {
    if (!description.trim() || busy) return;
    if (!connected) { connect(); return; }
    if (!clickRef) { setError("CSPR.click wallet not ready — please reconnect"); return; }

    // ── Step 0: auto-suggest capabilities ───────────────────────────────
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
      } catch { /* non-fatal, use default caps */ } finally { setSuggesting(false); }
    }

    setResult(null); setError(""); setEnhanced({}); setPrepareData(null); setTaskDeployHash("");

    try {
      // ── Step 1: prepare — resolve agents + build unsigned deploy ───────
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
        throw new Error("No agents are registered on-chain yet. Register an agent first, then create a task.");
      }

      // ── Step 2: CSPR.click — user signs create_task on-chain ──────────
      const signResult = await clickRef.sign(prepare.deployJSON, address);

      if (!signResult) throw new Error("No response from wallet — try again");
      if (signResult.cancelled) throw new Error("Transaction cancelled in wallet");
      if (signResult.error) throw new Error(signResult.error);

      const signedDeploy = signResult.deploy ?? signResult.transaction;
      if (!signedDeploy) throw new Error("Wallet returned no signed deploy");

      // ── Step 3: submit signed TransactionV1 to dedicated /task/submit ──
      // Server records task_count BEFORE submitting and returns the exact taskId.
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

      // ── Step 4: execute — coordinator runs the agent pipeline ──────────
      const pKeys = ["signing", "creating", ...activeCaps];
      let si = 2;
      let ticker: ReturnType<typeof setInterval> | undefined;
      let data: any;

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
            taskId:       String(taskId),
            description,
            capabilities: activeCaps,
            sessionId:    prepare.sessionId,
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

      const record: TaskRecord = { ...data, description, status: "completed", createdAt: Date.now() };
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
      if (data.enhanced) setEnhanced(prev => ({ ...prev, [key]: data.enhanced }));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setEnhancing(null); }
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="glass-card p-4 sm:p-6 space-y-4 sm:space-y-5">

      {/* Header */}
      <div className="flex items-center gap-3">
        <div className="relative flex-shrink-0">
          <div className="absolute inset-0 rounded-xl bg-gradient-to-br from-cyan-500 to-violet-600 blur-lg opacity-30" />
          <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-violet-600 flex items-center justify-center shadow-lg">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-base font-bold text-white">Create Task</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Your CSPR funds the task on-chain — agents execute and get paid automatically
          </p>
        </div>
        <button onClick={() => setAutoMode(p => !p)}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all flex-shrink-0 ${autoMode
            ? "border-cyan-500/30 bg-cyan-500/[0.08] text-cyan-400"
            : "border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-white"
          }`}>
          {autoMode ? "⚡ Auto" : "✋ Manual"}
        </button>
      </div>

      {/* Capability selector */}
      {(!autoMode || suggesting || step !== "idle") && (
        <div>
          <div className="flex items-center gap-2 mb-2">
            <p className="text-xs text-slate-500 font-medium">
              Agents{autoMode ? " (auto-selected)" : ""}
            </p>
            {autoMode && description.trim() && step === "idle" && (
              <button onClick={suggestAgents} disabled={suggesting}
                className="text-xs text-cyan-400 hover:underline flex items-center gap-1">
                {suggesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                Re-suggest
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {CAPABILITIES.map(cap => {
              const active = capabilities.includes(cap);
              return (
                <button key={cap} disabled={busy || autoMode}
                  onClick={() => !autoMode && setCapabilities(prev =>
                    active && prev.length > 1 ? prev.filter(c => c !== cap)
                    : active ? prev : [...prev, cap]
                  )}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all capitalize
                    ${active
                      ? "border-cyan-500/30 bg-cyan-500/[0.08] text-cyan-400"
                      : "border-white/[0.08] bg-white/[0.03] text-slate-500 hover:text-white"
                    } ${autoMode ? "cursor-default" : ""}`}>
                  {cap}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Budget preview (shown after prepare succeeds) */}
      {prepareData && step !== "error" && (
        <div className="flex flex-wrap items-center gap-3 p-3 bg-cyan-500/[0.05] border border-cyan-500/20 rounded-xl text-xs">
          <div className="flex items-center gap-1.5 text-cyan-400">
            <Wallet className="w-3.5 h-3.5" />
            <span className="font-semibold">{prepareData.totalBudgetCspr} CSPR</span>
            <span className="text-slate-500">escrowed on-chain</span>
          </div>
          <span className="text-slate-600 hidden sm:inline">·</span>
          <span className="text-slate-500">{prepareData.agentsFound} agent{prepareData.agentsFound !== 1 ? "s" : ""} resolved</span>
          {prepareData.agentsMissing.length > 0 && (
            <>
              <span className="text-slate-600 hidden sm:inline">·</span>
              <span className="text-amber-400">{prepareData.agentsMissing.join(", ")} unavailable</span>
            </>
          )}
        </div>
      )}

      {/* Input */}
      <div className="relative">
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleSubmit(); }}
          placeholder="Describe your task… agents auto-select (⌘+Enter to submit)"
          className="w-full h-24 sm:h-28 input-base p-3 sm:p-4 pr-10 sm:pr-12 resize-none text-sm"
          disabled={busy}
        />
        <button onClick={handleSubmit} disabled={!description.trim() || busy}
          className="absolute bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 btn-primary p-2 rounded-lg">
          {busy || suggesting
            ? <Loader2 className="w-4 h-4 animate-spin" />
            : <Send className="w-4 h-4" />
          }
        </button>
      </div>

      {/* Wallet prompt */}
      {!connected && (
        <p className="text-xs text-slate-600 text-center">
          <button onClick={connect} className="text-cyan-400 hover:underline">Connect wallet</button>
          {" "}to fund tasks on-chain
        </p>
      )}

      {/* Flow explanation (idle state) */}
      {step === "idle" && connected && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
          <span className="text-slate-500">Flow:</span>
          {["Resolve agents", "Sign on-chain", "Confirm", "Execute"].map((s, i, arr) => (
            <span key={s} className="flex items-center gap-1.5">
              <span>{s}</span>
              {i < arr.length - 1 && <ArrowRight className="w-3 h-3 text-slate-700" />}
            </span>
          ))}
        </div>
      )}

      {/* Pipeline progress */}
      {busy && (
        <div className="space-y-3">
          <div className="flex gap-0.5">
            {pipelineKeys.map((key, i) => {
              const isActive = key === step;
              const isDone   = i < stepIndex;
              return (
                <div key={key} className="flex-1 h-1 rounded-full overflow-hidden bg-white/[0.05]">
                  <div className={`h-full rounded-full transition-all duration-700 ${
                    isDone   ? "bg-emerald-400 w-full" :
                    isActive ? "bg-cyan-400 animate-pulse w-full" : "w-0"
                  }`} />
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1 sm:gap-1.5">
            {pipelineKeys.map((key, i) => {
              const isActive = key === step;
              const isDone   = i < stepIndex;
              return (
                <div key={key} className={`flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-3 py-1 sm:py-1.5 rounded-lg border text-[10px] sm:text-xs font-medium ${
                  isActive ? "text-cyan-400 border-cyan-500/30 bg-cyan-500/[0.05]" :
                  isDone   ? "text-emerald-400 border-emerald-500/20 bg-emerald-500/[0.03]" :
                             "border-white/[0.08] bg-white/[0.02] text-slate-600"
                }`}>
                  {isActive ? <Loader2 className="w-3 h-3 animate-spin" /> : isDone ? <CheckCircle className="w-3 h-3" /> : null}
                  {PIPELINE_LABELS[key] ?? key}
                </div>
              );
            })}
          </div>
          {/* Show deploy hash as soon as it's available */}
          {taskDeployHash && (
            <a href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
              target="_blank" rel="noreferrer"
              className="flex items-center gap-1.5 text-xs text-cyan-400 hover:underline w-fit">
              <ExternalLink className="w-3 h-3" /> View task deploy
            </a>
          )}
        </div>
      )}

      {/* Error */}
      {step === "error" && (
        <div className="flex items-start gap-3 p-3 bg-red-500/[0.06] border border-red-500/20 rounded-xl">
          <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <p className="text-sm text-red-400">{error}</p>
            {taskDeployHash && (
              <a href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
                target="_blank" rel="noreferrer"
                className="flex items-center gap-1 text-xs text-cyan-400 hover:underline mt-1 w-fit">
                <ExternalLink className="w-3 h-3" /> View partial deploy
              </a>
            )}
          </div>
        </div>
      )}

      {/* Results */}
      {step === "done" && result && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-emerald-400">
              <CheckCircle className="w-4 h-4" />
              <span className="text-sm font-medium">Task #{result.taskId} completed</span>
            </div>
            <span className="text-xs text-slate-500">{result.agentsHired.length} agents hired</span>
            {result.onChain && (
              <span className="text-xs text-cyan-400 bg-cyan-500/10 px-2 py-0.5 rounded-md">on-chain</span>
            )}
            {taskDeployHash && (
              <a href={`${CASPER_EXPLORER}/deploy/${taskDeployHash}`}
                target="_blank" rel="noreferrer"
                className="flex items-center gap-1 text-xs text-slate-500 hover:text-cyan-400 transition-colors">
                <ExternalLink className="w-3 h-3" /> Deploy
              </a>
            )}
          </div>

          {/* Failed capabilities — shown when agents were unavailable */}
          {result.failedCapabilities && result.failedCapabilities.length > 0 && (
            <div className="p-3 bg-amber-500/[0.06] border border-amber-500/20 rounded-xl space-y-1.5">
              <p className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                {result.failedCapabilities.length} capabilit{result.failedCapabilities.length > 1 ? "ies" : "y"} unavailable
              </p>
              {result.failedCapabilities.map(f => (
                <div key={f.capability} className="flex items-start gap-2 text-xs">
                  <span className="text-amber-400/70 capitalize font-medium flex-shrink-0">{f.capability}</span>
                  <span className="text-slate-500">{f.reason}</span>
                </div>
              ))}
              <p className="text-[11px] text-slate-600 mt-1">
                Register agents for these capabilities at <a href="/register" className="text-cyan-400 hover:underline">/register</a>
              </p>
            </div>
          )}

          {(["research","riskAnalysis","coding","design","audit","report"] as const).map(key => {
            const val = enhanced[key] ?? result[key];
            if (!val) return null;
            const isOpen = expanded === key;
            return (
              <div key={key} className="border border-white/[0.06] rounded-xl overflow-hidden">
                <button onClick={() => setExpanded(isOpen ? null : key)}
                  className="w-full flex items-center justify-between px-4 py-3 bg-white/[0.02] hover:bg-white/[0.04] transition-colors text-left">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-white">{OUTPUT_LABELS[key]}</span>
                    {enhanced[key] && (
                      <span className="text-[10px] text-cyan-400 bg-cyan-500/10 px-1.5 py-0.5 rounded-md">enhanced</span>
                    )}
                  </div>
                  {isOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
                </button>
                {isOpen && (
                  <div className="border-t border-white/[0.05]">
                    {(key === "design" || (key === "coding" && (val.includes("<!DOCTYPE") || val.includes("<html")))) ? (
                      <div>
                        <div className="flex items-center justify-between px-3 sm:px-4 py-2 bg-black/30 border-b border-white/5">
                          <span className="text-[11px] sm:text-xs text-slate-400">
                            {key === "coding" ? "Live app — fully interactive" : "Live design preview"}
                          </span>
                          <div className="flex items-center gap-2 sm:gap-3">
                            <button onClick={() => {
                              const b = new Blob([val], { type: "text/html" });
                              const a = document.createElement("a");
                              a.href = URL.createObjectURL(b);
                              a.download = `${key}-output.html`;
                              a.click();
                            }} className="text-[11px] text-slate-400 hover:text-white transition-colors">
                              Download
                            </button>
                            <button onClick={() => {
                              const b = new Blob([val], { type: "text/html" });
                              window.open(URL.createObjectURL(b), "_blank");
                            }} className="text-[11px] text-cyan-400 hover:underline">
                              Fullscreen
                            </button>
                          </div>
                        </div>
                        <iframe srcDoc={val}
                          className="w-full border-0 h-[35vh] sm:h-[560px]"
                          sandbox="allow-scripts allow-forms allow-popups"
                          title={key} />
                      </div>
                    ) : (
                      <div className={`px-3 sm:px-4 py-4 text-sm leading-relaxed max-h-[500px] overflow-y-auto ${
                        key === "coding" || (key === "report" && val.includes("// === FILE:"))
                          ? "font-mono text-emerald-300/80 bg-black/30 whitespace-pre text-xs"
                          : "text-slate-300 whitespace-pre-wrap"
                      }`}>{val}</div>
                    )}
                    <div className="px-3 sm:px-4 pb-3 pt-2 flex flex-col sm:flex-row gap-2 border-t border-white/5">
                      <input
                        value={feedback[key] ?? ""}
                        onChange={e => setFeedback(prev => ({ ...prev, [key]: e.target.value }))}
                        placeholder="Request improvements..."
                        className="flex-1 input-base px-3 py-2 text-xs"
                      />
                      <button onClick={() => handleEnhance(key)}
                        disabled={!feedback[key]?.trim() || enhancing === key}
                        className="flex items-center justify-center gap-1.5 px-3 py-2 bg-cyan-500/[0.08] border border-cyan-500/25 text-cyan-400 rounded-lg text-xs font-medium hover:bg-cyan-500/[0.15] transition-colors disabled:opacity-30">
                        {enhancing === key ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                        Enhance
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
