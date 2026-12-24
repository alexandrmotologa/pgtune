"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BookmarkCheck,
  BookmarkPlus,
  Download,
  Loader2,
  Play,
  RotateCcw,
} from "lucide-react";
import { DdlCopyCard } from "@/components/DdlCopyCard";
import { MetricsDeltaTable } from "@/components/MetricsDeltaTable";
import { PlanTreeView } from "@/components/PlanTreeView";
import {
  fetchExperimentsCatalog,
  fetchSavedRuns,
  runExperimentComparison,
  saveBenchmarkRun,
} from "@/lib/api";
import { exportRunsCsv, formatMs, shortPgVersion, sourceLabel } from "@/lib/format";
import type {
  ExperimentId,
  ExperimentMeta,
  ExperimentOptions,
  ExperimentRunParams,
  ExperimentRunResponse,
  SavedRunRecord,
} from "@/lib/types";

const DEFAULT_PARAMS: ExperimentRunParams = {
  tenant_id: "tenant_rare",
  error_code: "ERR-402",
  target_date: "2026-06-15",
  days_back: 120,
  ef_search: 10,
  iterative_scan: "relaxed_order",
  limit: 10,
};

function syncUrlParams(expId: ExperimentId, p: ExperimentRunParams): void {
  if (typeof window === "undefined") return;
  const qs = new URLSearchParams();
  qs.set("exp", expId);
  qs.set("tenant", p.tenant_id);
  qs.set("code", p.error_code);
  qs.set("date", p.target_date);
  qs.set("days", String(p.days_back));
  qs.set("ef", String(p.ef_search));
  qs.set("scan", p.iterative_scan);
  qs.set("limit", String(p.limit));
  const nextUrl = `${window.location.pathname}?${qs.toString()}`;
  window.history.replaceState(null, "", nextUrl);
}

function readInitialState(
  catalog: ExperimentMeta[],
  opts: ExperimentOptions,
): { expId: ExperimentId; params: ExperimentRunParams } {
  const fallback: { expId: ExperimentId; params: ExperimentRunParams } = {
    expId: "hnsw-iterative",
    params: { ...DEFAULT_PARAMS },
  };
  if (typeof window === "undefined") return fallback;

  const qs = new URLSearchParams(window.location.search);
  const rawExp = qs.get("exp");
  const matchedExp = catalog.find((e) => e.id === rawExp);
  const expId: ExperimentId = matchedExp ? matchedExp.id : fallback.expId;

  const params: ExperimentRunParams = {
    ...DEFAULT_PARAMS,
    ...(matchedExp?.default_params ?? {}),
  };

  const tenant = qs.get("tenant");
  if (tenant && opts.tenants.some((t) => t.id === tenant)) {
    params.tenant_id = tenant;
  }
  const code = qs.get("code");
  if (code && opts.error_codes.includes(code)) {
    params.error_code = code;
  }
  const dateParam = qs.get("date");
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    params.target_date = dateParam;
  }
  const days = Number(qs.get("days"));
  if (opts.days_back.includes(days)) {
    params.days_back = days;
  }
  const ef = Number(qs.get("ef"));
  if (opts.ef_search.includes(ef)) {
    params.ef_search = ef;
  }
  const scan = qs.get("scan");
  if (scan === "relaxed_order" || scan === "strict_order") {
    params.iterative_scan = scan;
  }
  const limit = Number(qs.get("limit"));
  if (opts.limits.includes(limit)) {
    params.limit = limit;
  }

  return { expId, params };
}

export default function PlanLabPage() {
  const [experiments, setExperiments] = useState<ExperimentMeta[]>([]);
  const [options, setOptions] = useState<ExperimentOptions | null>(null);
  const [selectedId, setSelectedId] = useState<ExperimentId>("hnsw-iterative");
  const [params, setParams] = useState<ExperimentRunParams>(DEFAULT_PARAMS);
  const [result, setResult] = useState<ExperimentRunResponse | null>(null);
  const [runs, setRuns] = useState<SavedRunRecord[]>([]);
  const [runsStorage, setRunsStorage] = useState<string>("memory");
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedMeta = experiments.find((e) => e.id === selectedId) ?? null;

  const executeRun = useCallback(
    async (expId: ExperimentId, runParams: ExperimentRunParams, updateUrl = true) => {
      setRunning(true);
      setError(null);
      setSavedNotice(null);
      if (updateUrl) {
        syncUrlParams(expId, runParams);
      }
      try {
        const data = await runExperimentComparison(expId, runParams);
        setResult(data);
        if (data.source === "snapshot") {
          setParams((prev) => ({ ...prev, ...data.params }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to run experiment.");
      } finally {
        setRunning(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    Promise.all([fetchExperimentsCatalog(), fetchSavedRuns(12)])
      .then(([catalog, saved]) => {
        if (!active) return;
        setExperiments(catalog.experiments);
        setOptions(catalog.options);
        setRuns(saved.runs);
        setRunsStorage(saved.storage);
        setLoadingCatalog(false);

        const initial = readInitialState(catalog.experiments, catalog.options);
        setSelectedId(initial.expId);
        setParams(initial.params);
        void executeRun(initial.expId, initial.params, false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load experiment catalog.");
        setLoadingCatalog(false);
      });
    return () => {
      active = false;
    };
  }, [executeRun]);

  async function handleSelectExperiment(id: ExperimentId) {
    const meta = experiments.find((e) => e.id === id);
    const nextParams: ExperimentRunParams = {
      ...DEFAULT_PARAMS,
      ...(meta?.default_params ?? {}),
    };
    setSelectedId(id);
    setParams(nextParams);
    await executeRun(id, nextParams);
  }

  async function handleReloadSavedRun(run: SavedRunRecord) {
    const nextParams: ExperimentRunParams = {
      ...DEFAULT_PARAMS,
      ...run.params,
    };
    setSelectedId(run.experiment_id);
    setParams(nextParams);
    await executeRun(run.experiment_id, nextParams);
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function handleSaveRun() {
    if (!result || !selectedMeta) return;
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const effectiveParams = result.params;
      const descriptor =
        result.experiment_id === "gin-tsvector"
          ? `${effectiveParams.error_code}, LIMIT ${effectiveParams.limit}`
          : result.experiment_id === "gist-daterange"
            ? `${effectiveParams.target_date}, LIMIT ${effectiveParams.limit}`
            : result.experiment_id === "hnsw-iterative"
              ? `${effectiveParams.tenant_id}, ef=${effectiveParams.ef_search}, ${effectiveParams.iterative_scan}`
              : `${effectiveParams.tenant_id}, LIMIT ${effectiveParams.limit}`;
      const label = `${selectedMeta.short_title} (${descriptor})`;
      const created = await saveBenchmarkRun({
        experiment_id: result.experiment_id,
        label,
        source: result.source,
        params: { ...effectiveParams },
        baseline_ms: result.baseline.execution_time_ms,
        tuned_ms: result.tuned.execution_time_ms,
        baseline_buffers: result.baseline.total_buffers,
        tuned_buffers: result.tuned.total_buffers,
        recall_at_k: result.recall ? result.recall.tuned_recall : null,
        summary: {
          baseline_scan: result.baseline.primary_scan_type,
          tuned_scan: result.tuned.primary_scan_type,
        },
      });
      setRuns((prev) => [created, ...prev].slice(0, 12));
      setRunsStorage(created.storage);
      setSavedNotice(
        created.storage === "memory"
          ? "Saved to session memory (connect PostgreSQL for persistent history)."
          : "Saved to PostgreSQL run history.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save run.");
    } finally {
      setSaving(false);
    }
  }

  const controls = selectedMeta?.controls ?? [];
  const isLive = result?.source === "live_postgres" || result?.source === "live_rpc";
  const policyMin = options?.policy_date_min ?? "2025-01-01";
  const policyMax = options?.policy_date_max ?? "2026-08-20";

  const baselineSubtitle =
    selectedMeta && result
      ? result.experiment_id === "hnsw-iterative"
        ? `ef_search = ${result.params.ef_search} · iterative_scan = off`
        : result.experiment_id === "gin-tsvector"
          ? `ILIKE '%${result.params.error_code}%' (Seq Scan)`
          : selectedMeta.baseline_label
      : selectedMeta?.baseline_label ?? "";

  const tunedSubtitle =
    selectedMeta && result
      ? result.experiment_id === "hnsw-iterative"
        ? `ef_search = ${result.params.ef_search} · iterative_scan = ${result.params.iterative_scan}`
        : result.experiment_id === "gin-tsvector"
          ? `GIN tsvector @@ plainto_tsquery('${result.params.error_code}')`
          : selectedMeta.tuned_label
      : selectedMeta?.tuned_label ?? "";

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <h1
            className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ink)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            PostgreSQL &amp; pgvector Query Plan Lab
          </h1>
          <p className="text-sm text-[var(--muted)] leading-relaxed">
            Run five allowlisted, read-only <code className="font-mono text-xs text-[var(--ink)]">EXPLAIN (ANALYZE, BUFFERS)</code> experiments side by side. Inspect scan types, buffer hits, heap fetches, and HNSW filter starvation.
          </p>
        </div>

        {result && (
          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            <span
              className={`bp-control inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs font-mono ${
                isLive
                  ? "bg-[var(--emerald-soft)] text-[var(--emerald)] border-[#a7f3d0]"
                  : "bg-[var(--amber-soft)] text-[var(--amber)] border-[#fde68a]"
              }`}
            >
              {sourceLabel(result.source)}
            </span>
            <span className="bp-control px-2 py-1 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--muted)]">
              {shortPgVersion(result.pg_version)}
            </span>
            {result.pgvector_version && (
              <span className="bp-control px-2 py-1 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--muted)]">
                pgvector {result.pgvector_version}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Experiment Selector Strip */}
      <div className="bp-panel p-2 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Lab experiments">
        {loadingCatalog ? (
          <div className="px-3 py-2 text-xs text-[var(--muted)] inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            Loading experiments...
          </div>
        ) : (
          experiments.map((exp) => {
            const active = exp.id === selectedId;
            return (
              <button
                key={exp.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => void handleSelectExperiment(exp.id)}
                className={`bp-control px-3 py-2 rounded text-xs sm:text-sm font-medium border transition-colors cursor-pointer ${
                  active
                    ? "bg-[var(--pg-blue)] text-white border-[var(--pg-blue)] shadow-xs"
                    : "bg-[var(--bg-surface)] text-[var(--ink)] border-transparent hover:bg-[var(--bg-subtle)]"
                }`}
              >
                {exp.short_title}
              </button>
            );
          })
        )}
      </div>

      {/* Parameter Control Bar */}
      {selectedMeta && options && (
        <div className="bp-panel p-4 flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1 min-w-0">
            {controls.includes("tenant_id") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                Tenant Selectivity
                <select
                  value={params.tenant_id}
                  onChange={(e) => setParams((p) => ({ ...p, tenant_id: e.target.value }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.selectivity})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {controls.includes("error_code") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                Error Code Token
                <select
                  value={params.error_code}
                  onChange={(e) => setParams((p) => ({ ...p, error_code: e.target.value }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.error_codes.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {controls.includes("target_date") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                Lookup Date ({policyMin} to {policyMax})
                <input
                  type="date"
                  min={policyMin}
                  max={policyMax}
                  value={params.target_date}
                  onChange={(e) => setParams((p) => ({ ...p, target_date: e.target.value }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                />
              </label>
            )}

            {controls.includes("days_back") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                Lookback Window
                <select
                  value={params.days_back}
                  onChange={(e) => setParams((p) => ({ ...p, days_back: Number(e.target.value) }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.days_back.map((d) => (
                    <option key={d} value={d}>
                      Last {d} days
                    </option>
                  ))}
                </select>
              </label>
            )}

            {controls.includes("ef_search") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                hnsw.ef_search
                <select
                  value={params.ef_search}
                  onChange={(e) => setParams((p) => ({ ...p, ef_search: Number(e.target.value) }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.ef_search.map((ef) => (
                    <option key={ef} value={ef}>
                      {ef}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {controls.includes("iterative_scan") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                Tuned iterative_scan
                <select
                  value={params.iterative_scan}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      iterative_scan: e.target.value as "relaxed_order" | "strict_order",
                    }))
                  }
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.iterative_scan.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {controls.includes("limit") && (
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--muted)]">
                LIMIT K
                <select
                  value={params.limit}
                  onChange={(e) => setParams((p) => ({ ...p, limit: Number(e.target.value) }))}
                  className="h-9 px-2.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--ink)]"
                >
                  {options.limits.map((lim) => (
                    <option key={lim} value={lim}>
                      {lim} rows
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={running}
              onClick={() => void executeRun(selectedId, params)}
              className="bp-control h-9 px-4 inline-flex items-center gap-1.5 rounded bg-[var(--pg-blue)] hover:bg-[#1e40af] disabled:opacity-60 text-white text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            >
              {running ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{running ? "Running..." : "Run A/B Comparison"}</span>
            </button>

            <button
              type="button"
              disabled={!result || saving}
              onClick={() => void handleSaveRun()}
              className="bp-control h-9 px-3 inline-flex items-center gap-1.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 text-[var(--ink)] text-xs sm:text-sm font-medium transition-colors cursor-pointer"
            >
              {savedNotice ? (
                <BookmarkCheck className="w-4 h-4 text-[var(--emerald)]" aria-hidden="true" />
              ) : (
                <BookmarkPlus className="w-4 h-4 text-[var(--muted)]" aria-hidden="true" />
              )}
              <span>{saving ? "Saving..." : "Save Run"}</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="bp-panel p-3.5 bg-[var(--crimson-soft)] border-[#fecaca] text-[var(--crimson)] text-sm flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {savedNotice && (
        <div
          role="status"
          className="bp-panel px-4 py-2.5 bg-[var(--emerald-soft)] border-[#a7f3d0] text-[var(--emerald)] text-xs font-medium"
        >
          {savedNotice}
        </div>
      )}

      {/* Split Plan Tree Comparator */}
      {result && selectedMeta && (
        <div className="space-y-6">
          {result.notes.length > 0 && (
            <div className="bp-panel px-4 py-2.5 bg-[var(--bg-subtle)] text-xs text-[var(--muted)] space-y-1">
              {result.notes.map((note) => (
                <div key={note}>{note}</div>
              ))}
            </div>
          )}

          {result.ground_truth && (
            <div className="bp-panel px-4 py-3 bg-[var(--bg-surface)] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="bp-control font-mono px-2 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--rule)] text-[var(--ink)] font-medium">
                  Exact Seq Scan Reference
                </span>
                <span className="text-[var(--muted)]">
                  Ground truth used to compute Recall@{result.recall?.k ?? result.params.limit}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[var(--ink)]">
                <span>exec <strong>{formatMs(result.ground_truth.execution_time_ms)}</strong></span>
                <span>buffers <strong>{result.ground_truth.total_buffers.toLocaleString("en-US")}</strong></span>
                <span>cost <strong>{result.ground_truth.total_cost.toFixed(2)}</strong></span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <PlanTreeView
              title="Baseline Plan"
              subtitle={baselineSubtitle}
              variant="baseline"
              plan={result.baseline}
              sql={result.baseline_sql}
              rawPlan={result.baseline_raw_plan}
              starved={result.recall?.baseline_starved}
              returnedNote={
                result.recall
                  ? result.recall.baseline_starved
                    ? `Row starvation: returned ${result.recall.baseline_returned} of ${result.recall.ground_truth_count} expected rows (Recall@${result.recall.k}: ${(result.recall.baseline_recall * 100).toFixed(0)}%).`
                    : `Returned ${result.recall.baseline_returned} of ${result.recall.ground_truth_count} expected rows (Recall@${result.recall.k}: ${(result.recall.baseline_recall * 100).toFixed(0)}%).`
                  : undefined
              }
            />
            <PlanTreeView
              title="Tuned Plan"
              subtitle={tunedSubtitle}
              variant="tuned"
              plan={result.tuned}
              sql={result.tuned_sql}
              rawPlan={result.tuned_raw_plan}
              starved={result.recall?.tuned_starved}
              returnedNote={
                result.recall
                  ? result.recall.tuned_starved
                    ? `Returned ${result.recall.tuned_returned} of ${result.recall.ground_truth_count} expected rows (Recall@${result.recall.k}: ${(result.recall.tuned_recall * 100).toFixed(0)}%).`
                    : `Full result set recovered: ${result.recall.tuned_returned} of ${result.recall.ground_truth_count} rows (Recall@${result.recall.k}: ${(result.recall.tuned_recall * 100).toFixed(0)}%).`
                  : undefined
              }
            />
          </div>

          <MetricsDeltaTable
            baseline={result.baseline}
            tuned={result.tuned}
            delta={result.delta}
            recall={result.recall}
          />

          {/* Explanation & DDL */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bp-panel p-5 space-y-3">
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Why This Happened
              </h2>
              <p className="text-sm text-[var(--muted)] leading-relaxed">
                {selectedMeta.why_it_happens}
              </p>
              <div className="pt-3 border-t border-[var(--rule)]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink)] mb-1">
                  Production Takeaway
                </h3>
                <p className="text-sm text-[var(--ink)] leading-relaxed">
                  {selectedMeta.takeaway}
                </p>
              </div>
            </div>

            <DdlCopyCard
              title="Recommended Index / Config DDL"
              category={selectedMeta.category}
              description={selectedMeta.summary}
              sql={selectedMeta.tuned_ddl}
            />
          </div>
        </div>
      )}

      {/* Saved Benchmark Runs */}
      <section className="bp-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-[var(--ink)]">Saved Benchmark Runs</h2>
            <span className="bp-control text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--rule)] text-[var(--muted)]">
              {runsStorage === "memory" ? "Session memory" : "PostgreSQL"}
            </span>
          </div>
          <button
            type="button"
            disabled={runs.length === 0}
            onClick={() => exportRunsCsv(runs)}
            className="bp-control inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 text-xs font-medium text-[var(--ink)] cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[var(--muted)]" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
        </div>

        {runs.length === 0 ? (
          <div className="p-5 text-xs text-[var(--muted)]">
            No saved runs yet. Click <strong>Save Run</strong> after executing an experiment to record its latency, buffer counts, and recall for comparison or CSV export.
          </div>
        ) : (
          <div className="overflow-x-auto bp-scroll">
            <table className="w-full text-xs border-collapse font-mono tabular-nums">
              <thead>
                <tr className="border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--muted)]">
                  <th className="text-left px-4 py-2 font-medium font-sans">Run Label</th>
                  <th className="text-left px-4 py-2 font-medium font-sans">Source</th>
                  <th className="text-right px-4 py-2 font-medium">Baseline</th>
                  <th className="text-right px-4 py-2 font-medium">Tuned</th>
                  <th className="text-right px-4 py-2 font-medium">Buffers (A → B)</th>
                  <th className="text-right px-4 py-2 font-medium">Recall</th>
                  <th className="text-right px-4 py-2 font-medium font-sans">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--bg-subtle)]">
                {runs.map((r) => (
                  <tr key={r.id} className="hover:bg-[var(--bg-drafting)]/60">
                    <td className="px-4 py-2.5 font-sans font-medium text-[var(--ink)]">{r.label}</td>
                    <td className="px-4 py-2.5 text-[var(--muted)]">{sourceLabel(r.source)}</td>
                    <td className="px-4 py-2.5 text-right text-[var(--muted)]">{formatMs(r.baseline_ms)}</td>
                    <td className="px-4 py-2.5 text-right text-[var(--ink)] font-semibold">{formatMs(r.tuned_ms)}</td>
                    <td className="px-4 py-2.5 text-right text-[var(--ink)]">
                      {r.baseline_buffers.toLocaleString("en-US")} → {r.tuned_buffers.toLocaleString("en-US")}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--emerald)] font-medium">
                      {r.recall_at_k !== null ? `${(r.recall_at_k * 100).toFixed(0)}%` : "—"}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => void handleReloadSavedRun(r)}
                        className="bp-control inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[11px] font-sans font-medium text-[var(--ink)] cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3 text-[var(--muted)]" aria-hidden="true" />
                        <span>Reload<span className="sr-only"> {r.label}</span></span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
