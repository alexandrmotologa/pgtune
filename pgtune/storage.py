"""Execution adapters (direct Postgres, HTTPS RPC, measured snapshots) and run history."""

from __future__ import annotations

import logging
import threading
import uuid
from collections import deque
from datetime import UTC, datetime
from typing import Any

import httpx
from pydantic import BaseModel, Field

from pgtune.config import Settings
from pgtune.experiments import ExperimentRunRequest
from pgtune.plan_parser import (
    ParsedPlanSummary,
    RecallMetrics,
    compute_recall_metrics,
    parse_explain_json,
)
from pgtune.snapshots import (
    SNAPSHOT_PARAMS,
    SNAPSHOT_PG_VERSION,
    SNAPSHOT_PGVECTOR_VERSION,
    get_snapshot,
)

logger = logging.getLogger(__name__)


class ComparisonDelta(BaseModel):
    """Calculated deltas comparing tuned plan against baseline plan."""

    execution_time_delta_ms: float
    speedup_factor: float | None = None
    buffer_delta: int
    buffer_reduction_pct: float | None = None
    cost_reduction_pct: float | None = None
    rows_removed_delta: int
    heap_fetches_delta: int


class ExperimentRunResponse(BaseModel):
    """Structured A/B comparison returned by /api/experiments/{id}/run."""

    experiment_id: str
    source: str  # live_postgres | live_rpc | snapshot
    pg_version: str
    pgvector_version: str | None = None
    supports_iterative_scan: bool = True
    params: dict[str, Any]
    baseline_sql: str
    tuned_sql: str
    baseline: ParsedPlanSummary
    tuned: ParsedPlanSummary
    ground_truth: ParsedPlanSummary | None = None
    baseline_raw_plan: Any = None
    tuned_raw_plan: Any = None
    delta: ComparisonDelta
    recall: RecallMetrics | None = None
    notes: list[str] = Field(default_factory=list)
    executed_at: str


class SavedRunRecord(BaseModel):
    """Saved benchmark entry stored in Postgres or ephemeral memory buffer."""

    id: str
    experiment_id: str
    label: str
    source: str
    params: dict[str, Any] = Field(default_factory=dict)
    baseline_ms: float
    tuned_ms: float
    baseline_buffers: int
    tuned_buffers: int
    recall_at_k: float | None = None
    summary: dict[str, Any] = Field(default_factory=dict)
    created_at: str
    storage: str = "postgres"


def compute_delta(baseline: ParsedPlanSummary, tuned: ParsedPlanSummary) -> ComparisonDelta:
    """Compute latency, buffer, cost, and heap-fetch deltas cleanly."""
    time_delta = round(tuned.execution_time_ms - baseline.execution_time_ms, 4)
    speedup = (
        round(baseline.execution_time_ms / tuned.execution_time_ms, 2)
        if tuned.execution_time_ms > 0 and baseline.execution_time_ms > 0
        else None
    )
    buf_delta = tuned.total_buffers - baseline.total_buffers
    buf_reduction = (
        round((1.0 - tuned.total_buffers / baseline.total_buffers) * 100.0, 1)
        if baseline.total_buffers > 0
        else None
    )
    cost_reduction = (
        round((1.0 - tuned.total_cost / baseline.total_cost) * 100.0, 1)
        if baseline.total_cost > 0
        else None
    )
    return ComparisonDelta(
        execution_time_delta_ms=time_delta,
        speedup_factor=speedup,
        buffer_delta=buf_delta,
        buffer_reduction_pct=buf_reduction,
        cost_reduction_pct=cost_reduction,
        rows_removed_delta=tuned.rows_removed_by_filter - baseline.rows_removed_by_filter,
        heap_fetches_delta=tuned.heap_fetches - baseline.heap_fetches,
    )


def _format_response(
    raw: dict[str, Any],
    source: str,
    params: ExperimentRunRequest,
    extra_notes: list[str] | None = None,
) -> ExperimentRunResponse:
    experiment_id = str(raw["experiment_id"])
    baseline = parse_explain_json(raw["baseline_plan"])
    tuned = parse_explain_json(raw["tuned_plan"])
    ground_truth = (
        parse_explain_json(raw["ground_truth_plan"])
        if raw.get("ground_truth_plan")
        else None
    )
    delta = compute_delta(baseline, tuned)
    recall = compute_recall_metrics(raw.get("recall_meta"))
    notes = list(raw.get("notes") or [])

    effective_params = params.model_dump(mode="json")
    if source == "snapshot" and experiment_id in SNAPSHOT_PARAMS:
        snap_params = SNAPSHOT_PARAMS[experiment_id]
        mismatched = [
            key for key, snap_val in snap_params.items() if effective_params.get(key) != snap_val
        ]
        if mismatched:
            notes.append(
                f"Snapshot mode returns pre-captured plans for {snap_params}; "
                f"requested overrides ({', '.join(mismatched)}) require a live PostgreSQL connection."
            )
        effective_params = {**effective_params, **snap_params}

    if experiment_id == "gist-daterange" and baseline.rows_returned == 0 and tuned.rows_returned == 0:
        notes.append(
            "Seeded policy windows span 2025-01-01 through 2026-08-20; choose a date in that range to inspect active policies."
        )

    if (
        experiment_id == "gin-tsvector"
        and baseline.has_seq_scan
        and baseline.total_buffers < tuned.total_buffers
    ):
        notes.append(
            "Seq Scan stopped early once LIMIT matches were found for this frequent token, "
            "using fewer buffers than reading the full GIN posting list. Try rare code ERR-402 to see GIN win cleanly."
        )

    if experiment_id == "btree-order":
        notes.append(
            "pgtune_tickets also stores search_vector (tsvector) for Experiment 2; "
            "compare Buffers and Planner Cost alongside single-run Execution Time."
        )

    if extra_notes:
        notes.extend(extra_notes)

    return ExperimentRunResponse(
        experiment_id=experiment_id,
        source=source,
        pg_version=str(raw.get("pg_version") or SNAPSHOT_PG_VERSION),
        pgvector_version=raw.get("pgvector_version"),
        supports_iterative_scan=bool(raw.get("supports_iterative_scan", True)),
        params=effective_params,
        baseline_sql=str(raw["baseline_sql"]),
        tuned_sql=str(raw["tuned_sql"]),
        baseline=baseline,
        tuned=tuned,
        ground_truth=ground_truth,
        baseline_raw_plan=raw["baseline_plan"],
        tuned_raw_plan=raw["tuned_plan"],
        delta=delta,
        recall=recall,
        notes=notes,
        executed_at=datetime.now(UTC).isoformat(),
    )


class LabRunner:
    """Executes allowlisted experiments and persists benchmark history."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._lock = threading.Lock()
        self._memory_runs: deque[SavedRunRecord] = deque(maxlen=100)

    def _rpc_headers(self) -> dict[str, str]:
        return {
            "apikey": self.settings.supabase_key,
            "Authorization": f"Bearer {self.settings.supabase_key}",
            "Content-Type": "application/json",
        }

    def capabilities(self) -> dict[str, Any]:
        mode = self.settings.execution_mode
        if mode == "live_postgres":
            try:
                import psycopg

                with psycopg.connect(
                    self.settings.database_url,
                    connect_timeout=5,
                ) as conn:
                    with conn.cursor() as cur:
                        cur.execute("SET LOCAL statement_timeout = '3000ms'")
                        cur.execute("SELECT public.pgtune_capabilities()")
                        data = cur.fetchone()[0]
                        return {"mode": "live_postgres", "connected": True, **data}
            except Exception as exc:
                logger.warning("Direct Postgres capabilities check failed: %s", exc)
        elif mode == "live_rpc":
            try:
                url = f"{self.settings.supabase_url}/rest/v1/rpc/pgtune_capabilities"
                with httpx.Client(timeout=8.0) as client:
                    resp = client.post(url, headers=self._rpc_headers(), json={})
                    resp.raise_for_status()
                    data = resp.json()
                    return {"mode": "live_rpc", "connected": True, **data}
            except Exception as exc:
                logger.warning("RPC capabilities check failed: %s", exc)

        return {
            "mode": "snapshot",
            "connected": False,
            "pg_version": SNAPSHOT_PG_VERSION,
            "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
            "tickets_count": 12_000,
            "policies_count": 3_000,
            "docs_count": 4_000,
            "supports_iterative_scan": True,
            "policy_date_min": "2025-01-01",
            "policy_date_max": "2026-08-20",
        }

    def _run_direct_pg(self, experiment_id: str, req: ExperimentRunRequest) -> dict[str, Any]:
        import psycopg

        timeout_ms = int(self.settings.statement_timeout_ms)
        with psycopg.connect(self.settings.database_url, connect_timeout=5) as conn:
            with conn.cursor() as cur:
                cur.execute(f"SET LOCAL statement_timeout = '{timeout_ms}ms'")
                cur.execute(
                    """
                    SELECT public.pgtune_run_experiment(
                        %s, %s, %s, %s::date, %s, %s, %s, %s
                    )
                    """,
                    (
                        experiment_id,
                        req.tenant_id,
                        req.error_code,
                        req.target_date.isoformat(),
                        req.days_back,
                        req.ef_search,
                        req.iterative_scan,
                        req.limit,
                    ),
                )
                return cur.fetchone()[0]

    def _run_rpc(self, experiment_id: str, req: ExperimentRunRequest) -> dict[str, Any]:
        url = f"{self.settings.supabase_url}/rest/v1/rpc/pgtune_run_experiment"
        payload = {
            "p_experiment_id": experiment_id,
            "p_tenant_id": req.tenant_id,
            "p_error_code": req.error_code,
            "p_target_date": req.target_date.isoformat(),
            "p_days_back": req.days_back,
            "p_ef_search": req.ef_search,
            "p_iterative_scan": req.iterative_scan,
            "p_limit": req.limit,
        }
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(url, headers=self._rpc_headers(), json=payload)
            resp.raise_for_status()
            return resp.json()

    def run_experiment(self, experiment_id: str, req: ExperimentRunRequest) -> ExperimentRunResponse:
        mode = self.settings.execution_mode
        if mode == "live_postgres":
            try:
                raw = self._run_direct_pg(experiment_id, req)
                return _format_response(raw, "live_postgres", req)
            except Exception as exc:
                logger.warning("Direct Postgres run failed, falling back to snapshot: %s", exc)
                raw = get_snapshot(experiment_id)
                return _format_response(
                    raw,
                    "snapshot",
                    req,
                    extra_notes=["Live PostgreSQL connection failed; showing measured reference snapshot."],
                )

        if mode == "live_rpc":
            try:
                raw = self._run_rpc(experiment_id, req)
                return _format_response(raw, "live_rpc", req)
            except Exception as exc:
                logger.warning("RPC run failed, falling back to snapshot: %s", exc)
                raw = get_snapshot(experiment_id)
                return _format_response(
                    raw,
                    "snapshot",
                    req,
                    extra_notes=["Live RPC endpoint failed; showing measured reference snapshot."],
                )

        raw = get_snapshot(experiment_id)
        return _format_response(raw, "snapshot", req)

    def list_runs(self, limit: int = 30) -> tuple[list[SavedRunRecord], str]:
        safe_limit = max(1, min(100, limit))
        mode = self.settings.execution_mode
        if mode == "live_postgres":
            try:
                import psycopg

                with psycopg.connect(self.settings.database_url, connect_timeout=5) as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            SELECT id::text, experiment_id, label, source, params,
                                   baseline_ms, tuned_ms, baseline_buffers, tuned_buffers,
                                   recall_at_k, summary, created_at
                            FROM public.pgtune_runs
                            ORDER BY created_at DESC
                            LIMIT %s
                            """,
                            (safe_limit,),
                        )
                        rows = cur.fetchall()
                        records = [
                            SavedRunRecord(
                                id=r[0],
                                experiment_id=r[1],
                                label=r[2],
                                source=r[3],
                                params=r[4] or {},
                                baseline_ms=float(r[5]),
                                tuned_ms=float(r[6]),
                                baseline_buffers=int(r[7]),
                                tuned_buffers=int(r[8]),
                                recall_at_k=float(r[9]) if r[9] is not None else None,
                                summary=r[10] or {},
                                created_at=r[11].isoformat(),
                                storage="postgres",
                            )
                            for r in rows
                        ]
                        return records, "postgres"
            except Exception as exc:
                logger.warning("Direct Postgres list_runs failed: %s", exc)

        if mode == "live_rpc":
            try:
                url = (
                    f"{self.settings.supabase_url}/rest/v1/pgtune_runs"
                    f"?select=id,experiment_id,label,source,params,baseline_ms,tuned_ms,"
                    f"baseline_buffers,tuned_buffers,recall_at_k,summary,created_at"
                    f"&order=created_at.desc&limit={safe_limit}"
                )
                with httpx.Client(timeout=8.0) as client:
                    resp = client.get(url, headers=self._rpc_headers())
                    resp.raise_for_status()
                    records = [
                        SavedRunRecord(
                            id=str(item["id"]),
                            experiment_id=item["experiment_id"],
                            label=item["label"],
                            source=item["source"],
                            params=item.get("params") or {},
                            baseline_ms=float(item["baseline_ms"]),
                            tuned_ms=float(item["tuned_ms"]),
                            baseline_buffers=int(item["baseline_buffers"]),
                            tuned_buffers=int(item["tuned_buffers"]),
                            recall_at_k=float(item["recall_at_k"]) if item.get("recall_at_k") is not None else None,
                            summary=item.get("summary") or {},
                            created_at=str(item["created_at"]),
                            storage="postgres_rpc",
                        )
                        for item in resp.json()
                    ]
                    return records, "postgres_rpc"
            except Exception as exc:
                logger.warning("RPC list_runs failed: %s", exc)

        with self._lock:
            return list(self._memory_runs)[:safe_limit], "memory"

    def save_run(self, payload: dict[str, Any]) -> SavedRunRecord:
        mode = self.settings.execution_mode
        if mode == "live_postgres":
            try:
                import json

                import psycopg

                with psycopg.connect(self.settings.database_url, connect_timeout=5) as conn:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            SELECT id::text, experiment_id, label, source, params,
                                   baseline_ms, tuned_ms, baseline_buffers, tuned_buffers,
                                   recall_at_k, summary, created_at
                            FROM public.pgtune_save_run(
                                %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s::jsonb
                            )
                            """,
                            (
                                payload["experiment_id"],
                                payload["label"],
                                payload["source"],
                                json.dumps(payload.get("params") or {}),
                                payload["baseline_ms"],
                                payload["tuned_ms"],
                                payload["baseline_buffers"],
                                payload["tuned_buffers"],
                                payload.get("recall_at_k"),
                                json.dumps(payload.get("summary") or {}),
                            ),
                        )
                        r = cur.fetchone()
                        return SavedRunRecord(
                            id=r[0],
                            experiment_id=r[1],
                            label=r[2],
                            source=r[3],
                            params=r[4] or {},
                            baseline_ms=float(r[5]),
                            tuned_ms=float(r[6]),
                            baseline_buffers=int(r[7]),
                            tuned_buffers=int(r[8]),
                            recall_at_k=float(r[9]) if r[9] is not None else None,
                            summary=r[10] or {},
                            created_at=r[11].isoformat(),
                            storage="postgres",
                        )
            except Exception as exc:
                logger.warning("Direct Postgres save_run failed, keeping in memory: %s", exc)

        if mode == "live_rpc":
            try:
                url = f"{self.settings.supabase_url}/rest/v1/rpc/pgtune_save_run"
                rpc_body = {
                    "p_experiment_id": payload["experiment_id"],
                    "p_label": payload["label"],
                    "p_source": payload["source"],
                    "p_params": payload.get("params") or {},
                    "p_baseline_ms": payload["baseline_ms"],
                    "p_tuned_ms": payload["tuned_ms"],
                    "p_baseline_buffers": payload["baseline_buffers"],
                    "p_tuned_buffers": payload["tuned_buffers"],
                    "p_recall_at_k": payload.get("recall_at_k"),
                    "p_summary": payload.get("summary") or {},
                }
                with httpx.Client(timeout=8.0) as client:
                    resp = client.post(url, headers=self._rpc_headers(), json=rpc_body)
                    resp.raise_for_status()
                    item = resp.json()
                    return SavedRunRecord(
                        id=str(item["id"]),
                        experiment_id=item["experiment_id"],
                        label=item["label"],
                        source=item["source"],
                        params=item.get("params") or {},
                        baseline_ms=float(item["baseline_ms"]),
                        tuned_ms=float(item["tuned_ms"]),
                        baseline_buffers=int(item["baseline_buffers"]),
                        tuned_buffers=int(item["tuned_buffers"]),
                        recall_at_k=float(item["recall_at_k"]) if item.get("recall_at_k") is not None else None,
                        summary=item.get("summary") or {},
                        created_at=str(item["created_at"]),
                        storage="postgres_rpc",
                    )
            except Exception as exc:
                logger.warning("RPC save_run failed, keeping in memory: %s", exc)

        record = SavedRunRecord(
            id=str(uuid.uuid4()),
            experiment_id=payload["experiment_id"],
            label=payload["label"],
            source=payload["source"],
            params=payload.get("params") or {},
            baseline_ms=float(payload["baseline_ms"]),
            tuned_ms=float(payload["tuned_ms"]),
            baseline_buffers=int(payload["baseline_buffers"]),
            tuned_buffers=int(payload["tuned_buffers"]),
            recall_at_k=float(payload["recall_at_k"]) if payload.get("recall_at_k") is not None else None,
            summary=payload.get("summary") or {},
            created_at=datetime.now(UTC).isoformat(),
            storage="memory",
        )
        with self._lock:
            self._memory_runs.appendleft(record)
        return record
