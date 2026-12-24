"""Real pre-captured PostgreSQL 17.12 + pgvector 0.8.2 EXPLAIN JSON snapshots.

Used only when neither PGTUNE_DATABASE_URL nor SUPABASE_URL is configured.
Every response served from this module is explicitly tagged source="snapshot".
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

SNAPSHOT_PG_VERSION = "PostgreSQL 17.12 on aarch64-unknown-linux-gnu, compiled by gcc (GCC) 15.2.0, 64-bit"
SNAPSHOT_PGVECTOR_VERSION = "0.8.2"

# Exact parameters used when capturing the reference snapshots below.
SNAPSHOT_PARAMS: dict[str, dict[str, Any]] = {
    "btree-order": {"tenant_id": "tenant_rare", "days_back": 120, "limit": 10},
    "gin-tsvector": {"error_code": "ERR-402", "limit": 10},
    "gist-daterange": {"target_date": "2026-06-15", "limit": 10},
    "hnsw-iterative": {
        "tenant_id": "tenant_rare",
        "ef_search": 10,
        "iterative_scan": "relaxed_order",
        "limit": 10,
    },
    "covering-include": {"tenant_id": "tenant_rare", "days_back": 120, "limit": 10},
}

RAW_SNAPSHOTS: dict[str, dict[str, Any]] = {
    "btree-order": {
        "experiment_id": "btree-order",
        "pg_version": SNAPSHOT_PG_VERSION,
        "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
        "supports_iterative_scan": True,
        "baseline_sql": (
            "SELECT id, tenant_id, created_at, status, amount_cents "
            "FROM public.pgtune_tickets "
            "WHERE tenant_id = 'tenant_rare' AND created_at >= '2026-08-03 00:00:00+00'::timestamptz "
            "ORDER BY created_at DESC LIMIT 10"
        ),
        "tuned_sql": (
            "SELECT id, tenant_id, created_at, status, amount_cents "
            "FROM public.pgtune_tickets_opt "
            "WHERE tenant_id = 'tenant_rare' AND created_at >= '2026-08-03 00:00:00+00'::timestamptz "
            "ORDER BY created_at DESC LIMIT 10"
        ),
        "baseline_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 0.29,
                    "Total Cost": 21.45,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.187,
                    "Shared Hit Blocks": 16,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Scan",
                            "Relation Name": "pgtune_tickets",
                            "Index Name": "idx_pgtune_tickets_created_tenant",
                            "Scan Direction": "Forward",
                            "Startup Cost": 0.29,
                            "Total Cost": 82.85,
                            "Plan Rows": 39,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.08,
                            "Actual Total Time": 0.184,
                            "Shared Hit Blocks": 16,
                            "Shared Read Blocks": 0,
                            "Index Cond": "((created_at >= '2026-08-03 00:00:00+00'::timestamp with time zone) AND (tenant_id = 'tenant_rare'::text))",
                            "Rows Removed by Index Recheck": 0,
                        }
                    ],
                },
                "Planning Time": 0.335,
                "Execution Time": 0.214,
            }
        ],
        "tuned_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 0.29,
                    "Total Cost": 10.36,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.115,
                    "Shared Hit Blocks": 12,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Scan",
                            "Relation Name": "pgtune_tickets_opt",
                            "Index Name": "idx_pgtune_tickets_opt_tenant_created",
                            "Scan Direction": "Forward",
                            "Startup Cost": 0.29,
                            "Total Cost": 39.58,
                            "Plan Rows": 39,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.098,
                            "Actual Total Time": 0.113,
                            "Shared Hit Blocks": 12,
                            "Shared Read Blocks": 0,
                            "Index Cond": "((tenant_id = 'tenant_rare'::text) AND (created_at >= '2026-08-03 00:00:00+00'::timestamp with time zone))",
                            "Rows Removed by Index Recheck": 0,
                        }
                    ],
                },
                "Planning Time": 0.231,
                "Execution Time": 0.134,
            }
        ],
        "recall_meta": None,
        "notes": ["Served from measured PostgreSQL 17.12 reference snapshot (12,000 tickets)."],
    },
    "gin-tsvector": {
        "experiment_id": "gin-tsvector",
        "pg_version": SNAPSHOT_PG_VERSION,
        "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
        "supports_iterative_scan": True,
        "baseline_sql": (
            "SELECT id, tenant_id, error_code, subject "
            "FROM public.pgtune_tickets "
            "WHERE error_code ILIKE '%ERR-402%' OR subject ILIKE '%ERR-402%' LIMIT 10"
        ),
        "tuned_sql": (
            "SELECT id, tenant_id, error_code, subject "
            "FROM public.pgtune_tickets "
            "WHERE search_vector @@ plainto_tsquery('simple', 'ERR-402') LIMIT 10"
        ),
        "baseline_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 0.0,
                    "Total Cost": 38.54,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 2.277,
                    "Shared Hit Blocks": 27,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Seq Scan",
                            "Relation Name": "pgtune_tickets",
                            "Startup Cost": 0.0,
                            "Total Cost": 555.0,
                            "Plan Rows": 144,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.269,
                            "Actual Total Time": 2.273,
                            "Shared Hit Blocks": 27,
                            "Shared Read Blocks": 0,
                            "Filter": "((error_code ~~* '%ERR-402%'::text) OR (subject ~~* '%ERR-402%'::text))",
                            "Rows Removed by Filter": 820,
                        }
                    ],
                },
                "Planning Time": 7.62,
                "Execution Time": 2.317,
            }
        ],
        "tuned_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 4.28,
                    "Total Cost": 13.07,
                    "Plan Rows": 8,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.144,
                    "Shared Hit Blocks": 15,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Bitmap Heap Scan",
                            "Relation Name": "pgtune_tickets",
                            "Startup Cost": 4.28,
                            "Total Cost": 13.07,
                            "Plan Rows": 8,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.084,
                            "Actual Total Time": 0.141,
                            "Shared Hit Blocks": 15,
                            "Shared Read Blocks": 0,
                            "Recheck Cond": "(search_vector @@ '''err'' & ''-402'''::tsquery)",
                            "Rows Removed by Index Recheck": 0,
                            "Plans": [
                                {
                                    "Node Type": "Bitmap Index Scan",
                                    "Index Name": "idx_pgtune_tickets_fts_gin",
                                    "Startup Cost": 0.0,
                                    "Total Cost": 4.28,
                                    "Plan Rows": 8,
                                    "Actual Rows": 144,
                                    "Actual Loops": 1,
                                    "Actual Startup Time": 0.06,
                                    "Actual Total Time": 0.06,
                                    "Shared Hit Blocks": 5,
                                    "Shared Read Blocks": 0,
                                    "Index Cond": "(search_vector @@ '''err'' & ''-402'''::tsquery)",
                                }
                            ],
                        }
                    ],
                },
                "Planning Time": 10.189,
                "Execution Time": 0.769,
            }
        ],
        "recall_meta": None,
        "notes": ["Served from measured PostgreSQL 17.12 reference snapshot (12,000 tickets)."],
    },
    "gist-daterange": {
        "experiment_id": "gist-daterange",
        "pg_version": SNAPSHOT_PG_VERSION,
        "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
        "supports_iterative_scan": True,
        "baseline_sql": (
            "SELECT id, tenant_id, policy_name, tier, valid_from, valid_to "
            "FROM public.pgtune_policies "
            "WHERE valid_from <= '2026-06-15'::date AND '2026-06-15'::date < valid_to "
            "ORDER BY tenant_id LIMIT 10"
        ),
        "tuned_sql": (
            "SELECT id, tenant_id, policy_name, tier, valid_from, valid_to "
            "FROM public.pgtune_policies "
            "WHERE valid_period @> '2026-06-15'::date "
            "ORDER BY tenant_id LIMIT 10"
        ),
        "baseline_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 88.67,
                    "Total Cost": 88.69,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.494,
                    "Shared Hit Blocks": 38,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Sort",
                            "Sort Method": "top-N heapsort",
                            "Sort Space Used": 25,
                            "Startup Cost": 88.67,
                            "Total Cost": 89.67,
                            "Plan Rows": 401,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.491,
                            "Actual Total Time": 0.492,
                            "Shared Hit Blocks": 38,
                            "Shared Read Blocks": 0,
                            "Plans": [
                                {
                                    "Node Type": "Seq Scan",
                                    "Relation Name": "pgtune_policies",
                                    "Startup Cost": 0.0,
                                    "Total Cost": 80.0,
                                    "Plan Rows": 401,
                                    "Actual Rows": 150,
                                    "Actual Loops": 1,
                                    "Actual Startup Time": 0.32,
                                    "Actual Total Time": 0.386,
                                    "Shared Hit Blocks": 35,
                                    "Shared Read Blocks": 0,
                                    "Filter": "((valid_from <= '2026-06-15'::date) AND ('2026-06-15'::date < valid_to))",
                                    "Rows Removed by Filter": 2850,
                                }
                            ],
                        }
                    ],
                },
                "Planning Time": 0.353,
                "Execution Time": 0.521,
            }
        ],
        "tuned_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 43.63,
                    "Total Cost": 43.65,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.144,
                    "Shared Hit Blocks": 5,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Sort",
                            "Sort Method": "top-N heapsort",
                            "Sort Space Used": 25,
                            "Startup Cost": 43.63,
                            "Total Cost": 44.0,
                            "Plan Rows": 150,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.142,
                            "Actual Total Time": 0.142,
                            "Shared Hit Blocks": 5,
                            "Shared Read Blocks": 0,
                            "Plans": [
                                {
                                    "Node Type": "Bitmap Heap Scan",
                                    "Relation Name": "pgtune_policies",
                                    "Startup Cost": 3.51,
                                    "Total Cost": 40.38,
                                    "Plan Rows": 150,
                                    "Actual Rows": 150,
                                    "Actual Loops": 1,
                                    "Actual Startup Time": 0.045,
                                    "Actual Total Time": 0.073,
                                    "Shared Hit Blocks": 5,
                                    "Shared Read Blocks": 0,
                                    "Recheck Cond": "(valid_period @> '2026-06-15'::date)",
                                    "Rows Removed by Index Recheck": 0,
                                    "Plans": [
                                        {
                                            "Node Type": "Bitmap Index Scan",
                                            "Index Name": "idx_pgtune_policies_valid_gist",
                                            "Startup Cost": 0.0,
                                            "Total Cost": 3.47,
                                            "Plan Rows": 150,
                                            "Actual Rows": 150,
                                            "Actual Loops": 1,
                                            "Actual Startup Time": 0.029,
                                            "Actual Total Time": 0.029,
                                            "Shared Hit Blocks": 2,
                                            "Shared Read Blocks": 0,
                                            "Index Cond": "(valid_period @> '2026-06-15'::date)",
                                        }
                                    ],
                                }
                            ],
                        }
                    ],
                },
                "Planning Time": 0.123,
                "Execution Time": 0.192,
            }
        ],
        "recall_meta": None,
        "notes": ["Served from measured PostgreSQL 17.12 reference snapshot (3,000 policies)."],
    },
    "hnsw-iterative": {
        "experiment_id": "hnsw-iterative",
        "pg_version": SNAPSHOT_PG_VERSION,
        "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
        "supports_iterative_scan": True,
        "baseline_sql": (
            "SET LOCAL hnsw.ef_search = 10; SET LOCAL hnsw.iterative_scan = off; "
            "SELECT id FROM public.pgtune_docs WHERE tenant_id = 'tenant_rare' "
            "ORDER BY embedding <=> $query_vec LIMIT 10"
        ),
        "tuned_sql": (
            "SET LOCAL hnsw.ef_search = 10; SET LOCAL hnsw.iterative_scan = relaxed_order; "
            "SELECT id FROM public.pgtune_docs WHERE tenant_id = 'tenant_rare' "
            "ORDER BY embedding <=> $query_vec LIMIT 10"
        ),
        "baseline_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 22.81,
                    "Total Cost": 233.48,
                    "Plan Rows": 10,
                    "Actual Rows": 1,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.062,
                    "Shared Hit Blocks": 132,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Scan",
                            "Relation Name": "pgtune_docs",
                            "Index Name": "idx_pgtune_docs_hnsw",
                            "Scan Direction": "Forward",
                            "Startup Cost": 22.81,
                            "Total Cost": 865.5,
                            "Plan Rows": 40,
                            "Actual Rows": 1,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.056,
                            "Actual Total Time": 0.061,
                            "Shared Hit Blocks": 132,
                            "Shared Read Blocks": 0,
                            "Filter": "(tenant_id = 'tenant_rare'::text)",
                            "Rows Removed by Filter": 9,
                            "Order By": "(embedding <=> <vector(128)>)",
                        }
                    ],
                },
                "Planning Time": 0.037,
                "Execution Time": 0.075,
            }
        ],
        "tuned_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 22.81,
                    "Total Cost": 233.48,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 2.664,
                    "Shared Hit Blocks": 3110,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Scan",
                            "Relation Name": "pgtune_docs",
                            "Index Name": "idx_pgtune_docs_hnsw",
                            "Scan Direction": "Forward",
                            "Startup Cost": 22.81,
                            "Total Cost": 865.5,
                            "Plan Rows": 40,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.065,
                            "Actual Total Time": 2.661,
                            "Shared Hit Blocks": 3110,
                            "Shared Read Blocks": 0,
                            "Filter": "(tenant_id = 'tenant_rare'::text)",
                            "Rows Removed by Filter": 910,
                            "Order By": "(embedding <=> <vector(128)>)",
                        }
                    ],
                },
                "Planning Time": 0.045,
                "Execution Time": 2.697,
            }
        ],
        "recall_meta": {
            "k": 10,
            "ground_truth_count": 10,
            "baseline_returned": 1,
            "baseline_hits": 1,
            "tuned_returned": 10,
            "tuned_hits": 10,
        },
        "notes": ["Served from measured PostgreSQL 17.12 + pgvector 0.8.2 snapshot (4,000 docs, 128-dim)."],
    },
    "covering-include": {
        "experiment_id": "covering-include",
        "pg_version": SNAPSHOT_PG_VERSION,
        "pgvector_version": SNAPSHOT_PGVECTOR_VERSION,
        "supports_iterative_scan": True,
        "baseline_sql": (
            "SELECT id, status, amount_cents, error_code "
            "FROM public.pgtune_tickets_opt "
            "WHERE tenant_id = 'tenant_rare' AND created_at >= '2026-08-03 00:00:00+00'::timestamptz "
            "ORDER BY created_at DESC LIMIT 10"
        ),
        "tuned_sql": (
            "SELECT id, status, amount_cents, error_code "
            "FROM public.pgtune_tickets_cover "
            "WHERE tenant_id = 'tenant_rare' AND created_at >= '2026-08-03 00:00:00+00'::timestamptz "
            "ORDER BY created_at DESC LIMIT 10"
        ),
        "baseline_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 0.29,
                    "Total Cost": 10.36,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.055,
                    "Shared Hit Blocks": 12,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Scan",
                            "Relation Name": "pgtune_tickets_opt",
                            "Index Name": "idx_pgtune_tickets_opt_tenant_created",
                            "Scan Direction": "Forward",
                            "Startup Cost": 0.29,
                            "Total Cost": 39.58,
                            "Plan Rows": 39,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.038,
                            "Actual Total Time": 0.053,
                            "Shared Hit Blocks": 12,
                            "Shared Read Blocks": 0,
                            "Index Cond": "((tenant_id = 'tenant_rare'::text) AND (created_at >= '2026-08-03 00:00:00+00'::timestamp with time zone))",
                            "Rows Removed by Index Recheck": 0,
                        }
                    ],
                },
                "Planning Time": 0.316,
                "Execution Time": 0.085,
            }
        ],
        "tuned_plan": [
            {
                "Plan": {
                    "Node Type": "Limit",
                    "Startup Cost": 0.29,
                    "Total Cost": 0.77,
                    "Plan Rows": 10,
                    "Actual Rows": 10,
                    "Actual Loops": 1,
                    "Actual Total Time": 0.056,
                    "Shared Hit Blocks": 3,
                    "Shared Read Blocks": 0,
                    "Plans": [
                        {
                            "Node Type": "Index Only Scan",
                            "Relation Name": "pgtune_tickets_cover",
                            "Index Name": "idx_pgtune_tickets_cover_tenant_created",
                            "Scan Direction": "Forward",
                            "Startup Cost": 0.29,
                            "Total Cost": 2.17,
                            "Plan Rows": 39,
                            "Actual Rows": 10,
                            "Actual Loops": 1,
                            "Actual Startup Time": 0.053,
                            "Actual Total Time": 0.054,
                            "Shared Hit Blocks": 3,
                            "Shared Read Blocks": 0,
                            "Heap Fetches": 0,
                            "Index Cond": "((tenant_id = 'tenant_rare'::text) AND (created_at >= '2026-08-03 00:00:00+00'::timestamp with time zone))",
                            "Rows Removed by Index Recheck": 0,
                        }
                    ],
                },
                "Planning Time": 0.208,
                "Execution Time": 0.073,
            }
        ],
        "recall_meta": None,
        "notes": ["Served from measured PostgreSQL 17.12 reference snapshot (12,000 tickets, VACUUM ANALYZE applied)."],
    },
}


def get_snapshot(experiment_id: str) -> dict[str, Any]:
    """Return a deep copy of a measured reference snapshot."""
    if experiment_id not in RAW_SNAPSHOTS:
        raise KeyError(f"Unknown snapshot experiment_id: {experiment_id}")
    return deepcopy(RAW_SNAPSHOTS[experiment_id])
