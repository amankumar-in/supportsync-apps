// The shape of a saved report, a dashboard and their results. Everything a person builds on the
// report screens is stored as one of these (JSON), so agencies can change any of it.
import type { Grain } from './period.js';

export type ValueFormat = 'number' | 'currency' | 'percent' | 'days' | 'date' | 'text';
export type MeasureFn = 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max' | 'median' | 'p90' | 'formula';
export type ChartType = 'table' | 'pivot' | 'bar' | 'column' | 'stacked_bar' | 'stacked_column' | 'line' | 'area' | 'pie' | 'donut' | 'funnel' | 'scatter' | 'gauge' | 'metric' | 'heatmap' | 'combo' | 'map';

/**
 * How a field is named inside a report:
 *   "county"                      a field of the report's record type
 *   "member_id.county"            a field of a linked record (one or two links deep)
 *   "care_manager_id.team"        the team (or "name") of a person field
 *   "calc:age"                    a calculated column defined in the report
 *   "bucket:age_band"             a set of ranges defined in the report
 *   "rel:last_note"               a count, total or first and last value of related records, defined in the report
 */
export type FieldRef = string;

export interface ReportFilter { field: FieldRef; op: string; value?: unknown }
export interface CalcSpec { id: string; label: string; formula: string; format?: ValueFormat; decimals?: number }
export interface BucketRange { label: string; from?: number | null; to?: number | null; values?: string[] }
export interface BucketSpec { id: string; label: string; source: FieldRef; ranges: BucketRange[]; other?: string; /** The ranges are the agency's own steps for the age of a balance (Report settings); the ones written here are the usual ones. */ steps?: 'aging' }
/**
 * Records that link to a row: the notes of an episode, the cases of a referral. `via` is the field of the related record that links; `from` is the
 * field of this record it is compared with (left out: this record itself). Filters "with" and "without" on "rel:<id>" keep rows by whether one exists.
 */
export interface RelatedSpec { id: string; label: string; object: string; via: FieldRef; from?: FieldRef; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: FieldRef; filters?: ReportFilter[]; match?: 'and' | 'or' }
export interface GroupSpec { field: FieldRef; grain?: Grain; label?: string }
export interface MeasureSpec {
  id: string; fn: MeasureFn; field?: FieldRef; formula?: string; label?: string; format?: ValueFormat; decimals?: number;
  /** Count or total only the records that also match these filters (for example "converted" out of all leads). */
  filters?: ReportFilter[];
  /** The metric definition it was taken from, in the version of that day (metrics.ts). */
  metric?: { key: string; version: number };
  show?: 'value' | 'pct_row' | 'pct_col' | 'pct_total';
}
/** `fill`: a column that names what is missing opens the form of the record at that field (`member_id.county` is a field of the linked record). */
export interface ColumnSpec { field: FieldRef; label?: string; fill?: Array<{ label: string; field: FieldRef }> }
export interface Highlight { target: string; op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'between'; value: number; value2?: number; color: 'green' | 'gold' | 'red' | 'blue' }
export interface ChartSpec { type: ChartType; measure?: string; measure2?: string; target?: number; /** A target is something to reach, or not to go over. */ goal?: 'at_least' | 'at_most'; showLabels?: boolean }
export type DashboardDimension = 'date' | 'program' | 'payer' | 'careManager' | 'site';
/** A question to the reader: a field they may filter by when they open the report. `value` stands until they choose another. */
export interface PromptSpec { field: FieldRef; label?: string; op?: string; value?: unknown }
/** Whose records a report reads. It only ever narrows what the reader may open: "mine" is their own and those of their caseload, "team" those of their team. */
export type Scope = 'all' | 'team' | 'mine';
/** Further records beside the ones of the report, grouped by the same thing (visits, notes and charges for each care manager). Precedent: Salesforce joined reports. */
export interface BlockSpec { id: string; label: string; object: string; row: GroupSpec; measures: MeasureSpec[]; filters?: ReportFilter[]; match?: 'and' | 'or' }

export interface ReportDefinition {
  object: string;
  columns: ColumnSpec[];
  filters: ReportFilter[];
  match?: 'and' | 'or';
  /** Optional filter logic by filter number, for example "1 AND (2 OR 3)". */
  logic?: string;
  rows: GroupSpec[];
  cols: GroupSpec[];
  measures: MeasureSpec[];
  calcs: CalcSpec[];
  buckets: BucketSpec[];
  related?: RelatedSpec[];
  highlights: Highlight[];
  sort?: { by: string; dir: 'asc' | 'desc' };
  limit?: number | null;
  detailSort?: Array<{ field: FieldRef; dir: 'asc' | 'desc' }>;
  showDetails?: boolean;
  showSubtotals?: boolean;
  showTotals?: boolean;
  chart: ChartSpec;
  /** Which field each dashboard filter applies to. Left out, a sensible field is chosen. "none" switches one off. */
  dashboardFields?: Partial<Record<DashboardDimension, FieldRef | 'none'>>;
  prompts?: PromptSpec[];
  scope?: Scope;
  blocks?: BlockSpec[];
}

export interface DashboardFilters {
  /** A named period ("this_month") or explicit [from, to] dates. */
  date?: string | [string | null, string | null] | null;
  program?: string[];
  payer?: string[];
  /** Whole categories of payers (Medi-Cal plans, county contracts, grants). With `payer` too, a record of any of them counts. */
  payerCategory?: string[];
  careManager?: string[];
  team?: string | null;
  site?: string[];
  scope?: Scope;
  /** Answers to the report's own questions (prompts). An answer without a value takes the usual one away. */
  asks?: ReportFilter[];
}

export interface GroupMeta { field: FieldRef; label: string; kind: 'date' | 'choice' | 'record' | 'person' | 'text' | 'number' | 'yesno' | 'bucket'; grain?: Grain }
/** `base`: what an average or rate rests on: "records", or the label of the measure it is out of. */
export interface MeasureMeta { id: string; label: string; format: ValueFormat; decimals: number; base?: string; /** The records it counts, in a report that puts several side by side. */ block?: string }
/** `b`: how many records or members each average or rate rests on (inside the agency only). `s`: nothing of the cell is shown. `h`: the measures (by position) that are not shown while the rest is. */
export interface GridCell { v: Array<number | string | null>; n: number | null; s?: true; h?: number[]; b?: Array<number | null> }
export interface GridColumn { id: string; keys: Array<string | null>; labels: string[]; level: number; total: boolean }
export interface GridRow { id: string; keys: Array<string | null>; labels: string[]; level: number; leaf: boolean; total: boolean; cells: Record<string, GridCell> }
export interface DetailColumn { id: string; field: FieldRef; label: string; type: string; format?: ValueFormat; decimals?: number; broken?: true; fill?: ColumnSpec['fill'] }
export interface DetailRow { id: string; key?: string; values: Array<string | number | boolean | null>; links: Record<string, { object: string; id: string }> }

export interface ReportResult {
  object: string;
  objectLabel: string;
  objectPlural: string;
  asOf: string;
  rowGroups: GroupMeta[];
  colGroups: GroupMeta[];
  measures: MeasureMeta[];
  columns: GridColumn[];
  rows: GridRow[];
  /** How many top-level groups exist before any "top N" limit. */
  groupCount: number;
  recordCount: number | null;
  details: { columns: DetailColumn[]; rows: DetailRow[]; total: number; page: number; pageSize: number } | null;
  suppressed: boolean;
  /** Holds rows or groups about single members: a file made of it is protected health information. */
  phi?: true;
  /** The period before (or a year ago): the figures of the whole, and of each first group by its id. */
  previous?: { value: number | null; values: Array<number | null>; from: string; to: string; rows?: Record<string, Array<number | null>> };
  /** How many numbers are not shown, out of how many. */
  hidden?: { cells: number; of: number };
  threshold: number | null;
  /** Set when the reader may not open the records and gets the agency's totals instead. */
  totalsOnly?: true;
  /** The reader opens only part of the records behind the report: the numbers are of those, and the page says so. */
  partial?: true;
  fiscalStart: number;
  /** Dashboard filters that could not be applied to this report's record type. */
  notApplied: string[];
  warnings: string[];
  /** Set instead of data when the record type this report reads is not installed. */
  missing?: { object: string; module: string; message: string };
}

export interface WidgetSpec {
  id: string;
  title?: string;
  kind: 'report' | 'metric' | 'text' | 'tasks' | 'image';
  reportId?: string;
  /** Ready-made report this widget shows; turned into reportId when the library is installed. */
  libraryKey?: string;
  definition?: ReportDefinition;
  chart?: ChartType;
  text?: string;
  compare?: boolean;
  /** A number tile draws how the figure went over the last periods. */
  trend?: 'week' | 'month' | 'quarter';
  /** What this widget takes of its report: one figure, another grouping, its own order and length. */
  measure?: string; group?: GroupSpec; sort?: { by: string; dir: 'asc' | 'desc' }; limit?: number;
  target?: number; goal?: 'at_least' | 'at_most';
  /** A picture that was added to the dashboard, and what it shows in words. */
  image?: string; alt?: string;
  x: number; y: number; w: number; h: number;
}

export interface DashboardDefinition {
  widgets: WidgetSpec[];
  filters?: DashboardFilters;
  refreshSeconds?: number | null;
  /** Every figure beside the one of the period before. */
  compare?: 'previous' | 'year' | null;
  /** Who the filter for people chooses, where it is not the care manager. */
  people?: 'provider';
}
