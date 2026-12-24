import type { DataSource, SavedRunRecord } from "./types";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** idx;
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value % 1_000_000 === 0 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value % 1_000 === 0 ? 0 : 1)}K`;
  return value.toLocaleString("en-US");
}

export function formatMs(ms: number): string {
  if (ms >= 100) return `${ms.toFixed(1)} ms`;
  if (ms >= 1) return `${ms.toFixed(2)} ms`;
  return `${ms.toFixed(3)} ms`;
}

export function sourceLabel(source: DataSource): string {
  if (source === "live_postgres") return "Live PostgreSQL";
  if (source === "live_rpc") return "Live PostgreSQL RPC";
  return "Measured Snapshot";
}

export function shortPgVersion(raw: string): string {
  const match = raw.match(/PostgreSQL\s+[\d.]+/i);
  return match ? match[0] : "PostgreSQL";
}

function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportRunsCsv(runs: SavedRunRecord[]): void {
  const headers = [
    "created_at",
    "experiment_id",
    "label",
    "source",
    "baseline_ms",
    "tuned_ms",
    "baseline_buffers",
    "tuned_buffers",
    "recall_at_k",
  ];
  const rows = runs.map((run) =>
    [
      run.created_at,
      run.experiment_id,
      run.label,
      run.source,
      run.baseline_ms,
      run.tuned_ms,
      run.baseline_buffers,
      run.tuned_buffers,
      run.recall_at_k ?? "",
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  const csv = [headers.join(","), ...rows].join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pgtune-benchmark-runs.csv";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
