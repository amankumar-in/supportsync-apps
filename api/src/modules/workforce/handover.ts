// What a person still has open, and handing it to somebody else before they lose their seat or leave. Each record changes the ordinary way, so its
// history, its care team and its alerts follow. What only the author can finish (an unsigned note) is named and stays.
// Precedent: Salesforce mass transfer of records before a user is deactivated.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { updateRecord } from '../../platform/engine.js';

interface Kind { key: string; label: string; path: string; object?: string; field?: string; sql: string }
/** `object` and `field`: this kind can be handed over by changing that field. */
const KINDS: Kind[] = [
  { key: 'cases', label: 'Open cases as care manager', path: '/o/episode', object: 'episode', field: 'care_manager_id', sql: `select id from o_episode where agency_id = $1 and care_manager_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'backup', label: 'Open cases as backup', path: '/o/episode', object: 'episode', field: 'backup_care_manager_id', sql: `select id from o_episode where agency_id = $1 and backup_care_manager_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'supervised', label: 'Open cases as supervisor', path: '/o/episode', object: 'episode', field: 'supervisor_id', sql: `select id from o_episode where agency_id = $1 and supervisor_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'tasks', label: 'Open tasks', path: '/tasks', object: 'task', field: 'assignee_id', sql: `select id from o_task where agency_id = $1 and assignee_id = $2 and deleted_at is null and status not in ('done', 'cancelled')` },
  { key: 'conversations', label: 'Open conversations', path: '/inbox', object: 'conversation', field: 'assignee_id', sql: `select id from o_conversation where agency_id = $1 and assignee_id = $2 and deleted_at is null and status <> 'closed'` },
  { key: 'referrals', label: 'Referrals being worked', path: '/referrals', object: 'referral', field: 'owner_id', sql: `select id from o_referral where agency_id = $1 and owner_id = $2 and deleted_at is null and status in ('new', 'in_review', 'waiting')` },
  { key: 'visits', label: 'Appointments to come', path: '/calendar', sql: `select id from o_calendar_event where agency_id = $1 and staff_id = $2 and deleted_at is null and kind = 'appointment' and status in ('requested', 'scheduled', 'confirmed') and (start_at > $3 or rrule is not null)` },
  { key: 'notes', label: 'Unsigned notes', path: '/notes', sql: `select id from o_note where agency_id = $1 and author_id = $2 and deleted_at is null and status = 'draft'` },
  { key: 'cosign', label: 'Notes waiting for their co-signature', path: '/supervision', sql: `select r.id from o_review_item r where r.agency_id = $1 and r.reviewer_id = $2 and r.deleted_at is null and r.status = 'pending'` },
  { key: 'supervision', label: 'Staff they supervise', path: '/workforce/supervision', sql: `select id from o_supervision_assignment where agency_id = $1 and supervisor_id = $2 and deleted_at is null and (end_date is null or end_date >= $3::date)` },
];
export interface OpenWork { user_id: string; name: string; items: Array<{ key: string; label: string; path: string; n: number; can_move: boolean }> }
const idsOf = async (agencyId: string, userId: string, k: Kind, today: string) => (await query<{ id: string }>(k.sql, [agencyId, userId, ...(k.sql.includes('$3') ? [k.sql.includes('$3::date') ? today : now()] : [])])).map((r) => r.id);
export async function openWorkOf(ctx: Pick<Ctx, 'agency'>, userIds: string[]): Promise<OpenWork[]> {
  const people = await query<{ user_id: string; name: string }>(`select m.user_id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = any($2) order by u.name`, [ctx.agency.id, userIds]); const today = agencyToday(ctx as Ctx); const out: OpenWork[] = [];
  for (const p of people) { const items = []; for (const k of KINDS) { const n = (await idsOf(ctx.agency.id, p.user_id, k, today)).length; if (n) items.push({ key: k.key, label: k.label, path: k.path, n, can_move: Boolean(k.object) }); } out.push({ ...p, items }); } return out;
}
const may = ['setup.users']; const person = (words: string) => z.string().min(1, `${words} is required.`).max(80);
defineAction({ name: 'list_open_work_of_staff', title: 'List a person’s open work', effect: 'read', permission: may, description: 'What each person still has open: cases, tasks, conversations, referrals, appointments, unsigned notes, co-signatures and staff they supervise. Counts only.', input: z.object({ user_ids: z.array(person('Staff member')).min(1).max(200).describe('The people.') }), run: async (ctx, i) => ({ people: await openWorkOf(ctx, i.user_ids) }) });
defineAction({
  name: 'hand_over_staff_work', title: 'Hand over a person’s work', effect: 'change', permission: may, description: 'Gives a person’s open cases, tasks, conversations and referrals to somebody else. Unsigned notes, appointments, co-signatures and supervision stay and are listed.',
  input: z.object({ from_user_id: person('Staff member').describe('Whose work it is.'), to_user_id: person('New owner').describe('Who takes it.'), kinds: z.array(z.enum(KINDS.filter((k) => k.object).map((k) => k.key) as [string, ...string[]])).optional().describe('Which kinds; empty for all that can be handed over.') }),
  run: async (ctx, i) => {
    if (i.from_user_id === i.to_user_id) throw badRequest('Choose somebody else.'); const [to] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.to_user_id]); if (!to) throw badRequest('Choose somebody who works here now.');
    const today = agencyToday(ctx); let moved = 0; const left: Array<{ label: string; reason: string; n: number }> = []; for (const k of KINDS.filter((x) => x.object && (!i.kinds?.length || i.kinds.includes(x.key)))) for (const id of await idsOf(ctx.agency.id, i.from_user_id, k, today)) try { await updateRecord(ctx, k.object!, id, { [k.field!]: i.to_user_id }, { reason: `Handed over to ${to.name}` }); moved++; } catch (e) { const reason = e instanceof HttpError ? e.message : 'It could not be changed.'; const same = left.find((l) => l.label === k.label && l.reason === reason); if (same) same.n++; else left.push({ label: k.label, reason, n: 1 }); }
    return { moved, not_moved: left, still_open: (await openWorkOf(ctx, [i.from_user_id]))[0]?.items ?? [] };
  },
});
