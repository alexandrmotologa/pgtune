"use client";

import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Copy, Info } from "lucide-react";
import { formatMs } from "@/lib/format";
import type { ParsedPlanSummary, PlanNode } from "@/lib/types";

interface PlanTreeViewProps {
  title: string;
  subtitle: string;
  variant: "baseline" | "tuned";
  plan: ParsedPlanSummary;
  sql: string;
  rawPlan?: unknown;
  starved?: boolean;
  returnedNote?: string;
}

function severityStyles(severity: PlanNode["severity"]) {
  if (severity === "bad") {
    return {
      chip: "bg-[var(--crimson-soft)] text-[var(--crimson)] border-[#fecaca]",
      bar: "bg-[var(--crimson)]",
      Icon: AlertTriangle,
    };
  }
  if (severity === "warn") {
    return {
      chip: "bg-[var(--amber-soft)] text-[var(--amber)] border-[#fde68a]",
      bar: "bg-[var(--amber)]",
      Icon: AlertTriangle,
    };
  }
  if (severity === "good") {
    return {
      chip: "bg-[var(--emerald-soft)] text-[var(--emerald)] border-[#a7f3d0]",
      bar: "bg-[var(--emerald)]",
      Icon: CheckCircle2,
    };
  }
  return {
    chip: "bg-[var(--bg-subtle)] text-[var(--ink)] border-[var(--rule)]",
    bar: "bg-[var(--pg-blue)]",
    Icon: Info,
  };
}

function NodeItem({
  node,
  maxMs,
  depth,
}: {
  node: PlanNode;
  maxMs: number;
  depth: number;
}) {
  const { chip, bar, Icon } = severityStyles(node.severity);
  const pct = maxMs > 0 ? Math.max(2, Math.min(100, (node.actual_total_ms / maxMs) * 100)) : 2;

  return (
    <div className={depth > 0 ? "mt-2 pl-4 relative" : ""}>
      {depth > 0 && (
        <span
          aria-hidden="true"
          className="absolute left-1.5 top-0 bottom-2 w-px bg-[var(--rule)]"
        />
      )}
      <div className="rounded border border-[var(--rule)] bg-[var(--bg-surface)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className={`bp-control inline-flex items-center gap-1 px-2 py-0.5 rounded border text-xs font-mono font-medium ${chip}`}>
              <Icon className="w-3 h-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              {node.node_type}
            </span>
            {node.index_name && (
              <span className="font-mono text-xs text-[var(--pg-blue)] break-all">
                {node.index_name}
              </span>
            )}
            {!node.index_name && node.relation_name && (
              <span className="font-mono text-xs text-[var(--muted)] break-all">
                on {node.relation_name}
              </span>
            )}
          </div>
          <span className="font-mono text-xs font-semibold tabular-nums text-[var(--ink)] bp-control">
            {formatMs(node.actual_total_ms)}
          </span>
        </div>

        <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden" aria-hidden="true">
          <div className={`h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
        </div>

        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[var(--muted)]">
          <span>cost {node.startup_cost.toFixed(2)}..{node.total_cost.toFixed(2)}</span>
          <span>rows {node.actual_rows.toLocaleString("en-US")} (est {node.plan_rows.toLocaleString("en-US")})</span>
          <span>hit {node.shared_hit_blocks.toLocaleString("en-US")}</span>
          {node.shared_read_blocks > 0 && (
            <span className="text-[var(--amber)]">read {node.shared_read_blocks.toLocaleString("en-US")}</span>
          )}
          {node.node_type.toLowerCase() === "index only scan" && (
            <span className={node.heap_fetches === 0 ? "text-[var(--emerald)]" : "text-[var(--amber)]"}>
              heap fetches {node.heap_fetches.toLocaleString("en-US")}
            </span>
          )}
          {node.rows_removed_by_filter > 0 && (
            <span className="text-[var(--crimson)]">
              removed {node.rows_removed_by_filter.toLocaleString("en-US")}
            </span>
          )}
          {node.sort_method && (
            <span>{node.sort_method} ({node.sort_space_kb} KB)</span>
          )}
        </div>

        {(node.index_cond || node.filter_expr || node.recheck_cond || node.order_by_expr) && (
          <div className="mt-2 pt-2 border-t border-[var(--bg-subtle)] space-y-1 text-[11px] font-mono text-[var(--muted)] break-all">
            {node.index_cond && <div><strong className="text-[var(--ink)] font-medium">Index Cond:</strong> {node.index_cond}</div>}
            {node.recheck_cond && <div><strong className="text-[var(--ink)] font-medium">Recheck Cond:</strong> {node.recheck_cond}</div>}
            {node.filter_expr && <div><strong className="text-[var(--ink)] font-medium">Filter:</strong> {node.filter_expr}</div>}
            {node.order_by_expr && <div><strong className="text-[var(--ink)] font-medium">Order By:</strong> {node.order_by_expr}</div>}
          </div>
        )}

        {node.warnings.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {node.warnings.map((w) => (
              <span
                key={w}
                className="bp-control text-[11px] px-2 py-0.5 rounded bg-[var(--amber-soft)] border border-[#fde68a] text-[var(--amber)] font-medium"
              >
                {w}
              </span>
            ))}
          </div>
        )}
      </div>

      {node.children.map((child, idx) => (
        <NodeItem key={`${child.node_type}-${idx}`} node={child} maxMs={maxMs} depth={depth + 1} />
      ))}
    </div>
  );
}

export function PlanTreeView({
  title,
  subtitle,
  variant,
  plan,
  sql,
  rawPlan,
  starved,
  returnedNote,
}: PlanTreeViewProps) {
  const [copiedJson, setCopiedJson] = useState(false);
  const rawJsonString = rawPlan ? JSON.stringify(rawPlan, null, 2) : null;

  async function handleCopyJson() {
    if (!rawJsonString) return;
    try {
      await navigator.clipboard.writeText(rawJsonString);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      setCopiedJson(false);
    }
  }

  const maxMs = Math.max(plan.execution_time_ms, plan.root.actual_total_ms, 0.001);
  const headerAccent =
    variant === "tuned"
      ? "text-[var(--emerald)] bg-[var(--emerald-soft)] border-[#a7f3d0]"
      : starved || plan.has_seq_scan
        ? "text-[var(--crimson)] bg-[var(--crimson-soft)] border-[#fecaca]"
        : "text-[var(--amber)] bg-[var(--amber-soft)] border-[#fde68a]";

  return (
    <section className="bp-panel overflow-hidden flex flex-col min-w-0">
      <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)] flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-[var(--ink)]">{title}</h2>
            <span className={`bp-control text-[11px] font-mono px-2 py-0.5 rounded border font-medium ${headerAccent}`}>
              {plan.primary_scan_type}
            </span>
          </div>
          <p className="text-xs text-[var(--muted)] mt-0.5 font-mono truncate">{subtitle}</p>
        </div>

        <div className="flex items-center gap-3 text-right font-mono tabular-nums shrink-0">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Exec</div>
            <div className="text-sm font-semibold text-[var(--ink)]">{formatMs(plan.execution_time_ms)}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Buffers</div>
            <div className="text-sm font-semibold text-[var(--ink)]">{plan.total_buffers.toLocaleString("en-US")}</div>
          </div>
        </div>
      </div>

      {returnedNote && (
        <div
          className={`px-4 py-2 text-xs font-medium border-b border-[var(--rule)] ${
            starved
              ? "bg-[var(--crimson-soft)] text-[var(--crimson)]"
              : "bg-[var(--emerald-soft)] text-[var(--emerald)]"
          }`}
        >
          {returnedNote}
        </div>
      )}

      <div className="p-4 flex-1 bg-[var(--bg-drafting)]/50 min-w-0">
        <NodeItem node={plan.root} maxMs={maxMs} depth={0} />
      </div>

      <details className="border-t border-[var(--rule)] bg-[var(--bg-surface)]">
        <summary className="px-4 py-2.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer select-none">
          View executed SQL template
        </summary>
        <pre
          tabIndex={0}
          aria-label={`${title} executed SQL template`}
          className="px-4 pb-3 pt-1 text-[11px] leading-relaxed font-mono text-[var(--ink)] overflow-x-auto bp-scroll m-0 focus:outline-2 focus:outline-[var(--pg-blue)] focus:outline-offset-[-2px]"
        >
          <code>{sql}</code>
        </pre>
      </details>

      {rawJsonString && (
        <details className="border-t border-[var(--rule)] bg-[var(--bg-surface)]">
          <summary className="px-4 py-2.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer select-none">
            View raw EXPLAIN JSON
          </summary>
          <div className="px-4 pb-3 space-y-2">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleCopyJson}
                className="bp-control inline-flex items-center gap-1.5 px-2 py-1 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[11px] font-medium text-[var(--ink)] cursor-pointer"
              >
                {copiedJson ? (
                  <>
                    <Check className="w-3 h-3 text-[var(--emerald)]" aria-hidden="true" />
                    <span>Copied JSON<span className="sr-only"> for {title}</span></span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 text-[var(--muted)]" aria-hidden="true" />
                    <span>Copy JSON<span className="sr-only"> for {title}</span></span>
                  </>
                )}
              </button>
            </div>
            <pre
              tabIndex={0}
              aria-label={`${title} raw EXPLAIN JSON`}
              className="p-3 max-h-64 overflow-auto bp-scroll rounded border border-[var(--rule)] bg-[var(--bg-drafting)] text-[11px] leading-relaxed font-mono text-[var(--ink)] m-0 focus:outline-2 focus:outline-[var(--pg-blue)] focus:outline-offset-[-2px]"
            >
              <code>{rawJsonString}</code>
            </pre>
          </div>
        </details>
      )}
    </section>
  );
}
