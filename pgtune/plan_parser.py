"""Defensive parser for PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) plans."""

from __future__ import annotations

import re
from typing import Any

from pydantic import BaseModel, Field

_VEC_LITERAL_RE = re.compile(r"\[(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?,\s*){8,}[^\]]*\]")


def _compact_expr(value: Any, max_len: int = 180) -> str | None:
    if value is None:
        return None
    text = str(value)
    text = _VEC_LITERAL_RE.sub("<vector(128)>", text)
    if len(text) > max_len:
        return text[: max_len - 3] + "..."
    return text


def _num(node: dict[str, Any], key: str, default: float = 0.0) -> float:
    raw = node.get(key)
    if raw is None:
        return default
    try:
        return float(raw)
    except (TypeError, ValueError):
        return default


def _int(node: dict[str, Any], key: str, default: int = 0) -> int:
    return int(round(_num(node, key, float(default))))


class PlanNode(BaseModel):
    """Normalized execution plan node suitable for visual tree rendering."""

    node_type: str
    relation_name: str | None = None
    index_name: str | None = None
    scan_direction: str | None = None
    startup_cost: float = 0.0
    total_cost: float = 0.0
    plan_rows: int = 0
    actual_rows: int = 0
    actual_loops: int = 1
    actual_startup_ms: float = 0.0
    actual_total_ms: float = 0.0
    self_time_ms: float = 0.0
    shared_hit_blocks: int = 0
    shared_read_blocks: int = 0
    temp_read_blocks: int = 0
    temp_written_blocks: int = 0
    heap_fetches: int = 0
    rows_removed_by_filter: int = 0
    rows_removed_by_recheck: int = 0
    index_cond: str | None = None
    filter_expr: str | None = None
    recheck_cond: str | None = None
    order_by_expr: str | None = None
    sort_method: str | None = None
    sort_space_kb: int = 0
    severity: str = "neutral"  # good | warn | bad | neutral
    warnings: list[str] = Field(default_factory=list)
    children: list[PlanNode] = Field(default_factory=list)


class ParsedPlanSummary(BaseModel):
    """Top-level metrics aggregated from a parsed EXPLAIN JSON document."""

    execution_time_ms: float = 0.0
    planning_time_ms: float = 0.0
    total_cost: float = 0.0
    shared_hit_blocks: int = 0
    shared_read_blocks: int = 0
    total_buffers: int = 0
    heap_fetches: int = 0
    rows_returned: int = 0
    rows_removed_by_filter: int = 0
    primary_scan_type: str = "Unknown"
    primary_index_name: str | None = None
    has_seq_scan: bool = False
    has_sort_node: bool = False
    root: PlanNode


class RecallMetrics(BaseModel):
    """Recall@K and starvation telemetry comparing approximate HNSW vs exact scan."""

    k: int
    ground_truth_count: int
    baseline_returned: int
    baseline_hits: int
    baseline_recall: float
    baseline_starved: bool
    tuned_returned: int
    tuned_hits: int
    tuned_recall: float
    tuned_starved: bool


def compute_recall_metrics(recall_meta: dict[str, Any] | None) -> RecallMetrics | None:
    """Compute Recall@K safely with zero-division protection."""
    if not recall_meta:
        return None
    k = max(1, int(recall_meta.get("k", 10)))
    gt_count = max(0, int(recall_meta.get("ground_truth_count", 0)))
    denom = max(1, min(k, gt_count))
    base_ret = max(0, int(recall_meta.get("baseline_returned", 0)))
    base_hits = max(0, int(recall_meta.get("baseline_hits", 0)))
    tuned_ret = max(0, int(recall_meta.get("tuned_returned", 0)))
    tuned_hits = max(0, int(recall_meta.get("tuned_hits", 0)))
    expected = min(k, gt_count)
    return RecallMetrics(
        k=k,
        ground_truth_count=gt_count,
        baseline_returned=base_ret,
        baseline_hits=base_hits,
        baseline_recall=round(min(1.0, base_hits / denom), 4) if gt_count > 0 else 1.0,
        baseline_starved=base_ret < expected,
        tuned_returned=tuned_ret,
        tuned_hits=tuned_hits,
        tuned_recall=round(min(1.0, tuned_hits / denom), 4) if gt_count > 0 else 1.0,
        tuned_starved=tuned_ret < expected,
    )


def _classify_node(
    node_type: str,
    rows_removed: int,
    actual_rows: int,
    heap_fetches: int,
) -> tuple[str, list[str]]:
    warnings: list[str] = []
    severity = "neutral"

    lower = node_type.lower()
    if lower == "seq scan":
        severity = "bad"
        warnings.append("Full table sequential scan")
    elif lower == "index only scan":
        severity = "good" if heap_fetches == 0 else "warn"
        if heap_fetches > 0:
            warnings.append(f"{heap_fetches} heap fetches (run VACUUM)")
    elif lower in ("index scan", "bitmap index scan", "bitmap heap scan"):
        severity = "good"
    elif lower == "sort":
        severity = "warn"
        warnings.append("Explicit sort step")

    if rows_removed > max(50, actual_rows * 5):
        if severity == "good":
            severity = "warn"
        warnings.append(f"Filtered out {rows_removed:,} rows")

    return severity, warnings


def _parse_node(raw: dict[str, Any]) -> PlanNode:
    child_raws = raw.get("Plans") or []
    children = [_parse_node(child) for child in child_raws if isinstance(child, dict)]

    actual_total_ms = _num(raw, "Actual Total Time")
    actual_loops = max(1, _int(raw, "Actual Loops", 1))
    child_ms = sum(c.actual_total_ms * c.actual_loops for c in children)
    self_time_ms = max(0.0, round(actual_total_ms * actual_loops - child_ms, 4))

    rows_removed = _int(raw, "Rows Removed by Filter")
    actual_rows = _int(raw, "Actual Rows")
    heap_fetches = _int(raw, "Heap Fetches")
    node_type = str(raw.get("Node Type", "Unknown"))

    severity, warnings = _classify_node(node_type, rows_removed, actual_rows, heap_fetches)

    return PlanNode(
        node_type=node_type,
        relation_name=raw.get("Relation Name"),
        index_name=raw.get("Index Name"),
        scan_direction=raw.get("Scan Direction"),
        startup_cost=round(_num(raw, "Startup Cost"), 2),
        total_cost=round(_num(raw, "Total Cost"), 2),
        plan_rows=_int(raw, "Plan Rows"),
        actual_rows=actual_rows,
        actual_loops=actual_loops,
        actual_startup_ms=round(_num(raw, "Actual Startup Time"), 4),
        actual_total_ms=round(actual_total_ms, 4),
        self_time_ms=self_time_ms,
        shared_hit_blocks=_int(raw, "Shared Hit Blocks"),
        shared_read_blocks=_int(raw, "Shared Read Blocks"),
        temp_read_blocks=_int(raw, "Temp Read Blocks"),
        temp_written_blocks=_int(raw, "Temp Written Blocks"),
        heap_fetches=heap_fetches,
        rows_removed_by_filter=rows_removed,
        rows_removed_by_recheck=_int(raw, "Rows Removed by Index Recheck"),
        index_cond=_compact_expr(raw.get("Index Cond")),
        filter_expr=_compact_expr(raw.get("Filter")),
        recheck_cond=_compact_expr(raw.get("Recheck Cond")),
        order_by_expr=_compact_expr(raw.get("Order By")),
        sort_method=raw.get("Sort Method"),
        sort_space_kb=_int(raw, "Sort Space Used"),
        severity=severity,
        warnings=warnings,
        children=children,
    )


def _walk_nodes(node: PlanNode) -> list[PlanNode]:
    nodes = [node]
    for child in node.children:
        nodes.extend(_walk_nodes(child))
    return nodes


def parse_explain_json(raw_payload: Any) -> ParsedPlanSummary:
    """Parse PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) output safely."""
    doc: dict[str, Any]
    if isinstance(raw_payload, list) and raw_payload and isinstance(raw_payload[0], dict):
        doc = raw_payload[0]
    elif isinstance(raw_payload, dict):
        doc = raw_payload
    else:
        raise ValueError("EXPLAIN JSON payload must be a non-empty list or object")

    root_raw = doc.get("Plan")
    if not isinstance(root_raw, dict):
        raise ValueError("EXPLAIN JSON payload is missing the root 'Plan' node")

    root = _parse_node(root_raw)
    all_nodes = _walk_nodes(root)

    primary_scan_type = root.node_type
    primary_index_name: str | None = None
    has_seq_scan = False
    has_sort_node = False
    total_removed = 0
    total_heap_fetches = 0

    for node in all_nodes:
        lower = node.node_type.lower()
        total_removed += node.rows_removed_by_filter
        total_heap_fetches += node.heap_fetches
        if lower == "seq scan":
            has_seq_scan = True
            primary_scan_type = node.node_type
        elif lower == "sort":
            has_sort_node = True
        elif lower in ("index only scan", "index scan", "bitmap index scan"):
            if not has_seq_scan or primary_scan_type == root.node_type:
                primary_scan_type = node.node_type
            if primary_index_name is None and node.index_name:
                primary_index_name = node.index_name

    # Root node buffer counts in PostgreSQL EXPLAIN JSON already include child totals.
    hit_blocks = root.shared_hit_blocks
    read_blocks = root.shared_read_blocks

    return ParsedPlanSummary(
        execution_time_ms=round(_num(doc, "Execution Time", root.actual_total_ms), 4),
        planning_time_ms=round(_num(doc, "Planning Time"), 4),
        total_cost=root.total_cost,
        shared_hit_blocks=hit_blocks,
        shared_read_blocks=read_blocks,
        total_buffers=hit_blocks + read_blocks,
        heap_fetches=total_heap_fetches,
        rows_returned=root.actual_rows,
        rows_removed_by_filter=total_removed,
        primary_scan_type=primary_scan_type,
        primary_index_name=primary_index_name,
        has_seq_scan=has_seq_scan,
        has_sort_node=has_sort_node,
        root=root,
    )
