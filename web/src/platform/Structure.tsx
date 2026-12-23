// A field that holds structured data (a list, or several answers), in words. Never a stored code or raw data.
import { formatDate, formatDateTime } from '../lib/format';
import { Facts } from '../ui/Page';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRow = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) ? !v.length : isRow(v) && !Object.keys(v).length);
const label = (key: string) => { const t = key.replace(/_id$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const NAMES = ['label', 'name', 'title', 'question', 'subject', 'description', 'text', 'display', 'code'];
const inside = (v: Record<string, unknown>) => Object.entries(v).filter(([k, x]) => !isEmpty(x) && !(typeof x === 'string' && ID.test(x)) && !/^(id|key|hash|version)$/.test(k));
/** One line. */
function words(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string') return ID.test(v) ? 'Record' : /^\d{4}-\d{2}-\d{2}$/.test(v) ? formatDate(v) : /^\d{4}-\d{2}-\d{2}T\d/.test(v) ? formatDateTime(v) : /^[a-z]+(_[a-z0-9]+)+$/.test(v) ? label(v) : v;
  if (Array.isArray(v)) return v.map(words).join(', ');
  if (!isRow(v)) return String(v);
  const named = NAMES.find((k) => typeof v[k] === 'string' && v[k] && !ID.test(v[k] as string)); const rest = inside(v).filter(([k, x]) => k !== named && !isRow(x) && !Array.isArray(x)).map(([k, x]) => `${label(k)}: ${words(x)}`);
  return [named && words(v[named]), ...rest].filter(Boolean).join(', ') || `${Object.keys(v).length} entries`;
}
export function Structure({ value, compact }: { value: unknown; compact?: boolean }) {
  if (isEmpty(value)) return <span className="ss-empty">—</span>;
  if (compact) return <>{Array.isArray(value) ? (value.length === 1 ? '1 entry' : `${value.length} entries`) : isRow(value) ? words(value).slice(0, 60) : words(value)}</>;
  if (Array.isArray(value)) return <ul className="ss-structure">{value.map((v, i) => <li key={i}>{words(v)}</li>)}</ul>;
  if (isRow(value)) return <Facts items={inside(value).map(([k, v]) => [label(k), Array.isArray(v) && v.some(isRow) ? <Structure key={k} value={v} /> : words(v)])} />;
  return <>{words(value)}</>;
}
