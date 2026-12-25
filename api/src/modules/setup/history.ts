// The page "Setup history" and putting an earlier state back. Two sources stand in one list: the numbered versions of the items that can be put back
// (setup_change), and from the audit trail the settings of the modules and the records that are setup, such as programs, payers and templates.
// Precedent: Salesforce "View setup audit trail", with the old and the new state of each item.
import { count } from '../../lib/words.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { AGENCY_WIDE } from '../../platform/agency-wide.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyObjects, agencyPicklists } from '../../platform/engine.js';
import { readableChanges } from '../../platform/change-gate.js';
import { getObject } from '../../platform/registry.js';
import { permissionOfKind, restoreSetup, setupItem, withoutSecrets, type SetupChangeRow, type SetupState } from '../../platform/setup-history.js';
import { settingIsOwn } from './settings-history.js';
import { toCsv } from '../workforce/service.js';
import { changeWords, lineWords, plainLines } from './history-words.js';
import type { ChangeLine } from '../../platform/readable.js';

export interface HistoryFilter { kind?: string | null; item?: string | null; user_id?: string | null; from?: string | null; to?: string | null; q?: string | null }
type Changes = Record<string, { from: unknown; to: unknown }>;
interface Row extends SetupChangeRow { changes: Changes | null; action: string | null; latest: boolean }
export interface HistoryEntry {
  id: string; kind: string; kind_label: string; item: string; label: string; number: number; what: 'added' | 'changed' | 'deleted' | 'restored'; lines: ChangeLine[]; words: string; note: string | null; source: string; user_name: string | null; at: Date;
  can_restore: { before: boolean; after: boolean }; /** The page of a record. */ to: string | null;
}

/** Shared records that are work and not setup. */
const WORK = new Set(['organization', 'contact', 'crm_gift', 'facility_readiness', 'streamlined_arrangement', 'destination_contact', 'billing_period', 'medicare_enrollment', 'payer_enrollment']);
const SETTINGS = 'setting';
/** Items that come and go. For the others an empty state is the standard one. */
const COMES_AND_GOES = new Set(['field', 'role', 'team']);
const mayWatch = (ctx: Ctx) => ctx.can('audit.view') || ctx.can('setup.agency');
const setupRecords = (ctx: Ctx) => (mayWatch(ctx) ? [...AGENCY_WIDE].filter((o) => !WORK.has(o) && getObject(o) && ctx.can(`${o}.view`)) : []);
export const kindLabel = (kind: string) => (kind === SETTINGS ? 'Settings' : setupItem(kind)?.label ?? getObject(kind)?.label ?? kind.charAt(0).toUpperCase() + kind.slice(1).replace(/_/g, ' '));

/** Both sources as one list, of the kinds this person may see. */
async function source(ctx: Ctx, f: HistoryFilter): Promise<{ sql: string; params: unknown[]; kinds: string[] }> {
  const written = (await query<{ kind: string }>(`select distinct kind from setup_change where agency_id = $1`, [ctx.agency.id])).map((r) => r.kind).filter((k) => ctx.can(permissionOfKind(k)));
  const records = setupRecords(ctx); const params: unknown[] = [ctx.agency.id]; const p = (v: unknown) => `$${params.push(v)}`;
  const versions = ['agency_id = $1', `kind = any(${p(written)})`];
  const trail = ['agency_id = $1', 'user_id is not null', mayWatch(ctx) ? `((action = 'setup' and object is distinct from 'setup_change' and not exists (select 1 from setup_change k where k.agency_id = audit_log.agency_id and k.kind = 'setting' and k.user_id = audit_log.user_id and k.at between audit_log.at - interval '5 seconds' and audit_log.at + interval '5 seconds')) or (action in ('create','update','delete','restore') and object = any(${p(records)})))` : 'false'];
  const both = (sql: (n: string) => string, v: unknown) => { const n = p(v); versions.push(sql(n)); trail.push(sql(n)); };
  if (f.kind) { const n = p(f.kind); versions.push(`kind = ${n}`); trail.push(`case when action = 'setup' then '${SETTINGS}' else object end = ${n}`); }
  if (f.item) { const n = p(f.item); versions.push(`item = ${n}`); trail.push(`record_id = ${n}`); }
  if (f.user_id) both((n) => `user_id = ${n}`, f.user_id);
  if (f.from) both((n) => `agency_day(agency_id, at) >= ${n}::date`, f.from);
  if (f.to) both((n) => `agency_day(agency_id, at) <= ${n}::date`, f.to);
  if (f.q?.trim()) { const n = p(`%${f.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`); versions.push(`(label ilike ${n} or note ilike ${n})`); trail.push(`(coalesce(record_label, '') || ' ' || coalesce(summary, '')) ilike ${n}`); }
  const sql = `select id::text, kind, item, label, number, before, after, note, source, user_id, user_name, at, null::jsonb as changes, null::text as action, number = (select max(l.number) from setup_change l where l.agency_id = setup_change.agency_id and l.kind = setup_change.kind and l.item = setup_change.item) as latest from setup_change where ${versions.join(' and ')}
    union all
    select 'trail-' || id::text, case when action = 'setup' then '${SETTINGS}' else object end, coalesce(record_id, ''), coalesce(case when action = 'setup' then summary end, record_label, summary, ''), 0, null::jsonb, null::jsonb, reason, 'change', user_id, user_name, at, changes, action, false
    from audit_log where ${trail.join(' and ')}`;
  return { sql, params, kinds: [...new Set([...written, ...(mayWatch(ctx) ? [SETTINGS, ...records] : [])])] };
}

/** Turns rows into words, with the names of this agency's fields and values. */
async function reader(ctx: Ctx): Promise<(r: Row) => Promise<HistoryEntry>> {
  const [objects, lists] = await Promise.all([agencyObjects(ctx.agency.id), agencyPicklists(ctx.agency.id)]); const types = new Map(objects.map((o) => [o.key, o])); const labels = new Map(lists.map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
  const trailLines = (r: Row): ChangeLine[] => {
    if (r.action === 'create') return []; const type = r.action === 'setup' ? undefined : types.get(r.kind); const fields = new Map((type?.fields ?? []).map((f) => [f.key, f])); const seen = (r.action === 'setup' ? r.changes : r.changes) ?? {};
    const word = (key: string, v: unknown) => { const list = labels.get(fields.get(key)?.picklist ?? ''); return !list ? v : Array.isArray(v) ? v.map((x) => list.get(String(x)) ?? x) : typeof v === 'string' ? list.get(v) ?? v : v; };
    const half = (side: 'from' | 'to') => withoutSecrets(Object.fromEntries(Object.entries(seen).map(([k, c]) => [k, word(k, c?.[side])]))) as Record<string, unknown>;
    return plainLines(half('from'), half('to'), type ? (k) => fields.get(k)?.label ?? 'Details' : undefined);
  };
  return async (r0) => {
    // Records of setup (programs, plans, contracts) hide values too: what changed in them follows the same rule.
    const r = r0.changes && r0.action !== 'setup' ? (await readableChanges(ctx, [r0], (x) => ({ object: x.kind, id: x.item })))[0]! : r0;
    const versioned = !r.action; const comes = COMES_AND_GOES.has(r.kind); const lines = versioned ? await changeWords(ctx, r.kind, r.item, r.before, r.after) : trailLines(r);
    const what = r.source === 'restore' || r.action === 'restore' ? 'restored' : r.action === 'delete' || (versioned && comes && !r.after) ? 'deleted' : r.action === 'create' || (versioned && comes && !r.before) ? 'added' : 'changed';
    const may = versioned && Boolean(setupItem(r.kind)?.apply) && !(r.kind === SETTINGS && settingIsOwn(r.item)) && ctx.can(permissionOfKind(r.kind)); const possible = (s: SetupState) => may && (s !== null || !['role', 'team'].includes(r.kind)) && !(r.kind === 'picklist' && s === null && r.item.startsWith('custom.'));
    return {
      id: r.id, kind: r.kind, kind_label: kindLabel(r.kind), item: r.item, label: r.label, number: r.number, what, lines, note: r.note, source: r.source, user_name: r.user_name, at: r.at,
      words: what === 'added' ? 'Added' : what === 'deleted' ? 'Deleted' : what === 'restored' && versioned && comes && !r.before ? 'Restored' : lines.length ? `${lineWords(lines[0]!)}${lines.length > 1 ? `; ${lines.length - 1} more` : ''}` : '',
      can_restore: { before: possible(r.before), after: !r.latest && possible(r.after) }, to: !versioned && r.action !== 'setup' && r.action !== 'delete' && r.item ? `/o/${r.kind}/${r.item}` : null,
    };
  };
}

export async function setupHistory(ctx: Ctx, f: HistoryFilter, page = 1, size = 50) {
  const w = await source(ctx, f); const read = await reader(ctx);
  const [rows, [total], people] = await Promise.all([
    query<Row>(`select * from (${w.sql}) h order by at desc, number desc limit ${size} offset ${(page - 1) * size}`, w.params),
    query<{ n: number }>(`select count(*)::int as n from (${w.sql}) h`, w.params),
    query<{ id: string; name: string }>(`select m.user_id as id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and exists (select 1 from audit_log a where a.agency_id = $1 and a.user_id = m.user_id and a.action = 'setup') order by u.name`, [ctx.agency.id]),
  ]);
  return { entries: await Promise.all(rows.map(read)), total: total!.n, kinds: w.kinds.map((k) => ({ value: k, label: kindLabel(k) })).sort((a, b) => a.label.localeCompare(b.label)), people };
}

const filters = {
  kind: z.string().max(60).nullish().describe('Only one kind of setup, such as field, picklist or role.'), item: z.string().max(200).nullish().describe('Only one item, by its key.'), user_id: z.string().max(80).nullish().describe('Only changes by this person.'),
  from: z.iso.date().nullish().describe('First day.'), to: z.iso.date().nullish().describe('Last day.'), q: z.string().max(100).nullish().describe('Words in the name or the note.'),
};
defineAction({
  name: 'list_setup_changes', title: 'View setup history', effect: 'read', permission: [], description: 'What was changed in the agency’s setup: which item, what was there before and after, who and when. Shows the kinds of setup the person may change, and with access to the audit log also the settings of the modules and records such as programs and payers.',
  input: z.object({ ...filters, page: z.number().int().min(1).default(1).describe('Page of 50 changes.') }),
  run: (ctx, i) => setupHistory(ctx, i, i.page),
});
defineAction({
  name: 'compare_setup_versions', title: 'Compare two versions of a setup item', effect: 'read', permission: [], description: 'What differs between two numbered versions of one setup item.',
  input: z.object({ kind: z.string().max(60).describe('Kind of setup, from list_setup_changes.'), item: z.string().max(200).describe('The item, from list_setup_changes.'), older: z.number().int().min(0).describe('Number of the older version. 0 is the state before the first change.'), newer: z.number().int().min(1).describe('Number of the newer version.') }),
  run: async (ctx, i) => {
    if (!ctx.can(permissionOfKind(i.kind))) throw notFound('Version'); const rows = await query<{ number: number; before: SetupState; after: SetupState }>(`select number, before, after from setup_change where agency_id = $1 and kind = $2 and item = $3 and number = any($4)`, [ctx.agency.id, i.kind, i.item, [Math.max(i.older, 1), i.newer]]);
    // A version of the agency profile holds only the parts that changed: the whole state at a number is worked out from all of them.
    if (i.kind === 'agency') {
      const all = await query<{ number: number; before: SetupState; after: SetupState }>(`select number, before, after from setup_change where agency_id = $1 and kind = $2 and item = $3 order by number`, [ctx.agency.id, i.kind, i.item]); if (!all.some((r) => r.number === i.newer) || (i.older > 0 && !all.some((r) => r.number === i.older))) throw notFound('Version');
      type Bag = Record<string, unknown>; const join = (a: Bag, b: SetupState): Bag => ({ ...a, ...(b ?? {}), settings: { ...((a.settings ?? {}) as Bag), ...((b?.settings ?? {}) as Bag) } }); const first = all.reduceRight<Bag>((state, r) => join(state, r.before), {}); const whole = (n: number) => all.filter((r) => r.number <= n).reduce<Bag>((state, r) => join(state, r.after), first);
      return { lines: await changeWords(ctx, i.kind, i.item, whole(i.older), whole(i.newer)) };
    }
    const at = (n: number) => { const r = rows.find((x) => x.number === Math.max(n, 1)); if (!r) throw notFound('Version'); return n === 0 ? r.before : r.after; }; return { lines: await changeWords(ctx, i.kind, i.item, at(i.older), at(i.newer)) };
  },
});
defineAction({
  name: 'export_setup_history', title: 'Export setup history', effect: 'read', permission: ['data.export'], description: 'The setup history as a spreadsheet file (CSV), with the same filters as the list. Up to 5,000 changes, newest first.',
  input: z.object(filters),
  run: async (ctx, i) => {
    const { entries, total } = await setupHistory(ctx, i, 1, 5000); const day = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    const line = (l: ChangeLine) => (l.inside?.length ? `${l.label}: ${l.inside.join('; ')}` : `${l.label}: ${l.from ?? 'empty'} to ${l.to ?? 'empty'}`);
    const csv = toCsv([['When', 'Kind', 'Item', 'Version', 'Change', 'What changed', 'Note', 'By'], ...entries.map((e) => [day.format(new Date(e.at)), e.kind_label, e.label, e.number || '', { added: 'Added', changed: 'Changed', deleted: 'Deleted', restored: 'Restored' }[e.what], e.lines.map(line).join('\n'), e.note ?? '', e.user_name ?? ''])]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', summary: `Exported ${count(entries.length, 'line')} of the setup history${i.from || i.to ? `, ${i.from ? usDay(i.from) : 'start'} to ${i.to ? usDay(i.to) : 'today'}` : ''}`, ip: ctx.ip });
    return { name: 'setup-history.csv', csv: `\uFEFF${csv}`, lines: entries.length, total };
  },
});
defineAction({
  name: 'restore_setup_change', title: 'Restore earlier setup', effect: 'final', permission: [], description: 'Puts one setup item back as it was before a change, or as it was after it. Later changes to the same item are replaced. Needs the permission that changing the item needs.',
  input: z.object({ change_id: z.uuid().describe('The change, from list_setup_changes.'), state: z.enum(['before', 'after']).describe('before: take this change back. after: return to the version it made.') }),
  run: (ctx, i) => restoreSetup(ctx, i.change_id, i.state),
});
