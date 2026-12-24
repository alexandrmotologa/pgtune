"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

interface DdlCopyCardProps {
  title: string;
  description?: string;
  category?: string;
  sql: string;
}

export function DdlCopyCard({ title, description, category, sql }: DdlCopyCardProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(sql);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="bp-panel overflow-hidden flex flex-col">
      <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)] flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-semibold text-[var(--ink)]">{title}</h3>
            {category && (
              <span className="bp-control font-mono text-[11px] px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--rule)] text-[var(--muted)]">
                {category}
              </span>
            )}
          </div>
          {description && <p className="text-xs text-[var(--muted)] mt-1">{description}</p>}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="bp-control inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-xs font-medium text-[var(--ink)] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[var(--emerald)]" strokeWidth={2} aria-hidden="true" />
              <span>Copied<span className="sr-only"> {title} SQL</span></span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-[var(--muted)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Copy<span className="sr-only"> {title} SQL</span></span>
            </>
          )}
        </button>
      </div>
      <pre
        tabIndex={0}
        aria-label={`${title} SQL code`}
        className="p-4 text-xs leading-relaxed font-mono text-[var(--ink)] bg-[var(--bg-surface)] overflow-x-auto bp-scroll m-0 flex-1 focus:outline-2 focus:outline-[var(--pg-blue)] focus:outline-offset-[-2px]"
      >
        <code>{sql}</code>
      </pre>
    </div>
  );
}
