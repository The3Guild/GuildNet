"use client";

import { useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle,
  Code2,
  Copy,
  Download,
  FileCode,
  FileSearch,
  Layers,
  Loader2,
  Monitor,
  Palette,
} from "lucide-react";
import { EmptyState } from "@/components/ui/state-views";
import { BACKEND_URL } from "@/lib/constants";
import { cn } from "@/lib/utils";

interface GeneratedFile {
  path:    string;
  size:    number;
  content: string;
}

interface BuildResult {
  success:  boolean;
  plan:     { stack: string; description: string; devCmd: string };
  files:    GeneratedFile[];
  buildLog: string;
  html?:    string;
}

const PRESETS = [
  "Casper staking vault dApp with APY metrics and delegation form",
  "On-chain DAO governance portal with proposal quorum table",
  "Token vesting schedule tracker with cliff timeline",
  "RWA treasury audit log viewer with CSV export",
];

const STAGES = [
  { icon: Layers,      label: "Architect" },
  { icon: FileCode,    label: "Write files" },
  { icon: Palette,     label: "Design UI" },
  { icon: FileSearch,  label: "Review" },
  { icon: CheckCircle, label: "Finalize" },
];

export default function BuilderPage() {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const [error, setError] = useState("");
  const [stageIdx, setStageIdx] = useState(0);
  const [activeTab, setActiveTab] = useState<"preview" | "code">("preview");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  async function handleBuild() {
    if (!prompt.trim() || loading) return;

    setLoading(true);
    setResult(null);
    setError("");
    setStageIdx(0);
    setSelectedPath(null);
    let si = 0;
    const ticker = setInterval(() => {
      si = Math.min(si + 1, STAGES.length - 1);
      setStageIdx(si);
    }, 20_000);

    try {
      const res = await fetch(`${BACKEND_URL}/build`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
        signal: AbortSignal.timeout(300_000),
      });
      setStageIdx(STAGES.length - 1);

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error ?? res.statusText);
      }
      const data: BuildResult = await res.json();
      setResult(data);
      if (data.files?.[0]) setSelectedPath(data.files[0].path);
      const htmlStr = data.html?.trim() ?? "";
      setActiveTab(
        htmlStr.startsWith("<!DOCTYPE") || htmlStr.startsWith("<html") ? "preview" : "code",
      );
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      clearInterval(ticker);
      setLoading(false);
    }
  }

  function downloadProjectBundle() {
    if (!result) return;
    const bundle = JSON.stringify({ plan: result.plan, files: result.files }, null, 2);
    const blob = new Blob([bundle], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "guildnet-project.json";
    a.click();
  }

  function copyFileContent(file: GeneratedFile) {
    navigator.clipboard?.writeText(file.content).catch(() => {});
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(null), 1500);
  }

  const html = result?.html?.trim();
  const isHtmlOutput = Boolean(html && (html.startsWith("<!DOCTYPE") || html.startsWith("<html")));
  const activeFile =
    result?.files.find((f) => f.path === selectedPath) ?? result?.files[0] ?? null;

  return (
    <div className="space-y-6 max-w-5xl mx-auto w-full">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            AI Builder
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            One specification → multi-agent architecture, source files, and isolated live preview.
          </p>
        </div>
        {result && (
          <button type="button" onClick={downloadProjectBundle} className="gn-btn gn-btn-secondary">
            <Download className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            Download Bundle
          </button>
        )}
      </div>

      {/* Composer */}
      <section className="gn-panel p-4 sm:p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="builder-prompt" className="block text-xs font-medium text-ink-secondary">
            Project Specification
          </label>
          <textarea
            id="builder-prompt"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleBuild();
            }}
            placeholder="Describe the application, layout, and interactions you want generated... (⌘+Enter to build)"
            rows={3}
            disabled={loading}
            className="gn-input resize-y min-h-[92px] leading-relaxed"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => setPrompt(ex)}
                disabled={loading}
                className="px-2.5 py-1.5 rounded-control bg-elevated border border-line hover:border-line-strong text-xs text-ink-secondary hover:text-ink-primary transition-colors duration-100"
              >
                {ex.slice(0, 38)}...
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleBuild}
            disabled={!prompt.trim() || loading}
            aria-busy={loading || undefined}
            className="gn-btn gn-btn-primary"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                Building...
              </>
            ) : (
              <>
                <Code2 className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
                Generate Project
              </>
            )}
          </button>
        </div>
      </section>

      {/* Live 5-Stage Progress */}
      {loading && (
        <section className="gn-panel p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-primary inline-flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 text-accent-text animate-spin" aria-hidden="true" />
              {STAGES[stageIdx].label}...
            </span>
            <span className="font-mono text-ink-muted tabular-nums">
              Stage {stageIdx + 1} / {STAGES.length}
            </span>
          </div>

          <div className="flex gap-1">
            {STAGES.map((_, i) => (
              <div key={i} className="flex-1 h-[3px] rounded-full bg-line overflow-hidden">
                <div
                  className={cn(
                    "h-full rounded-full transition-[width,background-color] duration-300 ease-gn-out",
                    i < stageIdx
                      ? "w-full bg-status-ok"
                      : i === stageIdx
                        ? "w-full bg-accent"
                        : "w-0",
                  )}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {STAGES.map(({ icon: StageIcon, label }, i) => (
              <span
                key={label}
                className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-badge border text-xs font-medium",
                  i < stageIdx
                    ? "bg-[var(--status-ok-bg)] border-[var(--status-ok-bdr)] text-status-ok"
                    : i === stageIdx
                      ? "bg-accent-subtle border-accent-border text-accent-text"
                      : "bg-elevated border-line text-ink-muted",
                )}
              >
                <StageIcon className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                {label}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Error */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)] text-sm text-status-err"
        >
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <p>{error}</p>
        </div>
      )}

      {/* Build Result */}
      {result && (
        <div className="space-y-4">
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-control border",
              result.success
                ? "bg-[var(--status-ok-bg)] border-[var(--status-ok-bdr)]"
                : "bg-[var(--status-warn-bg)] border-[var(--status-warn-bdr)]",
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle
                className={cn("w-4 h-4 flex-shrink-0", result.success ? "text-status-ok" : "text-status-warn")}
                strokeWidth={1.7}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <span className={cn("text-[13px] font-semibold", result.success ? "text-status-ok" : "text-status-warn")}>
                  {result.success ? "Project generated" : "Generated with validation warnings"}
                </span>
                <span className="font-mono text-xs text-ink-secondary ml-2">
                  {result.plan?.stack} · {result.files.length} files
                </span>
              </div>
            </div>

            {isHtmlOutput && result.files.length > 0 && (
              <div
                role="tablist"
                aria-label="Builder output view"
                className="inline-flex items-center p-0.5 rounded-control bg-canvas border border-line gap-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "preview"}
                  onClick={() => setActiveTab("preview")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors duration-100",
                    activeTab === "preview"
                      ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                      : "text-ink-secondary hover:text-ink-primary",
                  )}
                >
                  <Monitor className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                  Live Preview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "code"}
                  onClick={() => setActiveTab("code")}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors duration-100",
                    activeTab === "code"
                      ? "bg-elevated text-ink-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                      : "text-ink-secondary hover:text-ink-primary",
                  )}
                >
                  <FileCode className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                  Source Files
                </button>
              </div>
            )}
          </div>

          {isHtmlOutput && html && activeTab === "preview" && (
            <section className="gn-panel overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-line bg-elevated">
                <span className="text-xs font-semibold text-ink-primary inline-flex items-center gap-2">
                  <Monitor className="w-3.5 h-3.5 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
                  Isolated Live Preview
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const b = new Blob([html], { type: "text/html" });
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(b);
                    a.download = "preview.html";
                    a.click();
                  }}
                  className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs"
                >
                  <Download className="w-3 h-3" strokeWidth={1.6} aria-hidden="true" />
                  Download HTML
                </button>
              </div>
              <iframe
                srcDoc={html}
                className="w-full border-0 h-[50vh] sm:h-[540px] block bg-code"
                sandbox="allow-scripts allow-forms allow-popups"
                title="Live App"
              />
            </section>
          )}

          {result.files.length > 0 && (!isHtmlOutput || activeTab === "code") && (
            <div className="gn-panel overflow-hidden grid grid-cols-1 md:grid-cols-4">
              <div className="border-b md:border-b-0 md:border-r border-line p-2 space-y-0.5 max-h-72 md:max-h-[480px] overflow-y-auto bg-surface">
                <p className="px-2 py-1.5 text-[11px] font-medium text-ink-muted uppercase tracking-[0.05em]">
                  Files ({result.files.length})
                </p>
                {result.files.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelectedPath(f.path)}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-badge text-left font-mono text-xs transition-colors duration-100",
                      activeFile?.path === f.path
                        ? "bg-accent-subtle text-accent-text"
                        : "text-ink-secondary hover:bg-hover hover:text-ink-primary",
                    )}
                  >
                    <span className="truncate">{f.path}</span>
                    <span className="text-[10.5px] text-ink-muted flex-shrink-0 tabular-nums">
                      {(f.size / 1024).toFixed(1)}k
                    </span>
                  </button>
                ))}
              </div>

              <div className="md:col-span-3 flex flex-col min-w-0">
                {activeFile && (
                  <>
                    <div className="flex items-center justify-between px-4 py-2 border-b border-line bg-elevated">
                      <code className="text-xs text-ink-secondary truncate">{activeFile.path}</code>
                      <button
                        type="button"
                        onClick={() => copyFileContent(activeFile)}
                        className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs"
                      >
                        {copiedPath === activeFile.path ? (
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
                    <pre className="p-4 text-xs font-mono text-ink-primary bg-code overflow-auto max-h-[440px] whitespace-pre leading-relaxed">
                      {activeFile.content}
                    </pre>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && !result && !error && (
        <EmptyState
          icon={<Code2 className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
          title="No build output yet"
          description="Describe your project above or pick a starter specification to orchestrate Architect, Coding, Design, and Review agents."
        />
      )}
    </div>
  );
}
