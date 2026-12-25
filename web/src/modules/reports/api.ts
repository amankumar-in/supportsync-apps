// Types and calls for the reporting screens. The contract is in docs/api/reports.md.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';

export type ValueFormat = 'number' | 'currency' | 'percent' | 'days' | 'text' | 'date';
export type MeasureFn = 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max' | 'median' | 'p90' | 'formula';
export type ChartType = 'table' | 'pivot' | 'bar' | 'column' | 'stacked_bar' | 'stacked_column' | 'line' | 'area' | 'pie' | 'donut' | 'funnel' | 'scatter' | 'gauge' | 'metric' | 'heatmap' | 'combo' | 'map';
export type Grain = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface ReportFilter { field: string; op: string; value?: unknown }
export interface CalcSpec { id: string; label: string; formula: string; format?: ValueFormat; decimals?: number }
export interface BucketRange { label: string; from?: number | null; to?: number | null; values?: string[] }
export interface BucketSpec { id: string; label: string; source: string; ranges: BucketRange[]; other?: string; steps?: 'aging' }
export interface GroupSpec { field: string; grain?: Grain; label?: string }
export interface RelatedSpec { id: string; label: string; object: string; via: string; from?: string; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string; filters?: ReportFilter[]; match?: 'and' | 'or' }
export interface MeasureSpec { id: string; fn: MeasureFn; field?: string; formula?: string; metric?: { key: string; version: number }; label?: string; format?: ValueFormat; decimals?: number; filters?: ReportFilter[]; show?: 'value' | 'pct_row' | 'pct_col' | 'pct_total' }
export interface ColumnSpec { field: string; label?: string; fill?: Array<{ label: string; field: string }> }
export interface Highlight { target: string; op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'between'; value: number; value2?: number; color: 'green' | 'gold' | 'red' | 'blue' }
export interface ChartSpec { type: ChartType; measure?: string; measure2?: string; target?: number; goal?: 'at_least' | 'at_most'; showLabels?: boolean }
/** A filter that the report asks its reader for; `value` is used until they answer. */
export interface PromptSpec { field: string; label?: string; op?: string; value?: unknown }
export type Scope = 'all' | 'team' | 'mine';
/** Another kind of records beside the report's own, meeting it in the row group. */
export interface BlockSpec { id: string; label: string; object: string; row: GroupSpec; measures: MeasureSpec[]; filters?: ReportFilter[]; match?: 'and' | 'or' }
export type FilterDimension = 'date' | 'program' | 'payer' | 'careManager' | 'site';
export interface ReportDefinition {
  object: string; columns: ColumnSpec[]; filters: ReportFilter[]; match?: 'and' | 'or'; logic?: string; rows: GroupSpec[]; cols: GroupSpec[]; measures: MeasureSpec[]; calcs: CalcSpec[]; buckets: BucketSpec[]; related?: RelatedSpec[];
  highlights: Highlight[]; sort?: { by: string; dir: 'asc' | 'desc' }; limit?: number | null; detailSort?: Array<{ field: string; dir: 'asc' | 'desc' }>; showDetails?: boolean; showSubtotals?: boolean; showTotals?: boolean;
  chart: ChartSpec; dashboardFields?: Partial<Record<FilterDimension, string>>; prompts?: PromptSpec[]; scope?: Scope; blocks?: BlockSpec[];
}
export interface DashboardFilters { date?: string | [string | null, string | null] | null; program?: string[]; payer?: string[]; payerCategory?: string[]; careManager?: string[]; team?: string | null; site?: string[]; scope?: Scope; asks?: ReportFilter[] }

export interface GroupMeta { field: string; label: string; kind: string; grain?: Grain }
/** `base`: what an average or rate rests on: "records", or the label of the measure it is out of. */
export interface MeasureMeta { id: string; label: string; format: ValueFormat; decimals: number; base?: string; /** The kind of records it counts, in a report with several. */ block?: string }
/** `s`: nothing of the cell is shown. `h`: the measures (by position) that are not shown while the rest is. `b`: how many each average or rate rests on. */
export interface GridCell { v: Array<number | string | null>; n: number | null; s?: true; h?: number[]; b?: Array<number | null> }
export interface GridColumn { id: string; keys: Array<string | null>; labels: string[]; level: number; total: boolean }
export interface GridRow { id: string; keys: Array<string | null>; labels: string[]; level: number; leaf: boolean; total: boolean; cells: Record<string, GridCell> }
export interface DetailColumn { id: string; field: string; label: string; type: string; format?: ValueFormat; decimals?: number; broken?: true; fill?: ColumnSpec['fill'] }
export interface DetailRow { id: string; key?: string; values: Array<string | number | boolean | null>; links: Record<string, { object: string; id: string }> }
export interface ReportResult {
  object: string; objectLabel: string; objectPlural: string; asOf: string; rowGroups: GroupMeta[]; colGroups: GroupMeta[]; measures: MeasureMeta[]; columns: GridColumn[]; rows: GridRow[];
  groupCount: number; recordCount: number | null; details: { columns: DetailColumn[]; rows: DetailRow[]; total: number; page: number; pageSize: number } | null;
  suppressed: boolean; hidden?: { cells: number; of: number }; totalsOnly?: true; threshold: number | null; fiscalStart: number; notApplied: string[]; warnings: string[]; missing?: { object: string; module: string; message: string };
  /** Its records name members. */ phi?: true;
  previous?: { value: number | null; values: Array<number | null>; from: string; to: string; rows?: Record<string, Array<number | null>> };
}

export interface WidgetSpec { id: string; title?: string; kind: 'report' | 'metric' | 'text' | 'tasks' | 'image'; reportId?: string; libraryKey?: string; definition?: ReportDefinition; chart?: ChartType; text?: string; compare?: boolean; trend?: 'week' | 'month' | 'quarter'; measure?: string; group?: GroupSpec; sort?: { by: string; dir: 'asc' | 'desc' }; limit?: number; target?: number; goal?: 'at_least' | 'at_most'; image?: string; alt?: string; x: number; y: number; w: number; h: number }
export interface DashboardDefinition { widgets: WidgetSpec[]; filters?: DashboardFilters; refreshSeconds?: number | null; compare?: 'previous' | 'year' | null; people?: 'provider' }

export interface ReportSummary {
  id: string; kind: 'report' | 'pack'; name: string; description: string | null; folder_id: string | null; folder_level: FolderLevel | null; visibility: 'private' | 'shared'; shared_roles: string[]; outside_sharing: boolean; library_key: string | null;
  version: number; owner_id: string | null; owner_name: string | null; updated_at: string; object: string | null; chart_type: string | null; favorite: boolean; opened_at: string | null;
  audience: Audience; /** Its place on this person's short list. */ usual: number | null; usual_roles: string[]; archived_at: string | null; official_at: string | null; last_used_at: string | null; schedules: number;
  /** The report this one is a view of, what it is called there, and whether it holds only filters. */
  view_of: string | null; view_name: string | null; filters_only: boolean; /** With the name of its report when the name alone does not say it. */ full_name: string; /** A name it had before. */ also: string | null;
}
export interface DashboardSummary {
  id: string; name: string; description: string | null; folder_id: string | null; folder_level: FolderLevel | null; visibility: 'private' | 'shared'; shared_roles: string[]; default_roles: string[]; library_key: string | null; owner_id: string | null; owner_name: string | null;
  updated_at: string; widget_count: number; favorite: boolean; opened_at: string | null; is_home: boolean; archived_at: string | null; official_at: string | null; last_used_at: string | null; schedules: number;
}
export type FolderLevel = 'view' | 'edit' | 'manage';
export interface FolderAccess { everyone?: FolderLevel; roles?: Record<string, FolderLevel>; teams?: Record<string, FolderLevel>; users?: Record<string, FolderLevel> }
export interface Folder { id: string; name: string; parent_id: string | null; position: number; /** For this person alone. */ private: boolean; /** Open to some people only. */ limited: boolean; level: FolderLevel; access?: FolderAccess | null }
/** internal: each reader sees their own records. totals: everyone sees the agency's totals, never the records. outside: only an approved copy leaves. */
export type Audience = 'internal' | 'totals' | 'outside';
export interface OutsideApproval { approved_by: string; approved_on: string; method: 'small_numbers' | 'expert' | 'safe_harbor'; note: string | null; recorded_by: string; recorded_at: string }
export interface ReportsHome {
  reports: ReportSummary[]; dashboards: DashboardSummary[]; folders: Folder[]; roles: Array<{ key: string; name: string }>;
  settings: { fiscalStart: number; suppressThreshold: number; agingDays: number[]; minSuppressThreshold: number; thresholdSource: string; outside: OutsideApproval | null };
  can: { build: boolean; export: boolean; approve: boolean; customize: boolean }; pendingApprovals: number; today: string;
}
export interface Release { id: string; number: string; report_id: string; report_name: string; report_version: number; status: string; recipient: string; recipient_type: string | null; names_members: boolean; member_count: number | null; purpose: string; threshold: number | null; requested_by: string; requested_by_name?: string; requested_at: string; decided_by: string | null; decided_by_name?: string | null; decided_at: string | null; decision_note: string | null; expires_on: string | null; export_count?: number | null; last_exported_at?: string | null }
export interface ReleaseRow { id: string; number: string; status: string; recipient: string; purpose: string; report_version: number; requested_by: string; requested_at: string; decided_at: string | null; expires_on: string | null; period_text: string | null }
export interface SavedReport {
  id: string; kind: 'report' | 'pack'; name: string; description: string | null; folder_id: string | null; definition: ReportDefinition & { items?: string[]; yearItems?: string[]; period?: string }; visibility: 'private' | 'shared'; shared_roles: string[];
  outside_sharing: boolean; library_key: string | null; version: number; owner_id: string | null; updated_at: string; favorite: boolean; canChange: boolean; audience: Audience; totalsOnly: boolean; archived_at: string | null; official_at: string | null; releases: ReleaseRow[]; threshold: number | null;
  dashboardFields: Partial<Record<FilterDimension, string | null>>;
  full_name: string; view_of: string | null; view_name: string | null; parent_name: string | null; preset: DashboardFilters | null; views: Array<{ id: string; name: string; label: string; own: boolean; shared: boolean; filtersOnly: boolean }>;
}
export interface SavedDashboard { folder_id?: string | null; version?: number; /** Everybody sees the numbers of this person. */ run_as?: string | null; run_as_name?: string | null; id: string; name: string; description: string | null; definition: DashboardDefinition; visibility: 'private' | 'shared'; shared_roles: string[]; default_roles: string[]; library_key: string | null; owner_id: string | null; favorite?: boolean; isHome?: boolean; canChange: boolean; archived_at?: string | null; official_at?: string | null }
export interface ScheduleSpec { frequency: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'annually'; time: string; weekdaysOnly?: boolean; weekdays?: number[]; dayOfMonth?: number | 'last'; monthOfQuarter?: number; month?: number }
export interface Schedule {
  id: string; name: string; target_kind: 'report' | 'dashboard'; target_id: string; target_name: string | null; spec: ScheduleSpec; timezone: string; format: 'pdf' | 'xlsx' | 'csv'; recipients: { users?: string[]; roles?: string[] };
  deliver_in_app: boolean; deliver_email: boolean; only_if_rows: boolean; alert: { measure: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number; repeat?: boolean } | null; filters: DashboardFilters | null;
  paused: boolean; next_run_at: string | null; last_run_at: string | null; last_status: string | null; owner_id: string; owner_name: string | null; description: string; mine: boolean; dropped: Array<{ id: string; name: string; why: string }>;
}
export type CopyStatus = 'sent' | 'skipped' | 'no_access' | 'failed' | 'running';
export interface RunRow {
  id: string; schedule_id: string | null; target_kind: 'report' | 'dashboard'; target_id: string | null; target_name: string | null; status: CopyStatus; started_at: string; finished_at: string | null; row_count: number | null; file_name: string | null; file_format: string | null;
  message: string | null; sent_count: number | null; triggered_by_name: string | null; schedule_name: string | null; mine: boolean; filters: DashboardFilters | null; copies?: Array<{ user_id: string; user_name: string | null; status: CopyStatus; message: string | null; via: string[] }>;
}
export interface FilterOptions { programs: Array<{ id: string; name: string; ecm?: boolean }>; payers: Array<{ id: string; name: string }>; payerCategories?: Array<{ id: string; name: string }>; teams: Array<{ id: string; name: string }>; people: Array<{ id: string; name: string }>; sites?: Array<{ id: string; name: string }>; team?: string | null; fiscalStart: number; today: string }

export interface RunBody { dashboard?: DashboardFilters | null; extraFilters?: ReportFilter[]; page?: number; pageSize?: number; details?: boolean; drill?: { rows?: Array<string | null>; cols?: Array<string | null>; measure?: string } | null; compare?: boolean | 'previous' | 'year'; search?: string }

export const emptyDefinition = (object: string): ReportDefinition => ({
  object, columns: [], filters: [], match: 'and', rows: [], cols: [], measures: [{ id: 'count', fn: 'count' }], calcs: [], buckets: [], highlights: [], limit: null, detailSort: [], showDetails: true, showSubtotals: true, showTotals: true, chart: { type: 'table' },
});

export const runDefinition = (definition: ReportDefinition, body: RunBody & { preview?: boolean } = {}) => api<ReportResult>('/api/reports/run', { json: { definition, ...body } });
export const runSaved = (id: string, body: RunBody = {}) => api<ReportResult>(`/api/reports/${id}/run`, { json: body });

export function useReportsHome() {
  return useQuery({ queryKey: ['reports', 'home'], queryFn: () => api<ReportsHome>('/api/reports/home') });
}
/** `opened`: the report's own page, which puts it under “Opened recently”. A dashboard that shows it does not. */
export function useSavedReport(id: string | undefined, opened = false) {
  return useQuery({ queryKey: ['reports', 'report', id, opened], queryFn: () => api<SavedReport>(`/api/reports/${id}${opened ? '?opened=true' : ''}`), enabled: Boolean(id) });
}
export function useFilterOptions(enabled = true) {
  return useQuery({ queryKey: ['reports', 'filter-options'], queryFn: () => api<FilterOptions>('/api/dashboards/filter-options'), staleTime: 5 * 60_000, enabled });
}
/** Runs a saved report or an unsaved definition, whichever the caller has. */
export function useReportRun(source: { id?: string; definition?: ReportDefinition }, body: RunBody & { preview?: boolean }, options: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  return useQuery({
    queryKey: ['reports', 'run', source.id ?? source.definition, body],
    queryFn: () => (source.id ? runSaved(source.id, body) : runDefinition(source.definition!, body)),
    enabled: (options.enabled ?? true) && Boolean(source.id || source.definition),
    placeholderData: keepPreviousData,
    refetchInterval: options.refetchInterval ?? false,
    retry: false,
  });
}

export interface WidgetAnswer { title: string; description: string | null; definition: ReportDefinition; result: ReportResult; trend?: Array<{ key: string; label: string; value: number }>; at: string }
/** Widgets whose kept answer the reader asked to read again. */
let readAgain = 0;
export const askAgain = () => { readAgain = Date.now(); };
type WidgetAsk = { filters: DashboardFilters; compare?: 'previous' | 'year' | null };
export const widgetRunKey = (widget: WidgetSpec, board: { id: string } | null, ask: WidgetAsk) => ['reports', 'run', 'widget', board?.id ?? null, board ? widget.id : null, widget, ask];
/** One widget: the saved one of a dashboard, or the one that is being made. */
export function useWidgetRun(widget: WidgetSpec, board: { id: string } | null, ask: { filters: DashboardFilters; compare?: 'previous' | 'year' | null }, enabled = true) {
  return useQuery({
    queryKey: widgetRunKey(widget, board, ask),
    queryFn: () => api<WidgetAnswer>('/api/dashboards/run-widget', { json: { ...(board ? { dashboardId: board.id, widgetId: widget.id } : { widget }), ...ask, ...(Date.now() - readAgain < 10_000 ? { fresh: true } : {}) } }),
    enabled: enabled && Boolean(widget.reportId || widget.definition), placeholderData: keepPreviousData, retry: false,
  });
}

export const PERIODS: Array<{ value: string; label: string }> = [
  { value: 'today', label: 'Today' }, { value: 'this_week', label: 'This week' }, { value: 'last_week', label: 'Last week' }, { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'this_month', label: 'This month' }, { value: 'last_month', label: 'Last month' }, { value: 'month_to_date', label: 'Month to date' }, { value: 'last_30_days', label: 'Last 30 days' }, { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'this_quarter', label: 'This quarter' }, { value: 'last_quarter', label: 'Last quarter' }, { value: 'quarter_to_date', label: 'Quarter to date' },
  { value: 'this_year', label: 'This year' }, { value: 'last_year', label: 'Last year' }, { value: 'year_to_date', label: 'Year to date' }, { value: 'last_12_months', label: 'Last 12 months' }, { value: 'all_time', label: 'All time' },
];
export const periodLabel = (date: DashboardFilters['date']) => (!date ? 'All time' : Array.isArray(date) ? 'Custom dates' : PERIODS.find((p) => p.value === date)?.label ?? 'Custom');

export const CHART_TYPES: Array<{ value: ChartType; label: string; needs: string }> = [
  { value: 'table', label: 'Table', needs: 'Works with any report.' },
  { value: 'pivot', label: 'Pivot table', needs: 'Group rows and columns.' },
  { value: 'metric', label: 'Metric', needs: 'Shows the total of the first measure.' },
  { value: 'gauge', label: 'Gauge', needs: 'Shows the total of one measure against a target.' },
  { value: 'bar', label: 'Bar', needs: 'Group rows by one field.' },
  { value: 'column', label: 'Column', needs: 'Group rows by one field.' },
  { value: 'stacked_bar', label: 'Stacked bar', needs: 'Group rows by one field and columns by another.' },
  { value: 'stacked_column', label: 'Stacked column', needs: 'Group rows by one field and columns by another.' },
  { value: 'line', label: 'Line', needs: 'Group rows by a date.' },
  { value: 'area', label: 'Area', needs: 'Group rows by a date.' },
  { value: 'combo', label: 'Columns and line', needs: 'Two figures, grouped by one field.' },
  { value: 'pie', label: 'Pie', needs: 'Group rows by one field.' },
  { value: 'donut', label: 'Donut', needs: 'Group rows by one field.' },
  { value: 'funnel', label: 'Funnel', needs: 'Group rows by a stage or status.' },
  { value: 'scatter', label: 'Scatter', needs: 'Two measures, grouped by one field.' },
  { value: 'heatmap', label: 'Heat map', needs: 'Group rows by one field and columns by another.' },
  { value: 'map', label: 'County map', needs: 'Group rows by county.' },
];
