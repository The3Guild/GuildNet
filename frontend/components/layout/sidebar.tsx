"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Bot,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Code2,
  LayoutDashboard,
  PlusCircle,
  Settings,
  Wallet,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/ui/brand-mark";
import { cn } from "@/lib/utils";

const NAV_GROUPS = [
  {
    label: "Workspace",
    items: [
      { icon: LayoutDashboard, label: "Dashboard", href: "/dashboard" },
      { icon: ClipboardList,   label: "Tasks",     href: "/tasks" },
      { icon: Code2,           label: "Builder",   href: "/builder" },
    ],
  },
  {
    label: "Network",
    items: [
      { icon: Bot,        label: "Agents",   href: "/agents" },
      { icon: PlusCircle, label: "Register", href: "/register" },
      { icon: Wallet,     label: "Payments", href: "/payments" },
    ],
  },
  {
    label: "System",
    items: [
      { icon: Settings, label: "Settings", href: "/settings" },
    ],
  },
];

interface SidebarProps {
  mobileOpen: boolean;
  onClose: () => void;
}

export function Sidebar({ mobileOpen, onClose }: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, onClose]);

  const renderInner = (isDrawer: boolean) => {
    const mini = collapsed && !isDrawer;
    return (
      <div className="flex flex-col h-full">
        {/* Brand lockup */}
        <div
          className={cn(
            "h-14 flex items-center gap-2.5 border-b border-line flex-shrink-0",
            mini ? "justify-center px-0" : "px-4 justify-between",
          )}
        >
          <Link
            href="/"
            onClick={onClose}
            className="inline-flex items-center gap-2.5 min-w-0"
            title="GuildNet home"
          >
            <BrandMark size={28} />
            {!mini && (
              <span className="min-w-0">
                <span className="block font-semibold text-[15px] tracking-[-0.02em] text-ink-primary leading-none">
                  GuildNet
                </span>
                <span className="block text-[10.5px] text-ink-muted tracking-[0.04em] uppercase mt-1 leading-none">
                  Casper Network
                </span>
              </span>
            )}
          </Link>
          {isDrawer && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close navigation menu"
              className="w-10 h-10 inline-flex items-center justify-center rounded-control text-ink-secondary hover:text-ink-primary hover:bg-hover transition-colors duration-100"
            >
              <X className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Grouped Navigation */}
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-0.5">
              {!mini && (
                <div className="px-2.5 pb-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-ink-muted">
                  {group.label}
                </div>
              )}
              {group.items.map(({ icon: Icon, label, href }) => {
                const active = pathname === href || (href === "/agents" && pathname?.startsWith("/agents/"));
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={onClose}
                    title={mini ? label : undefined}
                    className={cn(
                      "relative flex items-center gap-2.5 rounded-control text-[13.5px] font-medium transition-colors duration-100 min-h-[38px]",
                      mini ? "justify-center px-0" : "px-2.5 py-2",
                      active
                        ? "bg-accent-subtle text-accent-text"
                        : "text-ink-secondary hover:text-ink-primary hover:bg-hover",
                    )}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute -left-2.5 top-1.5 bottom-1.5 w-[2px] rounded-r bg-accent"
                      />
                    )}
                    <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={1.6} aria-hidden="true" />
                    {!mini && <span>{label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer network status + collapse toggle */}
        <div
          className={cn(
            "p-2.5 border-t border-line flex items-center gap-2",
            mini ? "justify-center" : "justify-between",
          )}
        >
          {!mini && (
            <div className="flex items-center gap-2 px-1.5 font-mono text-[11.5px] text-ink-muted min-w-0">
              <span className="w-1.5 h-1.5 rounded-full bg-status-ok flex-shrink-0" aria-hidden="true" />
              <span className="truncate">casper-test</span>
            </div>
          )}
          {!isDrawer && (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="w-9 h-9 inline-flex items-center justify-center rounded-control text-ink-secondary hover:text-ink-primary hover:bg-hover transition-colors duration-100"
            >
              {collapsed ? (
                <ChevronRight className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <ChevronLeft className="w-4 h-4" strokeWidth={1.6} aria-hidden="true" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        className={cn(
          "hidden lg:flex flex-col sticky top-0 h-screen bg-surface border-r border-line flex-shrink-0 transition-[width] duration-200 ease-gn-out z-30",
          collapsed ? "w-16" : "w-[240px]",
        )}
      >
        {renderInner(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={onClose}
            className="absolute inset-0 bg-[#0A0908]/75 backdrop-blur-sm"
          />
          <aside className="relative h-full w-[252px] bg-surface border-r border-line flex flex-col z-10">
            {renderInner(true)}
          </aside>
        </div>
      )}
    </>
  );
}
