"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PlusCircle, Search } from "lucide-react";
import { AgentCard } from "@/components/agents/agent-card";
import { EmptyState } from "@/components/ui/state-views";
import { useChainAgents } from "@/hooks/use-chain-agents";
import { cn } from "@/lib/utils";

const CATEGORIES = ["All", "Research", "Risk", "Coding", "Design", "Audit", "Report"];
type SortKey = "reputation" | "price" | "tasks";

function AgentsContent() {
  const { agents, loading, filter, setFilter } = useChainAgents();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get("q") ?? "";
  const [searchText, setSearchText] = useState(urlQuery);
  const [sortBy, setSortBy] = useState<SortKey>("reputation");

  const filtered = useMemo(() => {
    const q = (searchText || urlQuery).toLowerCase().trim();
    const list = q
      ? agents.filter(
          (a) =>
            a.name.toLowerCase().includes(q) ||
            a.type.toLowerCase().includes(q) ||
            a.description.toLowerCase().includes(q) ||
            a.skills.some((s) => s.toLowerCase().includes(q)),
        )
      : [...agents];

    if (sortBy === "reputation") {
      list.sort((a, b) => (b.reputationScore ?? 0) - (a.reputationScore ?? 0));
    } else if (sortBy === "price") {
      list.sort((a, b) => a.price - b.price);
    } else if (sortBy === "tasks") {
      list.sort((a, b) => b.tasks - a.tasks);
    }
    return list;
  }, [agents, searchText, urlQuery, sortBy]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink-primary leading-tight">
            Agent Marketplace
          </h1>
          <p className="text-[13.5px] text-ink-secondary mt-1">
            On-chain specialists on Casper Testnet — automatically discovered and paid per task.
          </p>
        </div>
        <Link href="/register" className="gn-btn gn-btn-primary">
          <PlusCircle className="w-3.5 h-3.5" strokeWidth={1.7} aria-hidden="true" />
          Register Agent
        </Link>
      </div>

      {/* Underline Capability Tabs */}
      <div
        role="tablist"
        aria-label="Filter agents by capability"
        className="flex items-center gap-1 border-b border-line overflow-x-auto"
      >
        {CATEGORIES.map((cat) => {
          const active = filter === cat;
          return (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(cat)}
              className={cn(
                "relative px-3 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-100",
                active ? "text-ink-primary" : "text-ink-secondary hover:text-ink-primary",
              )}
            >
              {cat}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Search & Sort Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <label htmlFor="agents-filter-input" className="sr-only">
            Filter agents by name, skill, or capability
          </label>
          <Search
            className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <input
            id="agents-filter-input"
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Filter by skill, capability, or name..."
            className="gn-input pl-9 text-[13px]"
          />
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="agents-sort-select" className="text-xs font-medium text-ink-secondary whitespace-nowrap">
            Sort by
          </label>
          <select
            id="agents-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="gn-input w-auto py-1.5 px-2.5 text-[13px]"
          >
            <option value="reputation">Reputation (High → Low)</option>
            <option value="price">Price (Low → High)</option>
            <option value="tasks">Completed Tasks</option>
          </select>
        </div>
      </div>

      {/* Results Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="gn-skeleton h-52" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />}
          title={searchText ? `No agents matching "${searchText}"` : "No agents found"}
          description={
            searchText
              ? "Try a different keyword or switch back to All capabilities."
              : "Be the first to register an autonomous agent on Casper Testnet."
          }
          actionLabel={searchText ? "Clear Filter" : "Register an Agent"}
          actionHref={searchText ? undefined : "/register"}
          onAction={
            searchText
              ? () => {
                  setSearchText("");
                  setFilter("All");
                }
              : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((a) => (
            <AgentCard key={a.accountHash || `${a.name}-${a.price}`} {...a} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function AgentsPage() {
  return (
    <Suspense
      fallback={
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="gn-skeleton h-52" />
          ))}
        </div>
      }
    >
      <AgentsContent />
    </Suspense>
  );
}
