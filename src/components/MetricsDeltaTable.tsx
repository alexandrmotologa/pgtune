import { formatMs } from "@/lib/format";
import type { ComparisonDelta, ParsedPlanSummary, RecallMetrics } from "@/lib/types";

interface MetricsDeltaTableProps {
  baseline: ParsedPlanSummary;
  tuned: ParsedPlanSummary;
  delta: ComparisonDelta;
  recall: RecallMetrics | null;
}

interface RowDef {
  label: string;
  baseline: string;
  tuned: string;
  deltaText: string;
  tone: "good" | "bad" | "neutral";
}

export function MetricsDeltaTable({ baseline, tuned, delta, recall }: MetricsDeltaTableProps) {
  const rows: RowDef[] = [
    {
      label: "Execution Time",
      baseline: formatMs(baseline.execution_time_ms),
      tuned: formatMs(tuned.execution_time_ms),
      deltaText:
        delta.speedup_factor && delta.speedup_factor >= 1.05
          ? `${delta.speedup_factor.toFixed(2)}x faster`
          : delta.execution_time_delta_ms <= 0
            ? `${formatMs(Math.abs(delta.execution_time_delta_ms))} saved`
            : `+${formatMs(delta.execution_time_delta_ms)}`,
      tone:
        delta.execution_time_delta_ms < 0
          ? "good"
          : delta.execution_time_delta_ms > 0
            ? recall && tuned.rows_returned > baseline.rows_returned
              ? "neutral"
              : "bad"
            : "neutral",
    },
    {
      label: "Planning Time",
      baseline: formatMs(baseline.planning_time_ms),
      tuned: formatMs(tuned.planning_time_ms),
      deltaText:
        tuned.planning_time_ms <= baseline.planning_time_ms
          ? `${formatMs(baseline.planning_time_ms - tuned.planning_time_ms)} lower`
          : `+${formatMs(tuned.planning_time_ms - baseline.planning_time_ms)}`,
      tone: "neutral",
    },
    {
      label: "Planner Total Cost",
      baseline: baseline.total_cost.toFixed(2),
      tuned: tuned.total_cost.toFixed(2),
      deltaText:
        delta.cost_reduction_pct !== null
          ? delta.cost_reduction_pct > 0
            ? `-${delta.cost_reduction_pct.toFixed(1)}%`
            : delta.cost_reduction_pct < 0
              ? `+${Math.abs(delta.cost_reduction_pct).toFixed(1)}%`
              : "0%"
          : "0%",
      tone:
        delta.cost_reduction_pct !== null && delta.cost_reduction_pct > 0
          ? "good"
          : "neutral",
    },
    {
      label: "Total Buffers (Hit + Read)",
      baseline: baseline.total_buffers.toLocaleString("en-US"),
      tuned: tuned.total_buffers.toLocaleString("en-US"),
      deltaText:
        delta.buffer_reduction_pct !== null
          ? delta.buffer_delta < 0
            ? `-${delta.buffer_reduction_pct.toFixed(1)}% (${delta.buffer_delta})`
            : delta.buffer_delta > 0
              ? `+${delta.buffer_delta.toLocaleString("en-US")} pages`
              : "0"
          : "0",
      tone:
        delta.buffer_delta < 0
          ? "good"
          : delta.buffer_delta > 0 && recall && tuned.rows_returned > baseline.rows_returned
            ? "neutral"
            : delta.buffer_delta > 0
              ? "bad"
              : "neutral",
    },
    {
      label: "Buffer Split (Hit / Read)",
      baseline: `${baseline.shared_hit_blocks.toLocaleString("en-US")} / ${baseline.shared_read_blocks.toLocaleString("en-US")}`,
      tuned: `${tuned.shared_hit_blocks.toLocaleString("en-US")} / ${tuned.shared_read_blocks.toLocaleString("en-US")}`,
      deltaText:
        tuned.shared_read_blocks === baseline.shared_read_blocks
          ? "Same disk reads"
          : `${tuned.shared_read_blocks - baseline.shared_read_blocks} disk reads`,
      tone:
        tuned.shared_read_blocks < baseline.shared_read_blocks
          ? "good"
          : tuned.shared_read_blocks > baseline.shared_read_blocks
            ? "bad"
            : "neutral",
    },
    {
      label: "Rows Removed by Filter",
      baseline: baseline.rows_removed_by_filter.toLocaleString("en-US"),
      tuned: tuned.rows_removed_by_filter.toLocaleString("en-US"),
      deltaText:
        delta.rows_removed_delta === 0
          ? "0"
          : delta.rows_removed_delta < 0
            ? `${delta.rows_removed_delta.toLocaleString("en-US")}`
            : `+${delta.rows_removed_delta.toLocaleString("en-US")}`,
      tone: delta.rows_removed_delta < 0 ? "good" : "neutral",
    },
  ];

  if (baseline.heap_fetches > 0 || tuned.heap_fetches > 0 || tuned.primary_scan_type === "Index Only Scan") {
    rows.push({
      label: "Heap Fetches",
      baseline: baseline.heap_fetches.toLocaleString("en-US"),
      tuned: tuned.heap_fetches.toLocaleString("en-US"),
      deltaText: tuned.heap_fetches === 0 ? "Zero heap reads" : `${delta.heap_fetches_delta}`,
      tone: tuned.heap_fetches === 0 ? "good" : "neutral",
    });
  }

  if (recall) {
    rows.push({
      label: `Rows Returned (LIMIT ${recall.k})`,
      baseline: `${recall.baseline_returned} / ${recall.ground_truth_count}`,
      tuned: `${recall.tuned_returned} / ${recall.ground_truth_count}`,
      deltaText:
        recall.baseline_starved && !recall.tuned_starved
          ? "Starvation eliminated"
          : `${recall.tuned_returned - recall.baseline_returned >= 0 ? "+" : ""}${recall.tuned_returned - recall.baseline_returned}`,
      tone: recall.baseline_starved && !recall.tuned_starved ? "good" : recall.tuned_starved ? "bad" : "neutral",
    });
    rows.push({
      label: `Recall@${recall.k} vs Exact Scan`,
      baseline: `${(recall.baseline_recall * 100).toFixed(0)}%`,
      tuned: `${(recall.tuned_recall * 100).toFixed(0)}%`,
      deltaText: `${recall.tuned_recall >= recall.baseline_recall ? "+" : ""}${((recall.tuned_recall - recall.baseline_recall) * 100).toFixed(0)} pp`,
      tone:
        recall.tuned_recall > recall.baseline_recall
          ? "good"
          : recall.tuned_recall < recall.baseline_recall
            ? "bad"
            : "neutral",
    });
  }

  return (
    <div className="bp-panel overflow-hidden">
      <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)] flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Execution Metrics Delta</h2>
        <span className="text-xs font-mono text-[var(--muted)]">EXPLAIN (ANALYZE, BUFFERS)</span>
      </div>
      <div className="overflow-x-auto bp-scroll">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-[var(--rule)] bg-[var(--bg-surface)] text-[11px] uppercase tracking-wider text-[var(--muted)] font-mono">
              <th scope="col" className="text-left px-4 py-2.5 font-medium">Metric</th>
              <th scope="col" className="text-right px-4 py-2.5 font-medium">Baseline</th>
              <th scope="col" className="text-right px-4 py-2.5 font-medium">Tuned</th>
              <th scope="col" className="text-right px-4 py-2.5 font-medium">Delta</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--bg-subtle)] font-mono tabular-nums text-xs sm:text-[13px]">
            {rows.map((row) => {
              const deltaClass =
                row.tone === "good"
                  ? "text-[var(--emerald)] font-semibold"
                  : row.tone === "bad"
                    ? "text-[var(--crimson)] font-semibold"
                    : "text-[var(--muted)]";
              return (
                <tr key={row.label} className="hover:bg-[var(--bg-drafting)]/60 transition-colors">
                  <th scope="row" className="text-left px-4 py-2.5 font-sans font-medium text-[var(--ink)]">
                    {row.label}
                  </th>
                  <td className="text-right px-4 py-2.5 text-[var(--muted)] whitespace-nowrap">{row.baseline}</td>
                  <td className="text-right px-4 py-2.5 text-[var(--ink)] font-semibold whitespace-nowrap">{row.tuned}</td>
                  <td className={`text-right px-4 py-2.5 whitespace-nowrap ${deltaClass}`}>{row.deltaText}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="px-4 py-2 border-t border-[var(--bg-subtle)] bg-[var(--bg-drafting)]/60 text-[11px] text-[var(--muted)]">
        Buffer counts and planner cost are deterministic across warm runs; single-sample execution time can fluctuate with cache state.
      </div>
    </div>
  );
}
