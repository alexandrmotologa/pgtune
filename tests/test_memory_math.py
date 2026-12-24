"""Tests for vector RAM sizing, dimension caps, and growth projections."""

from __future__ import annotations

import math

from pgtune.memory_math import MemoryEstimateRequest, estimate_memory


def test_exact_bytes_per_vector_formulas() -> None:
    res = estimate_memory(MemoryEstimateRequest(vectors=100_000, dimensions=1536, hnsw_m=16, projection_months=12))
    by_id = {fmt.id: fmt for fmt in res.formats}

    assert by_id["float32"].bytes_per_vector == 1536 * 4
    assert by_id["halfvec"].bytes_per_vector == 1536 * 2
    assert by_id["int8"].bytes_per_vector == 1536
    assert by_id["binary"].bytes_per_vector == math.ceil(1536 / 8)
    assert by_id["float32"].total_bytes > by_id["halfvec"].total_bytes > by_id["int8"].total_bytes > by_id["binary"].total_bytes
    assert by_id["halfvec"].savings_vs_float32_pct > 40.0
    assert by_id["binary"].rescore_source_bytes == 100_000 * 1536 * 2


def test_3072_dimension_flags_float32_hnsw_limit() -> None:
    res = estimate_memory(MemoryEstimateRequest(vectors=500_000, dimensions=3072, hnsw_m=16))
    by_id = {fmt.id: fmt for fmt in res.formats}

    assert by_id["float32"].hnsw_supported is False
    assert by_id["halfvec"].hnsw_supported is True
    assert any("2,000" in w for w in res.warnings)
    assert res.recommended_format == "halfvec"


def test_large_corpus_compounding_growth_no_overflow() -> None:
    res = estimate_memory(
        MemoryEstimateRequest(
            vectors=50_000_000,
            dimensions=3072,
            hnsw_m=32,
            monthly_growth_pct=30.0,
            projection_months=24,
        )
    )
    assert res.projected_vectors > res.vectors
    assert len(res.growth_projection) >= 2
    assert res.recommended_tier == "Distributed sharding"
    assert all("GiB" in tier["index_ram"] for tier in res.cloud_ram_tiers)
    assert any("doubles" in w for w in res.warnings)
