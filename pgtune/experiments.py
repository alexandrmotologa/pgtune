"""Allowlisted experiment catalog and strict Pydantic parameter validation."""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

ExperimentId = Literal[
    "btree-order",
    "gin-tsvector",
    "gist-daterange",
    "hnsw-iterative",
    "covering-include",
]
TenantId = Literal["tenant_mega", "tenant_growth", "tenant_std", "tenant_small", "tenant_rare"]
ErrorCode = Literal["ERR-402", "ERR-503", "ERR-429", "INV-884", "TIMEOUT-90"]
IterativeScanMode = Literal["relaxed_order", "strict_order"]

ALLOWLIST_DAYS_BACK = (7, 30, 90, 120, 180, 365)
ALLOWLIST_EF_SEARCH = (10, 40, 100, 200, 400)
ALLOWLIST_LIMITS = (5, 10, 20, 50)

TENANT_SELECTIVITY: dict[str, str] = {
    "tenant_mega": "~45% of rows",
    "tenant_growth": "~28% of rows",
    "tenant_std": "~18% of rows",
    "tenant_small": "~8% of rows",
    "tenant_rare": "~1% of rows",
}


POLICY_DATE_MIN = date(2025, 1, 1)
POLICY_DATE_MAX = date(2026, 8, 20)


class ExperimentRunRequest(BaseModel):
    """Strictly validated parameters accepted by allowlisted lab runners."""

    model_config = ConfigDict(extra="forbid")

    tenant_id: TenantId = "tenant_rare"
    error_code: ErrorCode = "ERR-402"
    target_date: date = Field(default_factory=lambda: date(2026, 6, 15))
    days_back: int = 120
    ef_search: int = 10
    iterative_scan: IterativeScanMode = "relaxed_order"
    limit: int = 10

    @field_validator("target_date")
    @classmethod
    def validate_date_bounds(cls, value: date) -> date:
        if value < date(2024, 1, 1) or value > date(2027, 12, 31):
            raise ValueError("target_date must be between 2024-01-01 and 2027-12-31")
        return value

    @field_validator("days_back")
    @classmethod
    def validate_days_back(cls, value: int) -> int:
        if value not in ALLOWLIST_DAYS_BACK:
            raise ValueError(f"days_back must be one of {ALLOWLIST_DAYS_BACK}")
        return value

    @field_validator("ef_search")
    @classmethod
    def validate_ef_search(cls, value: int) -> int:
        if value not in ALLOWLIST_EF_SEARCH:
            raise ValueError(f"ef_search must be one of {ALLOWLIST_EF_SEARCH}")
        return value

    @field_validator("limit")
    @classmethod
    def validate_limit(cls, value: int) -> int:
        if value not in ALLOWLIST_LIMITS:
            raise ValueError(f"limit must be one of {ALLOWLIST_LIMITS}")
        return value


class ExperimentMeta(BaseModel):
    """Metadata describing an experiment shown in the lab picker and docs."""

    id: ExperimentId
    short_title: str
    title: str
    category: str
    baseline_label: str
    tuned_label: str
    summary: str
    why_it_happens: str
    takeaway: str
    controls: list[str]
    default_params: dict[str, str | int] = Field(default_factory=dict)
    baseline_ddl: str
    tuned_ddl: str


EXPERIMENTS: tuple[ExperimentMeta, ...] = (
    ExperimentMeta(
        id="btree-order",
        short_title="Composite B-Tree",
        title="Composite B-Tree Column Order",
        category="B-Tree",
        baseline_label="(created_at DESC, tenant_id)",
        tuned_label="(tenant_id, created_at DESC)",
        summary=(
            "Compares a reversed composite index against an equality-first, sort-second "
            "B-Tree on a tenant-scoped time-window query with ORDER BY created_at DESC LIMIT K."
        ),
        why_it_happens=(
            "A B-Tree stores keys lexicographically. When created_at leads the index, "
            "PostgreSQL walks entries for unrelated tenants inside the date window and "
            "discards them until it finds K matches for the target tenant. Leading with "
            "tenant_id jumps straight to that tenant's contiguous range already ordered by created_at DESC."
        ),
        takeaway=(
            "Put equality predicates first and range or ORDER BY columns second. The gain "
            "widens sharply for selective tenants and larger LIMIT values. Note: pgtune_tickets "
            "also holds a generated tsvector column for Experiment 2, so compare Buffer Hits and "
            "Planner Cost alongside single-run timing."
        ),
        controls=["tenant_id", "days_back", "limit"],
        default_params={"tenant_id": "tenant_rare", "days_back": 365, "limit": 50},
        baseline_ddl=(
            "CREATE INDEX idx_pgtune_tickets_created_tenant\n"
            "  ON pgtune_tickets (created_at DESC, tenant_id);"
        ),
        tuned_ddl=(
            "CREATE INDEX idx_pgtune_tickets_opt_tenant_created\n"
            "  ON pgtune_tickets_opt (tenant_id, created_at DESC);"
        ),
    ),
    ExperimentMeta(
        id="gin-tsvector",
        short_title="GIN tsvector",
        title="Full-Text Search vs Leading-Wildcard ILIKE",
        category="GIN",
        baseline_label="ILIKE '%code%' (Seq Scan)",
        tuned_label="GIN tsvector @@ plainto_tsquery",
        summary=(
            "Searches ticket error codes using leading-wildcard ILIKE compared against "
            "a stored tsvector column indexed with GIN using the simple dictionary."
        ),
        why_it_happens=(
            "Standard B-Tree indexes cannot satisfy leading-wildcard ILIKE '%ERR-402%' "
            "because the prefix is unknown, so PostgreSQL performs a sequential scan and "
            "evaluates the pattern row by row. A GIN inverted index maps normalized tokens "
            "directly to posting lists of matching row IDs."
        ),
        takeaway=(
            "Use generated tsvector columns with the 'simple' dictionary for exact codes "
            "and identifiers, or pg_trgm GIN for arbitrary substrings. Without ORDER BY, "
            "LIMIT 10 can let Seq Scan stop early on frequent tokens (like INV-884), whereas "
            "rare tokens (ERR-402) or full aggregations strongly favor GIN."
        ),
        controls=["error_code", "limit"],
        default_params={"error_code": "ERR-402", "limit": 10},
        baseline_ddl="-- No index satisfies leading-wildcard ILIKE '%ERR-402%' without pg_trgm.",
        tuned_ddl=(
            "ALTER TABLE pgtune_tickets\n"
            "  ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (\n"
            "    to_tsvector('simple', coalesce(error_code, '') || ' ' || coalesce(subject, ''))\n"
            "  ) STORED;\n"
            "CREATE INDEX idx_pgtune_tickets_fts_gin\n"
            "  ON pgtune_tickets USING gin (search_vector);"
        ),
    ),
    ExperimentMeta(
        id="gist-daterange",
        short_title="GiST daterange",
        title="Temporal Range Containment with GiST",
        category="GiST",
        baseline_label="Scalar valid_from / valid_to",
        tuned_label="GiST daterange @> + EXCLUDE",
        summary=(
            "Finds all active SLA policies for a given date comparing two scalar inequality "
            "checks against a half-open daterange column indexed with GiST."
        ),
        why_it_happens=(
            "Scalar predicates across separate valid_from and valid_to columns cannot use a "
            "single B-Tree effectively for point-in-range containment. A GiST index organizes "
            "bounding ranges so @> prunes non-overlapping subtrees immediately while "
            "EXCLUDE USING gist blocks overlapping tenant windows at write time."
        ),
        takeaway=(
            "Model validity windows as native PostgreSQL daterange or tstzrange columns "
            "with GiST indexing and btree_gist exclusion constraints."
        ),
        controls=["target_date", "limit"],
        default_params={"target_date": "2026-06-15", "limit": 10},
        baseline_ddl="-- Scalar valid_from <= d AND d < valid_to has no range containment index.",
        tuned_ddl=(
            "CREATE EXTENSION IF NOT EXISTS btree_gist;\n"
            "ALTER TABLE pgtune_policies\n"
            "  ADD CONSTRAINT pgtune_policies_no_overlap\n"
            "  EXCLUDE USING gist (tenant_id WITH =, valid_period WITH &&);\n"
            "CREATE INDEX idx_pgtune_policies_valid_gist\n"
            "  ON pgtune_policies USING gist (valid_period);"
        ),
    ),
    ExperimentMeta(
        id="hnsw-iterative",
        short_title="HNSW iterative_scan",
        title="pgvector HNSW Filter Starvation and Recall@K",
        category="HNSW",
        baseline_label="iterative_scan = off",
        tuned_label="iterative_scan = relaxed_order",
        summary=(
            "Runs cosine similarity search filtered by tenant_id against an HNSW index, "
            "comparing plain graph search against pgvector 0.8+ iterative scanning and "
            "exact sequential scan ground truth."
        ),
        why_it_happens=(
            "Without iterative scanning, HNSW inspects at most hnsw.ef_search global "
            "neighbors before PostgreSQL applies the WHERE tenant_id filter. When a tenant "
            "owns only 1% of rows, the query returns fewer than LIMIT K rows (starvation) and "
            "misses relevant matches. Enabling iterative_scan continues expanding candidate "
            "batches until LIMIT K matches are collected or max_scan_tuples is reached."
        ),
        takeaway=(
            "Always measure Recall@K and returned row count under realistic tenant skew. "
            "Pair hnsw.iterative_scan with partitioning or partial indexes for very selective tenants."
        ),
        controls=["tenant_id", "ef_search", "iterative_scan", "limit"],
        default_params={
            "tenant_id": "tenant_rare",
            "ef_search": 10,
            "iterative_scan": "relaxed_order",
            "limit": 10,
        },
        baseline_ddl="SET LOCAL hnsw.ef_search = 10;\nSET LOCAL hnsw.iterative_scan = off;",
        tuned_ddl=(
            "SET LOCAL hnsw.ef_search = 10;\n"
            "SET LOCAL hnsw.iterative_scan = relaxed_order;\n"
            "SET LOCAL hnsw.max_scan_tuples = 20000;"
        ),
    ),
    ExperimentMeta(
        id="covering-include",
        short_title="INCLUDE Covering",
        title="Covering Index and Index-Only Scan",
        category="Covering",
        baseline_label="Index Scan (heap fetches)",
        tuned_label="Index Only Scan (INCLUDE)",
        summary=(
            "Compares a standard composite B-Tree requiring heap lookups against a covering "
            "index that stores projected payload columns directly in leaf pages."
        ),
        why_it_happens=(
            "Even when the WHERE and ORDER BY match the index keys, selecting extra columns "
            "forces PostgreSQL to jump to heap pages for every matching row. Adding non-key "
            "columns with INCLUDE lets PostgreSQL satisfy the query straight from the index "
            "leaf pages as long as the visibility map marks those heap pages all-visible."
        ),
        takeaway=(
            "Use INCLUDE for hot read queries whose projected columns are small and stable, "
            "and keep autovacuum healthy so Heap Fetches stays near zero."
        ),
        controls=["tenant_id", "days_back", "limit"],
        default_params={"tenant_id": "tenant_rare", "days_back": 120, "limit": 10},
        baseline_ddl=(
            "CREATE INDEX idx_pgtune_tickets_opt_tenant_created\n"
            "  ON pgtune_tickets_opt (tenant_id, created_at DESC);"
        ),
        tuned_ddl=(
            "CREATE INDEX idx_pgtune_tickets_cover_tenant_created\n"
            "  ON pgtune_tickets_cover (tenant_id, created_at DESC)\n"
            "  INCLUDE (id, status, amount_cents, error_code);"
        ),
    ),
)

EXPERIMENTS_BY_ID: dict[str, ExperimentMeta] = {exp.id: exp for exp in EXPERIMENTS}


def get_experiment(experiment_id: str) -> ExperimentMeta | None:
    """Return experiment metadata by ID or None if not allowlisted."""
    return EXPERIMENTS_BY_ID.get(experiment_id)
