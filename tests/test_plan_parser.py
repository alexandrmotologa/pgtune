"""Tests for the PostgreSQL EXPLAIN JSON parser and recall calculator."""

from __future__ import annotations

import pytest

from pgtune.experiments import EXPERIMENTS
from pgtune.plan_parser import compute_recall_metrics, parse_explain_json
from pgtune.snapshots import get_snapshot


@pytest.mark.parametrize("experiment_id", [exp.id for exp in EXPERIMENTS])
def test_all_snapshot_plans_parse_cleanly(experiment_id: str) -> None:
    snap = get_snapshot(experiment_id)
    baseline = parse_explain_json(snap["baseline_plan"])
    tuned = parse_explain_json(snap["tuned_plan"])

    assert baseline.execution_time_ms > 0
    assert tuned.execution_time_ms > 0
    assert baseline.total_buffers >= 0
    assert tuned.total_buffers >= 0
    assert baseline.root.node_type
    assert tuned.root.node_type


def test_gin_experiment_flags_seq_scan() -> None:
    snap = get_snapshot("gin-tsvector")
    baseline = parse_explain_json(snap["baseline_plan"])
    tuned = parse_explain_json(snap["tuned_plan"])

    assert baseline.has_seq_scan is True
    assert baseline.rows_removed_by_filter == 820
    assert tuned.has_seq_scan is False
    assert tuned.primary_index_name == "idx_pgtune_tickets_fts_gin"


def test_covering_experiment_detects_index_only_zero_heap_fetches() -> None:
    snap = get_snapshot("covering-include")
    tuned = parse_explain_json(snap["tuned_plan"])

    assert tuned.primary_scan_type == "Index Only Scan"
    assert tuned.heap_fetches == 0
    assert tuned.total_buffers == 3


def test_missing_optional_buffer_and_filter_fields() -> None:
    minimal = [{"Plan": {"Node Type": "Seq Scan", "Relation Name": "items"}}]
    parsed = parse_explain_json(minimal)

    assert parsed.shared_hit_blocks == 0
    assert parsed.shared_read_blocks == 0
    assert parsed.heap_fetches == 0
    assert parsed.rows_removed_by_filter == 0
    assert parsed.has_seq_scan is True
    assert parsed.root.severity == "bad"


def test_invalid_explain_payload_raises() -> None:
    with pytest.raises(ValueError):
        parse_explain_json([])
    with pytest.raises(ValueError):
        parse_explain_json({"Execution Time": 1.0})


def test_vector_literal_compaction() -> None:
    long_vec = "[" + ",".join(["0.1234"] * 128) + "]"
    payload = [
        {
            "Plan": {
                "Node Type": "Index Scan",
                "Index Name": "idx_hnsw",
                "Order By": f"(embedding <=> '{long_vec}'::vector(128))",
                "Actual Total Time": 0.5,
            },
            "Execution Time": 0.55,
        }
    ]
    parsed = parse_explain_json(payload)
    assert parsed.root.order_by_expr is not None
    assert "<vector(128)>" in parsed.root.order_by_expr


def test_recall_metrics_starvation_and_zero_ground_truth() -> None:
    starved = compute_recall_metrics(
        {
            "k": 10,
            "ground_truth_count": 10,
            "baseline_returned": 1,
            "baseline_hits": 1,
            "tuned_returned": 10,
            "tuned_hits": 10,
        }
    )
    assert starved is not None
    assert starved.baseline_recall == 0.1
    assert starved.baseline_starved is True
    assert starved.tuned_recall == 1.0
    assert starved.tuned_starved is False

    empty_gt = compute_recall_metrics(
        {
            "k": 10,
            "ground_truth_count": 0,
            "baseline_returned": 0,
            "baseline_hits": 0,
            "tuned_returned": 0,
            "tuned_hits": 0,
        }
    )
    assert empty_gt is not None
    assert empty_gt.baseline_recall == 1.0
    assert empty_gt.baseline_starved is False
