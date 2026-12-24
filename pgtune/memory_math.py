"""Vector storage and HNSW RAM sizing engine (float32, halfvec, int8 SQ, binary)."""

from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, Field

AllowedDim = Literal[384, 768, 1024, 1536, 3072]

PGVECTOR_FLOAT32_HNSW_MAX_DIM = 2000
PGVECTOR_HALFVEC_HNSW_MAX_DIM = 4000
PG_OVERHEAD_MULTIPLIER = 1.15
BYTES_PER_HNSW_EDGE_POINTER = 8


class MemoryEstimateRequest(BaseModel):
    """Input parameters for vector memory footprint estimation."""

    vectors: int = Field(default=1_000_000, ge=10_000, le=50_000_000)
    dimensions: AllowedDim = 1536
    hnsw_m: int = Field(default=16, ge=8, le=64)
    monthly_growth_pct: float = Field(default=10.0, ge=0.0, le=50.0)
    projection_months: int = Field(default=12, ge=0, le=36)


class FormatBreakdown(BaseModel):
    """Per-format storage and RAM breakdown."""

    id: Literal["float32", "halfvec", "int8", "binary"]
    label: str
    bytes_per_vector: int
    raw_vector_bytes: int
    hnsw_graph_bytes: int
    pg_overhead_bytes: int
    total_bytes: int
    rescore_source_bytes: int = 0
    savings_vs_float32_pct: float
    hnsw_supported: bool
    note: str


class GrowthPoint(BaseModel):
    """Projected total bytes at a future month under compounding growth."""

    month: int
    vectors: int
    float32_bytes: int
    halfvec_bytes: int
    int8_bytes: int
    binary_bytes: int


class MemoryEstimateResponse(BaseModel):
    """Complete RAM footprint report, dimension warnings, and architecture tier."""

    vectors: int
    dimensions: int
    hnsw_m: int
    monthly_growth_pct: float
    projection_months: int
    projected_vectors: int
    formats: list[FormatBreakdown]
    growth_projection: list[GrowthPoint]
    recommended_tier: str
    recommended_format: str
    rationale: str
    warnings: list[str]
    cloud_ram_tiers: list[dict[str, str]]


def _build_breakdown(
    fmt_id: Literal["float32", "halfvec", "int8", "binary"],
    label: str,
    bytes_per_vector: int,
    vectors: int,
    hnsw_m: int,
    float32_total: int,
    hnsw_supported: bool,
    note: str,
    rescore_source_bytes: int = 0,
) -> FormatBreakdown:
    raw_bytes = vectors * bytes_per_vector
    graph_bytes = vectors * hnsw_m * 2 * BYTES_PER_HNSW_EDGE_POINTER
    subtotal = raw_bytes + graph_bytes
    overhead_bytes = round(subtotal * (PG_OVERHEAD_MULTIPLIER - 1.0))
    total_bytes = subtotal + overhead_bytes
    savings = 0.0 if float32_total <= 0 else round((1.0 - total_bytes / float32_total) * 100.0, 1)
    return FormatBreakdown(
        id=fmt_id,
        label=label,
        bytes_per_vector=bytes_per_vector,
        raw_vector_bytes=raw_bytes,
        hnsw_graph_bytes=graph_bytes,
        pg_overhead_bytes=overhead_bytes,
        total_bytes=total_bytes,
        rescore_source_bytes=rescore_source_bytes,
        savings_vs_float32_pct=savings,
        hnsw_supported=hnsw_supported,
        note=note,
    )


def _format_gib(num_bytes: int) -> str:
    return f"{num_bytes / (1024 ** 3):.1f} GiB"


def _recommended_architecture(float32_bytes: int, halfvec_bytes: int, int8_bytes: int, dimensions: int) -> tuple[str, str, str]:
    gb_f32 = float32_bytes / (1024 ** 3)
    gb_half = halfvec_bytes / (1024 ** 3)
    gb_int8 = int8_bytes / (1024 ** 3)

    if dimensions > PGVECTOR_FLOAT32_HNSW_MAX_DIM:
        if gb_half <= 64:
            return (
                "pgvector halfvec",
                "halfvec",
                (
                    f"At {dimensions} dimensions, float32 vector exceeds pgvector's 2,000-dimension "
                    f"HNSW limit. halfvec fits within the 4,000-dimension HNSW cap at {_format_gib(halfvec_bytes)}."
                ),
            )
        if gb_int8 <= 128:
            return (
                "Quantized mmap / dedicated vector host",
                "int8",
                (
                    f"At {dimensions} dimensions and {_format_gib(halfvec_bytes)} for halfvec, "
                    f"consider int8 scalar quantization ({_format_gib(int8_bytes)}) or mmap-backed storage."
                ),
            )
        return (
            "Distributed sharding",
            "binary",
            (
                f"At {dimensions} dimensions, even int8 requires {_format_gib(int8_bytes)}. "
                "Partition by tenant or shard across multiple nodes with binary quantization plus rescoring."
            ),
        )

    if gb_f32 <= 16:
        return (
            "pgvector float32",
            "float32",
            f"Full-precision float32 fits comfortably in memory ({_format_gib(float32_bytes)} including graph and page overhead).",
        )
    if gb_half <= 64:
        return (
            "pgvector halfvec",
            "halfvec",
            (
                f"float32 requires {_format_gib(float32_bytes)}, whereas halfvec cuts index RAM "
                f"to {_format_gib(halfvec_bytes)} with minor recall impact."
            ),
        )
    if gb_int8 <= 128:
        return (
            "Quantized mmap / dedicated vector host",
            "int8",
            (
                f"Even halfvec requires {_format_gib(halfvec_bytes)}. Use int8 scalar quantization "
                f"({_format_gib(int8_bytes)}) with disk/mmap backing or a dedicated vector node."
            ),
        )
    return (
        "Distributed sharding",
        "binary",
        (
            f"Index size exceeds single-node cost-effective RAM tiers (int8: {_format_gib(int8_bytes)}). "
            "Partition by tenant or shard across multiple nodes with binary quantization plus rescoring."
        ),
    )


def estimate_memory(req: MemoryEstimateRequest) -> MemoryEstimateResponse:
    """Compute exact vector payload, HNSW graph edges, overhead, and growth projections."""
    n = req.vectors
    d = req.dimensions
    m = req.hnsw_m

    f32_per = d * 4
    half_per = d * 2
    int8_per = d
    bin_per = math.ceil(d / 8)

    f32_raw = n * f32_per
    graph = n * m * 2 * BYTES_PER_HNSW_EDGE_POINTER
    f32_total = (f32_raw + graph) + round((f32_raw + graph) * (PG_OVERHEAD_MULTIPLIER - 1.0))

    f32_supported = d <= PGVECTOR_FLOAT32_HNSW_MAX_DIM
    half_supported = d <= PGVECTOR_HALFVEC_HNSW_MAX_DIM

    formats = [
        _build_breakdown(
            "float32",
            "float32 (vector)",
            f32_per,
            n,
            m,
            f32_total,
            hnsw_supported=f32_supported,
            note=(
                "Standard pgvector storage. Highest precision."
                if f32_supported
                else "Exceeds pgvector 2,000-dim HNSW index cap; requires halfvec or dimensionality reduction."
            ),
        ),
        _build_breakdown(
            "halfvec",
            "halfvec (float16)",
            half_per,
            n,
            m,
            f32_total,
            hnsw_supported=half_supported,
            note="Halves vector bytes and raises the HNSW cap to 4,000 dimensions.",
        ),
        _build_breakdown(
            "int8",
            "int8 SQ (estimated)",
            int8_per,
            n,
            m,
            f32_total,
            hnsw_supported=True,
            note="Estimated scalar quantization footprint (native in Qdrant/Lucene; not a native pgvector 0.8 HNSW opclass).",
        ),
        _build_breakdown(
            "binary",
            "binary (1-bit + rescore note)",
            bin_per,
            n,
            m,
            f32_total,
            hnsw_supported=True,
            note="Tiny index footprint; keep float32 or halfvec vectors on disk/RAM for oversampled rescoring.",
            rescore_source_bytes=n * half_per,
        ),
    ]

    warnings: list[str] = []
    if not f32_supported:
        warnings.append(
            f"pgvector caps HNSW indexes on vector({d}) at 2,000 dimensions. Use halfvec({d}) (cap 4,000) or binary quantization."
        )
    if req.monthly_growth_pct >= 25:
        warnings.append(
            f"At {req.monthly_growth_pct:.0f}% monthly growth, total corpus doubles roughly every {math.log(2) / math.log(1 + req.monthly_growth_pct / 100):.1f} months."
        )

    growth_points: list[GrowthPoint] = []
    step = 1 if req.projection_months <= 12 else 3
    months = sorted(set(list(range(0, req.projection_months + 1, step)) + [req.projection_months]))
    rate = 1.0 + req.monthly_growth_pct / 100.0
    for month in months:
        nv = round(n * (rate ** month))
        g_bytes = nv * m * 2 * BYTES_PER_HNSW_EDGE_POINTER
        growth_points.append(
            GrowthPoint(
                month=month,
                vectors=nv,
                float32_bytes=round((nv * f32_per + g_bytes) * PG_OVERHEAD_MULTIPLIER),
                halfvec_bytes=round((nv * half_per + g_bytes) * PG_OVERHEAD_MULTIPLIER),
                int8_bytes=round((nv * int8_per + g_bytes) * PG_OVERHEAD_MULTIPLIER),
                binary_bytes=round((nv * bin_per + g_bytes) * PG_OVERHEAD_MULTIPLIER),
            )
        )

    projected_vectors = growth_points[-1].vectors
    tier, rec_fmt, rationale = _recommended_architecture(
        formats[0].total_bytes, formats[1].total_bytes, formats[2].total_bytes, d
    )

    def _fit_label(total_bytes: int) -> str:
        gb = total_bytes / (1024 ** 3)
        if gb <= 8:
            return "8-16 GiB RAM (small managed DB)"
        if gb <= 32:
            return "32-64 GiB RAM (mid-size dedicated instance)"
        if gb <= 128:
            return "128-256 GiB RAM (memory-optimized instance)"
        if gb <= 512:
            return "512 GiB+ RAM (high-memory or mmap tier)"
        return "Multi-node sharded cluster"

    cloud_ram_tiers = [
        {"format": fmt.label, "index_ram": _format_gib(fmt.total_bytes), "suggested_node": _fit_label(fmt.total_bytes)}
        for fmt in formats
    ]

    return MemoryEstimateResponse(
        vectors=n,
        dimensions=d,
        hnsw_m=m,
        monthly_growth_pct=req.monthly_growth_pct,
        projection_months=req.projection_months,
        projected_vectors=projected_vectors,
        formats=formats,
        growth_projection=growth_points,
        recommended_tier=tier,
        recommended_format=rec_fmt,
        rationale=rationale,
        warnings=warnings,
        cloud_ram_tiers=cloud_ram_tiers,
    )
