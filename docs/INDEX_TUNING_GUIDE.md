# PostgreSQL and pgvector Index Tuning Guide

## 1. Composite B-Tree Column Order

For queries matching equality on `tenant_id` and ordering or bounding on `created_at`:

```sql
CREATE INDEX idx_tickets_tenant_created
  ON pgtune_tickets (tenant_id, created_at DESC);
```

Put equality predicates first and range or sort columns second. Reversing the order `(created_at DESC, tenant_id)` forces PostgreSQL to scan unrelated tenant entries within the time window before discarding them via filter.

## 2. Full-Text Search with GIN

Leading-wildcard predicates (`ILIKE '%ERR-402%'`) cannot use standard B-Tree indexes. For token and error-code lookup, store a generated `tsvector` column indexed with `GIN`:

```sql
ALTER TABLE pgtune_tickets
  ADD COLUMN search_vector tsvector
  GENERATED ALWAYS AS (to_tsvector('simple', coalesce(error_code, '') || ' ' || coalesce(subject, ''))) STORED;

CREATE INDEX idx_tickets_fts_gin
  ON pgtune_tickets USING gin (search_vector);
```

Use the `'simple'` dictionary when exact error codes or identifiers should not be stemmed.

## 3. Temporal Range Lookups with GiST

Represent half-open validity intervals with `daterange`:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE pgtune_policies
  ADD CONSTRAINT no_overlapping_tenant_policies
  EXCLUDE USING gist (tenant_id WITH =, valid_period WITH &&);

CREATE INDEX idx_policies_valid_gist
  ON pgtune_policies USING gist (valid_period);
```

Query with the containment operator `valid_period @> DATE '2026-06-15'`. The exclusion constraint enforces non-overlapping active intervals per tenant directly inside the database.

## 4. HNSW `ef_search` and `iterative_scan`

When combining approximate vector search with a selective `WHERE` clause (such as a tenant holding 1% of rows), HNSW explores at most `hnsw.ef_search` candidates during graph traversal. If too few visited candidates pass the filter, PostgreSQL returns fewer than `LIMIT K` rows.

In `pgvector >= 0.8.0`, enable iterative scanning:

```sql
SET LOCAL hnsw.ef_search = 100;
SET LOCAL hnsw.iterative_scan = relaxed_order;
```

`relaxed_order` continues expanding graph neighborhoods until `LIMIT K` matching rows are collected (up to `hnsw.max_scan_tuples`), trading a small amount of latency for higher recall and eliminating row starvation. Use `strict_order` if exact distance ordering must be preserved across batches.

## 5. Covering Indexes (`INCLUDE`)

When an index satisfies the `WHERE` and `ORDER BY` clauses but the `SELECT` list needs extra columns, PostgreSQL performs heap fetches. Attach those non-key columns using `INCLUDE`:

```sql
CREATE INDEX idx_tickets_covering
  ON pgtune_tickets (tenant_id, created_at DESC)
  INCLUDE (status, amount_cents, error_code);
```

Run `VACUUM ANALYZE` after bulk loads so the visibility map marks pages all-visible. Without clean visibility map bits, PostgreSQL still checks the heap even when using an `Index Only Scan`.

## 6. `vector` vs `halfvec` Dimension Caps and Memory

- `vector(D)` uses 4 bytes per dimension (`float32`) and caps HNSW indexing at **2,000 dimensions**.
- `halfvec(D)` uses 2 bytes per dimension (`float16`), cuts vector storage roughly in half, and supports HNSW indexing up to **4,000 dimensions** (covering 3,072-dim embeddings natively).
- For larger corpora, evaluate `int8` scalar quantization or `bit` binary quantization with oversampling and rescoring.
