// The address of somebody who must not be found. A record never carries it: not on a page, in a list, a filter, a sort order, a report, an export, the assistant or
// the history. Whoever holds the permission reads it for one member at a time, after a reason, and each look is in the audit trail (modules/members/address-reveal.ts).
// Precedent: Epic's confidential address with Break-the-Glass, and the substitute address of California's Safe at Home program.
import { query } from '../db/client.js';
import type { FieldDef } from './types.js';

export const REVEAL = 'address.reveal';
/** Where a family member or helper lives is the member's own address when they live together. */
export const HOUSEHOLD = 'household';
const HOUSEHOLD_SQL = (alias: string) => `(${alias}.lives_with is true and exists (select 1 from o_member ca where ca.id = ${alias}.member_id and ca.confidential_address is true))`;
export const apartSql = (field: FieldDef, alias: string): string => (field.apart === HOUSEHOLD ? HOUSEHOLD_SQL(alias) : `(${alias}."${field.apart}" is true)`);

/** The rows whose address nobody reads here. */
export async function apartRows(agencyId: string, object: { fields: FieldDef[] }, rows: Array<Record<string, unknown>>): Promise<Set<Record<string, unknown>>> {
  const by = object.fields.find((f) => f.apart)?.apart; if (!by || !rows.length) return new Set();
  if (by !== HOUSEHOLD) return new Set(rows.filter((r) => r[by] === true));
  const together = rows.filter((r) => r.lives_with === true && r.member_id); if (!together.length) return new Set();
  const closed = new Set((await query<{ id: string }>(`select id from o_member where agency_id = $1 and id = any($2::uuid[]) and confidential_address is true`, [agencyId, [...new Set(together.map((r) => String(r.member_id)))]])).map((r) => r.id));
  return new Set(together.filter((r) => closed.has(String(r.member_id))));
}

/** Entries of the audit trail keep an address that was changed. They are shown without it while the address is confidential today, and for good once the record is gone and nobody can tell. */
export async function withoutAddresses<T extends { changes: Record<string, unknown> | null }>(agencyId: string, objects: ReadonlyMap<string, { fields: FieldDef[] }>, lines: T[], of: (line: T) => { object: string | null; id: string | null }): Promise<T[]> {
  const touched = lines.flatMap((line) => { const { object, id } = of(line); const type = object ? objects.get(object) : undefined; const keys = type && line.changes ? type.fields.filter((f) => f.apart && f.key in line.changes!).map((f) => f.key) : []; return keys.length && id ? [{ line, object: object!, id, type: type!, keys }] : []; });
  if (!touched.length) return lines; const closed = new Map<T, string[]>();
  for (const object of new Set(touched.map((t) => t.object))) {
    const mine = touched.filter((t) => t.object === object); const field = mine[0]!.type.fields.find((f) => f.apart)!;
    const open = new Set((await query<{ id: string }>(`select t.id from o_${object} t where t.agency_id = $1 and t.id::text = any($2::text[]) and not ${apartSql(field, 't')}`, [agencyId, [...new Set(mine.map((m) => m.id))]])).map((r) => r.id));
    for (const m of mine) if (!open.has(m.id)) closed.set(m.line, m.keys);
  }
  return lines.map((line) => { const keys = closed.get(line); return keys ? { ...line, changes: Object.fromEntries(Object.entries(line.changes!).map(([k, v]) => [k, keys.includes(k) ? { from: null, to: 'Confidential' } : v])) } : line; });
}
