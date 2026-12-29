-- pgtune: PostgreSQL 17 + pgvector >= 0.8.0 Interactive Query Plan Lab Schema
-- Purely additive and idempotent. Zero arbitrary raw SQL execution endpoints.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- 1. Support & Billing Tickets (Experiments 1, 2, 5)
-- Three identical-data relations demonstrate real planner choices with zero
-- synthetic planner-hint hacks:
--   - pgtune_tickets:       reversed B-Tree (created_at DESC, tenant_id) + GIN
--   - pgtune_tickets_opt:   aligned  B-Tree (tenant_id, created_at DESC)
--   - pgtune_tickets_cover: covering B-Tree (tenant_id, created_at DESC)
--                           INCLUDE (id, status, amount_cents, error_code)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pgtune_tickets (
    id bigint PRIMARY KEY,
    tenant_id text NOT NULL,
    created_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('open', 'pending', 'resolved', 'escalated')),
    amount_cents integer NOT NULL CHECK (amount_cents >= 0),
    error_code text NOT NULL,
    subject text NOT NULL,
    search_vector tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(error_code, '') || ' ' || coalesce(subject, ''))
    ) STORED
);

CREATE INDEX IF NOT EXISTS idx_pgtune_tickets_created_tenant
    ON public.pgtune_tickets (created_at DESC, tenant_id);

CREATE INDEX IF NOT EXISTS idx_pgtune_tickets_fts_gin
    ON public.pgtune_tickets USING gin (search_vector);

CREATE TABLE IF NOT EXISTS public.pgtune_tickets_opt (
    id bigint PRIMARY KEY,
    tenant_id text NOT NULL,
    created_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('open', 'pending', 'resolved', 'escalated')),
    amount_cents integer NOT NULL CHECK (amount_cents >= 0),
    error_code text NOT NULL,
    subject text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pgtune_tickets_opt_tenant_created
    ON public.pgtune_tickets_opt (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.pgtune_tickets_cover (
    id bigint PRIMARY KEY,
    tenant_id text NOT NULL,
    created_at timestamptz NOT NULL,
    status text NOT NULL CHECK (status IN ('open', 'pending', 'resolved', 'escalated')),
    amount_cents integer NOT NULL CHECK (amount_cents >= 0),
    error_code text NOT NULL,
    subject text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pgtune_tickets_cover_tenant_created
    ON public.pgtune_tickets_cover (tenant_id, created_at DESC)
    INCLUDE (id, status, amount_cents, error_code);

-- ---------------------------------------------------------------------------
-- 2. Temporal Policies (Experiment 3: GiST daterange & anti-overlap exclusion)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pgtune_policies (
    id bigint PRIMARY KEY,
    tenant_id text NOT NULL,
    policy_name text NOT NULL,
    tier text NOT NULL CHECK (tier IN ('starter', 'pro', 'enterprise')),
    valid_from date NOT NULL,
    valid_to date NOT NULL,
    valid_period daterange GENERATED ALWAYS AS (daterange(valid_from, valid_to, '[)')) STORED,
    CHECK (valid_to > valid_from)
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'pgtune_policies_no_overlap'
          AND conrelid = 'public.pgtune_policies'::regclass
    ) THEN
        ALTER TABLE public.pgtune_policies
            ADD CONSTRAINT pgtune_policies_no_overlap
            EXCLUDE USING gist (tenant_id WITH =, valid_period WITH &&);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_pgtune_policies_valid_gist
    ON public.pgtune_policies USING gist (valid_period);

-- ---------------------------------------------------------------------------
-- 3. Embedded Documents (Experiment 4: HNSW ef_search & iterative_scan)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pgtune_docs (
    id bigint PRIMARY KEY,
    tenant_id text NOT NULL,
    category text NOT NULL,
    title text NOT NULL,
    embedding vector(128) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pgtune_docs_hnsw
    ON public.pgtune_docs USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- ---------------------------------------------------------------------------
-- 4. Saved Benchmark Runs & Rate Limits
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.pgtune_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    experiment_id text NOT NULL CHECK (
        experiment_id IN ('btree-order', 'gin-tsvector', 'gist-daterange', 'hnsw-iterative', 'covering-include')
    ),
    label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
    source text NOT NULL CHECK (source IN ('live_postgres', 'live_rpc', 'snapshot')),
    params jsonb NOT NULL DEFAULT '{}'::jsonb,
    baseline_ms double precision NOT NULL CHECK (baseline_ms >= 0),
    tuned_ms double precision NOT NULL CHECK (tuned_ms >= 0),
    baseline_buffers integer NOT NULL CHECK (baseline_buffers >= 0),
    tuned_buffers integer NOT NULL CHECK (tuned_buffers >= 0),
    recall_at_k double precision,
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pgtune_runs_created_at
    ON public.pgtune_runs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.pgtune_rate_limits (
    bucket_key text PRIMARY KEY,
    window_start timestamptz NOT NULL DEFAULT now(),
    request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0)
);

-- ---------------------------------------------------------------------------
-- 5. Row Level Security (RLS)
-- ---------------------------------------------------------------------------

ALTER TABLE public.pgtune_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_tickets_opt ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_tickets_cover ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pgtune_rate_limits ENABLE ROW LEVEL SECURITY;

-- Public read-only access on synthetic lab seed tables is strictly SELECT-only.
-- Saved runs allow public SELECT/INSERT (no broad public DELETE policy).
DO $$
DECLARE
    v_tbl text;
    v_pol text;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'pgtune_tickets',
        'pgtune_tickets_opt',
        'pgtune_tickets_cover',
        'pgtune_policies',
        'pgtune_docs'
    ] LOOP
        v_pol := v_tbl || '_select_public';
        IF NOT EXISTS (
            SELECT 1 FROM pg_policies
            WHERE schemaname = 'public' AND tablename = v_tbl AND policyname = v_pol
        ) THEN
            EXECUTE format(
                'CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)',
                v_pol, v_tbl
            );
        END IF;
    END LOOP;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'pgtune_runs' AND policyname = 'pgtune_runs_select_public'
    ) THEN
        CREATE POLICY pgtune_runs_select_public
            ON public.pgtune_runs
            FOR SELECT
            TO anon, authenticated
            USING (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'pgtune_runs' AND policyname = 'pgtune_runs_insert_public'
    ) THEN
        CREATE POLICY pgtune_runs_insert_public
            ON public.pgtune_runs
            FOR INSERT
            TO anon, authenticated
            WITH CHECK (true);
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Safe Allowlisted RPC Functions (No arbitrary raw SQL)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.pgtune_capabilities()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, extensions, pg_catalog
AS $$
    SELECT jsonb_build_object(
        'pg_version', version(),
        'pgvector_version', (SELECT extversion FROM pg_extension WHERE extname = 'vector'),
        'tickets_count', coalesce(
            (SELECT greatest(0, c.reltuples::bigint) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = 'pgtune_tickets'),
            0
        ),
        'policies_count', coalesce(
            (SELECT greatest(0, c.reltuples::bigint) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = 'pgtune_policies'),
            0
        ),
        'docs_count', coalesce(
            (SELECT greatest(0, c.reltuples::bigint) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relname = 'pgtune_docs'),
            0
        ),
        'supports_iterative_scan', coalesce(
            (SELECT string_to_array(extversion, '.')::int[] >= ARRAY[0, 8, 0]
             FROM pg_extension WHERE extname = 'vector'),
            false
        ),
        'policy_date_min', '2025-01-01',
        'policy_date_max', '2026-08-20'
    );
$$;

CREATE OR REPLACE FUNCTION public.pgtune_run_experiment(
    p_experiment_id text,
    p_tenant_id text DEFAULT 'tenant_rare',
    p_error_code text DEFAULT 'ERR-402',
    p_target_date date DEFAULT DATE '2026-06-15',
    p_days_back integer DEFAULT 120,
    p_ef_search integer DEFAULT 10,
    p_iterative_scan text DEFAULT 'relaxed_order',
    p_limit integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, extensions, pg_catalog
AS $$
DECLARE
    v_baseline_plan jsonb;
    v_tuned_plan jsonb;
    v_exact_plan jsonb;
    v_baseline_sql text;
    v_tuned_sql text;
    v_pgvector_ver text;
    v_supports_iter boolean := false;
    v_since timestamptz;
    v_qvec vector(128);
    v_exact_ids bigint[];
    v_base_ids bigint[];
    v_tuned_ids bigint[];
    v_base_hits integer := 0;
    v_tuned_hits integer := 0;
    v_gt_count integer := 0;
    v_notes jsonb := '[]'::jsonb;
BEGIN
    PERFORM set_config('statement_timeout', '3000ms', true);

    -- Strict input allowlists (no arbitrary SQL strings or identifiers)
    IF p_experiment_id NOT IN ('btree-order', 'gin-tsvector', 'gist-daterange', 'hnsw-iterative', 'covering-include') THEN
        RAISE EXCEPTION 'Unknown experiment_id: %', p_experiment_id USING ERRCODE = '22023';
    END IF;

    IF p_tenant_id NOT IN ('tenant_mega', 'tenant_growth', 'tenant_std', 'tenant_small', 'tenant_rare') THEN
        RAISE EXCEPTION 'Invalid tenant_id' USING ERRCODE = '22023';
    END IF;

    IF p_error_code NOT IN ('ERR-402', 'ERR-503', 'ERR-429', 'INV-884', 'TIMEOUT-90') THEN
        RAISE EXCEPTION 'Invalid error_code' USING ERRCODE = '22023';
    END IF;

    IF p_target_date < DATE '2024-01-01' OR p_target_date > DATE '2027-12-31' THEN
        RAISE EXCEPTION 'target_date out of bounds' USING ERRCODE = '22023';
    END IF;

    IF p_days_back NOT IN (7, 30, 90, 120, 180, 365) THEN
        RAISE EXCEPTION 'days_back must be allowlisted' USING ERRCODE = '22023';
    END IF;

    IF p_ef_search NOT IN (10, 40, 100, 200, 400) THEN
        RAISE EXCEPTION 'ef_search must be allowlisted' USING ERRCODE = '22023';
    END IF;

    IF p_iterative_scan NOT IN ('relaxed_order', 'strict_order') THEN
        RAISE EXCEPTION 'iterative_scan must be relaxed_order or strict_order' USING ERRCODE = '22023';
    END IF;

    IF p_limit NOT IN (5, 10, 20, 50) THEN
        RAISE EXCEPTION 'limit must be allowlisted' USING ERRCODE = '22023';
    END IF;

    SELECT extversion INTO v_pgvector_ver FROM pg_extension WHERE extname = 'vector';
    IF v_pgvector_ver IS NOT NULL THEN
        v_supports_iter := string_to_array(v_pgvector_ver, '.')::int[] >= ARRAY[0, 8, 0];
    END IF;

    v_since := timestamptz '2026-12-01 00:00:00+00' - make_interval(days => p_days_back);

    IF p_experiment_id = 'btree-order' THEN
        v_baseline_sql := format(
            'SELECT id, tenant_id, created_at, status, amount_cents FROM public.pgtune_tickets WHERE tenant_id = %L AND created_at >= %L::timestamptz ORDER BY created_at DESC LIMIT %s',
            p_tenant_id, v_since, p_limit
        );
        v_tuned_sql := format(
            'SELECT id, tenant_id, created_at, status, amount_cents FROM public.pgtune_tickets_opt WHERE tenant_id = %L AND created_at >= %L::timestamptz ORDER BY created_at DESC LIMIT %s',
            p_tenant_id, v_since, p_limit
        );
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_baseline_plan;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_tuned_sql INTO v_tuned_plan;

    ELSIF p_experiment_id = 'gin-tsvector' THEN
        v_baseline_sql := format(
            'SELECT id, tenant_id, error_code, subject FROM public.pgtune_tickets WHERE error_code ILIKE %L OR subject ILIKE %L LIMIT %s',
            '%' || p_error_code || '%', '%' || p_error_code || '%', p_limit
        );
        v_tuned_sql := format(
            'SELECT id, tenant_id, error_code, subject FROM public.pgtune_tickets WHERE search_vector @@ plainto_tsquery(''simple'', %L) LIMIT %s',
            p_error_code, p_limit
        );
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_baseline_plan;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_tuned_sql INTO v_tuned_plan;

    ELSIF p_experiment_id = 'gist-daterange' THEN
        v_baseline_sql := format(
            'SELECT id, tenant_id, policy_name, tier, valid_from, valid_to FROM public.pgtune_policies WHERE valid_from <= %L::date AND %L::date < valid_to ORDER BY tenant_id LIMIT %s',
            p_target_date, p_target_date, p_limit
        );
        v_tuned_sql := format(
            'SELECT id, tenant_id, policy_name, tier, valid_from, valid_to FROM public.pgtune_policies WHERE valid_period @> %L::date ORDER BY tenant_id LIMIT %s',
            p_target_date, p_limit
        );
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_baseline_plan;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_tuned_sql INTO v_tuned_plan;

    ELSIF p_experiment_id = 'covering-include' THEN
        v_baseline_sql := format(
            'SELECT id, status, amount_cents, error_code FROM public.pgtune_tickets_opt WHERE tenant_id = %L AND created_at >= %L::timestamptz ORDER BY created_at DESC LIMIT %s',
            p_tenant_id, v_since, p_limit
        );
        v_tuned_sql := format(
            'SELECT id, status, amount_cents, error_code FROM public.pgtune_tickets_cover WHERE tenant_id = %L AND created_at >= %L::timestamptz ORDER BY created_at DESC LIMIT %s',
            p_tenant_id, v_since, p_limit
        );
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_baseline_plan;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_tuned_sql INTO v_tuned_plan;

    ELSIF p_experiment_id = 'hnsw-iterative' THEN
        -- Use a deterministic seeded document vector so queries are repeatable
        SELECT embedding INTO v_qvec
        FROM public.pgtune_docs
        WHERE tenant_id = p_tenant_id
        ORDER BY id
        LIMIT 1;

        IF v_qvec IS NULL THEN
            RAISE EXCEPTION 'No seeded embeddings found for tenant_id' USING ERRCODE = '22023';
        END IF;

        v_baseline_sql := format(
            'SELECT id FROM public.pgtune_docs WHERE tenant_id = %L ORDER BY embedding <=> %L::vector(128) LIMIT %s',
            p_tenant_id, v_qvec::text, p_limit
        );
        v_tuned_sql := v_baseline_sql;

        -- Ground truth exact sequential scan
        PERFORM set_config('enable_indexscan', 'off', true);
        PERFORM set_config('enable_bitmapscan', 'off', true);
        EXECUTE 'SELECT coalesce(array_agg(sub.id), ARRAY[]::bigint[]) FROM (' || v_baseline_sql || ') sub' INTO v_exact_ids;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_exact_plan;
        PERFORM set_config('enable_indexscan', 'on', true);
        PERFORM set_config('enable_bitmapscan', 'on', true);
        PERFORM set_config('enable_seqscan', 'off', true);

        -- Baseline: plain HNSW without iterative_scan
        PERFORM set_config('hnsw.ef_search', p_ef_search::text, true);
        IF v_supports_iter THEN
            PERFORM set_config('hnsw.iterative_scan', 'off', true);
        END IF;
        EXECUTE 'SELECT coalesce(array_agg(sub.id), ARRAY[]::bigint[]) FROM (' || v_baseline_sql || ') sub' INTO v_base_ids;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_baseline_sql INTO v_baseline_plan;

        -- Tuned: HNSW with iterative_scan enabled (if supported by pgvector >= 0.8.0)
        IF v_supports_iter THEN
            PERFORM set_config('hnsw.iterative_scan', p_iterative_scan, true);
            PERFORM set_config('hnsw.max_scan_tuples', '20000', true);
        ELSE
            v_notes := v_notes || jsonb_build_array('pgvector < 0.8.0 detected: hnsw.iterative_scan is unavailable on this server.');
        END IF;
        EXECUTE 'SELECT coalesce(array_agg(sub.id), ARRAY[]::bigint[]) FROM (' || v_tuned_sql || ') sub' INTO v_tuned_ids;
        EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || v_tuned_sql INTO v_tuned_plan;

        PERFORM set_config('enable_seqscan', 'on', true);

        v_gt_count := coalesce(array_length(v_exact_ids, 1), 0);
        SELECT count(*) INTO v_base_hits FROM unnest(v_base_ids) AS x WHERE x = ANY(v_exact_ids);
        SELECT count(*) INTO v_tuned_hits FROM unnest(v_tuned_ids) AS x WHERE x = ANY(v_exact_ids);

        RETURN jsonb_build_object(
            'experiment_id', p_experiment_id,
            'pg_version', version(),
            'pgvector_version', v_pgvector_ver,
            'supports_iterative_scan', v_supports_iter,
            'baseline_sql', format('SET LOCAL hnsw.ef_search = %s; SET LOCAL hnsw.iterative_scan = off; SELECT id FROM public.pgtune_docs WHERE tenant_id = %L ORDER BY embedding <=> $query_vec LIMIT %s', p_ef_search, p_tenant_id, p_limit),
            'tuned_sql', format('SET LOCAL hnsw.ef_search = %s; SET LOCAL hnsw.iterative_scan = %s; SELECT id FROM public.pgtune_docs WHERE tenant_id = %L ORDER BY embedding <=> $query_vec LIMIT %s', p_ef_search, p_iterative_scan, p_tenant_id, p_limit),
            'baseline_plan', v_baseline_plan,
            'tuned_plan', v_tuned_plan,
            'ground_truth_plan', v_exact_plan,
            'recall_meta', jsonb_build_object(
                'k', p_limit,
                'ground_truth_count', v_gt_count,
                'baseline_returned', coalesce(array_length(v_base_ids, 1), 0),
                'baseline_hits', v_base_hits,
                'tuned_returned', coalesce(array_length(v_tuned_ids, 1), 0),
                'tuned_hits', v_tuned_hits
            ),
            'notes', v_notes
        );
    END IF;

    RETURN jsonb_build_object(
        'experiment_id', p_experiment_id,
        'pg_version', version(),
        'pgvector_version', v_pgvector_ver,
        'supports_iterative_scan', v_supports_iter,
        'baseline_sql', v_baseline_sql,
        'tuned_sql', v_tuned_sql,
        'baseline_plan', v_baseline_plan,
        'tuned_plan', v_tuned_plan,
        'recall_meta', null,
        'notes', v_notes
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.pgtune_save_run(
    p_experiment_id text,
    p_label text,
    p_source text,
    p_params jsonb,
    p_baseline_ms double precision,
    p_tuned_ms double precision,
    p_baseline_buffers integer,
    p_tuned_buffers integer,
    p_recall_at_k double precision DEFAULT NULL,
    p_summary jsonb DEFAULT '{}'::jsonb
)
RETURNS public.pgtune_runs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
    v_row public.pgtune_runs;
BEGIN
    IF p_experiment_id NOT IN ('btree-order', 'gin-tsvector', 'gist-daterange', 'hnsw-iterative', 'covering-include') THEN
        RAISE EXCEPTION 'Invalid experiment_id' USING ERRCODE = '22023';
    END IF;
    IF p_source NOT IN ('live_postgres', 'live_rpc', 'snapshot') THEN
        RAISE EXCEPTION 'Invalid source' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.pgtune_runs (
        experiment_id, label, source, params,
        baseline_ms, tuned_ms, baseline_buffers, tuned_buffers,
        recall_at_k, summary
    )
    VALUES (
        p_experiment_id, left(btrim(p_label), 120), p_source, coalesce(p_params, '{}'::jsonb),
        greatest(0, p_baseline_ms), greatest(0, p_tuned_ms),
        greatest(0, p_baseline_buffers), greatest(0, p_tuned_buffers),
        p_recall_at_k, coalesce(p_summary, '{}'::jsonb)
    )
    RETURNING * INTO v_row;

    -- FIFO rotation: keep only the newest 500 saved runs so public labs never stall
    DELETE FROM public.pgtune_runs
    WHERE id IN (
        SELECT id FROM public.pgtune_runs
        ORDER BY created_at DESC, id DESC
        OFFSET 500
    );

    RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.pgtune_capabilities() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pgtune_run_experiment(text, text, text, date, integer, integer, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pgtune_save_run(text, text, text, jsonb, double precision, double precision, integer, integer, double precision, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.pgtune_capabilities() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pgtune_run_experiment(text, text, text, date, integer, integer, text, integer) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pgtune_save_run(text, text, text, jsonb, double precision, double precision, integer, integer, double precision, jsonb) TO anon, authenticated, service_role;
