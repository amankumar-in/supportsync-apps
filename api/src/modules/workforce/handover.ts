// What a person still has open, and handing it to somebody else before they lose their seat or leave. Each record changes the ordinary way, so its
// history, its care team and its alerts follow. What only the author can finish (an unsigned note) is named and stays.
// Precedent: Salesforce mass transfer of records before a user is deactivated.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { updateRecord } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getObject } from '../../platform/registry.js';

interface Kind { key: string; label: string; path: string; object?: string; field?: string; sql: string; /** Changed by its own rules, not by one field. */ by?: 'calendar' | 'review'; /** What to do with it when it cannot be handed over. */ advice?: string }
/** `object` and `field`: this kind can be handed over by changing that field. */
const KINDS: Kind[] = [
  { key: 'cases', label: 'Open cases as care manager', path: '/o/episode', object: 'episode', field: 'care_manager_id', sql: `select id from o_episode where agency_id = $1 and care_manager_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'backup', label: 'Open cases as backup', path: '/o/episode', object: 'episode', field: 'backup_care_manager_id', sql: `select id from o_episode where agency_id = $1 and backup_care_manager_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'supervised', label: 'Open cases as supervisor', path: '/o/episode', object: 'episode', field: 'supervisor_id', sql: `select id from o_episode where agency_id = $1 and supervisor_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed'` },
  { key: 'tasks', label: 'Open tasks', path: '/tasks', object: 'task', field: 'assignee_id', sql: `select id from o_task where agency_id = $1 and assignee_id = $2 and deleted_at is null and status not in ('done', 'cancelled')` },
  { key: 'conversations', label: 'Open conversations', path: '/inbox', object: 'conversation', field: 'assignee_id', sql: `select id from o_conversation where agency_id = $1 and assignee_id = $2 and deleted_at is null and status <> 'closed'` },
  { key: 'referrals', label: 'Referrals being worked', path: '/referrals', object: 'referral', field: 'owner_id', sql: `select id from o_referral where agency_id = $1 and owner_id = $2 and deleted_at is null and status in ('new', 'in_review', 'waiting')` },
  { key: 'visits', label: 'Appointments to come', path: '/calendar', by: 'calendar', advice: 'Reassign or cancel them so no member waits for an appointment that won’t happen.', sql: `select id from o_calendar_event where agency_id = $1 and staff_id = $2 and deleted_at is null and kind = 'appointment' and status in ('requested', 'scheduled', 'confirmed') and (start_at > $3 or rrule is not null)` },
  { key: 'notes', label: 'Unsigned notes', path: '/notes', advice: 'Only the author can sign them. Ask them to sign first. After that, a supervisor can only close them as never signed.', sql: `select id from o_note where agency_id = $1 and author_id = $2 and deleted_at is null and status = 'draft'` },
  { key: 'cosign', label: 'Reviews and co-signatures waiting for them', path: '/supervision', by: 'review', sql: `select r.id from o_review_item r where r.agency_id = $1 and r.reviewer_id = $2 and r.deleted_at is null and r.status = 'pending'` },
  { key: 'supervision', label: 'Staff they supervise', path: '/supervision?tab=supervisees', advice: 'Name a new supervisor for each person.', sql: `select id from o_supervision_assignment where agency_id = $1 and supervisor_id = $2 and deleted_at is null and (end_date is null or end_date >= $3::date)` },
  { key: 'inboxes', label: 'Team inboxes and task queues', path: '/inbox', advice: 'They leave these by themselves when their access ends.', sql: `select id from o_message_queue where agency_id = $1 and deleted_at is null and member_ids ? $2 union all select id from o_task_queue where agency_id = $1 and deleted_at is null and member_ids ? $2` },
];
/** Being in a shared list is no work that somebody must take over. */
export const toHandOver = (w: OpenWork | undefined) => w?.items.filter((x) => x.key !== 'inboxes') ?? [];
export interface OpenWork { user_id: string; name: string; items: Array<{ key: string; label: string; path: string; n: number; can_move: boolean; advice: string | null }> }
// Restricted work is counted and handed over like the rest: nobody may be left waiting because it is hidden from whoever hands over. It is never named.
const idsOf = async (agencyId: string, userId: string, k: Kind, today: string) => (await openTags('follow-up', () => query<{ id: string }>(k.sql, [agencyId, userId, ...(k.sql.includes('$3') ? [k.sql.includes('$3::date') ? today : now()] : [])]))).map((r) => r.id);
/** Hands over one record. A restricted one goes only to somebody approved for it, and stays closed to the person who hands it over. */
/** Nobody is their own backup: when the backup takes the work over, the place of the backup is free again, and who leads a case does not become its backup too. */
const SECOND: Record<string, string> = { owner_id: 'backup_owner_id', care_manager_id: 'backup_care_manager_id', backup_care_manager_id: 'care_manager_id' };
async function move(ctx: Ctx, k: Kind, id: string, to: { id: string; name: string }, today: string): Promise<void> {
  const patch: Record<string, unknown> = { [k.field!]: to.id }; const reason = `Handed over to ${to.name}`; const [def, { approvedStaff }] = [getObject(k.object!)!, await import('../../platform/sensitive.js')];
  const second = SECOND[k.field!]; const has = (key: string) => def.fields.some((f) => f.key === key);
  const [r] = has('sensitive_tags') || second ? await openTags('follow-up', () => query<{ tags: string[] | null; second: string | null }>(`select ${has('sensitive_tags') ? 'sensitive_tags' : 'null::text[]'} as tags, ${second ?? 'null'} as second from ${tableOf(def)} where agency_id = $1 and id = $2`, [ctx.agency.id, id])) : [];
  if (second && r?.second === to.id) patch[k.field!.startsWith('backup_') ? k.field! : second] = null;
  if (!r?.tags) { await updateRecord(ctx, k.object!, id, patch, { reason }); return; }
  if (!ctx.can(`${k.object!}.edit`)) throw forbidden('Your role does not allow you to change these.');
  if (!(await approvedStaff(ctx.agency.id, r.tags, today)).has(to.id)) throw forbidden('Restricted. This person isn’t approved to access them.');
  await openTags('follow-up', () => updateRecord(ctx, k.object!, id, patch, { system: true, reason }));
}
/** The kinds of open work that move by changing one field, with the ids of this person's. For screens about one record, so that open work means the same there. */
export async function openWorkIds(ctx: Pick<Ctx, 'agency'>, userId: string): Promise<Array<{ key: string; label: string; object: string; field: string; ids: string[] }>> {
  const today = agencyToday(ctx as Ctx); return Promise.all(KINDS.filter((k) => k.object && k.field).map(async (k) => ({ key: k.key, label: k.label, object: k.object!, field: k.field!, ids: await idsOf(ctx.agency.id, userId, k, today) })));
}
export async function openWorkOf(ctx: Pick<Ctx, 'agency'>, userIds: string[]): Promise<OpenWork[]> {
  const people = await query<{ user_id: string; name: string }>(`select m.user_id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = any($2) order by u.name`, [ctx.agency.id, userIds]); const today = agencyToday(ctx as Ctx); const out: OpenWork[] = [];
  for (const p of people) { const items = []; for (const k of KINDS) { const n = (await idsOf(ctx.agency.id, p.user_id, k, today)).length; if (n) items.push({ key: k.key, label: k.label, path: k.path, n, can_move: Boolean(k.object || k.by), advice: k.advice ?? null }); } out.push({ ...p, items }); } return out;
}
/** Who manages accounts hands over anybody's work. A supervisor hands over the work of the people they supervise, and nobody else's. */
export async function assertMayHandOver(ctx: Ctx, userIds: string[]): Promise<void> {
  if (ctx.can('setup.users')) return;
  const team = new Set((await query<{ user_id: string }>(`select user_id from staff_account where agency_id = $1 and supervisor_user_id = $2 union select supervisee_id from o_supervision_assignment where agency_id = $1 and supervisor_id = $2 and deleted_at is null and start_date <= $3::date and (end_date is null or end_date >= $3::date)`, [ctx.agency.id, ctx.user.id, agencyToday(ctx)])).map((r) => r.user_id));
  if (!userIds.length || userIds.some((id) => !team.has(id))) throw forbidden('You can hand over the work of staff you supervise.');
}
/** Moves what can be moved. Whoever calls this has checked that it may happen. */
export async function handOver(ctx: Ctx, fromId: string, toId: string, kinds?: string[]): Promise<{ moved: number; not_moved: Array<{ label: string; reason: string; n: number }>; still_open: OpenWork['items'] }> {
  if (fromId === toId) throw badRequest('Choose someone else.'); const [to] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, toId]); if (!to) throw badRequest('Choose someone who works here now.');
  const today = agencyToday(ctx); let moved = 0; const left: Array<{ label: string; reason: string; n: number }> = []; for (const k of KINDS.filter((x) => x.object && (!kinds?.length || kinds.includes(x.key)))) for (const id of await idsOf(ctx.agency.id, fromId, k, today)) try { await move(ctx, k, id, { id: toId, name: to.name }, today); moved++; } catch (e) { const reason = e instanceof HttpError ? e.message : 'This item couldn’t be changed.'; const same = left.find((l) => l.label === k.label && l.reason === reason); if (same) same.n++; else left.push({ label: k.label, reason, n: 1 }); }
  const wants = (key: string) => !kinds?.length || kinds.includes(key); const stays = (label: string, reason: string, n: number) => { if (n) left.push({ label, reason, n }); };
  if (wants('cosign')) { const { reassignReview } = await import('../clinical/supervision.js'); const k = KINDS.find((x) => x.key === 'cosign')!; for (const id of await idsOf(ctx.agency.id, fromId, k, today)) try { await reassignReview(ctx, id, toId); moved++; } catch (e) { stays(k.label, e instanceof HttpError ? e.message : 'This item couldn’t be changed.', 1); } }
  if (wants('visits') && (await idsOf(ctx.agency.id, fromId, KINDS.find((x) => x.key === 'visits')!, today)).length) { const { bulkReassign } = await import('../scheduling/actions.js'); const start = now().getTime(); let conflicts = 0; let locked = 0; let failed = 0; for (let q = 0; q < 4; q++) try { const r = (await bulkReassign(ctx, { from_staff_id: fromId, to_staff_id: toId, from: new Date(start + q * 91 * 86_400_000).toISOString(), to: new Date(start + (q + 1) * 91 * 86_400_000).toISOString(), action: 'reassign' })) as { results: Array<{ outcome: string; warnings?: Array<{ message?: string; text?: string }>; message?: string }> }; const many = (o: string) => r.results.filter((x) => x.outcome === o).length; moved += many('reassigned'); conflicts += many('skipped_warnings'); locked += many('not_allowed'); failed += many('failed'); } catch (e) { stays('Appointments to come', e instanceof HttpError ? e.message : 'These items couldn’t be changed.', 1); break; } stays('Appointments to come', `They conflict with the calendar or working hours of ${to.name}. Move them in the calendar.`, conflicts); stays('Appointments to come', 'Your role may not change them.', locked); stays('Appointments to come', 'These items couldn’t be changed.', failed); }
  return { moved, not_moved: left, still_open: (await openWorkOf(ctx, [fromId]))[0]?.items ?? [] };
}
const may: string[] = []; const person = (words: string) => z.string().min(1, `${words} is required.`).max(80);
defineAction({ name: 'list_open_work_of_staff', title: 'List a person’s open work', effect: 'read', permission: may, description: 'What each person still has open: cases, tasks, conversations, referrals, appointments, unsigned notes, co-signatures and staff they supervise. Counts only.', input: z.object({ user_ids: z.array(person('Staff member')).min(1).max(200).describe('The people.') }), run: async (ctx, i) => { await assertMayHandOver(ctx, i.user_ids); return { people: await openWorkOf(ctx, i.user_ids) }; } });
defineAction({
  name: 'hand_over_staff_work', title: 'Hand over a person’s work', effect: 'change', permission: may, description: 'Gives a person’s open cases, tasks, conversations, referrals, reviews and the appointments of the next 12 months to somebody else. An appointment that conflicts with the new person’s calendar, unsigned notes and supervision stay and are listed.',
  input: z.object({ from_user_id: person('Staff member').describe('Whose work it is.'), to_user_id: person('New owner').describe('Who takes it.'), kinds: z.array(z.enum(KINDS.filter((k) => k.object || k.by).map((k) => k.key) as [string, ...string[]])).optional().describe('Which kinds; empty for all that can be handed over.') }),
  run: async (ctx, i) => { await assertMayHandOver(ctx, [i.from_user_id]); const out = await handOver(ctx, i.from_user_id, i.to_user_id, i.kinds); await (await import('./offboarding.js')).tickSteps(ctx, i.from_user_id); return out; },
});
/** Who takes care of what somebody leaves behind: their supervisor, the person who ended the access, or an administrator. */
export async function heirOf(agencyId: string, userId: string, by: string | null): Promise<string | null> {
  const [who] = await query<{ id: string }>(`select x.id from (select s.supervisor_user_id as id, 1 as n from staff_account s where s.agency_id = $1 and s.user_id = $2 union all select $3, 2 union all (select m.user_id, 3 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and coalesce(r.based_on, r.key) = 'agency_admin' and m.user_id <> $2 order by m.created_at limit 1)) x join membership a on a.agency_id = $1 and a.user_id = x.id and a.status = 'active' order by x.n limit 1`, [agencyId, userId, by]); return who?.id ?? null;
}
/** What is still open when somebody loses access goes to their supervisor, or to the person who ended the access, as one task. Nothing is left on nobody's list. */
export async function afterLeaving(agencyId: string, userId: string, by: string | null): Promise<void> {
  await (await import('../offline/devices.js')).removeDevices(agencyId, userId, { id: by, name: 'SupportSync' }, 'Their access ended.');
  const { systemCtx } = await import('../workflow/store.js'); const ctx = await systemCtx(agencyId); const [w] = await openWorkOf(ctx, [userId]); const items = toHandOver(w); if (!w || !items.length) return;
  const heir = await heirOf(agencyId, userId, by); if (!heir) return;
  const { createTask } = await import('../clinical/common.js'); await createTask(ctx, { subject: `Reassign ${w.name}’s open work: ${items.map((x) => `${x.label.toLowerCase()} (${x.n})`).join(', ')}`.slice(0, 240), assignee_id: heir, due_date: agencyToday(ctx), source: 'SupportSync', source_key: `handover:${userId}:${agencyToday(ctx)}`, priority: 'high' });
}
