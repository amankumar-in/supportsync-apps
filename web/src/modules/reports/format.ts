import { formatDate, formatNumber } from '../../lib/format';
import type { GridCell, Highlight, MeasureMeta, ReportResult, ValueFormat } from './api';

export function formatValue(value: number | string | boolean | null | undefined, format: ValueFormat | undefined, decimals = 0): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number') return format === 'date' ? formatDate(value) : String(value);
  switch (format) {
    case 'currency': return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    case 'percent': return `${value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
    case 'days': return `${value.toLocaleString('en-US', { maximumFractionDigits: decimals })} ${Math.abs(value) === 1 ? 'day' : 'days'}`;
    default: return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: Math.max(decimals, 0) });
  }
}
export const formatMeasure = (value: number | string | null | undefined, measure: MeasureMeta | undefined) => formatValue(value, measure?.format, measure?.decimals ?? 0);

/** Short form for chart axes: 12.5K, $1.2M. */
export function formatCompact(value: number, format: ValueFormat | undefined): string {
  const text = Math.abs(value) >= 10_000 ? value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : value.toLocaleString('en-US', format === 'currency' ? (Number.isInteger(value) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : { maximumFractionDigits: 1 });
  return format === 'currency' ? (value < 0 ? `-$${text.slice(1)}` : `$${text}`) : format === 'percent' ? `${text}%` : text;
}

/** The color class a value gets from the report's highlight rules (the first rule that matches wins). */
export function highlightClass(highlights: Highlight[] | undefined, target: string, value: unknown): string {
  if (typeof value !== 'number' || !highlights?.length) return '';
  for (const rule of highlights) {
    if (rule.target !== target) continue;
    const hit = rule.op === 'gt' ? value > rule.value : rule.op === 'gte' ? value >= rule.value : rule.op === 'lt' ? value < rule.value : rule.op === 'lte' ? value <= rule.value
      : rule.op === 'eq' ? value === rule.value : value >= Math.min(rule.value, rule.value2 ?? rule.value) && value <= Math.max(rule.value, rule.value2 ?? rule.value);
    if (hit) return `ss-hl ss-hl-${rule.color}`;
  }
  return '';
}

/** The figure at `index` of a cell is not shown: a small number, or one that would give a small number away. */
export const isHidden = (cell: GridCell | undefined, index: number) => Boolean(cell && (cell.s || cell.h?.includes(index)));
export const NOT_SHOWN = 'Not shown';
/** The words under every table with numbers left out (DHCS Data De-Identification Guidelines, page 41). */
export const NOT_SHOWN_NOTE = 'Values are not shown to protect confidentiality of the individuals summarized in the data.';
/** What an average or a rate rests on, in words: "of 20 referrals". */
export function baseText(cell: GridCell | undefined, index: number, result: Pick<ReportResult, 'measures' | 'objectLabel' | 'objectPlural'>, /** In a table, where the column already says what is counted. */ bare?: boolean): string | null {
  const measure = result.measures[index]; const n = cell?.b?.[index]; if (!measure?.base || n === null || n === undefined) return null;
  if (bare && measure.base === 'records') return `of ${formatNumber(n)}`;
  return `of ${formatNumber(n)} ${measure.base === 'records' ? (n === 1 ? result.objectLabel : result.objectPlural).toLowerCase() : measure.base.toLowerCase()}`;
}
export const slugId = (label: string, taken: string[]) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '') || 'item';
  let id = base.slice(0, 30);
  for (let n = 2; taken.includes(id); n += 1) id = `${base.slice(0, 26)}_${n}`;
  return id;
};
/** "1 schedule", "3 schedules". */
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
