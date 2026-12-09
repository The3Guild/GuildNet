"use client";

import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { WalletConnect } from "./wallet-connect";
import { GlobalSearch } from "./global-search";

const CRUMBS: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/tasks":     "Tasks",
  "/agents":    "Agent Marketplace",
  "/builder":   "AI Builder",
  "/register":  "Register Agent",
  "/payments":  "Payments",
  "/settings":  "Settings",
  "/submit":    "Submit",
};

interface HeaderProps {
  onMenuClick: () => void;
}

export function Header({ onMenuClick }: HeaderProps) {
  const pathname = usePathname() ?? "/dashboard";
  const crumb =
    pathname.startsWith("/agents/") && pathname.length > "/agents/".length
      ? "Agents / Trust Profile"
      : CRUMBS[pathname] ?? "Workspace";

  return (
    <header className="h-14 sticky top-0 z-30 flex items-center gap-3 px-3 sm:px-6 border-b border-line bg-[#0E0D0C]/90 backdrop-blur-md flex-shrink-0 safe-area-inset">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation menu"
        className="lg:hidden w-10 h-10 inline-flex items-center justify-center rounded-control text-ink-secondary hover:text-ink-primary hover:bg-hover transition-colors duration-100 flex-shrink-0"
      >
        <Menu className="w-5 h-5" strokeWidth={1.6} aria-hidden="true" />
      </button>

      <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-ink-primary whitespace-nowrap">
        {crumb}
      </span>

      <GlobalSearch />

      <div className="flex items-center gap-2.5 ml-auto flex-shrink-0">
        <span className="hidden sm:inline-flex gn-badge">
          <span className="w-1.5 h-1.5 rounded-full bg-status-ok" aria-hidden="true" />
          Testnet
        </span>
        <WalletConnect />
      </div>
    </header>
  );
}
