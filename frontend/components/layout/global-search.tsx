"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bot,
  ClipboardList,
  Code2,
  Globe,
  LayoutDashboard,
  PlusCircle,
  Search,
  Settings,
  Wallet,
} from "lucide-react";
import { useChainAgents } from "@/hooks/use-chain-agents";
import { useTaskHistory } from "@/hooks/use-task-history";
import { CapabilityIcon } from "@/components/ui/capability-icon";
import { cn } from "@/lib/utils";

const QUICK_ROUTES = [
  { label: "Dashboard",            path: "/dashboard", meta: "Overview",       icon: LayoutDashboard },
  { label: "Tasks Console",        path: "/tasks",     meta: "Create & run",   icon: ClipboardList },
  { label: "Agent Marketplace",    path: "/agents",    meta: "Directory",      icon: Bot },
  { label: "AI Builder",           path: "/builder",   meta: "Code & preview", icon: Code2 },
  { label: "Register Agent",       path: "/register",  meta: "On-chain",       icon: PlusCircle },
  { label: "Payments Ledger",      path: "/payments",  meta: "x402 & escrow",  icon: Wallet },
  { label: "Settings & Contracts", path: "/settings",  meta: "Casper Testnet", icon: Settings },
  { label: "Landing Page",         path: "/",          meta: "Public overview", icon: Globe },
];

interface SearchItem {
  id: string;
  group: "Agents" | "Tasks" | "Navigation";
  label: string;
  meta: string;
  href: string;
  cap?: string;
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

export function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [focusIdx, setFocusIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const { agents } = useChainAgents();
  const { history } = useTaskHistory();

  function openModal() {
    setQuery("");
    setFocusIdx(0);
    setOpen(true);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) {
            setQuery("");
            setFocusIdx(0);
          }
          return !prev;
        });
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 10);
    return () => clearTimeout(t);
  }, [open]);

  const items = useMemo<SearchItem[]>(() => {
    const q = query.toLowerCase().trim();
    const list: SearchItem[] = [];

    const matchedAgents = agents
      .filter(
        (a) =>
          !q ||
          a.name.toLowerCase().includes(q) ||
          a.type.toLowerCase().includes(q) ||
          a.skills.some((s) => s.toLowerCase().includes(q)),
      )
      .slice(0, 4);

    for (const a of matchedAgents) {
      list.push({
        id: `agent-${a.accountHash || a.name}`,
        group: "Agents",
        label: a.name,
        meta: `${a.price} CSPR${a.reputationScore != null ? ` · ${a.reputationScore}` : ""}`,
        href: a.accountHash ? `/agents/${a.accountHash}` : `/agents?q=${encodeURIComponent(q)}`,
        cap: a.type,
      });
    }

    if (q) {
      const matchedTasks = history
        .filter((t) => t.description.toLowerCase().includes(q))
        .slice(0, 3);
      for (const t of matchedTasks) {
        list.push({
          id: `task-${t.taskId}-${t.createdAt}`,
          group: "Tasks",
          label: t.description,
          meta: `#${t.taskId}`,
          href: "/tasks",
          icon: ClipboardList,
        });
      }
    }

    const matchedRoutes = QUICK_ROUTES.filter(
      (r) => !q || r.label.toLowerCase().includes(q) || r.meta.toLowerCase().includes(q),
    );
    for (const r of matchedRoutes) {
      list.push({
        id: `route-${r.path}`,
        group: "Navigation",
        label: r.label,
        meta: r.meta,
        href: r.path,
        icon: r.icon,
      });
    }
    return list;
  }, [agents, history, query]);

  function selectItem(item: SearchItem) {
    setOpen(false);
    router.push(item.href);
  }

  function onInputKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" && items.length) {
      e.preventDefault();
      setFocusIdx((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp" && items.length) {
      e.preventDefault();
      setFocusIdx((i) => (i - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[focusIdx]) {
        selectItem(items[focusIdx]);
      } else if (query.trim()) {
        setOpen(false);
        router.push(`/agents?q=${encodeURIComponent(query.trim())}`);
      }
    }
  }

  const groups: Array<"Agents" | "Tasks" | "Navigation"> = ["Agents", "Tasks", "Navigation"];

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        aria-label="Open command search (Command K)"
        className="inline-flex items-center gap-2.5 h-[34px] px-2.5 sm:w-64 rounded-control bg-surface border border-line hover:border-line-strong text-ink-muted hover:text-ink-secondary text-xs transition-colors duration-100 ml-1"
      >
        <Search className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
        <span className="hidden sm:inline truncate">Search agents, tasks...</span>
        <kbd className="hidden sm:inline-block ml-auto px-1.5 py-0.5 rounded bg-elevated border border-line-strong font-mono text-[10.5px] text-ink-muted">
          ⌘K
        </kbd>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cmd-search-label"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
          className="fixed inset-0 z-50 bg-[#0A0908]/75 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4"
        >
          <div className="w-full max-w-[540px] bg-surface border border-line-strong rounded-modal shadow-[var(--shadow-overlay)] overflow-hidden">
            <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-line">
              <Search className="w-4 h-4 text-ink-muted flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
              <label id="cmd-search-label" htmlFor="cmd-search-input" className="sr-only">
                Search agents, tasks, and pages
              </label>
              <input
                ref={inputRef}
                id="cmd-search-input"
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setFocusIdx(0);
                }}
                onKeyDown={onInputKeyDown}
                placeholder="Search agents, tasks, or jump to a view..."
                autoComplete="off"
                spellCheck={false}
                className="flex-1 bg-transparent text-sm text-ink-primary placeholder:text-ink-muted focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="gn-btn gn-btn-ghost min-h-[28px] px-2 text-xs"
              >
                Esc
              </button>
            </div>

            <div className="max-h-[360px] overflow-y-auto p-1.5">
              {items.length === 0 ? (
                <p className="py-6 text-center text-xs text-ink-muted">
                  No results for &quot;{query}&quot;. Try searching &quot;audit&quot;, &quot;coding&quot;, or &quot;payments&quot;.
                </p>
              ) : (
                groups.map((grp) => {
                  const grpItems = items.filter((it) => it.group === grp);
                  if (!grpItems.length) return null;
                  return (
                    <div key={grp}>
                      <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium uppercase tracking-[0.05em] text-ink-muted">
                        {grp}
                      </div>
                      {grpItems.map((it) => {
                        const globalIdx = items.indexOf(it);
                        const Icon = it.icon;
                        return (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => selectItem(it)}
                            onMouseEnter={() => setFocusIdx(globalIdx)}
                            className={cn(
                              "w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-control text-left text-[13px] transition-colors duration-100",
                              globalIdx === focusIdx
                                ? "bg-hover text-ink-primary"
                                : "text-ink-secondary hover:bg-hover hover:text-ink-primary",
                            )}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              {it.cap ? (
                                <CapabilityIcon capability={it.cap} className="w-3.5 h-3.5 text-accent-text flex-shrink-0" />
                              ) : Icon ? (
                                <Icon className="w-3.5 h-3.5 text-ink-muted flex-shrink-0" strokeWidth={1.6} />
                              ) : null}
                              <span className="truncate">{it.label}</span>
                            </span>
                            <span className="font-mono text-[11.5px] text-ink-muted flex-shrink-0 tabular-nums">
                              {it.meta}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between px-3.5 py-2 border-t border-line bg-elevated text-[11.5px] text-ink-muted">
              <span>Use ↑ ↓ to navigate · Enter to open</span>
              <span className="font-mono">GuildNet Index</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
