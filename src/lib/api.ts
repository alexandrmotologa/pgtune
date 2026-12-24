import type {
  CapabilitiesResponse,
  ExperimentId,
  ExperimentRunParams,
  ExperimentRunResponse,
  ExperimentsCatalogResponse,
  MemoryEstimateResponse,
  RunsListResponse,
  SavedRunRecord,
} from "./types";

const BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: string };
      if (typeof body.detail === "string" && body.detail.trim()) {
        message = body.detail;
      }
    } catch {
      // keep generic message
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchCapabilities(): Promise<CapabilitiesResponse> {
  return requestJson<CapabilitiesResponse>("/api/capabilities");
}

export function fetchExperimentsCatalog(): Promise<ExperimentsCatalogResponse> {
  return requestJson<ExperimentsCatalogResponse>("/api/experiments");
}

export function runExperimentComparison(
  experimentId: ExperimentId,
  params: ExperimentRunParams,
): Promise<ExperimentRunResponse> {
  return requestJson<ExperimentRunResponse>(`/api/experiments/${experimentId}/run`, {
    method: "POST",
    body: JSON.stringify(params),
  });
}

export function estimateVectorMemory(input: {
  vectors: number;
  dimensions: number;
  hnsw_m: number;
  monthly_growth_pct: number;
  projection_months: number;
}): Promise<MemoryEstimateResponse> {
  return requestJson<MemoryEstimateResponse>("/api/memory/estimate", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchSavedRuns(limit = 30): Promise<RunsListResponse> {
  return requestJson<RunsListResponse>(`/api/runs?limit=${limit}`);
}

export function saveBenchmarkRun(payload: {
  experiment_id: ExperimentId;
  label: string;
  source: "live_postgres" | "live_rpc" | "snapshot";
  params: Record<string, unknown>;
  baseline_ms: number;
  tuned_ms: number;
  baseline_buffers: number;
  tuned_buffers: number;
  recall_at_k: number | null;
  summary: Record<string, unknown>;
}): Promise<SavedRunRecord> {
  return requestJson<SavedRunRecord>("/api/runs", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
