"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Search } from "lucide-react";
import { DdlCopyCard } from "@/components/DdlCopyCard";
import { fetchSavedRuns } from "@/lib/api";
import { DDL_SNIPPETS, GUC_REFERENCE, INDEX_MATRIX } from "@/lib/cheatsheet";
import { exportRunsCsv } from "@/lib/format";
import type { SavedRunRecord } from "@/lib/types";

const CATEGORIES = ["All", "B-Tree", "Covering", "GIN", "GiST", "HNSW"];

export default function CheatsheetPage() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [runs, setRuns] = useState<SavedRunRecord[]>([]);

  useEffect(() => {
    fetchSavedRuns(100)
      .then((res) => setRuns(res.runs))
      .catch(() => setRuns([]));
  }, []);

  const needle = query.trim().toLowerCase();

  const filteredMatrix = useMemo(
    () =>
      INDEX_MATRIX.filter(
        (row) =>
          !needle ||
          `${row.indexType} ${row.bestFor} ${row.operators} ${row.weakness}`.toLowerCase().includes(needle),
      ),
    [needle],
  );

  const filteredSnippets = useMemo(
    () =>
      DDL_SNIPPETS.filter((s) => {
        const matchCat = category === "All" || s.category === category;
        const matchText =
          !needle || `${s.title} ${s.description} ${s.sql} ${s.category}`.toLowerCase().includes(needle);
        return matchCat && matchText;
      }),
    [category, needle],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <h1
            className="text-2xl sm:text-3xl font-semibold tracking-tight text-[var(--ink)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            Index Selection &amp; Tuning Reference
          </h1>
          <p className="text-sm text-[var(--muted)] leading-relaxed">
            Compare PostgreSQL and <code className="font-mono text-xs text-[var(--ink)]">pgvector</code> index families, copy tested DDL templates, and export saved benchmark runs.
          </p>
        </div>

        <button
          type="button"
          disabled={runs.length === 0}
          onClick={() => exportRunsCsv(runs)}
          className="bp-control h-9 px-3 inline-flex items-center gap-1.5 rounded border border-[var(--rule)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] disabled:opacity-45 text-xs sm:text-sm font-medium text-[var(--ink)] cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5 text-[var(--muted)]" aria-hidden="true" />
          <span>Export Saved Runs ({runs.length})</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bp-panel p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search index types, operators, or DDL..."
            aria-label="Search index reference"
            className="w-full h-9 pl-9 pr-3 rounded border border-[var(--rule)] bg-[var(--bg-surface)] text-xs sm:text-sm text-[var(--ink)]"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto bp-scroll">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`bp-control px-2.5 py-1.5 rounded border text-xs font-medium cursor-pointer transition-colors ${
                category === cat
                  ? "bg-[var(--pg-blue)] text-white border-[var(--pg-blue)]"
                  : "bg-[var(--bg-surface)] text-[var(--muted)] border-[var(--rule)] hover:text-[var(--ink)]"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Index Comparison Matrix */}
      <section className="bp-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)]">
          <h2 className="text-sm font-semibold text-[var(--ink)]">Index Family Comparison</h2>
        </div>
        <div className="overflow-x-auto bp-scroll">
          <table className="w-full text-xs sm:text-sm border-collapse min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--muted)] font-mono">
                <th className="text-left px-4 py-2.5 font-medium">Index</th>
                <th className="text-left px-4 py-2.5 font-medium">Best For</th>
                <th className="text-left px-4 py-2.5 font-medium">Operators</th>
                <th className="text-left px-4 py-2.5 font-medium">Trade-off</th>
                <th className="text-left px-4 py-2.5 font-medium">Write Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--bg-subtle)]">
              {filteredMatrix.map((row) => (
                <tr key={row.indexType} className="hover:bg-[var(--bg-drafting)]/60 align-top">
                  <th scope="row" className="text-left px-4 py-3 font-mono font-semibold text-[var(--ink)] whitespace-nowrap">
                    {row.indexType}
                  </th>
                  <td className="px-4 py-3 text-[var(--ink)]">{row.bestFor}</td>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--pg-blue)]">{row.operators}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{row.weakness}</td>
                  <td className="px-4 py-3 text-[var(--muted)] whitespace-nowrap">{row.writeOverhead}</td>
                </tr>
              ))}
              {filteredMatrix.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-xs text-[var(--muted)]">
                    No matching index families found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* DDL Snippets Grid */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-[var(--ink)]">Copyable PostgreSQL DDL Templates</h2>
        {filteredSnippets.length === 0 ? (
          <div className="bp-panel p-6 text-xs text-[var(--muted)]">
            No DDL snippets match your current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {filteredSnippets.map((snippet) => (
              <DdlCopyCard
                key={snippet.id}
                title={snippet.title}
                category={snippet.category}
                description={snippet.description}
                sql={snippet.sql}
              />
            ))}
          </div>
        )}
      </section>

      {/* GUC Reference */}
      <section className="bp-panel overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--rule)] bg-[var(--bg-drafting)]">
          <h2 className="text-sm font-semibold text-[var(--ink)]">Key Planner &amp; pgvector GUCs</h2>
        </div>
        <div className="overflow-x-auto bp-scroll">
          <table className="w-full text-xs sm:text-sm border-collapse min-w-[600px]">
            <thead>
              <tr className="border-b border-[var(--rule)] text-[11px] uppercase tracking-wider text-[var(--muted)] font-mono">
                <th className="text-left px-4 py-2.5 font-medium">Parameter</th>
                <th className="text-left px-4 py-2.5 font-medium">Scope</th>
                <th className="text-left px-4 py-2.5 font-medium">Effect</th>
                <th className="text-left px-4 py-2.5 font-medium">Guidance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--bg-subtle)]">
              {GUC_REFERENCE.map((guc) => (
                <tr key={guc.parameter} className="hover:bg-[var(--bg-drafting)]/60 align-top">
                  <th scope="row" className="text-left px-4 py-3 font-mono font-semibold text-[var(--pg-blue)] whitespace-nowrap">
                    {guc.parameter}
                  </th>
                  <td className="px-4 py-3 font-mono text-xs text-[var(--muted)] whitespace-nowrap">{guc.scope}</td>
                  <td className="px-4 py-3 text-[var(--ink)]">{guc.effect}</td>
                  <td className="px-4 py-3 text-[var(--muted)]">{guc.guidance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
