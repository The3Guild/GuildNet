"use client";

import Link from "next/link";
import { Shield, Star, Zap } from "lucide-react";
import { CapabilityIcon } from "@/components/ui/capability-icon";
import { cn } from "@/lib/utils";

export interface Agent {
  name:             string;
  type:             string;
  description:      string;
  price:            number;
  rating:           number | null;
  ratingCount?:     number;
  tasks:            number;
  tasksFailed?:     number;
  reputationScore?: number | null;
  status:           "online" | "busy" | "offline";
  skills:           string[];
  accountHash?:     string;
  source?:          "on-chain" | "local";
  demo?:            boolean;
}

function getRepLevel(score: number) {
  if (score >= 8000) return { label: "Elite",   cls: "rep-excellent", color: "text-status-ok" };
  if (score >= 6500) return { label: "Trusted", cls: "rep-good",      color: "text-[#84CC16]" };
  if (score >= 5000) return { label: "Neutral", cls: "rep-neutral",   color: "text-accent-text" };
  if (score >= 3000) return { label: "Risky",   cls: "rep-poor",      color: "text-[#FB923C]" };
  return { label: "Poor", cls: "rep-bad", color: "text-status-err" };
}

export function AgentCard({
  name,
  type,
  description,
  price,
  rating,
  ratingCount,
  tasks,
  reputationScore,
  status,
  skills,
  accountHash,
  source,
  demo,
}: Agent) {
  const isOnline = status === "online";
  const repScore = reputationScore ?? null;
  const rep = repScore != null ? getRepLevel(repScore) : null;
  const repPercent = repScore != null ? Math.round((repScore / 10000) * 100) : 0;

  return (
    <article className="bg-surface hover:bg-elevated border border-line hover:border-line-strong rounded-panel p-4 flex flex-col gap-3.5 transition-colors duration-100">
      {/* Top row: capability glyph + name + rating */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-control bg-elevated border border-line-strong flex items-center justify-center text-accent-text flex-shrink-0">
            <CapabilityIcon capability={type} className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-ink-primary truncate">
              {accountHash ? (
                <Link
                  href={`/agents/${accountHash}`}
                  className="hover:text-accent-text transition-colors duration-100"
                >
                  {name}
                </Link>
              ) : (
                name
              )}
            </h3>
            <div className="flex items-center gap-1.5 mt-0.5 text-[11.5px] text-ink-muted flex-wrap">
              <span
                className={cn(
                  "w-1.5 h-1.5 rounded-full flex-shrink-0",
                  isOnline ? "bg-status-ok" : "bg-ink-muted",
                )}
                aria-hidden="true"
              />
              <span className="capitalize">{status}</span>
              {source && (
                <>
                  <span>·</span>
                  <span className="font-mono">{source}</span>
                </>
              )}
              {demo && <span className="gn-badge gn-badge-warn ml-0.5">demo</span>}
            </div>
          </div>
        </div>

        {rating != null && (
          <div
            className="gn-badge flex-shrink-0"
            title={ratingCount ? `${ratingCount} wallet-signed ratings` : "User rating"}
          >
            <Star className="w-3 h-3 text-accent-text fill-accent-text" strokeWidth={1.6} aria-hidden="true" />
            <span className="font-mono tabular-nums text-ink-primary">{rating.toFixed(1)}</span>
            {ratingCount != null && ratingCount > 0 && (
              <span className="text-ink-muted font-mono">({ratingCount})</span>
            )}
          </div>
        )}
      </div>

      {/* Description */}
      <p className="text-[12.5px] text-ink-secondary leading-relaxed line-clamp-2 flex-1">
        {description}
      </p>

      {/* Reputation Bar */}
      <div>
        <div className="flex items-baseline justify-between mb-1.5 text-xs">
          <span className={cn("inline-flex items-center gap-1.5 font-medium", rep ? rep.color : "text-ink-muted")}>
            <Shield className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
            {rep ? rep.label : "Unrated"}
          </span>
          <span className="font-mono tabular-nums text-[11.5px] text-ink-muted">
            {repScore != null ? `${repScore.toLocaleString()} / 10,000` : "—"}
          </span>
        </div>
        <div className="rep-bar-track">
          <div
            className={cn("rep-bar-fill", rep ? rep.cls : "")}
            style={{ width: repScore != null ? `${repPercent}%` : "0%" }}
          />
        </div>
      </div>

      {/* Skills */}
      <div className="flex flex-wrap gap-1.5">
        {skills.slice(0, 3).map((s) => (
          <span key={s} className="gn-badge">
            {s}
          </span>
        ))}
      </div>

      {/* Footer */}
      <div className="flex items-baseline justify-between pt-3 border-t border-line">
        <div className="font-mono tabular-nums">
          <span className="text-sm font-semibold text-ink-primary">{price}</span>
          <span className="text-[11.5px] text-ink-muted ml-1">CSPR/task</span>
        </div>
        <div className="inline-flex items-center gap-1 text-xs text-ink-muted font-mono tabular-nums">
          <Zap className="w-3.5 h-3.5 text-accent-text/75" strokeWidth={1.6} aria-hidden="true" />
          <span>{tasks} tasks</span>
        </div>
      </div>
    </article>
  );
}
