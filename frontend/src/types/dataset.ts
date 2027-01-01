export type NavSection = 'home' | 'chat' | 'dashboards' | 'reports' | 'history';

export interface ColumnProfile {
  name: string;
  original_name: string;
  detected_type: string;
  raw_type: string;
  missing_count: number;
  missing_percentage: number;
  is_empty_column: boolean;
  is_mixed_type: boolean;
  type_note: string | null;
}

export interface ExcelSheetInfo {
  name: string;
  row_count: number;
  column_count: number;
  is_empty: boolean;
}

export interface ExcelInspectResponse {
  filename: string;
  file_size_bytes: number;
  sheets: ExcelSheetInfo[];
}

export interface PdfTableOption {
  table_id: string;
  label: string;
  merged_pages: number[];
  is_merged: boolean;
  merge_reason: string | null;
  row_count: number;
  column_count: number;
  headers: string[];
  preview_rows: string[][];
  warnings: string[];
}

export interface PdfInspectResponse {
  filename: string;
  file_size_bytes: number;
  page_count: number;
  has_merged_tables: boolean;
  tables: PdfTableOption[];
  separate_tables: PdfTableOption[];
  warnings: string[];
}

export interface DatasetSummary {
  id: string;
  original_filename: string;
  file_type: 'csv' | 'xlsx' | string;
  file_size_bytes: number;
  sheet_name: string | null;
  row_count: number;
  column_count: number;
  missing_cell_count: number;
  duplicate_row_count: number;
  empty_column_count: number;
  mixed_column_count: number;
  encoding_used: string | null;
  delimiter_used: string | null;
  notes: string[];
  title_rows?: string[];
  header_rows?: number[];
  data_start_row?: number;
  header_override?: boolean;
  total_row_count?: number;
  uploaded_at: string;
}

export type CellValue = string | number | boolean | null;

export interface DatasetDetail extends DatasetSummary {
  columns: ColumnProfile[];
  preview_rows: CellValue[][];
  preview_row_count: number;
  total_row_indices?: number[];
  duckdb_verified: boolean;
}

export interface RawTopRow {
  row_number: number;
  cells: string[];
  total_cells: number;
}

export interface RawTopRowsResponse {
  rows: RawTopRow[];
  detected_title_rows: number[];
  detected_header_rows: number[];
  detected_data_start_row: number;
  current_header_rows: number[];
  current_data_start_row: number;
  header_override: boolean;
  total_raw_rows: number;
}

export interface HealthResponse {
  status: string;
  phase: number;
  max_upload_mb: number;
}

// --- Phase 2: Understanding & Cleaning ---

export type ColumnRole =
  | 'date'
  | 'category'
  | 'measure'
  | 'id'
  | 'text'
  | 'free_text'
  | 'name'
  | 'contact'
  | 'address'
  | 'boolean'
  | 'empty';

export interface AgentProgressStep {
  step: string;
  label: string;
  status: 'running' | 'done' | 'error';
}

export interface PrivacyReport {
  samples_withheld_count: number;
  samples_withheld_columns: string[];
  total_columns: number;
}

export interface UnderstandingColumn {
  name: string;
  detected_type: string;
  missing_count: number;
  missing_percentage: number;
  unique_count: number;
  ai_role: ColumnRole | null;
  ai_meaning: string | null;
  heuristic_role: ColumnRole;
  is_uncertain: boolean;
  uncertainty_reason: string | null;
  user_role: ColumnRole | null;
  user_description: string | null;
  allow_labels?: boolean;
  is_name_flagged?: boolean;
  effective_role: ColumnRole;
  samples_withheld: boolean;
  samples_withheld_reason: string | null;
}

export interface UnderstandingResponse {
  dataset_id: string;
  original_filename: string;
  version_number: number;
  valid_roles: ColumnRole[];
  ai_generated: boolean;
  is_stale: boolean;
  from_cache: boolean;
  summary: string | null;
  domain_guess: string | null;
  overall_confidence: 'high' | 'medium' | 'low' | null;
  model_used: string | null;
  updated_at: string | null;
  columns: UnderstandingColumn[];
  privacy_report: PrivacyReport;
}

export interface SpellingPair {
  pair_id: string;
  old_value: string;
  new_value: string;
  affected_rows: number;
  kind: 'whitespace' | 'case' | 'spelling';
}

export interface CleaningOption {
  action_type: string;
  label: string;
  caution: string;
}

export interface CleaningIssue {
  issue_id: string;
  issue_type:
    | 'missing_values'
    | 'duplicate_rows'
    | 'inconsistent_text'
    | 'wrong_type'
    | 'invalid_dates'
    | 'possible_outliers';
  title: string;
  column_name: string | null;
  column_role: string | null;
  role_source?: 'user' | 'detected';
  rows_affected: number;
  severity: 'review' | 'optional';
  default_selected: boolean;
  warning: string;
  reason: string;
  options: CleaningOption[];
  details: Record<string, unknown>;
  spelling_pairs: SpellingPair[];
}

export interface CleaningAIExplanations {
  overview: string | null;
  by_issue_id: Record<string, { plain_reason: string; review_guidance: string }>;
  model_used: string | null;
  updated_at: string | null;
  from_cache: boolean;
}

export interface CleaningMetrics {
  row_count: number;
  column_count: number;
  missing_cell_count: number;
  duplicate_row_count: number;
}

export interface CleaningLogEntry {
  id: string;
  from_version: number;
  to_version: number;
  action_id: string;
  action_type: string;
  column_name: string | null;
  reason: string;
  rows_affected: number;
  applied_at: string;
}

export interface CleaningVersionEntry {
  id: string;
  version_number: number;
  row_count: number;
  column_count: number;
  missing_cell_count: number;
  duplicate_row_count: number;
  created_at: string;
}

export interface CleaningStateResponse {
  dataset_id: string;
  original_filename: string;
  version_number: number;
  can_undo: boolean;
  metrics: CleaningMetrics;
  issues: CleaningIssue[];
  ai_explanations: CleaningAIExplanations | null;
  ai_is_stale: boolean;
  versions: CleaningVersionEntry[];
  logs: CleaningLogEntry[];
  active_role_corrections: Record<string, ColumnRole>;
}

export interface SelectedCleaningAction {
  issue_id: string;
  action_type: string;
  approved_pair_ids?: string[];
}

export interface CleaningPreviewDiff {
  row_number: number | null;
  changes: Array<{
    column: string;
    before: CellValue;
    after: CellValue;
  }>;
}

export interface CleaningPreviewResponse {
  version_number: number;
  before_metrics: CleaningMetrics;
  after_metrics: CleaningMetrics;
  steps: Array<{
    action_id: string;
    action_type: string;
    column_name: string | null;
    reason: string;
    rows_affected: number;
  }>;
  sample_diffs: CleaningPreviewDiff[];
}

// --- Phase 3: Chat, Orchestrator & Analyst ---

export interface ChatDatasetVersion {
  version_number: number;
  label: string;
  row_count: number;
  column_count: number;
}

export interface ChatDatasetOption {
  id: string;
  original_filename: string;
  file_type: string;
  sheet_name: string | null;
  versions: ChatDatasetVersion[];
}

export interface ChatSessionSummary {
  id: string;
  dataset_id: string;
  version_number: number;
  title: string;
  original_filename: string;
  file_type: string;
  sheet_name: string | null;
  message_count?: number;
  created_at: string;
  updated_at: string;
}

export interface ChatResultTable {
  columns: string[];
  rows: CellValue[][];
  returned_row_count: number;
  truncated: boolean;
  is_aggregated: boolean;
}

export interface ChatCalculationInfo {
  sql: string | null;
  summary: string | null;
  version_number: number;
  dataset_filename: string;
  duration_ms?: number;
  total_table_rows?: number;
  retries_used?: number;
  raw_rows_withheld_from_ai?: boolean;
}

export type InvestigationVerdict = 'supported' | 'not_supported' | 'inconclusive';

export interface InvestigationCheck {
  step_number: number;
  hypothesis: string;
  sql_query: string;
  duration_ms: number;
  table: ChatResultTable;
  verdict: InvestigationVerdict | null;
  finding: string | null;
  verdict_verified: boolean;
  verdict_note: string | null;
  incomplete_period_warnings: string[];
  raw_rows_withheld: boolean;
}

export interface ChatAssistantContent {
  route:
    | 'analyst'
    | 'dataset_info'
    | 'clarify'
    | 'cannot_answer'
    | 'workspace_hint'
    | 'investigation'
    | 'error';
  is_why_question: boolean;
  what_data_shows: string | null;
  possible_causes: string[];
  limitations: string | null;
  explanation_error: string | null;
  suggested_tab?: 'preview' | 'understand' | 'clean' | null;
  incomplete_period_warnings: string[];
  raw_rows_withheld_from_ai: boolean;
  numbers_verified: boolean;
  unmatched_numbers: string[];
  table: ChatResultTable | null;
  calculation: ChatCalculationInfo | null;
  models_used: string[];
  // Investigator Agent fields
  investigation_status?: 'complete' | 'partial' | 'cannot_investigate';
  has_dates?: boolean;
  checks?: InvestigationCheck[];
  checks_run?: number;
  max_checks?: number;
  llm_calls_used?: number;
  max_llm_calls?: number;
  excluded_total_rows?: number;
}

export interface ChatMessage {
  id: string;
  session_id: string;
  role: 'user' | 'assistant';
  content: { text?: string } & Partial<ChatAssistantContent>;
  created_at: string;
}

export interface ChatSessionDetail {
  session: ChatSessionSummary;
  messages: ChatMessage[];
}

// --- Phase 4: Visualization & Dashboards ---

export type ChartType =
  | 'bar'
  | 'horizontal_bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'donut'
  | 'scatter'
  | 'table';

export interface DashboardKpi {
  id: string;
  label: string;
  sql_query: string;
  combined_columns?: string[];
  unit: string | null;
  calculation_note: string;
  value: CellValue;
  duration_ms: number;
  error: string | null;
}

export interface DashboardChart {
  id: string;
  title: string;
  subtitle: string | null;
  chart_type: ChartType;
  effective_chart_type: ChartType;
  chart_type_note: string | null;
  sql_query: string;
  x_col: string;
  y_col: string;
  x_label: string;
  y_label: string;
  unit: string | null;
  size: 'half' | 'full';
  top_n: number | null;
  calculation_note: string;
  columns: string[];
  rows: CellValue[][];
  returned_row_count: number;
  truncated: boolean;
  duration_ms: number;
  incomplete_period_warnings: string[];
  error: string | null;
}

export interface DashboardDetail {
  id: string;
  dataset_id: string;
  original_filename: string;
  sheet_name: string | null;
  version_number: number;
  title: string;
  prompt: string;
  kpis: DashboardKpi[];
  charts: DashboardChart[];
  excluded_total_rows: number;
  analyzed_row_count: number;
  can_undo: boolean;
  change_summary?: string;
  created_at: string;
  updated_at: string;
}

export interface DashboardSummary {
  id: string;
  dataset_id: string;
  version_number: number;
  title: string;
  prompt: string;
  original_filename: string;
  file_type: string;
  sheet_name: string | null;
  kpi_count: number;
  chart_count: number;
  excluded_total_rows: number;
  created_at: string;
  updated_at: string;
}

// --- Phase 5: Reports & Quality Checker ---

export interface QualityCheckItem {
  check: string;
  target: string;
  detail: string;
}

export interface QualityReport {
  verification_status: 'fully_verified' | 'needs_review';
  llm_audit_ran: boolean;
  checked_at: string;
  passed: QualityCheckItem[];
  corrected: QualityCheckItem[];
  not_verified: QualityCheckItem[];
  failed: QualityCheckItem[];
}

export interface ReportKeyFinding {
  statement: string;
  source_id: string;
}

export interface ReportEvidence {
  id: string;
  title: string;
  chart_type: ChartType;
  effective_chart_type: ChartType;
  chart_type_note: string | null;
  sql_query: string;
  x_col: string;
  y_col: string;
  x_label: string;
  y_label: string;
  unit: string | null;
  calculation_note: string;
  columns: string[];
  rows: CellValue[][];
  returned_row_count: number;
  truncated: boolean;
  duration_ms: number;
  incomplete_period_warnings: string[];
}

export interface ReportContent {
  summary: string;
  data_overview: string;
  data_quality_notes: string[];
  key_findings: ReportKeyFinding[];
  suggested_actions: string[];
  possible_causes: string[];
  limitations: string;
}

export interface ReportDetail {
  id: string;
  dataset_id: string;
  version_number: number;
  dashboard_id: string | null;
  original_filename: string;
  sheet_name: string | null;
  title: string;
  prompt: string;
  content: ReportContent;
  evidence: ReportEvidence[];
  quality_report: QualityReport;
  excluded_total_rows: number;
  verification_status: 'fully_verified' | 'needs_review';
  status_outdated: boolean;
  quality_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReportSummary {
  id: string;
  dataset_id: string;
  version_number: number;
  dashboard_id: string | null;
  original_filename: string;
  file_type: string;
  sheet_name: string | null;
  title: string;
  prompt: string;
  verification_status: 'fully_verified' | 'needs_review';
  status_outdated: boolean;
  quality_checked_at: string | null;
  excluded_total_rows: number;
  created_at: string;
  updated_at: string;
}

// --- Combine two uploaded files ---

export type CombineMode = 'keep_file1' | 'only_matches' | 'keep_all';

export interface CombineFileMeta {
  id: string;
  original_filename: string;
  version_number: number;
  row_count: number;
  columns: string[];
}

export interface CombineSuggestion {
  left_col: string;
  right_col: string;
  score: number;
  overlap_count: number;
  reason: string;
}

export interface CombineSuggestResponse {
  file1: CombineFileMeta;
  file2: CombineFileMeta;
  suggestions: CombineSuggestion[];
  recommended_left_col: string | null;
  recommended_right_col: string | null;
}

export interface CombineRepeatedKey {
  value: string;
  count: number;
}

export interface CombineTotalsRow {
  source: string;
  column: string;
  before_total: number;
  after_total: number;
  difference: number;
  increased: boolean;
}

export interface CombinePreviewResponse {
  file1_name: string;
  file2_name: string;
  left_key: string;
  right_key: string;
  mode: CombineMode;
  dedupe_exact_file2: boolean;
  exact_dupes_available_file2: number;
  exact_dupes_removed_file2: number;
  excluded_totals_file1: number;
  excluded_totals_file2: number;
  match_summary: string;
  file1_row_count: number;
  file2_row_count: number;
  matched_file1_rows: number;
  unmatched_file1_rows: number;
  empty_file1_keys: number;
  unmatched_file2_rows: number;
  empty_file2_keys: number;
  unmatched_file1_samples: string[];
  unmatched_file2_samples: string[];
  file1_repeated_keys: CombineRepeatedKey[];
  file2_repeated_keys: CombineRepeatedKey[];
  file2_repeated_matching_keys: CombineRepeatedKey[];
  blocked_by_duplicate_keys: boolean;
  multiplies_totals: boolean;
  requires_multiplication_confirm: boolean;
  combined_row_count: number;
  carried_over_corrections_count: number;
  warnings: string[];
  privacy_notes: string[];
  totals_comparison: CombineTotalsRow[];
  preview_columns: string[];
  preview_rows: CellValue[][];
}
