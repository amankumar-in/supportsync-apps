// A task on a case with a sensitive tag (TASK-116, TASK-232): only somebody approved for that tag learns that there is such work, in lists, searches,
// counts and on the task itself, and only to them is it given. The product's own work (reminders, escalation, workflow) reaches it as before.
// The task keeps its case's tags in a column of its own: the database keeps the tagged case itself closed, and a task must stay readable to the people who do it.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday, todayAt } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { approvedStaff } from '../../platform/sensitive.js';
import { heldIds } from '../../platform/staff-roles.js';
import { assistantScope } from '../assistant/scope.js';
import type { HookContext } from '../../platform/types.js';

// The database keeps the column: a task takes its case's tags as it is saved, and follows them when the case is tagged or untagged, by whatever way.
registerDdl(`do $ss$ begin
  if to_regclass('public.o_task') is null or to_regclass('public.o_episode') is null then return; end if;
  create or replace function tags_of_case_on_task() returns trigger language plpgsql as $f$ begin
    new.episode_tags := case when new.episode_id is null then null else (select t.tags from ss_tags_of('episode', new.episode_id::text) t) end; return new; end $f$;
  create or replace function case_tags_to_tasks() returns trigger language plpgsql as $f$ begin
    update public.o_task set episode_tags = new.sensitive_tags where agency_id = new.agency_id and episode_id = new.id; return null; end $f$;
  if not exists (select 1 from information_schema.columns where table_name = 'o_task' and column_name = 'episode_tags') then
    alter table o_task add column episode_tags text[];
    perform set_config('app.tags', '*', true);
    update o_task t set episode_tags = e.sensitive_tags from o_episode e where e.id = t.episode_id and e.sensitive_tags is not null;
    perform set_config('app.tags', '', true);
  end if;
  drop trigger if exists tags_of_case on o_task;
  create trigger tags_of_case before insert or update of episode_id on o_task for each row execute function tags_of_case_on_task();
  drop trigger if exists case_tags_to_tasks on o_episode;
  create trigger case_tags_to_tasks after update of sensitive_tags on o_episode for each row when (old.sensitive_tags is distinct from new.sensitive_tags) execute function case_tags_to_tasks();
end $ss$`);

/** For a list of tasks written by hand, and the rule of the record type: leaves out work on a tagged case that this person is not approved for. */
export function taskSeenSql(ctx: Ctx, alias: string, p: (value: unknown) => string): string {
  const register = registerTaskSql(ctx, alias, p);
  return register ? `(${taggedTaskSql(ctx, alias, p)}) and ${register}` : taggedTaskSql(ctx, alias, p);
}

/** Work on an incident, a grievance or a referral that has no member yet says what it is about in its own words. It is seen by who works on it, their supervisor and who works that register. */
function registerTaskSql(ctx: Ctx, alias: string, p: (value: unknown) => string): string | null {
  // A figure of late work counts every register, as a number: no words and no record go with it (R-2600).
  if (ctx.support || ctx.countsRegisterWork) return null;
  const compliance = `coalesce(${alias}.source, '') = 'Compliance'`;
  const referral = `(coalesce(${alias}.source, '') = 'intake' or coalesce(${alias}.source_key, '') like 'referral%' or ${alias}.referral_id is not null)`;
  const closed = [...(ctx.can('compliance.manage') ? [] : [compliance]), ...(ctx.can('member.view') && ctx.can('referral.view') ? [] : [referral])];
  if (!closed.length) return null;
  const me = p(ctx.user.id);
  return `(${alias}.member_id is not null or not (${closed.join(' or ')}) or ${alias}.assignee_id = ${me} or ${alias}.created_by = ${me} or exists (select 1 from o_staff_profile sp where sp.agency_id = ${alias}.agency_id and sp.user_id = ${alias}.assignee_id and sp.supervisor_id = ${me} and sp.deleted_at is null))`;
}

function taggedTaskSql(ctx: Ctx, alias: string, p: (value: unknown) => string): string {
  if (assistantScope()) return `coalesce(cardinality(${alias}.episode_tags), 0) = 0`;
  if (ctx.support) return `coalesce(${alias}.episode_tags, '{}') <@ ${p(ctx.support.tags)}::text[]`;
  // The same rules as `approvedTags`: a decision about the person counts before those about their roles, and every role they hold counts.
  const decided = (whose: string) => `(select bool_or(a.approved) from tag_approval a where a.agency_id = ${alias}.agency_id and a.ended_at is null and (a.ends_on is null or a.ends_on >= ${p(agencyToday(ctx))}::date) and a.tag = x.tag and ${whose})`;
  return `not exists (select 1 from unnest(${alias}.episode_tags) x(tag) where coalesce(${decided(`a.user_id = ${p(ctx.user.id)}`)}, ${decided(`a.role_id = any(${p(heldIds(ctx))}::uuid[])`)}, false) is false)`;
}

interface Led { tags: string[] | null; lead: string | null; backup: string | null; supervisor: string | null }
const LEADERS = 'care_manager_id as lead, backup_care_manager_id as backup, supervisor_id as supervisor';
/** Who takes work on a tagged case when the person it is meant for is not approved: whoever leads the case, their supervisor, then the privacy officer. Nobody, when none of them is approved. */
async function inCharge(agencyId: string, c: Led, may: Set<string>, person: string | null, today: string): Promise<string | null> {
  const known = [c.lead, c.backup, c.supervisor].find((u) => u && may.has(u)); if (known) return known;
  const { supervisorsOn } = await import('../workforce/supervision.js');
  for (const u of [person, c.lead]) if (u) { const over = (await supervisorsOn(agencyId, u, today)).find((s) => may.has(s.supervisor_id)); if (over) return over.supervisor_id; }
  const officer = await (await import('../compliance/settings.js')).officerFor(agencyId); return officer && may.has(officer) ? officer : null;
}
/** Open work on a tagged case whose person may no longer know of it goes to somebody who may, so that its deadline is not lost. Without anybody approved, the privacy officer is asked to approve somebody.
 *  Runs when an approval changes, when a case gets a tag, and once a day. */
export async function placeTasks(system: Ctx): Promise<number> {
  const today = agencyToday(system); const agencyId = system.agency.id; let moved = 0;
  const open = await query<{ id: string; assignee_id: string; episode_id: string; tags: string[] }>(`select id, assignee_id, episode_id, episode_tags as tags from o_task where agency_id = $1 and deleted_at is null and status in ('open', 'in_progress', 'waiting') and assignee_id is not null and episode_id is not null and cardinality(episode_tags) > 0`, [agencyId]);
  if (!open.length) return 0; const [{ closeTask, createTask }, { updateRecord }] = await Promise.all([import('../clinical/common.js'), import('../../platform/engine.js')]);
  const approved = new Map<string, Set<string>>(); for (const t of open) { const key = t.tags.join(); if (!approved.has(key)) approved.set(key, await approvedStaff(agencyId, t.tags, today)); }
  const cases = new Map((await openTags('follow-up', () => query<Led & { id: string; number: string }>(`select id, number, sensitive_tags as tags, ${LEADERS} from o_episode where agency_id = $1 and id = any($2::uuid[])`, [agencyId, [...new Set(open.map((t) => t.episode_id))]]))).map((c) => [c.id, c]));
  const nobody = new Set<string>();
  for (const t of open) {
    const may = approved.get(t.tags.join())!; const c = cases.get(t.episode_id); if (!c || may.has(t.assignee_id)) continue;
    const to = await inCharge(agencyId, c, may, t.assignee_id, today); if (!to) { nobody.add(c.id); continue; }
    await updateRecord(system, 'task', t.id, { assignee_id: to }, { system: true, reason: 'Given to somebody approved for the case' }); moved++;
  }
  for (const c of cases.values()) {
    const key = `episode:${c.id}:approve`; if (!nobody.has(c.id)) { await closeTask(system, key); continue; }
    const officer = await (await import('../compliance/settings.js')).officerFor(agencyId); if (officer) await createTask(system, { subject: `Approve somebody for restricted case ${c.number}`, assignee_id: officer, due_date: today, priority: 'high', source: 'Restricted records', source_key: key });
  }
  return moved;
}

/** Gives work on a tagged case only to somebody approved for it. */
export async function taskOfCase(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const episode = next.episode_id !== undefined ? next.episode_id : existing?.episode_id;
  const [found] = typeof episode === 'string' && episode ? await openTags('follow-up', () => ctx.query<Led>(`select sensitive_tags as tags, ${LEADERS} from o_episode where agency_id = $1 and id = $2`, [ctx.agencyId, episode])) : [];
  const tags = found?.tags?.length ? found.tags : null;
  if (!tags) return;
  if (typeof next.assignee_id !== 'string' && existing) return;
  const may = await approvedStaff(ctx.agencyId, tags, await todayAt(ctx.query, ctx.agencyId));
  if (typeof next.assignee_id === 'string' && may.has(next.assignee_id === 'me' ? ctx.userId : next.assignee_id)) return;
  if (!ctx.system && typeof next.assignee_id === 'string') throw fieldError('assignee_id', 'Assigned to: this person is not approved for this restricted case.');
  next.assignee_id = (await inCharge(ctx.agencyId, found!, may, typeof next.assignee_id === 'string' ? next.assignee_id : null, await todayAt(ctx.query, ctx.agencyId))) ?? next.assignee_id;
  if (typeof next.assignee_id === 'string') next.owner_id = next.assignee_id;
}
