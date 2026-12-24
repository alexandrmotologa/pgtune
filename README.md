# pgtune

Interactive PostgreSQL and `pgvector` query plan laboratory. Compare real `EXPLAIN (ANALYZE, BUFFERS)` execution trees side by side across five allowlisted experiments and estimate HNSW index RAM footprints across `float32`, `halfvec`, `int8`, and `binary` quantization.

Live deployment: https://pgtune-tau.vercel.app

## What It Does

`pgtune` executes strictly allowlisted, parameterized SQL and `pgvector` scenarios against PostgreSQL 17 with `pgvector 0.8+`. It accepts zero arbitrary raw SQL from clients.

### Five Curated Experiments

1. **Composite B-Tree Column Order** (`btree-order`): Compares `(created_at, tenant_id)` against `(tenant_id, created_at DESC)` on equality-plus-range `ORDER BY created_at DESC LIMIT K` queries.
2. **Full-Text Search Index** (`gin-tsvector`): Compares leading-wildcard `ILIKE '%ERR-402%'` (`Seq Scan`) against `GIN`-indexed `tsvector @@ plainto_tsquery`.
3. **Temporal Range Lookup** (`gist-daterange`): Compares scalar date boundary predicates against `GiST`-indexed `daterange @>` with `EXCLUDE USING gist` overlap prevention.
4. **HNSW `ef_search` and Selective Filter Starvation** (`hnsw-iterative`): Measures exact `Recall@K` and returned row counts for a 1% tenant filter with `hnsw.iterative_scan = off` vs `relaxed_order` across `ef_search` values (`10`, `40`, `100`, `200`, `400`).
5. **Covering Index and Index-Only Scan** (`covering-include`): Compares standard `Index Scan` (heap fetches) against `INCLUDE (status, amount_cents, error_code)` `Index Only Scan`.

### Vector Memory Sizing Calculator

Models memory requirements for `N` vectors (`10K` to `50M`), dimensions (`384`, `768`, `1024`, `1536`, `3072`), HNSW `m` (`8` to `64`), and monthly compounding growth. Breaks down raw vector payload, HNSW graph edges (`m * 2 * 8` bytes per vector), and PostgreSQL tuple/page overhead (`1.15x`), and flags real `pgvector` HNSW dimension caps (`2,000` for `vector`, `4,000` for `halfvec`).

### Index Selection Cheatsheet

Searchable reference comparing `B-Tree`, `GIN`, `GiST`, `HNSW`, and `IVFFlat`, with copyable DDL snippets, planner GUC parameters, and CSV export of saved benchmark runs.

## Execution Modes and Provenance

Every experiment response reports its exact data source in both the JSON payload and the UI header:

- **`live_postgres`**: Direct `psycopg[binary]` connection via `PGTUNE_DATABASE_URL`, running inside a `READ ONLY` transaction with `SET LOCAL statement_timeout = '3000ms'`.
- **`live_rpc`**: HTTPS RPC calls to allowlisted PostgreSQL functions via `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (suited for serverless deployments).
- **`snapshot`**: Real `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` reference plans captured from PostgreSQL 17.12 with `pgvector 0.8.2`, used when no database credentials are configured.

## Ecosystem Positioning (0% Overlap)

`pgtune` focuses specifically on live side-by-side PostgreSQL and `pgvector` `EXPLAIN (ANALYZE, BUFFERS)` experimentation and RAM sizing. Related public repositories cover separate layers:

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

Without database env vars, the server runs on real pre-captured PostgreSQL 17 + `pgvector 0.8.2` reference snapshots.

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
