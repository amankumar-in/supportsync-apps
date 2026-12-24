// A task the software makes always has a due date and a person. When the work has no deadline of its own (or one that is
// not confirmed with the plan), the due date is the agency's own target for that priority, counted in its business days
// and labeled as such, so it is never mistaken for a rule. A person's own task is left as they wrote it.
import { holdersOf, type Holder } from '../../platform/by-role.js';
import { fieldError } from '../../platform/actions.js';
import { closedLink } from './access.js';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { todayAt } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import type { RecordRow } from '../../platform/types.js';

type Query = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
export type DueDays = Record<'urgent' | 'high' | 'normal' | 'low', number>;
export const DEFAULT_DUE_DAYS: DueDays = { urgent: 1, high: 2, normal: 5, low: 10 };

export function dueDaysOf(todo: unknown): DueDays {
  const own = ((todo ?? {}) as { dueDays?: Partial<DueDays> }).dueDays ?? {};
  return Object.fromEntries(Object.entries(DEFAULT_DUE_DAYS).map(([k, v]) => [k, Number.isInteger(own[k as keyof DueDays]) ? own[k as keyof DueDays] : v])) as DueDays;
}

export async function targetDate(q: Query, agencyId: string, priority: unknown): Promise<{ due_date: string; due_date_basis: string }> {
  const [agency] = await q<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [agencyId]);
  const days = dueDaysOf(agency?.settings?.todo)[(['urgent', 'high', 'normal', 'low'].includes(String(priority)) ? priority : 'normal') as keyof DueDays];
  const [{ agencySetup }, { addBusinessDays, WEEKENDS_ONLY }] = await Promise.all([import('../workflow/store.js'), import('../workflow/calendar.js')]);
  const today = await todayAt(q, agencyId);
  if (days === 0) return { due_date: today, due_date_basis: `Agency target: ${count(days, 'business day')}` };
  const { calendar } = await agencySetup(agencyId);
  return { due_date: addBusinessDays(today, days, calendar), due_date_basis: `Agency target: ${count(days, 'business day')}${calendar.holidays.size ? '' : `. ${WEEKENDS_ONLY}`}` };
}

/** Who a task with nobody on it goes to: the case's care manager or supervisor, the member's care manager, the referral's owner, then the intake coordinator (referrals) or supervisor with the fewest open tasks. */
export async function personFor(q: Query, agencyId: string, t: { episode_id?: unknown; member_id?: unknown; referral_id?: unknown }): Promise<string | null> {
  const [linked] = await q<{ user_id: string }>(
    `select p.user_id from (
        select 1 as n, e.care_manager_id as user_id from o_episode e where e.agency_id = $1 and e.id = $2::uuid
        union all select 2, e.supervisor_id from o_episode e where e.agency_id = $1 and e.id = $2::uuid
        union all select 3, r.owner_id from o_referral r where r.agency_id = $1 and r.id = $4::uuid
        union all select 4, m.care_manager_id from o_member m where m.agency_id = $1 and m.id = $3::uuid) p
      join membership s on s.agency_id = $1 and s.user_id = p.user_id and s.status = 'active' order by p.n limit 1`, [agencyId, t.episode_id ?? null, t.member_id ?? null, t.referral_id ?? null]);
  if (linked) return linked.user_id;
  const roles = t.referral_id ? ['intake_coordinator', 'supervisor'] : ['supervisor', 'intake_coordinator'];
  return (await leastBusy(agencyId, await holdersOf(agencyId, roles), q))?.user_id ?? null;
}

/** Of the people found by role, the first role that has anybody, and in it whoever has the fewest open tasks. */
export async function leastBusy(agencyId: string, people: Holder[], q: typeof query = query): Promise<Holder | undefined> {
  const same = people.filter((p) => p.role === people[0]?.role); if (same.length < 2) return same[0];
  const [free] = await q<{ user_id: string }>(`select p.user_id from unnest($2::text[]) with ordinality p(user_id, n) order by (select count(*) from o_task t where t.agency_id = $1 and t.assignee_id = p.user_id and t.deleted_at is null and t.status in ('open', 'in_progress', 'waiting')), p.n limit 1`, [agencyId, same.map((p) => p.user_id)]);
  return same.find((p) => p.user_id === free?.user_id);
}

/** Work whose date the plan has not published carries no date: an agency target there would read as a deadline. */
export const NOT_PUBLISHED = 'Due date not published';

/** A task of a deadline nobody confirmed carries an agency target, and says that the deadline itself is unverified (TASK-131). */
export const UNVERIFIED = 'Deadline unverified';

const CARE = ['member_id', 'assignee_id', 'backup_assignee_id', 'due_date', 'queue_id'];

/** Who stands in on a task about a member: the case's backup, the person's supervisor, the case's supervisor or care manager, then a supervisor. Never the person it is assigned to, and never one who cannot open what the task is about. */
export async function backupFor(q: Query, agencyId: string, t: { assignee: unknown; episode_id?: unknown; member_id?: unknown; links?: Record<string, unknown> }): Promise<string | null> {
  const found = await openTags('follow-up', () => q<{ user_id: string }>(
    `select p.user_id from (
        select 1 as n, e.backup_care_manager_id as user_id from o_episode e where e.agency_id = $1 and e.id = $3::uuid
        union all select 2, e.backup_care_manager_id from o_episode e where e.agency_id = $1 and e.member_id = $4::uuid and e.deleted_at is null and e.stage <> 'closed'
        union all select 3, m.backup_care_manager_id from o_member m where m.agency_id = $1 and m.id = $4::uuid
        union all select 3, a.supervisor_user_id from staff_account a where a.agency_id = $1 and a.user_id = $2::text
        union all select 4, e.supervisor_id from o_episode e where e.agency_id = $1 and e.id = $3::uuid
        union all select 5, m.care_manager_id from o_member m where m.agency_id = $1 and m.id = $4::uuid
        union all select 6, s.user_id from membership s where s.agency_id = $1 and 'supervisor' = any(held_role_keys(s.agency_id, s.user_id))
        union all select 7, s.user_id from membership s where s.agency_id = $1 and 'agency_admin' = any(held_role_keys(s.agency_id, s.user_id))) p
      join membership s on s.agency_id = $1 and s.user_id = p.user_id and s.status = 'active' where p.user_id is distinct from $2::text order by p.n, p.user_id limit 12`,
    [agencyId, t.assignee ?? null, t.episode_id ?? null, t.member_id ?? null]));
  for (const person of found) if (!(await closedLink(agencyId, person.user_id, t.links ?? { member_id: t.member_id, episode_id: t.episode_id }))) return person.user_id;
  return null;
}

/** Fills the due date and the person on a task as it is saved, and keeps a care task from belonging to nobody. */
export async function taskDefaults(ctx: { agencyId: string; system?: boolean; query: Query }, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) ?? null;
  if (next.due_date && String(next.due_date).slice(0, 10) !== String(existing?.due_date ?? '').slice(0, 10) && next.due_date_basis === undefined) next.due_date_basis = null;
  if (['done', 'cancelled'].includes(String(value('status')))) return;
  // What the product makes itself gets an agency target date and a person.
  if (ctx.system && value('source') !== 'person') {
    if (!value('due_date') && value('due_date_basis') !== NOT_PUBLISHED) {
      const target = await targetDate(ctx.query, ctx.agencyId, value('priority'));
      Object.assign(next, target, value('due_date_basis') === UNVERIFIED ? { due_date_basis: `${UNVERIFIED}. ${target.due_date_basis}` } : {});
    }
    if (!value('assignee_id') && !value('queue_id')) next.assignee_id = await personFor(ctx.query, ctx.agencyId, { episode_id: value('episode_id'), member_id: value('member_id'), referral_id: value('referral_id') });
  }
  // A care task has an owner, a backup and a due date (TASK-181). What a new or older task lacks is filled in, so that a
  // one-line way of adding a task keeps working; what is there cannot be taken away. A task waiting in a queue has no owner yet.
  if (!value('member_id') || (existing && !CARE.some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? '')))) return;
  const who = { episode_id: value('episode_id'), member_id: value('member_id') };
  const removed = (key: string) => key in next && !next[key] && Boolean(existing?.[key]);
  const queued = () => Boolean(value('queue_id')) && !value('assignee_id');
  if (!ctx.system) {
    const taken = ([['assignee_id', 'an owner'], ['backup_assignee_id', 'a backup'], ['due_date', 'a due date']] as const).filter(([key]) => removed(key) && !(key !== 'due_date' && queued()));
    if (taken.length) throw fieldError(taken[0]![0], `A task about a member needs ${taken.map((t) => t[1]).join(' and ')}.`);
  }
  if (!value('due_date') && value('due_date_basis') !== NOT_PUBLISHED) Object.assign(next, await targetDate(ctx.query, ctx.agencyId, value('priority')));
  if (queued()) return;
  const links = { ...(existing ?? {}), ...next };
  if (!value('assignee_id')) {
    const owner = await personFor(ctx.query, ctx.agencyId, who);
    if (owner && !(await closedLink(ctx.agencyId, owner, links))) next.assignee_id = owner;
  }
  // A backup who becomes the owner no longer stands in.
  if (!value('backup_assignee_id') || value('backup_assignee_id') === value('assignee_id')) next.backup_assignee_id = await backupFor(ctx.query, ctx.agencyId, { assignee: value('assignee_id'), ...who, links });
}

/** Open tasks made before this rule: each gets the agency target counted from today, and a person. Spread over a few passes. */
export async function fillTaskGaps(agencyId?: string): Promise<number> {
  const rows = await query<{ id: string; agency_id: string }>(
    `select id, agency_id from o_task where deleted_at is null and status in ('open','in_progress','waiting') and coalesce(source, 'person') <> 'person'
        and (due_date is null or (assignee_id is null and queue_id is null)) ${agencyId ? 'and agency_id = $1' : ''} order by created_at limit 500`, agencyId ? [agencyId] : []);
  if (!rows.length) return 0;
  const [{ systemCtx }, { updateRecord }] = await Promise.all([import('../workflow/store.js'), import('../../platform/engine.js')]);
  let filled = 0;
  for (const row of rows) await inAgency(row.agency_id, async () => {
    try {
      const saved = await updateRecord(await systemCtx(row.agency_id), 'task', row.id, {}, { system: true, reason: 'Due date and assignee filled' });
      if (saved.due_date && (saved.assignee_id || saved.queue_id)) filled += 1;
    } catch (error) { console.error('Task gaps could not be filled', row.id, error); }
  });
  return filled;
}
