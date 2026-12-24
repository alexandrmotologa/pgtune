"""FastAPI REST API for pgtune with strict allowlisting and sliding-window rate limits."""

from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from pgtune import __version__
from pgtune.config import load_settings
from pgtune.experiments import (
    ALLOWLIST_DAYS_BACK,
    ALLOWLIST_EF_SEARCH,
    ALLOWLIST_LIMITS,
    EXPERIMENTS,
    TENANT_SELECTIVITY,
    ExperimentId,
    ExperimentMeta,
    ExperimentRunRequest,
    get_experiment,
)
from pgtune.memory_math import MemoryEstimateRequest, MemoryEstimateResponse, estimate_memory
from pgtune.storage import ExperimentRunResponse, LabRunner, SavedRunRecord

settings = load_settings()
runner = LabRunner(settings)


class _RateLimiter:
    """Thread-safe per-IP sliding-window limiter."""

    def __init__(self, limit_per_min: int) -> None:
        self.limit = limit_per_min
        self.window = 60.0
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str) -> int | None:
        now = time.monotonic()
        cutoff = now - self.window
        with self._lock:
            q = self._buckets[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= self.limit:
                retry_after = max(1, int(self.window - (now - q[0])))
                return retry_after
            q.append(now)
            return None


rate_limiter = _RateLimiter(settings.rate_limit_per_min)


class SaveRunRequest(BaseModel):
    """Validated payload for saving a benchmark run."""

    model_config = ConfigDict(extra="forbid")

    experiment_id: ExperimentId
    label: str = Field(min_length=1, max_length=120)
    source: Literal["live_postgres", "live_rpc", "snapshot"]
    params: dict[str, Any] = Field(default_factory=dict)
    baseline_ms: float = Field(ge=0, le=60_000)
    tuned_ms: float = Field(ge=0, le=60_000)
    baseline_buffers: int = Field(ge=0, le=100_000_000)
    tuned_buffers: int = Field(ge=0, le=100_000_000)
    recall_at_k: float | None = Field(default=None, ge=0.0, le=1.0)
    summary: dict[str, Any] = Field(default_factory=dict)


class RunsListResponse(BaseModel):
    storage: str
    runs: list[SavedRunRecord]


app = FastAPI(
    title="pgtune API",
    version=__version__,
    description="Safe allowlisted PostgreSQL and pgvector EXPLAIN (ANALYZE, BUFFERS) experiment runner.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


def _client_key(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _enforce_rate_limit(request: Request) -> None:
    retry_after = rate_limiter.check(_client_key(request))
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded. Wait before running more experiments.",
            headers={"Retry-After": str(retry_after)},
        )


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "version": __version__,
        "mode": settings.execution_mode,
        "statement_timeout_ms": settings.statement_timeout_ms,
    }


@app.get("/api/capabilities")
def capabilities(response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "public, max-age=30, s-maxage=60"
    return runner.capabilities()


@app.get("/api/experiments")
def list_experiments(response: Response) -> dict[str, Any]:
    response.headers["Cache-Control"] = "public, max-age=60, s-maxage=300"
    return {
        "experiments": [exp.model_dump() for exp in EXPERIMENTS],
        "options": {
            "tenants": [
                {"id": tid, "label": tid, "selectivity": desc}
                for tid, desc in TENANT_SELECTIVITY.items()
            ],
            "error_codes": ["ERR-402", "ERR-503", "ERR-429", "INV-884", "TIMEOUT-90"],
            "days_back": list(ALLOWLIST_DAYS_BACK),
            "ef_search": list(ALLOWLIST_EF_SEARCH),
            "iterative_scan": ["relaxed_order", "strict_order"],
            "limits": list(ALLOWLIST_LIMITS),
            "policy_date_min": "2025-01-01",
            "policy_date_max": "2026-08-20",
        },
    }


@app.get("/api/experiments/{experiment_id}", response_model=ExperimentMeta)
def get_experiment_detail(experiment_id: str) -> ExperimentMeta:
    meta = get_experiment(experiment_id)
    if meta is None:
        raise HTTPException(status_code=404, detail=f"Unknown experiment '{experiment_id}'")
    return meta


@app.post("/api/experiments/{experiment_id}/run", response_model=ExperimentRunResponse)
def run_experiment(experiment_id: str, req: ExperimentRunRequest, request: Request) -> ExperimentRunResponse:
    _enforce_rate_limit(request)
    if get_experiment(experiment_id) is None:
        raise HTTPException(status_code=404, detail=f"Unknown experiment '{experiment_id}'")
    return runner.run_experiment(experiment_id, req)


@app.post("/api/memory/estimate", response_model=MemoryEstimateResponse)
def calculate_memory(req: MemoryEstimateRequest) -> MemoryEstimateResponse:
    return estimate_memory(req)


@app.get("/api/runs", response_model=RunsListResponse)
def list_saved_runs(limit: int = 30) -> RunsListResponse:
    records, storage = runner.list_runs(limit=limit)
    return RunsListResponse(storage=storage, runs=records)


@app.post("/api/runs", response_model=SavedRunRecord, status_code=201)
def create_saved_run(req: SaveRunRequest, request: Request) -> SavedRunRecord:
    _enforce_rate_limit(request)
    return runner.save_run(req.model_dump())


@app.exception_handler(ValueError)
def value_error_handler(_request: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc)})
