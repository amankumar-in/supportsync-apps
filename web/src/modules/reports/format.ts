import type { Highlight, MeasureMeta, ValueFormat } from './api';

export function formatValue(value: number | string | boolean | null | undefined, format: ValueFormat | undefined, decimals = 0): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number') return String(value);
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
  const text = Math.abs(value) >= 10_000 ? value.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : value.toLocaleString('en-US', { maximumFractionDigits: 1 });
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

export const hiddenText = (threshold: number | null) => `Suppressed (fewer than ${threshold ?? 11})`;
export const slugId = (label: string, taken: string[]) => {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^[^a-z]+/, '') || 'item';
  let id = base.slice(0, 30);
  for (let n = 2; taken.includes(id); n += 1) id = `${base.slice(0, 26)}_${n}`;
  return id;
};
