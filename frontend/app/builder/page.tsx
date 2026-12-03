"use client";

import { useState } from "react";
import { Wand2, Loader2, CheckCircle, AlertCircle, FileCode, Monitor, Copy, Check, Download } from "lucide-react";
import { BACKEND_URL } from "@/lib/constants";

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

const EXAMPLES = [
  "NFT marketplace with mint button",
  "DeFi staking dApp with APY dashboard",
  "Todo app with glassmorphism UI",
  "SaaS landing page with pricing table",
  "E-commerce store with shopping cart",
  "Portfolio website with dark theme",
];

const STAGES = [
  { icon: "🏗️", label: "Architecting" },
  { icon: "💻", label: "Writing files" },
  { icon: "🎨", label: "Designing UI" },
  { icon: "✅", label: "Reviewing & validating" },
  { icon: "🚀", label: "Finalizing" },
];

export default function BuilderPage() {
  const [prompt,       setPrompt]       = useState("");
  const [loading,      setLoading]      = useState(false);
  const [result,       setResult]       = useState<BuildResult | null>(null);
  const [error,        setError]        = useState("");
  const [stageIdx,     setStageIdx]     = useState(0);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [copiedPath,   setCopiedPath]   = useState<string | null>(null);

  async function handleBuild() {
    if (!prompt.trim() || loading) return;

    setLoading(true); setResult(null); setError(""); setStageIdx(0); setSelectedPath(null);
    let si = 0;
    const ticker = setInterval(() => { si = Math.min(si + 1, STAGES.length - 1); setStageIdx(si); }, 20_000);

    try {
      const res = await fetch(`${BACKEND_URL}/build`, {
        method: "POST", headers: { "Content-Type": "application/json" },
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
    navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    setTimeout(() => setCopiedPath(null), 1500);
  }

  const html = result?.html?.trim();
  const isHtmlOutput = Boolean(html && (html.startsWith("<!DOCTYPE") || html.startsWith("<html")));
  const activeFile = result?.files.find(f => f.path === selectedPath) ?? result?.files[0] ?? null;

  return (
    <div className="space-y-5 max-w-5xl mx-auto w-full">
      <div className="page-header">
        <h1>AI <span className="gradient-text">Builder</span></h1>
        <p>One sentence → full project source code and isolated live preview.</p>
      </div>

      <div className="glass-card p-4 sm:p-5 space-y-4">
        <div className="relative">
          <textarea value={prompt} onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) handleBuild(); }}
            placeholder="Describe what you want to build..."
            rows={3} className="input-base p-4 pr-12 resize-none text-sm" disabled={loading} />
          <button onClick={handleBuild} disabled={!prompt.trim() || loading}
            className="btn-primary absolute bottom-3 right-3 p-2.5 rounded-lg">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
          </button>
        </div>
        <div>
          <p className="text-[11px] text-slate-600 mb-2 uppercase tracking-wide">Try an example</p>
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map(ex => (
              <button key={ex} onClick={() => setPrompt(ex)} disabled={loading}
                className="btn-ghost px-3 py-1.5 text-xs rounded-lg">{ex}</button>
            ))}
          </div>
        </div>
      </div>

      {loading && (
        <div className="glass-card p-5">
          <div className="flex items-center gap-2 mb-3">
            <Loader2 className="w-4 h-4 text-cyan-400 animate-spin flex-shrink-0" />
            <p className="text-white text-sm font-medium">{STAGES[stageIdx].icon} {STAGES[stageIdx].label}...</p>
          </div>
          <div className="flex gap-1 mb-3">
            {STAGES.map((_, i) => (
              <div key={i} className={`h-1 flex-1 rounded-full transition-all duration-700 ${
                i < stageIdx ? "bg-cyan-500" : i === stageIdx ? "bg-cyan-500/50 animate-pulse" : "bg-white/10"
              }`} />
            ))}
          </div>
          <div className="space-y-0.5">
            {STAGES.map((s, i) => (
              <div key={i} className={`flex items-center gap-2 text-xs transition-colors ${
                i < stageIdx ? "text-green-400" : i === stageIdx ? "text-white" : "text-slate-600"
              }`}>
                <span className="w-3 text-center">{i < stageIdx ? "✓" : i === stageIdx ? "→" : "·"}</span>
                <span>{s.icon} {s.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-3 p-3 bg-red-500/8 border border-red-500/20 rounded-xl">
          <AlertCircle className="w-4 h-4 text-red-400 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-red-400">{error}</p>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className={`flex flex-wrap items-center gap-3 p-3 rounded-xl border ${result.success ? "bg-green-500/8 border-green-500/20" : "bg-amber-500/8 border-amber-500/20"}`}>
            <CheckCircle className={`w-4 h-4 flex-shrink-0 ${result.success ? "text-green-400" : "text-amber-400"}`} />
            <div className="flex-1 min-w-0">
              <p className={`font-medium text-sm ${result.success ? "text-green-400" : "text-amber-400"}`}>
                {result.success ? "Project generated" : "Generated with validation warnings"}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">{result.plan?.stack} · {result.files.length} files</p>
            </div>
            <button onClick={downloadProjectBundle}
              className="btn-ghost flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg flex-shrink-0">
              <Download className="w-3 h-3" /> Download Bundle
            </button>
          </div>

          {isHtmlOutput && html && (
            <div className="glass-card overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/[0.06]">
                <div className="flex items-center gap-2">
                  <Monitor className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="text-xs font-medium text-white">Isolated Live Preview</span>
                </div>
                <div className="flex items-center gap-3">
                  <button onClick={() => { const b = new Blob([html], { type: "text/html" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "preview.html"; a.click(); }}
                    className="text-[11px] text-slate-400 hover:text-white">Download HTML</button>
                </div>
              </div>
              <iframe srcDoc={html} className="w-full border-0 h-[50vh] sm:h-[560px]"
                sandbox="allow-scripts allow-forms allow-popups" title="Live App" />
            </div>
          )}

          {/* Interactive Code Viewer */}
          {result.files.length > 0 && (
            <div className="glass-card overflow-hidden grid grid-cols-1 md:grid-cols-4">
              <div className="border-b md:border-b-0 md:border-r border-white/[0.06] p-2 space-y-1 max-h-72 md:max-h-[460px] overflow-y-auto">
                <p className="px-2 py-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                  Files ({result.files.length})
                </p>
                {result.files.map(f => (
                  <button
                    key={f.path}
                    onClick={() => setSelectedPath(f.path)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors ${
                      activeFile?.path === f.path
                        ? "bg-cyan-500/15 text-cyan-300"
                        : "text-slate-400 hover:bg-white/[0.04] hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <FileCode className="w-3 h-3 flex-shrink-0" />
                      <code className="truncate">{f.path}</code>
                    </span>
                    <span className="text-[10px] text-slate-600 flex-shrink-0">{(f.size / 1024).toFixed(1)}kb</span>
                  </button>
                ))}
              </div>
              <div className="md:col-span-3 flex flex-col">
                {activeFile && (
                  <>
                    <div className="flex items-center justify-between px-4 py-2 border-b border-white/[0.06] bg-black/20">
                      <code className="text-xs text-slate-300 truncate">{activeFile.path}</code>
                      <button
                        onClick={() => copyFileContent(activeFile)}
                        className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-white transition-colors"
                      >
                        {copiedPath === activeFile.path
                          ? <><Check className="w-3 h-3 text-emerald-400" /> Copied</>
                          : <><Copy className="w-3 h-3" /> Copy</>}
                      </button>
                    </div>
                    <pre className="p-4 text-xs font-mono text-emerald-300/85 bg-black/30 overflow-auto max-h-[420px] whitespace-pre">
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
        <div className="glass-card p-6 sm:p-10 text-center">
          <Wand2 className="w-8 h-8 text-cyan-400/30 mx-auto mb-3" />
          <p className="text-slate-500 text-sm">Describe your project above and hit build.</p>
        </div>
      )}
    </div>
  );
}
