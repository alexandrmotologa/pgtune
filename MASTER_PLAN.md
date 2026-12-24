# `pgtune`: Architecture, Engineering and Vercel Deployment Master Plan

> Interactive PostgreSQL and `pgvector` Query Plan (`EXPLAIN ANALYZE, BUFFERS`), Index Strategy (`B-Tree`, `GIN`, `GiST`, `HNSW`), `iterative_scan`, and `float32` vs `halfvec` Memory Lab built with Python 3.12, FastAPI, PostgreSQL, and Next.js.
> Target Positioning: Applied AI and Database Engineer, PostgreSQL / `pgvector` Architect, Full-Stack Python and Next.js Developer.
> Ecosystem Role: Turns abstract database indexing theory into real `EXPLAIN (ANALYZE, BUFFERS)` comparisons so engineers can inspect exact scan costs, buffer reads, recall degradation, row starvation, and RAM math side by side.

---

## 1. Executive Summary and Strategic Positioning

### 1.1 Real-World Engineering Problem
SQL and `pgvector` performance bugs rarely appear on 200-row dev datasets. They surface in production at 50K to 5M rows:
1. **Wrong Composite B-Tree Column Order:** Creating `(created_at, tenant_id)` instead of `(tenant_id, created_at)` forces PostgreSQL to scan extra index pages or fall back to sorting on equality-plus-range queries.
2. **Full-Text Search Without GIN:** Running `ILIKE '%ERR-402%'` forces a full `Seq Scan` because leading-wildcard pattern matching cannot traverse a standard B-Tree.
3. **Selective `WHERE` Starvation in HNSW:** Filtering `WHERE tenant_id = 'tenant_rare'` (about 1% of rows) on a plain HNSW index returns fewer than `LIMIT K` rows unless `hnsw.iterative_scan` (available in `pgvector >= 0.8.0`) is enabled.
4. **Silent `float32` RAM Explosion and Dimension Caps:** Using `vector(1536)` over `halfvec(1536)` doubles memory usage with minor recall impact, and `vector` HNSW indexes cap at 2,000 dimensions while `halfvec` supports up to 4,000 dimensions.

### 1.2 Ecosystem Positioning Across Related Public Repositories (0% Overlap)

Every companion repository below is public on GitHub and addresses a distinct layer of the database stack:

| Companion Project | Primary Responsibility | Clear Boundary vs `pgtune` |
| --- | --- | --- |
| [planforge](https://github.com/alexandrmotologa/planforge) | Static SQL `EXPLAIN` plan visualizer, buffer cost waterfall, and missing index advisor | Parses pasted plans; does not execute live PostgreSQL + `pgvector` A/B index toggles (`ef_search`, `iterative_scan`, `INCLUDE`) against seeded workloads |
| [indexlens](https://github.com/alexandrmotologa/indexlens) | Non-invasive PostgreSQL slow query explainer, autovacuum watchdog, and missing index synthesizer | Observes production telemetry and bloat; not an interactive side-by-side teaching lab |
| [pg-lockguard](https://github.com/alexandrmotologa/pg-lockguard) | Zero-downtime PostgreSQL DDL lock analyzer and migration linter | Audits `ALTER TABLE` lock hazards; unrelated to `SELECT` query planning or `pgvector` tuning |
| [schemaguard](https://github.com/alexandrmotologa/schemaguard) | Declarative schema drift auditor and zero-loss rollback generator | Compares schema definitions; does not measure buffer hits, heap fetches, or HNSW recall |
| [hnswprobe](https://github.com/alexandrmotologa/hnswprobe) | HNSW graph degradation, tombstone bloat, and delete-decay profiler across vector DBs | Profiles update/delete fragmentation; does not run relational B-Tree, GIN, GiST, or covering `EXPLAIN BUFFERS` comparisons |
| [querylens](https://github.com/alexandrmotologa/querylens) | Java 21 wire-protocol proxy detecting N+1 query anti-patterns | Intercepts ORM traffic on the wire; unrelated to interactive index strategy labs |
| [sqlloom](https://github.com/alexandrmotologa/sqlloom) | Transparent PostgreSQL wire-protocol query cache and read acceleration proxy | Caches read queries with write invalidation; does not compare query execution plans |
| [sqlrag](https://github.com/alexandrmotologa/sqlrag) | Dual-plane hybrid Text-to-SQL and entity-scoped `pgvector` RAG query router | Routes natural-language questions through AST-checked SQL + RAG; does not teach or benchmark index plans |
| [queryproof](https://github.com/alexandrmotologa/queryproof) | Deterministic Text-to-SQL verification and falsification engine in Go | Checks SQL correctness for join fan-out and metric drift; not a physical index tuning lab |
| [dblens](https://github.com/alexandrmotologa/dblens) | Terminal database studio and virtualized data grid | Interactive CRUD TUI across five databases; not a visual plan comparator |
| [litelens](https://github.com/alexandrmotologa/litelens) | Single-binary SQLite observability studio and WAL engine | Targets SQLite WAL concurrency; unrelated to PostgreSQL `pgvector`, GIN, GiST, or `halfvec` |
| [embdb](https://github.com/alexandrmotologa/embdb) | Single-binary embedded hybrid vector database in Go | Standalone embedded storage engine; unrelated to PostgreSQL planner tuning |
| `pgtune` (this project) | **Interactive PostgreSQL + `pgvector` Lab and `EXPLAIN ANALYZE` Comparator** with 5 allowlisted parameterized A/B experiments (`B-Tree`, `GIN`, `GiST`, `HNSW ef_search` + `iterative_scan`, `INCLUDE` covering) and vector RAM sizing calculator | Dedicated hands-on PostgreSQL + `pgvector` performance lab |

### 1.3 Portfolio and GitHub Positioning
- **GitHub Metadata Coupling (14 Topics across 4 Dimensions):**
  - *Primary Domain*: `postgresql`, `pgvector`, `query-optimization`, `database-internals`
  - *Protocols / Formats*: `explain-analyze`, `hnsw`, `gin-index`, `gist-index`
  - *Engineering Patterns*: `ab-benchmark`, `indexing-strategy`, `memory-modeling`
  - *Stack / Category*: `python`, `fastapi`, `nextjs`
- **90-Second Demo Hook:** Open **Experiment 1 (Composite B-Tree Order)** or **Experiment 4 (HNSW Selective Tenant Filter)**, click **Run A/B Comparison**, and inspect the baseline plan (`Seq Scan` or starved rows) next to the tuned plan (`Index Only Scan` or full `LIMIT K` via `iterative_scan`), with exact `Execution Time ms`, `Shared Hit/Read Buffers`, `Recall@K`, and a concise technical explanation.

---

## 2. System Architecture

```text
+-----------------------------------------------------------------------+
|       Next.js Technical Blueprint Lab & Plan Comparator (src/app/)    |
|    Experiment Picker -> Dual EXPLAIN Tree + Buffer Chart + RAM Calc   |
+-----------------------------------------------------------------------+
                                   |
                         REST JSON (/api/*)
                                   v
+-----------------------------------------------------------------------+
|         Python 3.12 FastAPI Safe Experiment Runner (pgtune/)          |
|                                                                       |
|  +-----------------------------+     +-----------------------------+  |
|  | Allowlisted Lab Scenarios   |---->| Plan & Buffer JSON Parser   |  |
|  | - Zero arbitrary raw SQL    |     | - EXPLAIN (FORMAT JSON,     |  |
|  | - Strict Pydantic bounds    |     |   ANALYZE, BUFFERS)         |  |
|  | - Read-only tx + 3s timeout |     | - Extracts Node Type, Cost, |  |
|  +-----------------------------+     |   Rows, Shared Hit/Read     |  |
|                                      +--------------+--------------+  |
|                                                     |                 |
|                                                     v                 |
|  +-----------------------------------------------------------------+  |
|  |         HNSW Recall & Vector Memory Footprint Engine            |  |
|  |  - Compares HNSW (ef_search, iterative_scan) vs exact scan      |  |
|  |  - Models float32 vs halfvec(fp16) vs int8 SQ vs binary RAM     |  |
|  +-----------------------------------------------------------------+  |
+-----------------------------------------------------------------------+
                                   |
         +-------------------------+-------------------------+
         v                         v                         v
+-------------------+   +---------------------+   +----------------------+
| Direct Postgres   |   | Hosted Postgres     |   | Measured Reference   |
| psycopg[binary]   |   | HTTPS RPC Adapter   |   | Snapshot Fallback    |
| (Docker / Local)  |   | (Vercel serverless) |   | (PG17 + pgvector     |
|                   |   |                     |   |  captured JSON plans)|
+-------------------+   +---------------------+   +----------------------+
```

### 2.1 Execution Modes & Provenance Transparency
1. **Direct Postgres (`PGTUNE_DATABASE_URL`):** Executes allowlisted parameterized templates through `psycopg[binary]` inside a `READ ONLY` transaction with `SET LOCAL statement_timeout = '3000ms'`.
2. **HTTPS RPC (`SUPABASE_URL` + `SUPABASE_PUBLISHABLE_KEY`):** Invokes strictly allowlisted PostgreSQL functions via PostgREST HTTPS with no persistent TCP pool and no service-role secret required for read-only experiments.
3. **Measured Reference Snapshot (`snapshots.py`):** Used automatically when neither database env var is set or when the remote database is unreachable. Snapshots store real `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` outputs captured from PostgreSQL 17.12 with `pgvector 0.8.2`, never synthetic numbers.

Every API response and UI header explicitly reports `source` (`live_postgres`, `live_rpc`, or `snapshot`), database version, and `pgvector` version.

---

## 3. Curated Lab Experiments and Mathematical Formulas

### 3.1 Five Core Side-by-Side Experiments (Real `EXPLAIN (ANALYZE, BUFFERS)`)
1. **Composite B-Tree Column Order (`btree-order`):**
   - Compares reversed `(created_at, tenant_id)` or unindexed scan against `(tenant_id, created_at DESC)` on `WHERE tenant_id = $1 AND created_at >= $2 ORDER BY created_at DESC LIMIT $3`.
   - Teaches equality-first, range/sort-second column ordering and eliminating extra index page probes and `Sort` nodes.
2. **Full-Text Exact Error Codes (`gin-tsvector`):**
   - Compares `ILIKE '%ERR-402%'` (`Seq Scan`) against `search_vector @@ plainto_tsquery('simple', $1)` backed by a `GIN` inverted index on `pgtune_tickets`.
   - Teaches why leading-wildcard `ILIKE` cannot traverse a B-Tree while `GIN` uses posting lists.
3. **Temporal Range Lookups (`gist-daterange`):**
   - Compares scalar `valid_from <= $2 AND (valid_to IS NULL OR $2 < valid_to)` against `valid_period @> $2::date` backed by a `GiST` index and `EXCLUDE USING gist (tenant_id WITH =, valid_period WITH &&)` constraint on `pgtune_policies`.
   - Teaches range indexing and database-enforced anti-overlap integrity.
4. **`pgvector` HNSW `ef_search` and Selective Filter Starvation (`hnsw-iterative`):**
   - Compares `hnsw.iterative_scan = off` against `hnsw.iterative_scan = relaxed_order` (configurable `hnsw.ef_search` in `[10, 40, 100, 200, 400]`) on `WHERE tenant_id = $1 ORDER BY embedding <=> $vec LIMIT $3`, measuring exact `Recall@K` and returned row count against exact sequential scan ground truth.
   - Note on older `pgvector < 0.8.0`: the runner detects the installed extension version and returns a clear compatibility notice instead of throwing a GUC error.
5. **Covering Index and Index-Only Scan (`covering-include`):**
   - Compares regular `Index Scan` on `(tenant_id, created_at DESC)` (extra heap fetches) against covering `Index Only Scan` using `INCLUDE (status, amount_cents, error_code)`, highlighting `Heap Fetches` and `Shared Hit Blocks` deltas.
   - Edge case: `seed_pg.py` and the schema migration run `VACUUM ANALYZE` after seeding so the visibility map marks pages all-visible; otherwise Postgres must still visit the heap.

### 3.2 Vector Storage and HNSW RAM Sizing Calculator
For `N` vectors (`10,000` to `50,000,000`), dimension `D` (`384`, `768`, `1024`, `1536`, `3072`), HNSW `m` (`8` to `64`), and monthly growth rate `g` (`0%` to `50%` over `0` to `36` months):
- Raw vector payload per row:
  - `float32`: `D * 4` bytes
  - `halfvec` (`float16`): `D * 2` bytes (50% smaller than `float32`)
  - `int8` scalar quantization: `D * 1` byte (75% smaller than `float32`)
  - `binary` (`1-bit`): `ceil(D / 8)` bytes (~96.9% smaller; note rescoring with full/half precision vectors is recommended for recall recovery)
- HNSW graph edge overhead per vector: `m * 2 * 8` bytes.
- PostgreSQL page/tuple and alignment overhead multiplier: `1.15x` applied to raw vectors + graph edges.
- Real `pgvector` dimension limits surfaced in warnings:
  - `vector` HNSW index cap: `2,000` dimensions (at `D = 3072`, `vector(3072)` cannot be indexed with HNSW directly).
  - `halfvec` HNSW index cap: `4,000` dimensions (allows indexing `D = 3072` natively).
- Monthly compounding projection: `N_projected = round(N * (1 + g / 100)^months)`.
- Automatic deployment tier recommendation based on total index RAM (`pgvector float32` -> `pgvector halfvec` -> `Quantized mmap / dedicated vector host` -> `Sharded cluster`).

### 3.3 Storage Schema, Security and Edge Cases
- **No arbitrary SQL endpoint:** All experiment calls take validated `experiment_id` and typed allowlisted parameters only.
- **Tables:** `pgtune_tickets`, `pgtune_policies`, `pgtune_docs`, `pgtune_runs`, `pgtune_rate_limits` with Row Level Security enabled on every table.
- **Rate limiting:** Per-IP sliding-window limiter returning HTTP `429` with `Retry-After`.
- **Recall denominator guard:** `recall_at_k = len(approx_ids & exact_ids) / max(1, min(k, len(exact_ids)))` with explicit `ground_truth_count` and `returned_count` fields so empty or tiny result sets never divide by zero.
- **Plan JSON defensive extraction:** Missing `Shared Hit Blocks`, `Shared Read Blocks`, `Heap Fetches`, `Rows Removed by Filter`, or `Actual Total Time` default cleanly to `0`.
- **CSV formula injection guard:** Exported CSV cells beginning with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with a single quote.
- **Benchmark history persistence:** Saved runs write to `pgtune_runs` when connected to Postgres/RPC; otherwise stored in an ephemeral bounded in-memory buffer with clear UI provenance.
- **Seed scale:** 12,000 tickets, 3,000 temporal policies, and 4,000 embedded docs (128-dim normalized deterministic vectors in hosted free-tier lab so scans stay well inside 3s timeouts and storage budgets), plus configurable `--scale` flag (`compact`, `standard`, `full` up to 50,000 rows) in `pgtune/seed_pg.py` for local PostgreSQL/Docker runs.

---

## 4. Core Workflows and UI Routes

1. **`/` (Dual `EXPLAIN ANALYZE` Experiment Lab):**
   - Experiment picker for all 5 curated scenarios plus parameter controls (`tenant`, `ef_search`, `iterative_scan`, `limit`, `error_code`, `target_date`).
   - **Run A/B Comparison** button triggers side-by-side plan execution with loading state, provenance banner (`Live PostgreSQL`, `Live RPC`, or `Measured Snapshot`), and **Save Run** button.
   - Displays **Split Plan Tree Comparator** (highlighting `Seq Scan` in amber/crimson and `Index Scan` / `Bitmap Index Scan` / `Index Only Scan` in emerald), **Execution Metrics Delta Table** (`Execution Time ms`, `Planning Time ms`, `Shared Hit Buffers`, `Shared Read Buffers`, `Heap Fetches`, `Rows Removed by Filter`, `Recall@K`), and concise **Why This Happened** analysis.
   - Recent saved runs strip with quick reload and CSV export.
2. **`/memory` (Vector Index RAM and Scaling Estimator):**
   - Interactive sliders (`Vectors N`, `Dimensions D`, `HNSW m`, `Monthly Growth %`, `Projection Months`) comparing `float32`, `halfvec`, `int8 SQ`, and `binary` footprints.
   - Horizontal stacked bar comparison (vector payload vs HNSW graph vs page overhead), growth projection chart, `pgvector` dimension limit warnings, rough cloud RAM tier table, and architecture recommendation card.
3. **`/cheatsheet` (Index Selection and SQL Tuning Reference):**
   - Searchable comparison table for `B-Tree`, `GIN`, `GiST`, `HNSW`, and `IVFFlat`, plus copyable PostgreSQL DDL snippets, planner GUC reference (`hnsw.ef_search`, `hnsw.iterative_scan`, `work_mem`, `random_page_cost`), and CSV export of saved benchmark runs.

---

## 5. UX, Visual Design Identity and Technical Stack

### 5.1 Distinct Visual Identity (Blueprint Technical Light UI)
- **Palette:** Drafting White (`#F9FAFB`), Grid Slate Card (`#FFFFFF`), Blueprint Rule (`#D1D5DB`), Ink Navy (`#0F172A`), Muted Slate (`#475569`), Postgres Royal Blue (`#1D4ED8`), Fast Scan Emerald (`#059669`), Slow Scan Amber (`#D97706`), Starvation/Seq Alert Crimson (`#DC2626`).
- **Typography:** `IBM Plex Sans` for UI copy and controls, `Space Grotesk` for KPI readouts, `JetBrains Mono` (`tabular-nums`) for SQL templates, `EXPLAIN` plan nodes, buffer counts, and byte math.
- **Anti-Slop Floor:** Subtle drafting grid background, hairline 1px borders, zero gradient headings, zero decorative filler badges, `white-space: nowrap; flex-shrink: 0` on all buttons/tabs/pills, WCAG 2.1 AA contrast, full keyboard navigation, and responsive adaptation from `320px` to `1920px`.

### 5.2 Stack and Deployment
- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4 (`src/`).
- **Backend:** Python 3.12, FastAPI, Pydantic v2, `psycopg[binary]`, `httpx` (`pgtune/`, `api/index.py`).
- **Local Full-Scale PostgreSQL:** `docker-compose.yml` running `pgvector/pgvector:pg17` with `python -m pgtune.seed_pg`.
- **Vercel Hybrid Routing:** `vercel.json` + `next.config.ts` dev rewrite restoring `/api/:path*` via `__vercel_path`.

---

## 6. Directory Structure

```text
pgtune/
├── api/
│   └── index.py                     # Vercel Python FastAPI ASGI entrypoint
├── pgtune/
│   ├── __init__.py
│   ├── config.py                    # Env config, timeouts, rate limits, bounds
│   ├── experiments.py               # 5 allowlisted A/B SQL/pgvector experiments
│   ├── plan_parser.py               # EXPLAIN (FORMAT JSON, ANALYZE, BUFFERS) parser
│   ├── memory_math.py               # float32/halfvec/int8/binary + HNSW RAM math
│   ├── seed_pg.py                   # Deterministic Postgres corpus seeder
│   ├── snapshots.py                 # Real pre-measured PG17 + pgvector fallback plans
│   ├── storage.py                   # Direct Postgres / HTTPS RPC / snapshot runner
│   └── server.py                    # FastAPI REST endpoints + rate limiting
├── src/
│   ├── app/                         # /, /memory, /cheatsheet + layout.tsx + globals.css
│   ├── components/                  # NavBar, PlanTreeView, MetricsDeltaTable, MemoryChart, DdlCopyCard
│   └── lib/                         # Typed API client, formatters, safe CSV export
├── docs/
│   ├── ARCHITECTURE.md
│   ├── INDEX_TUNING_GUIDE.md
│   ├── supabase_schema.sql
│   └── images/
├── tests/                           # pytest suite (parser, memory math, allowlist, API)
├── docker-compose.yml
├── pyproject.toml
├── requirements.txt
├── package.json
├── next.config.ts
├── tsconfig.json
├── vercel.json
├── .env.example
├── LICENSE
├── README.md
└── MASTER_PLAN.md
```

---

## 7. Implementation and Verification Roadmap

1. **Phase 1: Ecosystem Audit, Docs and Public GitHub Repo**
   - Verify 0% overlap across public companion repos, refine `MASTER_PLAN.md`, create public GitHub repo with About + 14 topics across 4 dimensions, add `LICENSE`, `.env.example`, `docs/`, and humanized `README.md`.
2. **Phase 2: PostgreSQL Schema, RPC Functions and Seeder**
   - Author `docs/supabase_schema.sql` (`pgtune_*` tables, indexes, `EXCLUDE USING gist`, read-only allowlisted RPC functions, RLS), apply non-destructive additive migrations, seed realistic data, run `VACUUM ANALYZE`, and capture real fallback plans.
3. **Phase 3: Python Safe Experiment Engine (`pgtune/`, `api/`, `tests/`)**
   - Implement config, allowlisted experiments, `EXPLAIN JSON` tree parser, `Recall@K` math, vector RAM calculator, dual Postgres/RPC/snapshot runner, FastAPI endpoints, and full `pytest` + `ruff` suite.
4. **Phase 4: Next.js Blueprint Lab UI (`src/`)**
   - Build `/`, `/memory`, and `/cheatsheet` following the Technical Blueprint Light identity with responsive layout, accessibility, dual plan trees, metrics delta table, memory charts, DDL copy cards, and safe CSV export.
5. **Phase 5: Automated QA, Vercel Deployment and Verification**
   - Run `pytest`, `ruff`, `tsc --noEmit`, `eslint .`, `next build`, public hygiene scan, deploy to Vercel, verify live endpoints and provenance, and run responsive Playwright + accessibility checks.
6. **Phase 6 (Deferred): Branding, Screenshots and Demo GIF**
   - Logo, live UI screenshots, and `docs/images/pgtune_demo.gif` deferred until the final polishing stage.
