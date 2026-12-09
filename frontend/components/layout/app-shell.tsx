"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [openForPath, setOpenForPath] = useState<string | null>(null);
  const sidebarOpen = openForPath === pathname;

  // Standalone full-bleed landing page on "/"
  if (pathname === "/") {
    return <>{children}</>;
  }

  return (
    <div className="flex min-h-screen bg-canvas overflow-x-hidden">
      <Sidebar mobileOpen={sidebarOpen} onClose={() => setOpenForPath(null)} />
      <div className="flex-1 flex flex-col min-w-0">
        <Header onMenuClick={() => setOpenForPath(pathname)} />
        <main className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 py-6 sm:py-7 pb-16">
          {children}
        </main>
      </div>
    </div>
  );
}
