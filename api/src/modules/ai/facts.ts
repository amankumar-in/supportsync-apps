// What a prepared draft rests on, for the list under it (TELE-213): each source with its place and how it is known. Verified: signed or checked by staff, or sent by a payer
// or hospital. Member-reported: the member's own words or answer. Everything else staff entered is said as such, so that nobody takes it for checked.
import type { Ctx } from '../../lib/context.js';
import { count, usDay } from '../../lib/words.js';
import { picklistOptions, resolveObject } from '../../platform/engine.js';

export type Known = 'verified' | 'member_reported' | 'staff_entered';
export interface Fact { label: string; path: string | null; known: Known }
type Row = Record<string, any>;
const day = (v: unknown) => usDay(String(v instanceof Date ? v.toISOString() : v).slice(0, 10));

/** Signed notes, and apart from them what the member said in one. */
export const noteFacts = (notes: Row[]): Fact[] => notes.flatMap((n) => [
  { label: `Note of ${day(n.service_date)}, signed`, path: n.id ? `/notes/${n.id}` : null, known: 'verified' as const },
  ...(String(n.member_response ?? '').trim() ? [{ label: `What the member said, note of ${day(n.service_date)}`, path: n.id ? `/notes/${n.id}` : null, known: 'member_reported' as const }] : []),
]);
export const goalFacts = (goals: unknown[], planId?: string | null): Fact[] => (goals.length ? [{ label: `Care plan, ${count(goals.length, 'goal')}`, path: planId ? `/care-plans/${planId}` : null, known: 'verified' }] : []);
export const taskFacts = (tasks: unknown[]): Fact[] => (tasks.length ? [{ label: count(tasks.length, 'open task'), path: null, known: 'staff_entered' }] : []);
/** A medicine is verified only with the day somebody checked it. Otherwise it is as good as who named it. */
export const medicineFacts = (list: Row[]): Fact[] => {
  const checked = list.filter((m) => m.last_verified_on); const said = list.filter((m) => !m.last_verified_on && ['member', 'family'].includes(String(m.source))); const rest = list.length - checked.length - said.length; const out: Fact[] = [];
  if (checked.length) out.push({ label: count(checked.length, 'verified medicine'), path: null, known: 'verified' }); if (said.length) out.push({ label: count(said.length, 'medicine'), path: null, known: 'member_reported' }); if (rest) out.push({ label: count(rest, 'medicine'), path: null, known: 'staff_entered' }); return out;
};
/** The stay: what a hospital or plan reported is verified, what the member or a care partner told us is theirs. */
export const stayFact = (t: Row): Fact => ({ label: 'Hospital stay on file', path: `/clinical/hospital-follow-ups/${t.id}`, known: ['plan', 'facility'].includes(String(t.source)) ? 'verified' : ['member', 'care_partner'].includes(String(t.source)) ? 'member_reported' : 'staff_entered' });
/** The charge, its note and its authorization behind a claim. */
export const recordFacts = (line: Row | null, note: Row | null, auth: Row | null): Fact[] => [
  ...(line ? [{ label: `Charge of ${day(line.service_date)}`, path: null, known: 'staff_entered' as const }] : []),
  ...(note ? [{ label: `Note of ${day(note.service_date)}, ${note.signed_at ? 'signed' : 'not signed'}`, path: `/notes/${note.id}`, known: note.signed_at ? 'verified' as const : 'staff_entered' as const }] : []),
  ...(auth ? [{ label: `Authorization ${auth.plan_reference ?? ''}`.trim(), path: null, known: ['approved', 'partially_approved'].includes(String(auth.status)) ? 'verified' as const : 'staff_entered' as const }] : []),
];

/** The names of what a record holds, as they stand on the screen: its people and records, and the label of each value chosen from a list. A stored value like no_show is for no reader. */
export async function named<T extends Row>(ctx: Ctx, key: string, rows: T[]): Promise<T[]> {
  const object = await resolveObject(ctx.agency.id, key); const lists = object.fields.filter((f) => f.type === 'picklist' && f.picklist && rows.some((r) => typeof r[f.key] === 'string')); if (!lists.length) return rows;
  const options = new Map(await Promise.all(lists.map(async (f) => [f.key, new Map((await picklistOptions(ctx.agency.id, f.picklist!)).map((o) => [o.value, o.label]))] as const)));
  for (const r of rows) { const labels = { ...(r._labels as Row | undefined) }; for (const f of lists) { const l = options.get(f.key)!.get(String(r[f.key] ?? '')); if (l) labels[f.key] = l; } (r as Row)._labels = labels; } return rows;
}
