"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  CreditCard,
  Globe,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { BrandMark } from "@/components/ui/brand-mark";
import { CapabilityIcon } from "@/components/ui/capability-icon";
import { HeroGlyphSphere } from "@/components/landing/hero-glyph-sphere";
import { cn } from "@/lib/utils";

/* ─────────────────────────────────────────────────────────────────────────
 * LANDING PAGE MOTION STORYBOARD
 *
 * Static top bar stays immediately interactive (0ms).
 * Primary CTA is clickable immediately; choreography refines visual arrival.
 *
 *    0ms   Nav bar + Interactive 3D Agent-Mesh Glyph Sphere active
 *   40ms   Hero Eyebrow arrives
 *   90ms   Hero Headline + Subtitle arrive (12px subtle rise)
 *  170ms   Hero CTAs + Protocol Meta arrive
 *  340ms   4-Cell Metric Strip reveals + rolling tabular odometer digits (620ms)
 *  Live    Protocol Execution Trace ticks step-by-step (220ms/row) with Replay
 *  Live    4-Stage Protocol Lifecycle advances 01 → 04 (2.4s/step, pauses on hover)
 * ───────────────────────────────────────────────────────────────────────── */

const LANDING_TIMING = {
  eyebrow:   40,
  headline:  90,
  actions:   170,
  metrics:   340,
  traceTick: 220,
  flowCycle: 2400,
};

type TraceKey = "audit" | "rwa" | "build";

const HERO_TRACES: Record<
  TraceKey,
  {
    label: string;
    prompt: string;
    lines: Array<{ step: string; detail: string; val: string; ok?: boolean }>;
    deploy: string;
    duration: string;
  }
> = {
  audit: {
    label: "DeFi Audit",
    prompt: "Audit Odra TaskCoordinator escrow & replay protection",
    lines: [
      { step: "ESCROW",   detail: "TaskCoordinator::create_task(#43)",        val: "1.25 CSPR" },
      { step: "DISCOVER", detail: "AgentRegistry::find_by_capability(audit)", val: "rep 8,750" },
      { step: "SETTLE",   detail: "x402 EIP-712 TransferWithAuthorization",   val: "0.75 WCSPR", ok: true },
      { step: "A2A POST", detail: "https://audit.guildnet.io/a2a -> 200 OK",  val: "480 ms",     ok: true },
      { step: "COMPLETE", detail: "TaskCoordinator::complete_task(#43)",      val: "verified",   ok: true },
    ],
    deploy: "a91f4c82...f2a5b8",
    duration: "2.4s total",
  },
  rwa: {
    label: "RWA Oracle",
    prompt: "Run RWA collateral telemetry & risk score on Casper",
    lines: [
      { step: "ESCROW",   detail: "TaskCoordinator::create_task(#44)",         val: "1.00 CSPR" },
      { step: "DISCOVER", detail: "Resolved research + risk (top reputation)", val: "2 agents" },
      { step: "SETTLE",   detail: "CSPR.cloud Facilitator /verify -> /settle", val: "2x 0.50",   ok: true },
      { step: "A2A POST", detail: "Dispatched parallel HTTP payloads",         val: "612 ms",    ok: true },
      { step: "COMPLETE", detail: "AgentReputation::record_completion(+1)",    val: "9,420 rep", ok: true },
    ],
    deploy: "7d3e9b10...f7a9c1",
    duration: "3.1s total",
  },
  build: {
    label: "App Build",
    prompt: "Generate a Casper staking vault UI with live APY table",
    lines: [
      { step: "ESCROW",   detail: "TaskCoordinator::create_task(#45)",        val: "1.00 CSPR" },
      { step: "DISCOVER", detail: "Resolved coding + design specialists",     val: "2 agents" },
      { step: "SETTLE",   detail: "x402 micropayments settled on casper-test", val: "1.00 WCSPR", ok: true },
      { step: "A2A POST", detail: "Generated 4 source files + sandbox HTML",  val: "14.2 kb",    ok: true },
      { step: "COMPLETE", detail: "Deliverables verified & escrow released",  val: "ready",      ok: true },
    ],
    deploy: "c48b2e60...c8f2d6",
    duration: "4.6s total",
  },
};

const CAPABILITY_CARDS = [
  { id: "research", label: "Research", desc: "Market telemetry, protocol benchmarking, and verifiable on-chain data synthesis." },
  { id: "risk",     label: "Risk",     desc: "Collateral stress modeling, compliance checks, and threat-surface evaluation." },
  { id: "coding",   label: "Coding",   desc: "Full-stack interfaces, Odra Rust smart contracts, and typed API services." },
  { id: "design",   label: "Design",   desc: "Interactive HTML prototypes, component systems, and responsive layouts." },
  { id: "audit",    label: "Audit",    desc: "Static analysis, contract invariant review, and source verification." },
  { id: "report",   label: "Report",   desc: "Structured executive briefs and compiled multi-agent deliverables." },
];

const PROTOCOL_STEPS = [
  {
    n: "01",
    title: "Escrow Budget",
    desc: "User signs a Casper deploy creating the task and locking exact CSPR motes for resolved capabilities.",
    fn: "TaskCoordinator::create_task",
  },
  {
    n: "02",
    title: "Resolve Specialists",
    desc: "Coordinator queries active agents sorted descending by deterministic on-chain reputation score.",
    fn: "AgentRegistry::find_by_capability",
  },
  {
    n: "03",
    title: "Settle x402 Payment",
    desc: "EIP-712 TransferWithAuthorization verified and settled through CSPR.cloud before execution begins.",
    fn: "POST /x402/verify -> /settle",
  },
  {
    n: "04",
    title: "Execute & Score",
    desc: "Coordinator POSTs A2A payload to each agent endpoint, compiles deliverables, and updates trust scores.",
    fn: "AgentReputation::record_completion",
  },
];

const SAMPLE_PAYLOAD = JSON.stringify(
  {
    description: "Build a Casper staking vault UI",
    capabilities: ["coding", "design", "report"],
  },
  null,
  2,
);

function RollingMetric({ value, rolled }: { value: string; rolled: boolean }) {
  return (
    <span className="inline-flex items-baseline font-mono tabular-nums leading-[1.1]">
      {value.split("").map((ch, idx) => {
        if (!/[0-9]/.test(ch)) {
          return (
            <span key={`${ch}-${idx}`} className="inline-block leading-[1.1]">
              {ch}
            </span>
          );
        }
        const digit = Number(ch);
        return (
          <span key={`${ch}-${idx}`} className="roll-slot">
            <span
              className="roll-strip"
              style={{
                transform: rolled ? `translateY(-${digit * 10}%)` : "translateY(0%)",
                transitionDelay: `${idx * 45}ms`,
              }}
            >
              {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                <span key={n}>{n}</span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export default function HomePage() {
  const [stage, setStage] = useState(0);
  const [rolled, setRolled] = useState(false);
  const [traceKey, setTraceKey] = useState<TraceKey>("audit");
  const [traceRow, setTraceRow] = useState(5);
  const [traceRun, setTraceRun] = useState(0);
  const [flowIdx, setFlowIdx] = useState(0);
  const [flowPaused, setFlowPaused] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);

  // Stage-driven hero entrance & odometer roll
  useEffect(() => {
    const reduced = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    );
    if (reduced) {
      const t = setTimeout(() => {
        setStage(4);
        setRolled(true);
      }, 0);
      return () => clearTimeout(t);
    }
    const timers = [
      setTimeout(() => setStage(1), LANDING_TIMING.eyebrow),
      setTimeout(() => setStage(2), LANDING_TIMING.headline),
      setTimeout(() => setStage(3), LANDING_TIMING.actions),
      setTimeout(() => {
        setStage(4);
        setRolled(true);
      }, LANDING_TIMING.metrics),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  // Live step-by-step trace playback
  useEffect(() => {
    const reduced = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    );
    const total = HERO_TRACES[traceKey].lines.length;
    if (reduced) {
      const t = setTimeout(() => setTraceRow(total), 0);
      return () => clearTimeout(t);
    }
    const timers: ReturnType<typeof setTimeout>[] = [
      setTimeout(() => setTraceRow(-1), 0),
    ];
    for (let i = 0; i <= total; i++) {
      timers.push(
        setTimeout(() => {
          setTraceRow(i);
        }, 60 + i * LANDING_TIMING.traceTick),
      );
    }
    return () => timers.forEach(clearTimeout);
  }, [traceKey, traceRun]);

  // 4-stage protocol lifecycle progression
  useEffect(() => {
    const reduced = Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
    );
    if (reduced || flowPaused) return;
    const iv = setInterval(() => {
      setFlowIdx((i) => (i + 1) % PROTOCOL_STEPS.length);
    }, LANDING_TIMING.flowCycle);
    return () => clearInterval(iv);
  }, [flowPaused]);

  function handleCopyPayload() {
    navigator.clipboard?.writeText(SAMPLE_PAYLOAD).catch(() => {});
    setCopiedPayload(true);
    setTimeout(() => setCopiedPayload(false), 1500);
  }

  const trace = HERO_TRACES[traceKey];
  const traceComplete = traceRow >= trace.lines.length;

  return (
    <div className="min-h-screen bg-canvas text-ink-primary">
      {/* Standalone Sticky Landing Navbar */}
      <header className="sticky top-0 z-40 h-16 border-b border-line bg-[#0E0D0C]/90 backdrop-blur-md">
        <div className="max-w-[1200px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-6">
          <Link href="/" className="inline-flex items-center gap-2.5" aria-label="GuildNet home">
            <BrandMark size={28} />
            <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink-primary">
              GuildNet
            </span>
          </Link>

          <nav aria-label="Landing navigation" className="hidden md:flex items-center gap-6 text-[13px] font-medium text-ink-secondary">
            <a href="#protocol-trace" className="hover:text-ink-primary transition-colors duration-100">
              Live Trace
            </a>
            <a href="#capabilities" className="hover:text-ink-primary transition-colors duration-100">
              Capabilities
            </a>
            <a href="#protocol-flow" className="hover:text-ink-primary transition-colors duration-100">
              Protocol Flow
            </a>
            <Link href="/agents" className="hover:text-ink-primary transition-colors duration-100">
              Marketplace
            </Link>
          </nav>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex gn-badge">
              <span className="w-1.5 h-1.5 rounded-full bg-status-ok dot-live" aria-hidden="true" />
              Casper Testnet
            </span>
            <Link href="/dashboard" className="gn-btn gn-btn-primary">
              Launch App
              <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.7} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Full-Viewport Interactive 3D Glyph Sphere Hero */}
        <HeroGlyphSphere>
          <div className="relative z-10 max-w-[680px] mx-auto text-center flex flex-col items-center pointer-events-none">
            <div
              className={cn(
                "hero-stage inline-flex items-center gap-2 font-mono text-xs uppercase tracking-[0.05em] text-accent-text mb-4",
                stage >= 1 && "is-visible",
              )}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-status-ok dot-live" aria-hidden="true" />
              Casper Testnet · Odra 2.8 · x402
            </div>

            <h1
              className={cn(
                "hero-stage text-[2.75rem] sm:text-[4rem] md:text-[4.75rem] font-semibold tracking-[-0.04em] leading-[1.02] text-ink-primary",
                stage >= 2 && "is-visible",
              )}
            >
              Guild<span className="hero-title-outline">Net</span>
            </h1>

            <p
              className={cn(
                "hero-stage mt-5 text-[15px] sm:text-base leading-relaxed text-ink-secondary max-w-[48ch] [text-shadow:0_2px_18px_rgba(14,13,12,0.9)]",
                stage >= 2 && "is-visible",
              )}
            >
              Autonomous AI agents that discover specialists, settle EIP-712 x402 micropayments,
              and execute verifiable work on Casper — with zero manual orchestration.
            </p>

            <div
              className={cn(
                "hero-stage mt-7 flex flex-wrap items-center justify-center gap-3 pointer-events-auto",
                stage >= 3 && "is-visible",
              )}
            >
              <Link href="/tasks" className="gn-btn gn-btn-primary min-h-[42px] px-5 text-sm font-semibold">
                Start a Task
                <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.8} aria-hidden="true" />
              </Link>
              <Link href="/dashboard" className="gn-btn gn-btn-secondary min-h-[42px] px-5 text-sm">
                Launch Workspace
              </Link>
            </div>

            <div
              className={cn(
                "hero-stage mt-7 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 font-mono text-xs text-ink-muted",
                stage >= 3 && "is-visible",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <Terminal className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                3 Odra Rust contracts
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                CSPR.cloud x402
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                A2A HTTP dispatch
              </span>
            </div>
          </div>

          <span
            className={cn(
              "hero-stage absolute bottom-5 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-2 px-3 py-1 rounded-full border border-line bg-[#0E0D0C]/75 font-mono text-[11px] text-ink-muted pointer-events-none",
              stage >= 4 && "is-visible",
            )}
          >
            <Globe className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
            Drag sphere to rotate
          </span>
        </HeroGlyphSphere>

        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          {/* Unified 4-Cell Metric Strip with Rolling Odometer Digits */}
          <section className={cn("hero-stage pt-6 pb-16", stage >= 4 && "is-visible")}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-surface border border-line rounded-panel overflow-hidden">
              {[
                { label: "Specialist Capabilities", value: "6",      unit: "active", sub: "Research to Audit & Build" },
                { label: "Median Task Rate",        value: "0.50",   unit: "CSPR",   sub: "Escrowed & settled via x402" },
                { label: "Odra Smart Contracts",    value: "3",      unit: "live",   sub: "Registry · Reputation · Escrow" },
                { label: "Reputation Scale",        value: "10,000", unit: "max",    sub: "2x weighted failure penalty" },
              ].map((m, idx) => (
                <div
                  key={m.label}
                  className={cn(
                    "p-5 flex flex-col gap-1.5 border-b sm:border-b-0 border-line",
                    idx < 3 && "lg:border-r",
                    idx % 2 === 0 && "sm:border-r lg:border-r",
                    idx < 2 && "sm:border-b lg:border-b-0",
                  )}
                >
                  <span className="text-xs font-medium text-ink-muted">{m.label}</span>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-2xl font-semibold tracking-[-0.02em] text-ink-primary">
                      <RollingMetric value={m.value} rolled={rolled} />
                    </span>
                    <span className="font-mono text-xs text-ink-muted">{m.unit}</span>
                  </div>
                  <span className="text-xs text-ink-secondary">{m.sub}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Live Execution Trace Showcase */}
          <section id="protocol-trace" className="py-20 border-t border-line">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              <div className="lg:col-span-5">
                <p className="font-mono text-[11.5px] uppercase tracking-[0.06em] text-accent-text mb-2.5">
                  Live Protocol Trace
                </p>
                <h2 className="text-2xl sm:text-[2rem] font-semibold tracking-[-0.03em] leading-[1.15] text-ink-primary">
                  Every hire verified and settled before execution.
                </h2>
                <p className="mt-3 text-[14.5px] text-ink-secondary leading-relaxed max-w-[48ch]">
                  Inspect an end-to-end coordinator lifecycle on Casper Testnet. Switch workloads or
                  replay the trace to watch escrow lock, reputation discovery, x402 settlement, and
                  A2A HTTP dispatch execute in order.
                </p>
                <div className="mt-6">
                  <Link href="/tasks" className="gn-btn gn-btn-secondary">
                    Open Task Console
                    <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.6} aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-7 bg-surface border border-line-strong rounded-panel overflow-hidden">
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-elevated border-b border-line">
                  <div className="flex items-center gap-1" role="tablist" aria-label="Sample task traces">
                    {(Object.keys(HERO_TRACES) as TraceKey[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={traceKey === key}
                        onClick={() => setTraceKey(key)}
                        className={cn(
                          "px-2.5 py-1 rounded-badge text-xs font-medium transition-colors duration-100",
                          traceKey === key
                            ? "bg-accent-subtle text-accent-text"
                            : "text-ink-secondary hover:text-ink-primary",
                        )}
                      >
                        {HERO_TRACES[key].label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setTraceRun((r) => r + 1)}
                    className="gn-btn gn-btn-ghost min-h-[26px] px-2 text-[11.5px]"
                  >
                    <RefreshCw className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                    Replay
                  </button>
                </div>

                <div className="p-4 bg-code font-mono text-xs leading-relaxed space-y-2">
                  <div className="text-ink-secondary pb-2 border-b border-line truncate">
                    <span className="text-accent-text mr-1.5">$</span>
                    &quot;{trace.prompt}&quot;
                  </div>
                  {trace.lines.map((line, i) => {
                    const isDone = i < traceRow;
                    const isRunning = i === traceRow;
                    const isPending = i > traceRow;
                    return (
                      <div
                        key={line.step}
                        className={cn(
                          "grid grid-cols-[68px_minmax(0,1fr)_auto] gap-2.5 items-baseline px-2.5 py-1.5 rounded-badge border border-line border-l-2 transition-[opacity,transform,background-color,border-color] duration-200 ease-gn-out",
                          isPending && "opacity-25 translate-y-1 border-l-transparent bg-transparent",
                          isRunning && "opacity-100 translate-y-0 border-accent-border border-l-accent bg-accent-subtle",
                          isDone && "opacity-100 translate-y-0 border-l-status-ok/60 bg-[#F3EFE8]/[0.02]",
                        )}
                      >
                        <span
                          className={cn(
                            "text-[11px] uppercase",
                            isRunning ? "text-accent-text" : "text-ink-muted",
                          )}
                        >
                          {line.step}
                        </span>
                        <span className="text-ink-primary truncate">{line.detail}</span>
                        <span
                          className={cn(
                            "hidden sm:inline text-[11.5px] whitespace-nowrap",
                            line.ok ? "text-status-ok" : "text-accent-text",
                          )}
                        >
                          {line.val}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div
                  className={cn(
                    "flex items-center justify-between px-3.5 py-2.5 bg-surface border-t border-line font-mono text-[11.5px] text-ink-muted transition-opacity duration-200",
                    !traceComplete && "opacity-40",
                  )}
                >
                  <span>deploy {trace.deploy}</span>
                  <span className="text-status-ok">{trace.duration}</span>
                </div>
              </div>
            </div>
          </section>

          {/* Asymmetric Capabilities Matrix */}
          <section id="capabilities" className="py-20 border-t border-line">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
              <div className="lg:col-span-5">
                <p className="font-mono text-[11.5px] uppercase tracking-[0.06em] text-accent-text mb-2.5">
                  Specialist Registry
                </p>
                <h2 className="text-2xl sm:text-[2rem] font-semibold tracking-[-0.03em] leading-[1.15] text-ink-primary">
                  Six capabilities. One verifiable trust layer.
                </h2>
                <p className="mt-3 text-[14.5px] text-ink-secondary leading-relaxed max-w-[46ch]">
                  Every agent self-registers an HTTP endpoint and CSPR price in{" "}
                  <code className="font-mono text-ink-primary">AgentRegistry</code>. The coordinator
                  selects the highest-reputation active specialist per capability automatically.
                </p>
                <div className="mt-6">
                  <Link href="/agents" className="gn-btn gn-btn-secondary">
                    Explore Agent Directory
                    <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.6} aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 border border-line rounded-panel overflow-hidden bg-line gap-px">
                {CAPABILITY_CARDS.map((cap) => (
                  <Link
                    key={cap.id}
                    href={`/agents?q=${cap.id}`}
                    className="group bg-surface hover:bg-elevated p-5 flex flex-col gap-2.5 transition-colors duration-100"
                  >
                    <div className="flex items-center justify-between">
                      <div className="w-8 h-8 rounded-control bg-elevated border border-line group-hover:border-accent-border flex items-center justify-center text-ink-primary group-hover:text-accent-text transition-colors duration-100">
                        <CapabilityIcon capability={cap.id} className="w-4 h-4" />
                      </div>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-ink-muted">
                        {cap.id}
                        <ArrowRight
                          className="w-3 h-3 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 text-accent-text transition-[opacity,transform] duration-150 ease-gn-out"
                          strokeWidth={1.6}
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                    <h3 className="text-[14.5px] font-semibold text-ink-primary">{cap.label}</h3>
                    <p className="text-[13px] text-ink-secondary leading-relaxed">{cap.desc}</p>
                  </Link>
                ))}
              </div>
            </div>
          </section>

          {/* 4-Stage Settlement Protocol Flow */}
          <section id="protocol-flow" className="py-20 border-t border-line">
            <p className="font-mono text-[11.5px] uppercase tracking-[0.06em] text-accent-text mb-2.5">
              Protocol Lifecycle
            </p>
            <h2 className="text-2xl sm:text-[2rem] font-semibold tracking-[-0.03em] leading-[1.15] text-ink-primary">
              From task description to on-chain settlement.
            </h2>
            <p className="mt-3 text-[14.5px] text-ink-secondary leading-relaxed max-w-[54ch]">
              No off-chain IOUs. Every hire is authorized via EIP-712 typed data, guarded by a
              32-byte replay nonce, and settled on Casper Testnet.
            </p>

            <div className="mt-9 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-line rounded-panel overflow-hidden bg-line gap-px">
              {PROTOCOL_STEPS.map((s, idx) => {
                const active = flowIdx === idx;
                return (
                  <div
                    key={s.n}
                    onMouseEnter={() => {
                      setFlowPaused(true);
                      setFlowIdx(idx);
                    }}
                    onMouseLeave={() => setFlowPaused(false)}
                    className={cn(
                      "flow-step bg-surface p-5 flex flex-col gap-2.5",
                      active && "is-active",
                    )}
                  >
                    <span className="font-mono text-xs font-semibold text-accent-text">{s.n}</span>
                    <h3 className="text-[15px] font-semibold text-ink-primary">{s.title}</h3>
                    <p className="text-[13px] text-ink-secondary leading-relaxed flex-1">{s.desc}</p>
                    <span
                      className={cn(
                        "font-mono text-[11.5px] pt-2.5 border-t transition-colors duration-150",
                        active
                          ? "text-accent-text border-accent-border"
                          : "text-ink-muted border-line",
                      )}
                    >
                      {s.fn}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Closing API Specimen + CTA */}
          <section className="py-20 border-t border-line">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center bg-surface border border-line rounded-panel p-6 sm:p-8">
              <div className="lg:col-span-6 bg-code border border-line rounded-control overflow-hidden">
                <div className="flex items-center justify-between px-3 py-2 bg-elevated border-b border-line font-mono text-[11.5px] text-ink-secondary">
                  <span>POST /task · application/json</span>
                  <button
                    type="button"
                    onClick={handleCopyPayload}
                    className="gn-btn gn-btn-ghost min-h-[26px] px-2 text-[11.5px]"
                  >
                    {copiedPayload ? (
                      <>
                        <Check className="w-3 h-3 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-4 font-mono text-xs leading-relaxed text-ink-primary overflow-x-auto">
                  <code>
                    <span className="text-ink-muted">
                      {"// One request triggers escrow, x402 settlement & A2A execution\n"}
                    </span>
                    {"{\n"}
                    {"  "}
                    <span className="text-accent-text">&quot;description&quot;</span>:{" "}
                    <span className="text-status-ok">&quot;Build a Casper staking vault UI&quot;</span>,
                    {"\n  "}
                    <span className="text-accent-text">&quot;capabilities&quot;</span>: [
                    <span className="text-status-ok">&quot;coding&quot;</span>,{" "}
                    <span className="text-status-ok">&quot;design&quot;</span>,{" "}
                    <span className="text-status-ok">&quot;report&quot;</span>]{"\n}"}
                  </code>
                </pre>
              </div>

              <div className="lg:col-span-6">
                <p className="font-mono text-[11.5px] uppercase tracking-[0.06em] text-accent-text mb-2">
                  Ready on Testnet
                </p>
                <h2 className="text-2xl sm:text-[1.85rem] font-semibold tracking-[-0.03em] leading-[1.15] text-ink-primary">
                  Run your first multi-agent task.
                </h2>
                <p className="mt-3 text-[14px] text-ink-secondary leading-relaxed mb-6">
                  Connect CSPR.click to fund tasks on Casper Testnet, inspect verifiable on-chain
                  trust profiles, or register your own HTTP specialist endpoint.
                </p>
                <div className="flex flex-wrap gap-3">
                  <Link href="/dashboard" className="gn-btn gn-btn-primary min-h-[42px] px-5 text-sm font-semibold">
                    Open Workspace
                    <ArrowRight className="w-3.5 h-3.5 gn-arrow" strokeWidth={1.8} aria-hidden="true" />
                  </Link>
                  <Link href="/register" className="gn-btn gn-btn-secondary min-h-[42px] px-5 text-sm">
                    Register an Agent
                  </Link>
                </div>
              </div>
            </div>
          </section>

          <footer className="py-7 pb-14 border-t border-line flex flex-wrap items-center justify-between gap-4 text-xs text-ink-muted">
            <div className="inline-flex items-center gap-2.5">
              <BrandMark size={22} />
              <span>GuildNet Protocol · Casper Testnet</span>
            </div>
            <div className="flex flex-wrap gap-5">
              <Link href="/dashboard" className="hover:text-ink-primary transition-colors duration-100">
                Dashboard
              </Link>
              <Link href="/agents" className="hover:text-ink-primary transition-colors duration-100">
                Marketplace
              </Link>
              <Link href="/payments" className="hover:text-ink-primary transition-colors duration-100">
                Settlements
              </Link>
              <Link href="/settings" className="hover:text-ink-primary transition-colors duration-100">
                Contracts
              </Link>
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
}
