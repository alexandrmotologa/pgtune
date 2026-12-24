"""Integration tests for FastAPI endpoints, allowlist guards, and Vercel path middleware."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from api.index import app as vercel_app
from pgtune.experiments import EXPERIMENTS
from pgtune.server import app, rate_limiter


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    rate_limiter._buckets.clear()


def test_health_and_capabilities() -> None:
    client = TestClient(app)
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"

    c = client.get("/api/capabilities")
    assert c.status_code == 200
    assert c.json()["tickets_count"] >= 1000


def test_list_and_run_all_experiments() -> None:
    client = TestClient(app)
    listing = client.get("/api/experiments")
    assert listing.status_code == 200
    assert len(listing.json()["experiments"]) == 5

    for exp in EXPERIMENTS:
        resp = client.post(
            f"/api/experiments/{exp.id}/run",
            json={"tenant_id": "tenant_rare", "ef_search": 10, "limit": 10},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["experiment_id"] == exp.id
        assert body["source"] in {"live_postgres", "live_rpc", "snapshot"}
        assert "baseline" in body and "tuned" in body and "delta" in body

    hnsw = client.post(
        "/api/experiments/hnsw-iterative/run",
        json={"tenant_id": "tenant_rare", "ef_search": 10, "iterative_scan": "relaxed_order", "limit": 10},
    ).json()
    assert hnsw["recall"] is not None
    assert hnsw["recall"]["baseline_starved"] is True
    assert hnsw["recall"]["tuned_returned"] == 10
    assert hnsw["baseline_raw_plan"] is not None
    assert hnsw["tuned_raw_plan"] is not None


def test_snapshot_reports_actual_params_and_cache_headers() -> None:
    client = TestClient(app)
    caps = client.get("/api/capabilities")
    assert "max-age=30" in caps.headers.get("cache-control", "")
    assert caps.json()["policy_date_min"] == "2025-01-01"
    assert caps.json()["policy_date_max"] == "2026-08-20"

    exps = client.get("/api/experiments")
    assert "max-age=60" in exps.headers.get("cache-control", "")
    btree_meta = next(e for e in exps.json()["experiments"] if e["id"] == "btree-order")
    assert btree_meta["default_params"]["limit"] == 50

    # When falling back to snapshot with overridden params, effective params reflect the snapshot.
    override = client.post(
        "/api/experiments/hnsw-iterative/run",
        json={"tenant_id": "tenant_mega", "ef_search": 200, "iterative_scan": "strict_order", "limit": 50},
    ).json()
    assert override["source"] == "snapshot"
    assert override["params"]["ef_search"] == 10
    assert override["params"]["tenant_id"] == "tenant_rare"
    assert any("pre-captured" in note for note in override["notes"])


def test_audit_contextual_notes() -> None:
    from pgtune.experiments import ExperimentRunRequest
    from pgtune.storage import _format_response

    fake_empty_plan = [{"Plan": {"Node Type": "Seq Scan", "Actual Rows": 0, "Shared Hit Blocks": 5}, "Execution Time": 0.1}]
    gist_empty = _format_response(
        {
            "experiment_id": "gist-daterange",
            "baseline_sql": "SELECT 1",
            "tuned_sql": "SELECT 1",
            "baseline_plan": fake_empty_plan,
            "tuned_plan": fake_empty_plan,
        },
        "live_rpc",
        ExperimentRunRequest(target_date="2024-06-01"),
    )
    assert any("2025-01-01" in n for n in gist_empty.notes)

    gin_early = _format_response(
        {
            "experiment_id": "gin-tsvector",
            "baseline_sql": "SELECT 1",
            "tuned_sql": "SELECT 1",
            "baseline_plan": [{"Plan": {"Node Type": "Seq Scan", "Actual Rows": 10, "Shared Hit Blocks": 7}, "Execution Time": 0.1}],
            "tuned_plan": [{"Plan": {"Node Type": "Bitmap Index Scan", "Actual Rows": 10, "Shared Hit Blocks": 15}, "Execution Time": 0.1}],
        },
        "live_rpc",
        ExperimentRunRequest(error_code="INV-884"),
    )
    assert any("stopped early" in n for n in gin_early.notes)


def test_allowlist_and_injection_guards() -> None:
    client = TestClient(app)

    assert client.get("/api/experiments/drop-table").status_code == 404
    assert client.post("/api/experiments/raw-sql/run", json={}).status_code == 404

    # Extra raw SQL field must be rejected by Pydantic extra="forbid"
    assert (
        client.post(
            "/api/experiments/btree-order/run",
            json={"sql": "SELECT 1; DROP TABLE pgtune_tickets;"},
        ).status_code
        == 422
    )

    # Disallowed tenant / ef_search / limit must return 422
    assert client.post("/api/experiments/hnsw-iterative/run", json={"ef_search": 999}).status_code == 422
    assert client.post("/api/experiments/btree-order/run", json={"tenant_id": "' OR 1=1 --"}).status_code == 422
    assert client.post("/api/experiments/btree-order/run", json={"limit": 5000}).status_code == 422


def test_memory_estimate_and_save_run_lifecycle() -> None:
    client = TestClient(app)
    mem = client.post("/api/memory/estimate", json={"vectors": 1_000_000, "dimensions": 1536, "hnsw_m": 16})
    assert mem.status_code == 200
    assert len(mem.json()["formats"]) == 4

    saved = client.post(
        "/api/runs",
        json={
            "experiment_id": "hnsw-iterative",
            "label": "Smoke check HNSW",
            "source": "snapshot",
            "params": {"tenant_id": "tenant_rare", "ef_search": 10},
            "baseline_ms": 0.075,
            "tuned_ms": 2.697,
            "baseline_buffers": 132,
            "tuned_buffers": 3110,
            "recall_at_k": 1.0,
            "summary": {"note": "verified"},
        },
    )
    assert saved.status_code == 201

    runs = client.get("/api/runs?limit=5")
    assert runs.status_code == 200
    assert any(r["label"] == "Smoke check HNSW" for r in runs.json()["runs"])


def test_rate_limit_enforced_with_retry_after() -> None:
    client = TestClient(app)
    original = rate_limiter.limit
    rate_limiter.limit = 2
    try:
        assert client.post("/api/experiments/btree-order/run", json={}).status_code == 200
        assert client.post("/api/experiments/btree-order/run", json={}).status_code == 200
        limited = client.post("/api/experiments/btree-order/run", json={})
        assert limited.status_code == 429
        assert "retry-after" in {k.lower() for k in limited.headers}
    finally:
        rate_limiter.limit = original


def test_vercel_rewrite_path_middleware() -> None:
    client = TestClient(vercel_app)
    resp = client.get("/api/index.py?__vercel_path=/api/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"
