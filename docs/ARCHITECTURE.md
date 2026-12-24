# Architecture

`pgtune` separates presentation, safe query orchestration, plan parsing, and database execution into distinct layers.

## Request Flow

1. **Client (`src/app/`)**: Users choose one of five curated experiments, adjust allowlisted parameters (`tenant_id`, `error_code`, `target_date`, `ef_search`, `iterative_scan`, `limit`), and send a typed `POST /api/experiments/{experiment_id}/run` request.
2. **Validation and Rate Limiting (`pgtune/server.py`, `pgtune/experiments.py`)**: FastAPI validates inputs with strict Pydantic v2 models (`Literal` enums, numeric bounds). Unknown experiment identifiers return `404`. Out-of-range parameters return `422`. A sliding-window IP limiter returns `429` with `Retry-After`.
3. **Execution Runner (`pgtune/storage.py`)**:
   - If `PGTUNE_DATABASE_URL` is configured, executes the baseline and tuned `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` queries directly through `psycopg[binary]` inside `READ ONLY` transactions with `SET LOCAL statement_timeout = '3000ms'`.
   - Else if `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are configured, invokes the allowlisted `pgtune_run_experiment` RPC over HTTPS via `httpx`.
   - Otherwise returns the matching real pre-measured PostgreSQL 17.12 + `pgvector 0.8.2` snapshot from `pgtune/snapshots.py`.
4. **Plan Parser (`pgtune/plan_parser.py`)**: Walks PostgreSQL's nested JSON plan tree, normalizes optional fields (`Shared Hit Blocks`, `Shared Read Blocks`, `Heap Fetches`, `Rows Removed by Filter`), computes node self-time, flags warnings (`Seq Scan`, `Sort`, high `Rows Removed`, heap fetches on index scans), and aggregates top-level comparison deltas.
5. **Memory Engine (`pgtune/memory_math.py`)**: Computes vector storage bytes for `float32`, `halfvec`, `int8`, and `binary` representations alongside HNSW graph edge overhead (`m * 2 * 8` bytes per vector), PostgreSQL page overhead (`1.15x`), compounding growth projections, dimension caps, and architecture tier recommendations.

## Security Guarantees

- **Zero raw SQL input**: Clients never submit SQL fragments, table names, or column names.
- **Bounded transactions**: Every live PostgreSQL execution sets `statement_timeout` and executes strictly read-only `SELECT` templates.
- **Least-privilege RPCs**: Read-only experiment RPCs validate inputs against hardcoded allowlists before constructing queries using `format()` or bound parameters.
- **Safe CSV export**: Exported cells starting with spreadsheet formula characters (`=`, `+`, `-`, `@`, `\t`, `\r`) are escaped.
- **Honest provenance**: Every response identifies `source` (`live_postgres`, `live_rpc`, or `snapshot`).

## Vercel Hybrid Deployment

`vercel.json` routes `/api/:path*` to `api/index.py?__vercel_path=/api/:path*`. A thin ASGI middleware restores `scope["path"]` and strips `__vercel_path` before handing the request to FastAPI. In local development, `next.config.ts` rewrites `/api/:path*` to `http://127.0.0.1:8000/api/:path*`.
