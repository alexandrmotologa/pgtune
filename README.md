<p align="center">
  <img src="docs/images/logo.png?raw=true" alt="pgtune Logo" width="130" style="border-radius: 24px;" />
</p>

<h1 align="center">pgtune</h1>

<p align="center">
  <strong>Interactive PostgreSQL and pgvector EXPLAIN (ANALYZE, BUFFERS) lab and vector memory estimator.</strong>
</p>

<p align="center">
  <a href="https://pgtune-tau.vercel.app"><img src="https://img.shields.io/badge/Live%20Lab-pgtune--tau.vercel.app-1d4ed8?style=flat-square" alt="Live Lab" /></a>
  <a href="https://github.com/alexandrmotologa/pgtune/actions/workflows/ci.yml"><img src="https://github.com/alexandrmotologa/pgtune/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <img src="https://img.shields.io/badge/PostgreSQL-17%20%7C%20pgvector%200.8-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 17 and pgvector 0.8" />
  <img src="https://img.shields.io/badge/Python-3.12%20%7C%20FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white" alt="Python 3.12 and FastAPI" />
  <img src="https://img.shields.io/badge/Next.js-15%20%7C%20React%2019-0f172a?style=flat-square&logo=next.js&logoColor=white" alt="Next.js 15" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-047857?style=flat-square" alt="MIT License" /></a>
</p>

<p align="center">
  <img src="docs/images/pgtune_demo.gif?raw=true" alt="pgtune live interactive demo" width="900" />
</p>

`pgtune` executes five allowlisted, read-only SQL and `pgvector` experiments against PostgreSQL 17 with `pgvector 0.8+` and renders baseline vs tuned `EXPLAIN (ANALYZE, BUFFERS)` plan trees side by side. It accepts zero arbitrary raw SQL from clients and pairs the live plan lab with an HNSW memory sizing estimator and an index tuning reference.

## Screenshots

| HNSW `iterative_scan` (Recall@10 vs starvation) | GIN `tsvector` vs leading-wildcard `ILIKE` |
| --- | --- |
| <img src="docs/images/pgtune_lab_hnsw.png?raw=true" alt="HNSW iterative_scan comparison" width="440" /> | <img src="docs/images/pgtune_lab_gin.png?raw=true" alt="GIN tsvector comparison" width="440" /> |

| Vector RAM and HNSW Scaling Estimator (`/memory`) | Index Selection Reference (`/cheatsheet`) |
| --- | --- |
| <img src="docs/images/pgtune_memory.png?raw=true" alt="Vector RAM estimator at 3072 dimensions" width="440" /> | <img src="docs/images/pgtune_cheatsheet.png?raw=true" alt="Index selection cheatsheet" width="440" /> |

## Five Curated Experiments

1. **Composite B-Tree Column Order** (`btree-order`): Compares `(created_at DESC, tenant_id)` against `(tenant_id, created_at DESC)` on equality-plus-range `ORDER BY created_at DESC LIMIT K` queries (defaults to `tenant_rare`, 365 days, `LIMIT 50`).
2. **Full-Text Search Index** (`gin-tsvector`): Compares leading-wildcard `ILIKE '%ERR-402%'` (`Seq Scan`) against `GIN`-indexed `tsvector @@ plainto_tsquery('simple', ...)`. Includes a contextual note when frequent tokens let `Seq Scan ... LIMIT 10` exit early.
3. **Temporal Range Lookup** (`gist-daterange`): Compares scalar date boundary predicates against `GiST`-indexed `daterange @>` with `EXCLUDE USING gist` overlap protection across seeded windows (`2025-01-01` to `2026-08-20`).
4. **HNSW `ef_search` and Selective Filter Starvation** (`hnsw-iterative`): Measures exact `Recall@K` and returned row counts for a 1% tenant filter with `hnsw.iterative_scan = off` vs `relaxed_order` or `strict_order` across `ef_search` values (`10`, `40`, `100`, `200`, `400`), alongside the exact sequential scan reference bar.
5. **Covering Index and Index-Only Scan** (`covering-include`): Compares standard `Index Scan` (heap fetches) against `INCLUDE (id, status, amount_cents, error_code)` `Index Only Scan` (`Heap Fetches: 0` after `VACUUM ANALYZE`).

Every plan panel exposes an expandable SQL template and a raw `EXPLAIN` JSON viewer with one-click copy. Experiment parameters sync to the URL query string for sharing, and saved runs can be reloaded into the comparator or exported as formula-safe CSV.

## Vector Memory Sizing Calculator

Models index footprints in binary `GiB` / `MiB` for `N` vectors (`10K` to `50M`, logarithmic slider and direct numeric input), dimensions (`384`, `768`, `1024`, `1536`, `3072`), HNSW `m` (`8` to `64`), and monthly compounding growth. Breaks down raw vector payload, HNSW graph edges (`m * 2 * 8` bytes per vector), and PostgreSQL tuple/page overhead (`1.15x`). Reports `halfvec` rescoring storage for `binary` quantization and flags real `pgvector` HNSW dimension caps (`2,000` for `vector`, `4,000` for `halfvec`).

## Execution Modes and Provenance

Every response reports its exact data source in both the JSON payload and the UI header:

- **`live_postgres`**: Direct `psycopg[binary]` connection via `PGTUNE_DATABASE_URL`, running inside a `READ ONLY` transaction with `SET LOCAL statement_timeout = '3000ms'`.
- **`live_rpc`**: HTTPS RPC calls to allowlisted PostgreSQL functions via `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (used on Vercel). `pgtune_capabilities()` uses `pg_class.reltuples` estimates with short `Cache-Control`, and `pgtune_save_run()` rotates saved rows FIFO at 500 entries.
- **`snapshot`**: Real `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` reference plans captured from PostgreSQL 17.12 with `pgvector 0.8.2`, used when no database credentials are configured. Reports the actual snapshot parameters and notes any overridden request parameters.

## Ecosystem Positioning (0% Overlap)

`pgtune` covers live side-by-side PostgreSQL and `pgvector` `EXPLAIN (ANALYZE, BUFFERS)` experimentation and RAM sizing. Related public repositories handle separate layers:

| Repository | Scope |
| --- | --- |
| [planforge](https://github.com/alexandrmotologa/planforge) | Static SQL `EXPLAIN` plan visualizer and buffer cost waterfall |
| [indexlens](https://github.com/alexandrmotologa/indexlens) | Slow query diagnostics, autovacuum watchdog, and missing index synthesizer |
| [pg-lockguard](https://github.com/alexandrmotologa/pg-lockguard) | Zero-downtime PostgreSQL DDL lock hazard linter |
| [schemaguard](https://github.com/alexandrmotologa/schemaguard) | Declarative schema drift auditor and rollback generator |
| [hnswprobe](https://github.com/alexandrmotologa/hnswprobe) | HNSW tombstone bloat and delete-decay profiler across vector databases |
| [querylens](https://github.com/alexandrmotologa/querylens) | Java 21 wire-protocol proxy for N+1 query detection |
| [sqlloom](https://github.com/alexandrmotologa/sqlloom) | Transparent PostgreSQL wire-protocol query cache proxy |
| [sqlrag](https://github.com/alexandrmotologa/sqlrag) | Hybrid Text-to-SQL and entity-scoped `pgvector` RAG router |
| [queryproof](https://github.com/alexandrmotologa/queryproof) | Deterministic Text-to-SQL verification and falsification engine |
| [dblens](https://github.com/alexandrmotologa/dblens) | Terminal database studio and virtualized data grid |
| [litelens](https://github.com/alexandrmotologa/litelens) | SQLite observability studio and WAL diagnostics |
| [embdb](https://github.com/alexandrmotologa/embdb) | Embedded hybrid vector database in Go |

## Architecture

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4 (`src/`).
- **Backend**: Python 3.12, FastAPI, Pydantic v2, `psycopg[binary]`, `httpx` (`pgtune/`, `api/index.py`).
- **Database**: PostgreSQL 17 with `pgvector >= 0.8.0` and `btree_gist` (see [docs/supabase_schema.sql](docs/supabase_schema.sql) and `docker-compose.yml`).

## Quick Start

### 1. Python Backend

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
uvicorn pgtune.server:app --reload --port 8000
```

Without database env vars, the server runs on pre-captured PostgreSQL 17.12 + `pgvector 0.8.2` reference snapshots.

### 2. Optional Local PostgreSQL with `pgvector`

```bash
docker compose up -d
export PGTUNE_DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5432/pgtune"
python -m pgtune.seed_pg --scale standard
```

### 3. Next.js Frontend

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. In local development, `next.config.ts` proxies `/api/*` to `http://127.0.0.1:8000`.

## Verification

```bash
pytest
ruff check pgtune api tests
npx tsc --noEmit
npm run lint
npm run build
```

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Index Tuning Guide](docs/INDEX_TUNING_GUIDE.md)
- [PostgreSQL Schema and Safe RPCs](docs/supabase_schema.sql)
- [Master Plan](MASTER_PLAN.md)

## License

MIT License. See [LICENSE](LICENSE).
