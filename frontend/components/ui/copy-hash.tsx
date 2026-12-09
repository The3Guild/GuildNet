"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn, shortenAddress } from "@/lib/utils";

interface CopyHashProps {
  value: string;
  display?: string;
  className?: string;
}

export function CopyHash({ value, display, className }: CopyHashProps) {
  const [copied, setCopied] = useState(false);

  function handleCopy() {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={value}
      aria-label={`Copy ${value}`}
      className={cn(
        "inline-flex items-center gap-1.5 px-2 py-0.5 rounded-badge border font-mono text-xs transition-colors duration-100",
        copied
          ? "border-[var(--status-ok-bdr)] bg-[var(--status-ok-bg)] text-status-ok"
          : "border-line bg-elevated text-ink-secondary hover:border-line-strong hover:text-ink-primary",
        className,
      )}
    >
      <span className="truncate">{copied ? "Copied" : display ?? shortenAddress(value)}</span>
      {copied ? (
        <Check className="w-3 h-3 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
      ) : (
        <Copy className="w-3 h-3 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
      )}
    </button>
  );
}
