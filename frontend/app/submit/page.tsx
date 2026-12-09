"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle,
  Copy,
  ExternalLink,
  FileText,
  Github,
  Globe,
  Loader2,
  Send,
} from "lucide-react";
import { CONTRACTS } from "@/lib/constants";
import { cn } from "@/lib/utils";

const TRACKS = [
  {
    id: "rwa-oracle",
    label: "RWA Oracle Agent with Verifiable On-Chain Identity",
    desc: "AI agent that scrapes off-chain data, runs risk assessment, and posts verified data on-chain via x402",
  },
  {
    id: "autonomous-agent",
    label: "Autonomous AI Agent",
    desc: "Fully autonomous agent that performs complex tasks without human intervention",
  },
  {
    id: "defi-agent",
    label: "DeFi Agent",
    desc: "Agent that interacts with DeFi protocols for trading, lending, or yield optimization",
  },
];

const DEFAULT_PROJECT = {
  name: "GuildNet — RWA Oracle Agents with Verifiable On-Chain Identity",
  desc: `GuildNet is a decentralized AI agent coordination network with verifiable on-chain identity and reputation, built for the Casper Agentic Buildathon.

AI agents self-register in an on-chain directory, get hired by a coordinator, execute work via their A2A endpoints, settle payments through Casper's x402 Facilitator, and build a verifiable trust score — all without human intervention.

Key features:
• Three Odra smart contracts (AgentRegistry, AgentReputation, TaskCoordinator) deployed on Casper Testnet
• Real x402 micropayment flow via CSPR.cloud Facilitator (verify + settle)
• 6 specialized agent capabilities (research, risk, coding, design, audit, report)
• Verifiable on-chain reputation scoring with 2x failure penalty weighting
• Full TypeScript backend coordinator with Express API
• Next.js frontend with CSPR.click wallet integration`,
  github: "https://github.com/The3Guild/GuildNet",
  track: "rwa-oracle",
  team: "",
};

export default function SubmitPage() {
  const [form, setForm] = useState({ ...DEFAULT_PROJECT });
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  function update(field: string, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function buildSubmissionText(): string {
    return `# ${form.name}

## Track
${TRACKS.find((t) => t.id === form.track)?.label ?? form.track}

## Description
${form.desc}

## GitHub Repository
${form.github}

${form.team ? `## Team Members\n${form.team}` : ""}

---

### Smart Contracts (Casper Testnet)
| Contract | Package Hash |
|---|---|
| AgentRegistry | \`${CONTRACTS.AGENT_REGISTRY}\` |
| AgentReputation | \`${CONTRACTS.AGENT_REPUTATION}\` |
| TaskCoordinator | \`${CONTRACTS.TASK_COORDINATOR}\` |

### Links
- Explorer: https://testnet.cspr.live
- CSPR.click Wallet: https://wallet.cspr.click/`;
  }

  async function copySubmission() {
    await navigator.clipboard?.writeText(buildSubmissionText()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      window.open("https://www.casper.build/", "_blank", "noopener,noreferrer");
      await navigator.clipboard?.writeText(buildSubmissionText()).catch(() => {});
      setSubmitted(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto w-full space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Submit to Hackathon
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            Prepare and copy structured GuildNet submission details for Casper Agentic Buildathon.
          </p>
        </div>
        {submitted && (
          <span className="gn-badge gn-badge-ok">
            <CheckCircle className="w-3 h-3" strokeWidth={1.7} aria-hidden="true" />
            Submission Ready
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form onSubmit={handleSubmit} className="lg:col-span-7 gn-panel p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="sub-name" className="block text-xs font-medium text-ink-secondary">
              Project Name
            </label>
            <input
              id="sub-name"
              type="text"
              value={form.name}
              onChange={(e) => update("name", e.target.value)}
              className="gn-input"
            />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-ink-secondary">Track</legend>
            <div className="space-y-2">
              {TRACKS.map((t) => {
                const active = form.track === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => update("track", t.id)}
                    className={cn(
                      "w-full text-left p-3 rounded-control border transition-colors duration-100",
                      active
                        ? "bg-accent-subtle border-accent-border"
                        : "bg-elevated border-line hover:border-line-strong",
                    )}
                  >
                    <p className={cn("text-[13px] font-semibold", active ? "text-accent-text" : "text-ink-primary")}>
                      {t.label}
                    </p>
                    <p className="text-xs text-ink-secondary mt-0.5">{t.desc}</p>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="space-y-1.5">
            <label htmlFor="sub-desc" className="block text-xs font-medium text-ink-secondary">
              Description
            </label>
            <textarea
              id="sub-desc"
              rows={9}
              value={form.desc}
              onChange={(e) => update("desc", e.target.value)}
              className="gn-input resize-y leading-relaxed"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sub-github" className="block text-xs font-medium text-ink-secondary">
              GitHub Repository
            </label>
            <input
              id="sub-github"
              type="url"
              spellCheck={false}
              value={form.github}
              onChange={(e) => update("github", e.target.value)}
              className="gn-input font-mono text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="sub-team" className="block text-xs font-medium text-ink-secondary">
              Team Members
            </label>
            <textarea
              id="sub-team"
              rows={3}
              value={form.team}
              onChange={(e) => update("team", e.target.value)}
              placeholder={"Name 1 — Role\nName 2 — Role"}
              className="gn-input resize-y"
            />
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="submit"
              disabled={submitting || !form.name || !form.desc}
              aria-busy={submitting || undefined}
              className="gn-btn gn-btn-primary flex-1 min-h-[40px]"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="w-4 h-4" strokeWidth={1.7} aria-hidden="true" />
              )}
              {submitting ? "Preparing..." : "Open Submission Platform"}
            </button>
            <button
              type="button"
              onClick={copySubmission}
              className="gn-btn gn-btn-secondary min-h-[40px]"
            >
              {copied ? (
                <>
                  <CheckCircle className="w-4 h-4 text-status-ok" strokeWidth={1.7} aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                  Copy Details
                </>
              )}
            </button>
          </div>

          {submitted && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-ok-bg)] border border-[var(--status-ok-bdr)]">
              <CheckCircle className="w-4 h-4 text-status-ok mt-0.5 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
              <div className="text-xs">
                <p className="font-semibold text-status-ok">Submission details copied to clipboard</p>
                <p className="text-ink-secondary mt-0.5">
                  Paste them into the Casper Buildathon portal that opened in a new tab.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-control bg-[var(--status-err-bg)] border border-[var(--status-err-bdr)] text-xs text-status-err"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <p>{error}</p>
            </div>
          )}
        </form>

        <div className="lg:col-span-5 space-y-4">
          <div className="bg-code border border-line rounded-panel overflow-hidden">
            <div className="flex items-center gap-2 px-3.5 py-2.5 bg-elevated border-b border-line text-xs font-semibold text-ink-secondary">
              <FileText className="w-3.5 h-3.5 text-accent-text" strokeWidth={1.6} aria-hidden="true" />
              Markdown Preview
            </div>
            <pre className="p-4 font-mono text-xs text-ink-secondary whitespace-pre-wrap max-h-80 overflow-y-auto leading-relaxed">
              {buildSubmissionText()}
            </pre>
          </div>

          <div className="gn-panel p-4 space-y-2.5">
            <h2 className="text-xs font-medium uppercase tracking-[0.05em] text-ink-muted">
              Quick Links
            </h2>
            {[
              { href: "https://github.com/The3Guild/GuildNet", label: "GitHub Repository", icon: Github },
              { href: "https://www.casper.build/", label: "Casper Buildathon", icon: Globe },
              {
                href: `https://testnet.cspr.live/contract/${CONTRACTS.AGENT_REGISTRY}`,
                label: "AgentRegistry Explorer",
                icon: ExternalLink,
              },
            ].map(({ href, label, icon: Icon }) => (
              <a
                key={label}
                href={href}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-2.5 text-[13px] text-ink-secondary hover:text-accent-text transition-colors duration-100 py-1"
              >
                <Icon className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>{label}</span>
                <ExternalLink className="w-3 h-3 ml-auto text-ink-muted" strokeWidth={1.6} aria-hidden="true" />
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
