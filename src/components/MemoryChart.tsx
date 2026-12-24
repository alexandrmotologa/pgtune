"use client";

import { formatBytes, formatCompactNumber } from "@/lib/format";
import type { FormatBreakdown, GrowthPoint } from "@/lib/types";

interface MemoryChartProps {
  formats: FormatBreakdown[];
  growth: GrowthPoint[];
}

export function MemoryBreakdownBars({ formats }: { formats: FormatBreakdown[] }) {
  const maxBytes = Math.max(...formats.map((f) => f.total_bytes), 1);

  return (
    <div className="bp-panel p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Index Footprint Breakdown</h2>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[var(--pg-blue)]" aria-hidden="true" />
            Vector payload
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#64748b]" aria-hidden="true" />
            HNSW graph edges
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#cbd5e1]" aria-hidden="true" />
            Page overhead (15%)
          </span>
        </div>
      </div>

      <div className="space-y-4">
        {formats.map((fmt) => {
          const rawW = (fmt.raw_vector_bytes / maxBytes) * 100;
          const graphW = (fmt.hnsw_graph_bytes / maxBytes) * 100;
          const overheadW = (fmt.pg_overhead_bytes / maxBytes) * 100;

          return (
            <div key={fmt.id} className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono text-xs sm:text-sm font-semibold text-[var(--ink)]">
                    {fmt.label}
                  </span>
                  {!fmt.hnsw_supported && (
                    <span className="bp-control text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--crimson-soft)] text-[var(--crimson)] border border-[#fecaca]">
                      Exceeds 2,000-dim HNSW cap
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums text-xs">
                  <span className="font-semibold text-[var(--ink)]">{formatBytes(fmt.total_bytes)}</span>
                  {fmt.savings_vs_float32_pct > 0 && (
                    <span className="text-[var(--emerald)] font-medium">
                      -{fmt.savings_vs_float32_pct.toFixed(1)}%
                    </span>
                  )}
                </div>
              </div>

              <div
                className="h-6 w-full rounded bg-[var(--bg-subtle)] border border-[var(--rule)] flex overflow-hidden"
                role="img"
                aria-label={`${fmt.label}: ${formatBytes(fmt.total_bytes)} total`}
              >
                <div
                  className="bg-[var(--pg-blue)] h-full transition-all duration-300"
                  style={{ width: `${Math.max(fmt.raw_vector_bytes > 0 ? 0.5 : 0, rawW)}%` }}
                  title={`Vector payload: ${formatBytes(fmt.raw_vector_bytes)}`}
                />
                <div
                  className="bg-[#64748b] h-full transition-all duration-300"
                  style={{ width: `${Math.max(fmt.hnsw_graph_bytes > 0 ? 0.4 : 0, graphW)}%` }}
                  title={`HNSW graph: ${formatBytes(fmt.hnsw_graph_bytes)}`}
                />
                <div
                  className="bg-[#cbd5e1] h-full transition-all duration-300"
                  style={{ width: `${Math.max(fmt.pg_overhead_bytes > 0 ? 0.2 : 0, overheadW)}%` }}
                  title={`PostgreSQL overhead: ${formatBytes(fmt.pg_overhead_bytes)}`}
                />
              </div>

              <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[var(--muted)]">
                <span>
                  {fmt.note}
                  {fmt.rescore_source_bytes > 0 && (
                    <span className="font-mono text-[var(--ink)] font-medium">
                      {" "}
                      (+ {formatBytes(fmt.rescore_source_bytes)} halfvec source for rescoring)
                    </span>
                  )}
                </span>
                <span className="font-mono tabular-nums shrink-0">
                  {fmt.bytes_per_vector.toLocaleString("en-US")} B/vec
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function GrowthProjectionChart({ growth }: { growth: GrowthPoint[] }) {
  if (growth.length < 2) return null;

  const width = 640;
  const height = 220;
  const pad = { top: 18, right: 20, bottom: 32, left: 66 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxY = Math.max(...growth.map((p) => p.float32_bytes), 1);
  const maxM = Math.max(...growth.map((p) => p.month), 1);

  const xPos = (m: number) => pad.left + (m / maxM) * plotW;
  const yPos = (b: number) => pad.top + plotH - (b / maxY) * plotH;

  const linePath = (key: "float32_bytes" | "halfvec_bytes" | "int8_bytes" | "binary_bytes") =>
    growth
      .map((pt, i) => `${i === 0 ? "M" : "L"}${xPos(pt.month).toFixed(1)},${yPos(pt[key]).toFixed(1)}`)
      .join(" ");

  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="bp-panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="text-sm font-semibold text-[var(--ink)]">Compounding RAM Projection</h2>
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
          <span className="inline-flex items-center gap-1.5 text-[#1d4ed8]">
            <span className="w-3 h-0.5 bg-[#1d4ed8]" aria-hidden="true" /> float32
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#047857]">
            <span className="w-3 h-0.5 bg-[#047857]" aria-hidden="true" /> halfvec
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#b45309]">
            <span className="w-3 h-0.5 bg-[#b45309]" aria-hidden="true" /> int8
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#475569]">
            <span className="w-3 h-0.5 bg-[#475569]" aria-hidden="true" /> binary
          </span>
        </div>
      </div>

      <div className="w-full overflow-x-auto bp-scroll">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[320px] h-auto"
          role="img"
          aria-label="Projected vector index RAM growth over months"
        >
          {yTicks.map((t) => {
            const y = pad.top + plotH - t * plotH;
            return (
              <g key={t}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeDasharray={t === 0 ? undefined : "3 3"}
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill="#475569"
                  fontSize="10"
                  fontFamily="var(--font-jetbrains-mono), monospace"
                >
                  {formatBytes(maxY * t)}
                </text>
              </g>
            );
          })}

          <path d={linePath("float32_bytes")} fill="none" stroke="#1d4ed8" strokeWidth="2" />
          <path d={linePath("halfvec_bytes")} fill="none" stroke="#047857" strokeWidth="2" />
          <path d={linePath("int8_bytes")} fill="none" stroke="#b45309" strokeWidth="2" />
          <path d={linePath("binary_bytes")} fill="none" stroke="#475569" strokeWidth="1.75" strokeDasharray="4 3" />

          {[growth[0], growth[Math.floor(growth.length / 2)], growth[growth.length - 1]].map((pt, idx) => (
            <text
              key={`${pt.month}-${idx}`}
              x={xPos(pt.month)}
              y={height - 10}
              textAnchor={idx === 0 ? "start" : idx === 2 ? "end" : "middle"}
              fill="#475569"
              fontSize="10"
              fontFamily="var(--font-jetbrains-mono), monospace"
            >
              M{pt.month} ({formatCompactNumber(pt.vectors)})
            </text>
          ))}
        </svg>
      </div>
    </div>
  );
}

export function MemoryChart({ formats, growth }: MemoryChartProps) {
  return (
    <div className="space-y-4">
      <MemoryBreakdownBars formats={formats} />
      <GrowthProjectionChart growth={growth} />
    </div>
  );
}
