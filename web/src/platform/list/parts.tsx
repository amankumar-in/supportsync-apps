// Parts of a record list: groups that fold with their counts and sums, the sums of the whole list, the quick filters, and the state of the list in the address.
// Precedents: Airtable (groups with a summary in their heading), HubSpot (quick filters), Linear (a link shows the list as it stood).
import { filterIsComplete } from '../FilterBuilder';
import { Select, Button } from 'antd';
import { Children, type HTMLAttributes, type ReactNode } from 'react';
import { formatMoney, formatNumber } from '../../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../../lib/meta';
import type { FieldDef, Filter, ObjectDef, Sort } from '../../lib/types';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';

const fieldOf = (def: ObjectDef, key: string): FieldDef | undefined => def.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key];

// ----- Sums -----
/** What makes sense added up: money and amounts of work. An age, a score or a rank does not. */
const AMOUNT = /(^|_)(units|hours|minutes|miles|quantity|doses|visits)$/;
export const summed = (fields: Array<FieldDef | undefined>): FieldDef[] => fields.filter((f): f is FieldDef => Boolean(f) && !f!.sensitive && (f!.type === 'currency' || (f!.type === 'number' && AMOUNT.test(f!.key))) && !/(^|_)rate$/.test(f!.key)).slice(0, 12);
export interface Sum { field: FieldDef; value: number }
const sumWords = ({ field, value }: Sum) => (field.type === 'currency' ? formatMoney(value) : value.toLocaleString('en-US', { maximumFractionDigits: 2 }));
const Sums = ({ of }: { of: Sum[] }) => <>{of.map((s) => <span key={s.field.key} className="ls-sum">{s.field.label} <b>{sumWords(s)}</b></span>)}</>;
export const SumLine = ({ sums, count, plural }: { sums: Sum[]; count: number; plural: string }) => <div className="ls-total"><b>Total</b><span className="ls-sum">{formatNumber(count)} {plural.toLowerCase()}</span><Sums of={sums} /></div>;

// ----- Groups -----
export interface Heading { key: string; name: string; count: number; shut: boolean; sums: Sum[]; flip: () => void }
interface Group { key: string; count: number; sums?: Record<string, number> }
/** Where each group's heading stands on this page: before the row with that number, or after the last one. Rows of folded groups are not in the list, so a folded heading takes no place. */
export function groupMarks(all: Group[], shut: string[], start: number, onPage: number): { groups: Group[]; at: Map<number, number[]> } {
  const groups: Group[] = []; for (const g of all) { const there = groups.find((x) => x.key === g.key); if (there) there.count += g.count; else groups.push({ ...g }); }
  const at = new Map<number, number[]>(); const put = (row: number, i: number) => at.set(row, [...(at.get(row) ?? []), i]); const total = groups.reduce((n, g) => n + (shut.includes(g.key) ? 0 : g.count), 0); let from = 0;
  for (const [i, g] of groups.entries()) {
    const folded = shut.includes(g.key); const row = from - start; if (!folded) from += g.count;
    if (row >= 0 && row < onPage) put(row, i); else if (row === onPage && folded && from === total) put(onPage, i);
    // A group that began on the page before says its name again.
    else if (!folded && row < 0 && from > start) put(0, i);
  }
  return { groups, at };
}
const Head = ({ of, span }: { of: Heading; span: number }) => <tr className="ls-group"><td colSpan={span}><button type="button" aria-expanded={!of.shut} onClick={(e) => { e.stopPropagation(); of.flip(); }}><Icon name={of.shut ? 'right' : 'down'} size={12} /><b>{of.name}</b><span className="pg-count">{formatNumber(of.count)}</span></button><Sums of={of.sums} /></td></tr>;
export function GroupedRow({ 'data-before': before, 'data-after': after, children, ...row }: HTMLAttributes<HTMLTableRowElement> & { 'data-before'?: Heading[]; 'data-after'?: Heading[] }) {
  const span = Math.max(1, Children.count(children)); return <>{before?.map((g) => <Head key={g.key} of={g} span={span} />)}{children && <tr {...row}>{children}</tr>}{after?.map((g) => <Head key={g.key} of={g} span={span} />)}</>;
}

// ----- Quick filters -----
const kinds = ['picklist', 'user', 'boolean'];
/** The state of a record and whose it is: what a list is narrowed by most. */
const quick = (def: ObjectDef): FieldDef[] => { const state = fieldOf(def, def.stageField ?? '') ?? def.fields.find((f) => f.key === 'status' && f.type === 'picklist'); const more = def.fields.filter((f) => def.listColumns.includes(f.key) && f.type === 'picklist' && f !== state && !f.sensitive); return [state, SYSTEM_FIELDS.owner_id, ...more].filter((f): f is FieldDef => Boolean(f) && kinds.includes(f!.type)).slice(0, 2); };
export function QuickFilters({ def, filters, match, onChange }: { def: ObjectDef; filters: Filter[]; match: 'and' | 'or'; onChange: (filters: Filter[]) => void }): ReactNode {
  const { meta, picklist, option } = useMeta(); if (match === 'or') return null; const fields = quick(def); const mine = (key: string) => filters.find((f) => f.field === key && f.op === 'in' && Array.isArray(f.value));
  const people = [{ value: 'me', label: 'Me' }, ...meta.people.filter((u) => u.status === 'active' && u.id !== meta.user.id).map((u) => ({ value: u.id, label: u.name }))];
  const say = (f: Filter) => { const field = fieldOf(def, f.field); // A filter that is still being filled in says nothing yet.
    if (!field || !filterIsComplete(f)) return null; const v = [f.value].flat(); const words = v.map((x) => (field.type === 'picklist' ? option(field.picklist, String(x))?.label ?? String(x) : field.type === 'user' ? people.find((p) => p.value === x)?.label ?? (x === 'my_team' ? 'My team' : 'Somebody') : field.type === 'boolean' ? (String(x) === 'true' ? 'Yes' : 'No') : null)); return words.every(Boolean) && ['in', 'eq'].includes(f.op) ? `${field.label}: ${words.join(', ')}` : `${field.label}`; };
  const rest = filters.filter((f) => f.field && !fields.some((x) => mine(x.key) === f) && say(f));
  return (
    <>
      {fields.map((f) => { const options = f.type === 'user' ? people : f.type === 'boolean' ? [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] : (picklist(f.picklist ?? '')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const now = mine(f.key); return <Select key={f.key} mode="multiple" className="ls-quick" value={(now?.value as string[] | undefined) ?? []} options={options} placeholder={f.label} aria-label={f.label} showSearch={searchBox(options.length)} allowClear maxTagCount={0} maxTagPlaceholder={(o) => (o.length === 1 ? o[0]!.label : `${f.label}: ${o.length}`)} popupMatchSelectWidth={false} onChange={(v: string[]) => { const others = filters.filter((x) => x !== now); onChange(v.length ? [...others, { field: f.key, op: 'in', value: v }] : others); }} />; })}
      {rest.map((f, i) => <span key={`${f.field}${i}`} className="ls-chip">{say(f)}<Button type="text" size="small" icon={<Icon name="close" size={12} />} aria-label={`Remove filter ${say(f)}`} onClick={() => onChange(filters.filter((x) => x !== f))} /></span>)}
    </>
  );
}

// ----- The list in the address -----
const CODED = ['picklist', 'multipicklist', 'boolean', 'date', 'datetime', 'user', 'number', 'currency', 'percent'];
/** A filter that holds typed words or names a record (often a member) is never written into an address. */
export const keepsWords = (def: ObjectDef, f: Filter): boolean => { const field = fieldOf(def, f.field); return !field || Boolean(field.sensitive) || (!CODED.includes(field.type) && !['is_empty', 'is_not_empty'].includes(f.op)) || f.field === 'date_of_birth'; };
interface Asked { filters: Filter[] | null; match: 'and' | 'or' | null; sort: Sort[] | null; group: string | null }
/** What differs from the view, as one parameter. Null when the list stands as the view has it. */
export function listWords(a: Asked): string | null { const parts = { ...(a.filters ? { f: a.filters.map((f) => [f.field, f.op, f.value]) } : {}), ...(a.match ? { m: a.match } : {}), ...(a.sort ? { s: a.sort.map((s) => [s.field, s.dir]) } : {}), ...(a.group ? { g: a.group } : {}) }; return Object.keys(parts).length ? JSON.stringify(parts) : null; }
/** Reads it back. Fields this person does not have are left out; the server checks every filter again. */
export function askedIn(params: URLSearchParams, def: ObjectDef): (Partial<{ filters: Filter[]; match: 'and' | 'or'; sort: Sort[]; group: string }> & { any: boolean }) | null {
  const text = params.get('list'); if (!text) return null;
  try {
    const p = JSON.parse(text) as { f?: unknown[]; m?: string; s?: unknown[]; g?: string }; const known = (k: unknown): k is string => typeof k === 'string' && Boolean(fieldOf(def, k));
    return { any: true, ...(Array.isArray(p.f) ? { filters: p.f.flatMap((x) => (Array.isArray(x) && known(x[0]) && typeof x[1] === 'string' ? [{ field: x[0], op: x[1], value: x[2] } as Filter] : [])) } : {}), ...(p.m === 'or' || p.m === 'and' ? { match: p.m } : {}), ...(Array.isArray(p.s) ? { sort: p.s.flatMap((x) => (Array.isArray(x) && known(x[0]) ? [{ field: x[0], dir: x[1] === 'desc' ? 'desc' : 'asc' } as Sort] : [])) } : {}), ...(known(p.g) ? { group: p.g } : {}) };
  } catch { return null; }
}
