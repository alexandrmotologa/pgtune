"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BookOpen, Cpu, GitCompareArrows } from "lucide-react";
import { fetchCapabilities } from "@/lib/api";
import { sourceLabel } from "@/lib/format";
import type { CapabilitiesResponse } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/", label: "Plan Lab", shortLabel: "Lab", icon: GitCompareArrows },
  { href: "/memory", label: "RAM Estimator", shortLabel: "RAM", icon: Cpu },
  { href: "/cheatsheet", label: "Cheatsheet", shortLabel: "Docs", icon: BookOpen },
];

export function NavBar() {
  const pathname = usePathname();
  const [caps, setCaps] = useState<CapabilitiesResponse | null>(null);

  useEffect(() => {
    let active = true;
    fetchCapabilities()
      .then((data) => {
        if (active) setCaps(data);
      })
      .catch(() => {
        if (active) setCaps(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const isLive = caps?.mode === "live_postgres" || caps?.mode === "live_rpc";

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--rule)] bg-[var(--bg-surface)]/95 backdrop-blur-sm">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-6 min-w-0">
          <Link
            href="/"
            className="flex items-center gap-1.5 sm:gap-2 text-[var(--ink)] font-semibold tracking-tight bp-control"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-[var(--pg-blue)] shrink-0"
            >
              <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.75" />
              <line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" strokeWidth="1.5" />
              <line x1="6" y1="9" x2="9.5" y2="9" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              <line x1="14.5" y1="9" x2="18" y2="9" stroke="#047857" strokeWidth="1.75" strokeLinecap="round" />
              <line x1="6" y1="14" x2="9.5" y2="14" stroke="#b91c1c" strokeWidth="1.75" strokeLinecap="round" />
              <line x1="14.5" y1="14" x2="18" y2="14" stroke="#047857" strokeWidth="1.75" strokeLinecap="round" />
            </svg>
            <span className="font-mono text-sm sm:text-[15px] font-semibold">pgtune</span>
          </Link>

          <nav aria-label="Primary navigation" className="flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`bp-control inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 rounded text-xs sm:text-sm font-medium transition-colors ${
                    active
                      ? "bg-[var(--pg-blue-soft)] text-[var(--pg-blue)] border border-[#bfdbfe]"
                      : "text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] border border-transparent"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0 hidden sm:inline" strokeWidth={1.75} aria-hidden="true" />
                  <span className="sm:hidden">{item.shortLabel}</span>
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="hidden md:flex items-center gap-2 shrink-0">
          {caps && (
            <span
              className={`bp-control inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-mono ${
                isLive
                  ? "bg-[var(--emerald-soft)] text-[var(--emerald)] border-[#a7f3d0]"
                  : "bg-[var(--bg-subtle)] text-[var(--muted)] border-[var(--rule)]"
              }`}
              title={caps.pg_version}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${isLive ? "bg-[var(--emerald)]" : "bg-[var(--muted)]"}`}
                aria-hidden="true"
              />
              {sourceLabel(caps.mode)}
              {caps.pgvector_version ? ` · v${caps.pgvector_version}` : ""}
            </span>
          )}
        </div>
      </div>
    </header>
  );
}
