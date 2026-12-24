export interface IndexTypeEntry {
  indexType: string;
  bestFor: string;
  operators: string;
  weakness: string;
  writeOverhead: string;
  pgvectorCap: string;
}

export const INDEX_MATRIX: IndexTypeEntry[] = [
  {
    indexType: "B-Tree",
    bestFor: "Equality, ranges, sorting, composite tenant + timestamp queries",
    operators: "=, <, <=, >, >=, BETWEEN, IS NULL",
    weakness: "Cannot accelerate leading-wildcard ILIKE or multi-column OR filters",
    writeOverhead: "Low to moderate",
    pgvectorCap: "N/A",
  },
  {
    indexType: "B-Tree (INCLUDE)",
    bestFor: "Hot Index-Only Scans returning small projected columns",
    operators: "Same key operators as B-Tree",
    weakness: "Wider leaf pages; still hits heap if visibility map lags behind VACUUM",
    writeOverhead: "Moderate",
    pgvectorCap: "N/A",
  },
  {
    indexType: "GIN",
    bestFor: "Full-text tsvector search, JSONB containment, array overlap",
    operators: "@@, @>, ?, ?|, ?&, &&",
    weakness: "Slower synchronous updates unless fastupdate pending list is tuned",
    writeOverhead: "High on heavy churn",
    pgvectorCap: "N/A",
  },
  {
    indexType: "GiST",
    bestFor: "daterange / tstzrange containment, geo boxes, EXCLUDE anti-overlap",
    operators: "@>, <@, &&, <<, >>",
    weakness: "Slightly larger read fan-out than B-Tree for pure scalar keys",
    writeOverhead: "Moderate",
    pgvectorCap: "N/A",
  },
  {
    indexType: "HNSW (pgvector)",
    bestFor: "High-recall approximate nearest-neighbor vector search",
    operators: "<-> (L2), <=> (cosine), <#> (inner product)",
    weakness: "High build RAM; selective WHERE clauses starve without iterative_scan",
    writeOverhead: "High (graph edges)",
    pgvectorCap: "2,000 dims (vector) / 4,000 dims (halfvec)",
  },
  {
    indexType: "IVFFlat (pgvector)",
    bestFor: "Lower-RAM vector builds when corpus is mostly static",
    operators: "<->, <=>, <#>",
    weakness: "Lower recall than HNSW at equal latency; sensitive to lists and probes",
    writeOverhead: "Low after centroid train",
    pgvectorCap: "2,000 dims (vector) / 4,000 dims (halfvec)",
  },
];

export interface DdlSnippet {
  id: string;
  title: string;
  category: string;
  description: string;
  sql: string;
}

export const DDL_SNIPPETS: DdlSnippet[] = [
  {
    id: "composite-btree",
    title: "Equality-First Composite B-Tree",
    category: "B-Tree",
    description: "Avoids scanning unrelated tenants on time-ordered feed queries.",
    sql: `CREATE INDEX CONCURRENTLY idx_tickets_tenant_created
  ON tickets (tenant_id, created_at DESC);`,
  },
  {
    id: "covering-include",
    title: "Covering Index with INCLUDE",
    category: "Covering",
    description: "Satisfies projected columns from index leaf pages once pages are all-visible.",
    sql: `CREATE INDEX CONCURRENTLY idx_tickets_covering
  ON tickets (tenant_id, created_at DESC)
  INCLUDE (id, status, amount_cents, error_code);
VACUUM ANALYZE tickets;`,
  },
  {
    id: "gin-fts",
    title: "Generated tsvector + GIN Index",
    category: "GIN",
    description: "Uses the 'simple' config to keep error codes and IDs unstemmed.",
    sql: `ALTER TABLE tickets
  ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(error_code, '') || ' ' || coalesce(subject, ''))
  ) STORED;
CREATE INDEX CONCURRENTLY idx_tickets_fts_gin
  ON tickets USING gin (search_vector);`,
  },
  {
    id: "gist-range",
    title: "Non-Overlapping Temporal Range Constraint",
    category: "GiST",
    description: "Pairs fast containment queries with strict write-time overlap protection.",
    sql: `CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE policies
  ADD CONSTRAINT policies_no_overlap
  EXCLUDE USING gist (tenant_id WITH =, valid_period WITH &&);
CREATE INDEX CONCURRENTLY idx_policies_valid_gist
  ON policies USING gist (valid_period);`,
  },
  {
    id: "hnsw-halfvec",
    title: "HNSW Index on halfvec(1536) / halfvec(3072)",
    category: "HNSW",
    description: "Cuts RAM roughly in half compared to float32 and supports up to 4,000 dims.",
    sql: `CREATE INDEX CONCURRENTLY idx_docs_embedding_hnsw
  ON docs USING hnsw ((embedding::halfvec(3072)) halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);`,
  },
  {
    id: "hnsw-iterative",
    title: "Filtered Vector Search with iterative_scan",
    category: "HNSW",
    description: "Prevents row starvation on selective tenant filters in pgvector 0.8+.",
    sql: `BEGIN;
SET LOCAL hnsw.ef_search = 100;
SET LOCAL hnsw.iterative_scan = relaxed_order;
SET LOCAL hnsw.max_scan_tuples = 20000;
SELECT id FROM docs
WHERE tenant_id = $1
ORDER BY embedding <=> $2
LIMIT 10;
COMMIT;`,
  },
];

export interface GucEntry {
  parameter: string;
  scope: string;
  effect: string;
  guidance: string;
}

export const GUC_REFERENCE: GucEntry[] = [
  {
    parameter: "hnsw.ef_search",
    scope: "Session / Transaction",
    effect: "Size of the dynamic candidate list during HNSW traversal (default 40).",
    guidance: "Raise to 100-200 when Recall@K dips; monitor p95 latency.",
  },
  {
    parameter: "hnsw.iterative_scan",
    scope: "pgvector >= 0.8.0",
    effect: "Continues scanning graph neighborhoods when WHERE filters discard candidates.",
    guidance: "Use relaxed_order for throughput or strict_order when exact ranking matters.",
  },
  {
    parameter: "hnsw.max_scan_tuples",
    scope: "pgvector >= 0.8.0",
    effect: "Upper bound on tuples visited during iterative scan (default 20,000).",
    guidance: "Cap carefully so ultra-rare tenants do not degrade tail latency.",
  },
  {
    parameter: "work_mem",
    scope: "Per sort/hash node",
    effect: "RAM allocated per query operation before spilling to temporary disk files.",
    guidance: "Increase moderately per role rather than globally to avoid OOM under concurrency.",
  },
  {
    parameter: "random_page_cost",
    scope: "Planner cost model",
    effect: "Estimated cost of random vs sequential page read (default 4.0).",
    guidance: "Set near 1.1 on SSD/NVMe storage so the planner favors appropriate index scans.",
  },
];
