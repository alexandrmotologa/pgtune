"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { MemoryChart } from "@/components/MemoryChart";
import { estimateVectorMemory } from "@/lib/api";
import { formatBytes, formatCompactNumber } from "@/lib/format";
import type { MemoryEstimateResponse } from "@/lib/types";

const DIMENSIONS = [384, 768, 1024, 1536, 3072];
const VECTOR_PRESETS = [10_000, 100_000, 1_000_000, 5_000_000, 10_000_000, 50_000_000];
const MIN_VEC = 10_000;
const MAX_VEC = 50_000_000;
const LOG_MIN = Math.log10(MIN_VEC);
const LOG_MAX = Math.log10(MAX_VEC);

function vectorsToSlider(v: number): number {
  const clamped = Math.max(MIN_VEC, Math.min(MAX_VEC, v));
  return Math.round(((Math.log10(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000);
}

function sliderToVectors(pos: number): number {
  const raw = 10 ** (LOG_MIN + (pos / 1000) * (LOG_MAX - LOG_MIN));
  const step = raw < 100_000 ? 1_000 : raw < 1_000_000 ? 10_000 : raw < 10_000_000 ? 100_000 : 500_000;
  return Math.max(MIN_VEC, Math.min(MAX_VEC, Math.round(raw / step) * step));
}

export default function MemoryEstimatorPage() {
  const [vectors, setVectors] = useState(1_000_000);
  const [dimensions, setDimensions] = useState(1536);
  const [hnswM, setHnswM] = useState(16);
  const [monthlyGrowthPct, setMonthlyGrowthPct] = useState(10);
  const [projectionMonths, setProjectionMonths] = useState(12);
  const [estimate, setEstimate] = useState<MemoryEstimateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      estimateVectorMemory({
        vectors,
        dimensions,
        hnsw_m: hnswM,
        monthly_growth_pct: monthlyGrowthPct,
        projection_months: projectionMonths,
      })
        .then((res) => {
          if (active) {
            setEstimate(res);
            setLoading(false);
          }
        })
        .catch((err) => {
          if (active) {
            setError(err instanceof Error ? err.message : "Failed to compute memory estimate.");
            setLoading(false);
          }
        });
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [vectors, dimensions, hnswM, monthlyGrowthPct, projectionMonths]);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 max-w-3xl">
        <h1
          className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ink)]"
          style={{ fontFamily: "var(--font-display)" }}
        >
          Vector Index RAM &amp; Scaling Estimator
        </h1>
        <p className="text-sm text-[var(--muted)] leading-relaxed">
          Compare <code className="font-mono text-xs text-[var(--ink)]">float32</code>, <code className="font-mono text-xs text-[var(--ink)]">halfvec</code>, estimated <code className="font-mono text-xs text-[var(--ink)]">int8</code> SQ, and <code className="font-mono text-xs text-[var(--ink)]">binary</code> storage in binary <code className="font-mono text-xs text-[var(--ink)]">GiB</code>, including HNSW graph edges (<code className="font-mono text-xs text-[var(--ink)]">m * 2 * 8</code> B/vec) and PostgreSQL page overhead (1.15x).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Controls Column */}
        <section className="bp-panel p-5 space-y-5 lg:col-span-4">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="vec-slider" className="font-medium text-[var(--ink)]">
                Vectors (N, log scale)
              </label>
              <span className="font-mono tabular-nums font-semibold text-[var(--pg-blue)]">
                {formatCompactNumber(vectors)}
              </span>
            </div>
            <input
              id="vec-slider"
              type="range"
              min={0}
              max={1000}
              step={1}
              value={vectorsToSlider(vectors)}
              onChange={(e) => setVectors(sliderToVectors(Number(e.target.value)))}
              className="bp-range"
            />
            <label className="sr-only" htmlFor="vec-input">
              Exact vector count
            </label>
            <input
              id="vec-input"
              type="number"
              min={MIN_VEC}
              max={MAX_VEC}
              step={10_000}
              value={vectors}
              onChange={(e) => {
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed)) {
                  setVectors(Math.max(MIN_VEC, Math.min(MAX_VEC, Math.round(parsed))));
                }
              }}
              className="w-full h-8 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono tabular-nums text-[var(--ink)]"
            />
            <div className="flex flex-wrap gap-1.5">
              {VECTOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setVectors(preset)}
                  className={`bp-control px-2 py-1 rounded border text-[11px] font-mono cursor-pointer transition-colors ${
                    vectors === preset
                      ? "bg-[var(--pg-blue-soft)] text-[var(--pg-blue)] border-[#bfdbfe]"
                      : "bg-[var(--bg-surface)] text-[var(--muted)] border-[var(--rule)] hover:text-[var(--ink)]"
                  }`}
                >
                  {formatCompactNumber(preset)}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-[var(--ink)]">Dimensions (D)</span>
            <div className="flex flex-wrap gap-1.5">
              {DIMENSIONS.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDimensions(d)}
                  className={`bp-control px-2.5 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors ${
                    dimensions === d
                      ? "bg-[var(--pg-blue)] text-white border-[var(--pg-blue)]"
                      : "bg-[var(--bg-surface)] text-[var(--ink)] border-[var(--rule)] hover:bg-[var(--bg-subtle)]"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="m-slider" className="font-medium text-[var(--ink)]">
                HNSW m (edges per node)
              </label>
              <span className="font-mono tabular-nums font-semibold text-[var(--ink)]">{hnswM}</span>
            </div>
            <input
              id="m-slider"
              type="range"
              min={8}
              max={64}
              step={4}
              value={hnswM}
              onChange={(e) => setHnswM(Number(e.target.value))}
              className="bp-range"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="growth-slider" className="font-medium text-[var(--ink)]">
                Monthly Corpus Growth
              </label>
              <span className="font-mono tabular-nums font-semibold text-[var(--ink)]">
                {monthlyGrowthPct}%
              </span>
            </div>
            <input
              id="growth-slider"
              type="range"
              min={0}
              max={50}
              step={1}
              value={monthlyGrowthPct}
              onChange={(e) => setMonthlyGrowthPct(Number(e.target.value))}
              className="bp-range"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <label htmlFor="horizon-slider" className="font-medium text-[var(--ink)]">
                Projection Horizon
              </label>
              <span className="font-mono tabular-nums font-semibold text-[var(--ink)]">
                {projectionMonths} months
              </span>
            </div>
            <input
              id="horizon-slider"
              type="range"
              min={0}
              max={36}
              step={3}
              value={projectionMonths}
              onChange={(e) => setProjectionMonths(Number(e.target.value))}
              className="bp-range"
            />
          </div>

          {estimate && (
            <div className="pt-4 border-t border-[var(--rule)] space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <CheckCircle2 className="w-4 h-4 text-[var(--emerald)] shrink-0" aria-hidden="true" />
                <span>{estimate.recommended_tier}</span>
              </div>
              <p className="text-[var(--muted)] leading-relaxed">{estimate.rationale}</p>
              <p className="font-mono tabular-nums text-[var(--ink)]">
                Month {estimate.projection_months}: {formatCompactNumber(estimate.projected_vectors)} vectors
              </p>
            </div>
          )}
        </section>

        {/* Results Column */}
        <div className="lg:col-span-8 space-y-4 min-w-0">
          {error && (
            <div role="alert" className="bp-panel p-4 bg-[var(--crimson-soft)] border-[#fecaca] text-sm text-[var(--crimson)]">
              {error}
            </div>
          )}

          {loading && !estimate && (
            <div className="bp-panel p-8 flex items-center justify-center gap-2 text-sm text-[var(--muted)]">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              Calculating vector footprint...
            </div>
          )}

          {estimate && (
            <>
              {estimate.warnings.map((w) => (
                <div
                  key={w}
                  className="bp-panel p-3.5 bg-[var(--amber-soft)] border-[#fde68a] text-[var(--amber)] text-xs sm:text-sm flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{w}</span>
                </div>
              ))}

              <MemoryChart formats={estimate.formats} growth={estimate.growth_projection} />

              <div className="bp-panel overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)]">
                  <h2 className="text-sm font-semibold text-[var(--ink)]">
                    Suggested Memory Tiers
                  </h2>
                </div>
                <div className="overflow-x-auto bp-scroll">
                  <table className="w-full text-xs sm:text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--muted)] font-mono">
                        <th className="text-left px-4 py-2.5 font-medium">Format</th>
                        <th className="text-right px-4 py-2.5 font-medium">Index RAM</th>
                        <th className="text-right px-4 py-2.5 font-medium">Rescore Source</th>
                        <th className="text-right px-4 py-2.5 font-medium">Projected</th>
                        <th className="text-left px-4 py-2.5 font-medium font-sans">Target Instance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--bg-subtle)] font-mono tabular-nums text-xs">
                      {estimate.formats.map((fmt, idx) => {
                        const last = estimate.growth_projection[estimate.growth_projection.length - 1];
                        const projBytes =
                          fmt.id === "float32"
                            ? last.float32_bytes
                            : fmt.id === "halfvec"
                              ? last.halfvec_bytes
                              : fmt.id === "int8"
                                ? last.int8_bytes
                                : last.binary_bytes;
                        return (
                          <tr key={fmt.id} className="hover:bg-[var(--bg-drafting)]/60">
                            <th scope="row" className="text-left px-4 py-2.5 font-sans font-medium text-[var(--ink)]">
                              {fmt.label}
                            </th>
                            <td className="px-4 py-2.5 text-right text-[var(--ink)] font-semibold whitespace-nowrap">
                              {formatBytes(fmt.total_bytes)}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[var(--muted)] whitespace-nowrap">
                              {fmt.rescore_source_bytes > 0
                                ? `+ ${formatBytes(fmt.rescore_source_bytes)}`
                                : "—"}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[var(--muted)] whitespace-nowrap">
                              {formatBytes(projBytes)}
                            </td>
                            <td className="px-4 py-2.5 font-sans text-[var(--muted)]">
                              {estimate.cloud_ram_tiers[idx]?.suggested_node}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
