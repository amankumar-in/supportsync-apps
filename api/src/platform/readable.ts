// Stored values in the words people know: for the history of a record, the timelines, the audit log and exported files. One place, so that no screen shows a stored code, an id or "[object Object]".
import { isKept } from './audit-words.js';
import type { Ctx } from '../lib/context.js';
import { isUuid } from '../lib/context.js';
import { count, phoneText, usDay } from '../lib/words.js';
import { query } from '../db/client.js';
import { tableOf } from './ddl.js';
import { agencyPicklists, objectsFor, visibleNames } from './engine.js';
import { closedPrograms, programIdSql, RESTRICTED, seesCodes } from './program-name.js';
import type { FieldDef } from './types.js';

export type Changes = Record<string, { from: unknown; to: unknown }> | null;
/** One changed field. `from` and `to` are null when nothing stood there. `inside` says what changed in a field that holds a list or several answers. */
export interface ChangeLine { field: string; label: string; from: string | null; to: string | null; inside?: string[] }

/** Bookkeeping of the software, no change that a person made. */
const KEPT_BY_SOFTWARE = new Set(['updated_at', 'updated_by', 'autosaved_at', 'draft_version', 'position', 'content_hash', 'reminded_at',
  // Keys and counters that software keeps to find a record again: they say nothing to a person, and a room or link key lets somebody in.
  'telehealth_room', 'confirm_token', 'feed_token', 'ics_uid', 'sequence', 'external_id', 'external_etag', 'idempotency_key', 'words_hash', 'link_token', 'link_token_hash', 'check_key', 'source_key', 'monthly_key', 'import_key', 'library_key', 'rule_key']);
const SYSTEM: Record<string, FieldDef> = { owner_id: { key: 'owner_id', label: 'Owner', type: 'user' }, created_at: { key: 'created_at', label: 'Created', type: 'datetime' }, created_by: { key: 'created_by', label: 'Created by', type: 'user' } };
const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v) && !Object.keys(v as object).length);
const isRow = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** "aidCode" and "aid_code" read "Aid code". */
export const wordsOf = (key: string): string => { const t = key.replace(/_id$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const code = (t: string) => (/^[a-z]+(_[a-z0-9]+)+$/.test(t) ? wordsOf(t) : t);
const short = (t: string, most = 160) => (t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t);
/** What an entry of a list is called. */
const nameOf = (v: unknown): string | null => { if (!isRow(v)) return null; for (const k of ['label', 'name', 'title', 'question', 'subject', 'description', 'text', 'display', 'code']) if (typeof v[k] === 'string' && (v[k] as string).trim() && !isUuid(v[k])) return short(code((v[k] as string).trim()), 80); return null; };
/** "Dec 23, 2026 5:38 AM" on the agency's clock. */
const moment = (t: string, zone: string): string => { const at = new Date(t); return Number.isNaN(at.getTime()) ? t : new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at).replace(/, (\d{1,2}:)/, ' $1').replace(' at ', ' '); };
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const plain = (v: unknown, zone: string): string | null => {
  if (empty(v)) return null; if (typeof v === 'boolean') return v ? 'Yes' : 'No'; if (typeof v === 'number') return String(v); if (typeof v !== 'string') return null;
  if (isUuid(v)) return null; if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return usDay(v); if (MOMENT.test(v)) return moment(v, zone); return short(code(v));
};

/** A field with structured data in one line: the names in a list, or the answers it holds. Null when it is empty. */
export function structureWords(v: unknown, zone: string, most = 5): string | null {
  if (empty(v)) return null;
  const line = (parts: string[], total: number) => [...parts.slice(0, most), ...(total > most ? [`${total - most} more`] : [])].join(', ');
  if (Array.isArray(v)) { const names = v.map((x) => (isRow(x) ? nameOf(x) : plain(x, zone))); return names.every((n) => n !== null) ? line(names as string[], v.length) : count(v.length, 'entry', 'entries'); }
  if (!isRow(v)) return plain(v, zone);
  const parts = Object.entries(v).flatMap(([k, x]) => { const t = Array.isArray(x) || isRow(x) ? null : plain(x, zone); return t === null ? [] : [`${wordsOf(k)}: ${t}`]; }); return parts.length ? line(parts, parts.length) : count(Object.keys(v).length, 'entry', 'entries');
}

/** What changed inside: entries added, removed and changed, or the answers that differ. */
export function insideChanges(from: unknown, to: unknown, zone: string, most = 8): string[] {
  const out: string[] = []; const step = (a: unknown, b: unknown) => { const [x, y] = [plain(a, zone), plain(b, zone)]; return Array.isArray(a) || isRow(a) || Array.isArray(b) || isRow(b) || (x === null && y === null) ? null : `${x ?? 'empty'} to ${y ?? 'empty'}`; };
  const differing = (a: Record<string, unknown>, b: Record<string, unknown>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]) && !(empty(a[k]) && empty(b[k])) && !/^(id|key|hash|version|updated_at|updated_by)$/.test(k));
  if (Array.isArray(from ?? []) && Array.isArray(to ?? [])) {
    const [a, b] = [(from ?? []) as unknown[], (to ?? []) as unknown[]]; const keyOf = (x: unknown) => (isRow(x) ? String(x.id ?? x.key ?? nameOf(x) ?? JSON.stringify(x)) : String(x)); const label = (x: unknown) => (isRow(x) ? nameOf(x) : plain(x, zone));
    const was = new Map(a.map((x) => [keyOf(x), x])); const is = new Map(b.map((x) => [keyOf(x), x])); let unnamed = 0; const say = (what: string, x: unknown) => { const n = label(x); if (n) out.push(`${what} ${n}`); else unnamed += 1; };
    for (const [k, x] of is) { const old = was.get(k); if (!was.has(k)) say('Added', x); else if (!same(old, x) && isRow(old) && isRow(x)) { const d = differing(old, x).flatMap((f) => { const s = step(old[f], x[f]); return s ? [`${wordsOf(f)} ${s}`] : []; }); const n = label(x); if (n) out.push(`${n}: ${d.length ? short(d.slice(0, 3).join(', ')) : 'changed'}`); else unnamed += 1; } }
    for (const [k, x] of was) if (!is.has(k)) say('Removed', x);
    if (!out.length && !unnamed) return ['Order changed']; if (unnamed) out.push(count(unnamed, 'entry changed', 'entries changed'));
  } else if (isRow(from ?? {}) && isRow(to ?? {})) {
    const [a, b] = [(from ?? {}) as Record<string, unknown>, (to ?? {}) as Record<string, unknown>];
    for (const k of differing(a, b)) { const s = step(a[k], b[k]); out.push(s ? `${wordsOf(k)}: ${s}` : `${wordsOf(k)} changed`); }
  }
  return out.length > most ? [...out.slice(0, most), `${out.length - most} more changes`] : out;
}

/** A stored zone (America/Los_Angeles) by its name: "Pacific Time". */
const zoneWords = (tz: string): string => { try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(0).find((p) => p.type === 'timeZoneName')?.value ?? tz; } catch { return tz; } };

/** The changed fields of these entries in words, with the names of people and of records this person may open. A field whose content only the record's own screen shows is named and no more. */
export async function changeLines(ctx: Ctx, entries: Array<{ object: string | null; record_id?: string | null; changes: Changes | Record<string, unknown> }>): Promise<ChangeLine[][]> {
  const types = new Map((await objectsFor(ctx)).map((o) => [o.key, o])); const lists = new Map((await agencyPicklists(ctx.agency.id)).map((p) => [p.key, p.options]));
  const wanted = new Map<string, Set<string>>(); const want = (kind: string, v: unknown) => { for (const x of [v].flat(2)) if (typeof x === 'string' && x) wanted.set(kind, (wanted.get(kind) ?? new Set()).add(x)); };
  const fieldOf = (object: string | null, key: string): FieldDef | undefined => types.get(object ?? '')?.fieldMap.get(key) ?? SYSTEM[key];
  const refOf = (f: FieldDef | undefined, key: string, v: unknown): string | null => (f?.type === 'user' ? 'user' : f?.type === 'lookup' ? f.ref ?? null : f?.listOf ?? (Array.isArray(v) && v.length && v.every(isUuid) ? (key.includes('member') ? 'member' : null) : Array.isArray(v) && /^(watcher|staff|user)_ids$/.test(key) ? 'user' : null));
  // In the order of the record's own fields, so that every entry reads the same way.
  const place = (object: string | null, key: string) => { const at = types.get(object ?? '')?.fields.findIndex((f) => f.key === key) ?? -1; return at < 0 ? 999 : at; };
  const pair = (c: unknown) => (isRow(c) && ('from' in c || 'to' in c) ? { from: c.from, to: c.to } : { from: null, to: c });
  const rows = entries.map((e) => Object.entries(e.changes ?? {}).filter(([k]) => !KEPT_BY_SOFTWARE.has(k)).map(([key, c]) => { const f = fieldOf(e.object, key); const { from, to } = pair(c); const ref = refOf(f, key, to ?? from) ?? refOf(f, key, from); if (ref && !f?.ownScreen) { want(ref, from); want(ref, to); } return { key, f, from, to, ref }; }).sort((a, b) => place(e.object, a.key) - place(e.object, b.key)));
  const names = new Map<string, Map<string, string>>();
  await Promise.all([...wanted].map(async ([kind, ids]) => names.set(kind, kind === 'user' ? new Map((await query<{ id: string; name: string }>(`select u.id, u.name from "user" u where u.id = any($1::text[])`, [[...ids]])).map((u) => [u.id, u.name])) : types.has(kind) ? await visibleNames(ctx, kind, [...ids].filter(isUuid)) : new Map())));
  // The history of an authorization or a charge names its program no more than the record itself does.
  const kept = wanted.has('program') ? await closedPrograms(ctx.agency.id) : new Set<string>();
  // Nor its codes and reasons, for whoever does not bill. Without the record at hand the line says only that they changed.
  const coded = seesCodes(ctx) ? [] : entries.filter((e) => Object.keys(e.changes ?? {}).some((k) => types.get(e.object ?? '')?.fieldMap.get(k)?.withProgram)); const told = new Set<string>();
  if (coded.length) for (const kind of new Set(coded.map((e) => e.object!))) for (const r of await query<{ id: string }>(`select t.id from ${tableOf(types.get(kind)!)} t where t.agency_id = $1 and t.id::text = any($2::text[]) and (t.program_id is null or ${programIdSql('t.program_id', 't.member_id')} is not null)`, [ctx.agency.id, coded.flatMap((e) => (e.object === kind && e.record_id ? [e.record_id] : []))])) told.add(r.id);
  // Nor the words of a task about its case, when the case is restricted and was not opened.
  const about = entries.filter((e) => e.record_id && Object.keys(e.changes ?? {}).some((k) => types.get(e.object ?? '')?.fieldMap.get(k)?.withCase)); const quiet = new Set<string>();
  if (about.length) for (const r of await query<{ id: string }>(`select t.id from o_task t where t.agency_id = $1 and t.id::text = any($2::text[]) and ((t.episode_id is not null and not exists (select 1 from o_episode e where e.id = t.episode_id)) or (t.referral_id is not null and not exists (select 1 from o_referral r where r.id = t.referral_id)))`, [ctx.agency.id, about.map((e) => e.record_id)])) quiet.add(r.id);
  const zone = ctx.agency.timezone;
  const say = (f: FieldDef | undefined, ref: string | null, v: unknown, aboutMember = false): string | null => {
    if (empty(v)) return null; if (v === '(hidden)') return 'Hidden'; if (v === '(text)') return 'Text kept on the record'; const option = (x: unknown) => lists.get(f?.picklist ?? '')?.find((o) => o.value === x)?.label ?? code(String(x));
    if (ref) { const list = [v].flat().map((x) => (ref === 'program' && aboutMember && kept.has(String(x)) ? RESTRICTED : names.get(ref)?.get(String(x)) ?? null)); const known = list.filter((x): x is string => Boolean(x)); const other = list.length - known.length; return [...known, ...(other ? [ref === 'user' ? count(other, 'former user') : list.length === 1 ? `${types.get(ref)?.label ?? 'Record'} you cannot open` : `${other} you cannot open`] : [])].join(', '); }
    if (f?.type === 'picklist') return option(v); if (f?.type === 'multipicklist') return [v].flat().map(option).join(', ');
    if (f?.type === 'boolean') return v ? 'Yes' : 'No'; if (f?.type === 'phone') return phoneText(String(v)); if (f?.type === 'currency') return Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }); if (f?.type === 'percent') return `${String(v)}%`;
    if (typeof v === 'object' && !(v instanceof Date)) return structureWords(v, zone);
    const text = v instanceof Date ? v.toISOString() : String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(text) || (f?.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(text))) return usDay(text.slice(0, 10));
    if (MOMENT.test(text)) return moment(text, zone);
    if (/time_zone$/.test(f?.key ?? '')) return zoneWords(text);
    if (/^(ISA|GS|MSH)[*|]/.test(text)) return 'Saved'; if (f?.readOnly && /^[a-z]+$/.test(text)) return wordsOf(text);
    if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text)) return 'Record';
    return text.length > 2000 ? short(text, 2000) : f && ['text', 'textarea', 'richtext', 'email', 'url'].includes(f.type) ? text : code(text);
  };
  return rows.map((list, i) => list.map(({ key, f, from, to, ref }): ChangeLine => {
    const aboutMember = types.get(entries[i]!.object ?? '')?.fieldMap.has('member_id') === true;
    const label = f?.label ?? wordsOf(key); if (f?.ownScreen || (entries[i]!.object === 'form_response' && ['alerts', 'stop_reason', 'restricted_by'].includes(key)) || (f?.withProgram && !seesCodes(ctx) && !told.has(String(entries[i]!.record_id))) || (f?.withCase && (!entries[i]!.record_id || quiet.has(String(entries[i]!.record_id))))) return { field: key, label, from: null, to: null, inside: ['Changed'] };
    // The trail names the text as changed; the words stand in the record's own history.
    if (isKept(from) || isKept(to)) return { field: key, label, from: null, to: null, inside: [empty(from) ? 'Text added' : empty(to) ? 'Text removed' : 'Text changed'] };
    const structured = !ref && [from, to].some((v) => isRow(v) || (Array.isArray(v) && v.some(isRow)));
    if (structured && !empty(from) && !empty(to)) return { field: key, label, from: null, to: null, inside: insideChanges(from, to, zone) };
    return { field: key, label, from: say(f, ref, from, aboutMember), to: say(f, ref, to, aboutMember) };
  }));
}
/** The same in one cell of a file, with every value in full. */
export const cellWords = (lines: ChangeLine[]): string => lines.map((l) => `${l.label}: ${l.inside ? l.inside.join('; ') : `${l.from ?? 'empty'} to ${l.to ?? 'empty'}`}`).join('\n');
/** The same for one line of a timeline: "Stage: Referral to Outreach, Care manager: ZZTEST Ana". */
export const lineWords = (lines: ChangeLine[], most = 3): string => [...lines.slice(0, most).map((l) => (l.inside ? `${l.label} changed` : `${l.label}: ${l.from ? `${short(l.from, 60)} to ` : ''}${short(l.to ?? 'empty', 60)}`)), ...(lines.length > most ? [`${lines.length - most} more`] : [])].join(', ');
