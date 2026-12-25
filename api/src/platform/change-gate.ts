// What somebody may read of a change. The audit trail keeps old and new values as they were, for everybody; a record hides values from some people.
// Every place that shows, sends or exports what changed takes its entries through `readableChanges`, so that a value hidden on the record is hidden in its history too.
// `changeLines` (readable.ts) and `recordHistory` (engine.ts) do it by themselves; code that reads the stored changes on its own calls it.
// Precedent: Salesforce field history, which follows field-level security, and Epic's chart audit, which follows the record's own access.
import { query } from '../db/client.js';
import type { Ctx } from '../lib/context.js';
import { assistantScope } from '../modules/assistant/scope.js';
import { withoutAddresses } from './confidential-address.js';
import { tableOf } from './ddl.js';
import { agencyObjects, readsStaffPrivate, seesField } from './engine.js';
import { hiddenFields } from './fields.js';
import { programIdSql, seesCodes } from './program-name.js';
import type { FieldDef } from './types.js';

/** Stands in place of a value this person may not read. `changeLines` says "Restricted". */
export const CLOSED = 'Restricted';
/** Stands in place of a value whose words belong to a case or program this person may not know of. `changeLines` says only "Changed". */
export const CHANGED = 'Changed';
type Changes = Record<string, unknown>;
export interface GateEntry { object: string | null; id: string | null; changes: Changes | null }
/** What only the module of a record type can say: the keys of an entry whose values are closed to this person. In the order of the entries. */
type Rule = (ctx: Ctx, entries: Array<GateEntry & { changes: Changes }>) => Promise<Array<string[]>>;
const rules = new Map<string, Rule[]>();
/** Belongs beside every `registerPresenter` that hides a value. */
export const registerChangeRule = (object: string, rule: Rule): void => { rules.set(object, [...(rules.get(object) ?? []), rule]); };
/** The name that an entry of the audit trail kept is the name of that day. Where a record now hides its name from this person, the entry is shown with what stands in its place: the entry itself is never changed. */
type Titles = (ctx: Ctx, ids: string[]) => Promise<Map<string, string>>;
const titles = new Map<string, { of: Titles; sql: (ctx: Ctx, id: string) => string | null }>();
/** Belongs beside every `registerPresenter` that hides the name of a record. `sql` says for which IDs, for a list that filters and searches by the kept name. */
export const registerTitles = (object: string, of: Titles, sql: (ctx: Ctx, id: string) => string | null): void => { titles.set(object, { of, sql }); };
/** Entries with the kept name of a record, its summary and the reason typed, as this person may read them. */
export async function readableTitles<T extends object>(ctx: Ctx, lines: T[]): Promise<T[]> {
  const at = (line: T) => line as { object?: unknown; record_id?: unknown; record_label?: unknown; summary?: unknown; reason?: unknown };
  const stands = new Map<string, Map<string, string>>();
  for (const [object, rule] of titles) { const ids = [...new Set(lines.filter((l) => at(l).object === object && at(l).record_id).map((l) => String(at(l).record_id)))]; if (ids.length) stands.set(object, await rule.of(ctx, ids)); }
  return lines.map((line) => {
    const e = at(line); const name = stands.get(String(e.object))?.get(String(e.record_id)); if (name === undefined) return line;
    return { ...line, ...('record_label' in e ? { record_label: name } : {}), ...('summary' in e ? { summary: null } : {}), ...('reason' in e ? { reason: null } : {}) };
  });
}
/** In SQL, for a filter, a search or a report on the audit trail: whether the words kept with this entry are hidden from this person. Null where nothing is. */
export function titlesHiddenSql(ctx: Ctx, object: string, id: string): string | null {
  const parts = [...titles].flatMap(([key, rule]) => { const sql = rule.sql(ctx, id); return sql ? [`(${object} = '${key}' and ${sql})`] : []; }); return parts.length ? `(${parts.join(' or ')})` : null;
}
/** Everything that any rule of this kind of record hides, per entry. */
const hiddenBy = async (object: string, ...[ctx, list]: Parameters<Rule>): Promise<Array<string[]> | undefined> => {
  const all = await Promise.all((rules.get(object) ?? []).map((rule) => rule(ctx, list))); return all.length ? list.map((_, i) => all.flatMap((r) => r[i] ?? [])) : undefined;
};

const isPair = (c: unknown): c is { from: unknown; to: unknown } => Boolean(c) && typeof c === 'object' && !Array.isArray(c) && ('from' in (c as object) || 'to' in (c as object));
const nothing = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
/** Whether something stood there is no secret, what it was is. */
const closed = (c: unknown, word: string): unknown => { const one = (v: unknown) => (nothing(v) ? null : v === '(hidden)' ? v : word); return isPair(c) ? { ...c, from: one(c.from), to: one(c.to) } : one(c); };

export async function readableChanges<T extends { changes: unknown }>(ctx: Ctx, lines: T[], of: (line: T) => { object: string | null; id?: string | null }): Promise<T[]> {
  const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
  const started = (await withoutAddresses(ctx.agency.id, types, lines.map((line, at) => ({ at, line, changes: (line.changes ?? null) as Changes | null })), (l) => { const o = of(l.line); return { object: o.object, id: o.id ?? null }; }))
    .map((l) => ({ ...l, object: of(l.line).object, id: of(l.line).id ?? null }));
  const mine = started.filter((l): l is typeof l & { object: string; changes: Changes } => Boolean(l.object && l.changes && types.has(l.object) && Object.keys(l.changes).length));
  const words = new Map<number, Map<string, string | null>>(); const mark = (at: number, key: string, word: string | null) => { const m = words.get(at) ?? new Map<string, string | null>(); words.set(at, m); if (m.get(key) !== null || !m.has(key)) m.set(key, word); };
  const own = readsStaffPrivate(ctx); const codes = seesCodes(ctx); const answers = ctx.can('phi.sensitive') && !assistantScope();
  for (const object of new Set(mine.map((l) => l.object))) {
    const type = types.get(object)!; const list = mine.filter((l) => l.object === object); const gone = hiddenFields(ctx, type);
    const field = (key: string): FieldDef | undefined => type.fieldMap.get(key); const some = (test: (f: FieldDef) => unknown) => list.filter((l) => Object.keys(l.changes).some((k) => { const f = field(k); return f && test(f); }));
    // A code or reason that says which program it is, for whoever neither bills nor opened the case. Without the record at hand it stays closed.
    const coded = codes ? [] : some((f) => f.withProgram); const told = new Set<string>();
    if (coded.length) for (const r of await query<{ id: string }>(`select t.id from ${tableOf(type)} t where t.agency_id = $1 and t.id::text = any($2::text[]) and (t.program_id is null or ${programIdSql('t.program_id', 't.member_id')} is not null)`, [ctx.agency.id, coded.flatMap((l) => (l.id ? [l.id] : []))])) told.add(r.id);
    // The words of a task about its case, when the case is restricted and was not opened.
    const about = some((f) => f.withCase); const quiet = new Set<string>();
    if (about.length) for (const r of await query<{ id: string }>(`select t.id from ${tableOf(type)} t where t.agency_id = $1 and t.id::text = any($2::text[]) and ((t.episode_id is not null and not exists (select 1 from o_episode e where e.id = t.episode_id)) or (t.referral_id is not null and not exists (select 1 from o_referral r where r.id = t.referral_id)))`, [ctx.agency.id, about.flatMap((l) => (l.id ? [l.id] : []))])) quiet.add(r.id);
    const more = await hiddenBy(object, ctx, list);
    list.forEach((l, i) => {
      for (const key of Object.keys(l.changes)) {
        const f = field(key);
        if (gone.includes(key) || (f?.privateOf && !own) || (f?.seenWith && !f.sensitive && !seesField(ctx, f, true))) mark(l.at, key, null);
        else if (f?.sensitive && !seesField(ctx, f)) mark(l.at, key, CLOSED);
        // Answers and other content that only the record's own screen can hide part by part.
        else if (f?.ownScreen && !answers) mark(l.at, key, CHANGED);
        else if ((f?.withProgram && !codes && !told.has(String(l.id))) || (f?.withCase && (!l.id || quiet.has(l.id)))) mark(l.at, key, CHANGED);
        else if (more?.[i]?.includes(key)) mark(l.at, key, CLOSED);
      }
    });
  }
  return started.map(({ at, line, changes }) => {
    const m = words.get(at); if (!m) return changes === line.changes ? line : { ...line, changes };
    return { ...line, changes: Object.fromEntries(Object.entries(changes!).flatMap(([k, c]) => { if (!m.has(k)) return [[k, c]]; const word = m.get(k)!; return word === null ? [] : [[k, closed(c, word)]]; })) };
  });
}
