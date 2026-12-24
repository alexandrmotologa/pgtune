export type ExperimentId =
  | "btree-order"
  | "gin-tsvector"
  | "gist-daterange"
  | "hnsw-iterative"
  | "covering-include";

export type DataSource = "live_postgres" | "live_rpc" | "snapshot";

export interface ExperimentMeta {
  id: ExperimentId;
  short_title: string;
  title: string;
  category: string;
  baseline_label: string;
  tuned_label: string;
  summary: string;
  why_it_happens: string;
  takeaway: string;
  controls: string[];
  default_params?: Partial<ExperimentRunParams>;
  baseline_ddl: string;
  tuned_ddl: string;
}

export interface ExperimentOptions {
  tenants: { id: string; label: string; selectivity: string }[];
  error_codes: string[];
  days_back: number[];
  ef_search: number[];
  iterative_scan: ("relaxed_order" | "strict_order")[];
  limits: number[];
  policy_date_min?: string;
  policy_date_max?: string;
}

export interface ExperimentsCatalogResponse {
  experiments: ExperimentMeta[];
  options: ExperimentOptions;
}

export interface CapabilitiesResponse {
  mode: DataSource;
  connected: boolean;
  pg_version: string;
  pgvector_version: string | null;
  tickets_count: number;
  policies_count: number;
  docs_count: number;
  supports_iterative_scan: boolean;
  policy_date_min?: string;
  policy_date_max?: string;
}

export interface PlanNode {
  node_type: string;
  relation_name: string | null;
  index_name: string | null;
  scan_direction: string | null;
  startup_cost: number;
  total_cost: number;
  plan_rows: number;
  actual_rows: number;
  actual_loops: number;
  actual_startup_ms: number;
  actual_total_ms: number;
  self_time_ms: number;
  shared_hit_blocks: number;
  shared_read_blocks: number;
  temp_read_blocks: number;
  temp_written_blocks: number;
  heap_fetches: number;
  rows_removed_by_filter: number;
  rows_removed_by_recheck: number;
  index_cond: string | null;
  filter_expr: string | null;
  recheck_cond: string | null;
  order_by_expr: string | null;
  sort_method: string | null;
  sort_space_kb: number;
  severity: "good" | "warn" | "bad" | "neutral";
  warnings: string[];
  children: PlanNode[];
}

export interface ParsedPlanSummary {
  execution_time_ms: number;
  planning_time_ms: number;
  total_cost: number;
  shared_hit_blocks: number;
  shared_read_blocks: number;
  total_buffers: number;
  heap_fetches: number;
  rows_returned: number;
  rows_removed_by_filter: number;
  primary_scan_type: string;
  primary_index_name: string | null;
  has_seq_scan: boolean;
  has_sort_node: boolean;
  root: PlanNode;
}

export interface ComparisonDelta {
  execution_time_delta_ms: number;
  speedup_factor: number | null;
  buffer_delta: number;
  buffer_reduction_pct: number | null;
  cost_reduction_pct: number | null;
  rows_removed_delta: number;
  heap_fetches_delta: number;
}

export interface RecallMetrics {
  k: number;
  ground_truth_count: number;
  baseline_returned: number;
  baseline_hits: number;
  baseline_recall: number;
  baseline_starved: boolean;
  tuned_returned: number;
  tuned_hits: number;
  tuned_recall: number;
  tuned_starved: boolean;
}

export interface ExperimentRunParams {
  tenant_id: string;
  error_code: string;
  target_date: string;
  days_back: number;
  ef_search: number;
  iterative_scan: "relaxed_order" | "strict_order";
  limit: number;
}

export interface ExperimentRunResponse {
  experiment_id: ExperimentId;
  source: DataSource;
  pg_version: string;
  pgvector_version: string | null;
  supports_iterative_scan: boolean;
  params: ExperimentRunParams;
  baseline_sql: string;
  tuned_sql: string;
  baseline: ParsedPlanSummary;
  tuned: ParsedPlanSummary;
  ground_truth: ParsedPlanSummary | null;
  baseline_raw_plan?: unknown;
  tuned_raw_plan?: unknown;
  delta: ComparisonDelta;
  recall: RecallMetrics | null;
  notes: string[];
  executed_at: string;
}

export interface SavedRunRecord {
  id: string;
  experiment_id: ExperimentId;
  label: string;
  source: DataSource;
  params: Partial<ExperimentRunParams>;
  baseline_ms: number;
  tuned_ms: number;
  baseline_buffers: number;
  tuned_buffers: number;
  recall_at_k: number | null;
  summary: Record<string, unknown>;
  created_at: string;
  storage: string;
}

export interface RunsListResponse {
  storage: string;
  runs: SavedRunRecord[];
}

export interface FormatBreakdown {
  id: "float32" | "halfvec" | "int8" | "binary";
  label: string;
  bytes_per_vector: number;
  raw_vector_bytes: number;
  hnsw_graph_bytes: number;
  pg_overhead_bytes: number;
  total_bytes: number;
  rescore_source_bytes: number;
  savings_vs_float32_pct: number;
  hnsw_supported: boolean;
  note: string;
}

export interface GrowthPoint {
  month: number;
  vectors: number;
  float32_bytes: number;
  halfvec_bytes: number;
  int8_bytes: number;
  binary_bytes: number;
}

export interface MemoryEstimateResponse {
  vectors: number;
  dimensions: number;
  hnsw_m: number;
  monthly_growth_pct: number;
  projection_months: number;
  projected_vectors: number;
  formats: FormatBreakdown[];
  growth_projection: GrowthPoint[];
  recommended_tier: string;
  recommended_format: string;
  rationale: string;
  warnings: string[];
  cloud_ram_tiers: { format: string; index_ram: string; suggested_node: string }[];
}
