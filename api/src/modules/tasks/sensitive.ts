// A task on a case with a sensitive tag (TASK-116, TASK-232): only somebody approved for that tag learns that there is such work, in lists, searches,
// counts and on the task itself, and only to them is it given. The product's own work (reminders, escalation, workflow) reaches it as before.
// The task keeps its case's tags in a column of its own: the database keeps the tagged case itself closed, and a task must stay readable to the people who do it.
import { openTags } from '../../db/scope.js';
import { agencyToday, todayAt } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { approvedStaff } from '../../platform/sensitive.js';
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
  if (assistantScope()) return `coalesce(cardinality(${alias}.episode_tags), 0) = 0`;
  const decided = (column: string, value: unknown) => `(select a.approved from tag_approval a where a.agency_id = ${alias}.agency_id and a.ended_at is null and (a.ends_on is null or a.ends_on >= ${p(agencyToday(ctx))}::date) and a.tag = x.tag and a.${column} = ${p(value)})`;
  return `not exists (select 1 from unnest(${alias}.episode_tags) x(tag) where coalesce(${decided('user_id', ctx.user.id)}, ${decided('role_id', ctx.role.id || null)}, false) is false)`;
}

/** Gives work on a tagged case only to somebody approved for it. */
export async function taskOfCase(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const episode = next.episode_id !== undefined ? next.episode_id : existing?.episode_id;
  const [found] = typeof episode === 'string' && episode ? await openTags('follow-up', () => ctx.query<{ tags: string[] | null; lead: string | null }>(
    `select sensitive_tags as tags, care_manager_id as lead from o_episode where agency_id = $1 and id = $2`, [ctx.agencyId, episode])) : [];
  const tags = found?.tags?.length ? found.tags : null;
  if (!tags) return;
  if (typeof next.assignee_id !== 'string' && existing) return;
  const may = await approvedStaff(ctx.agencyId, tags, await todayAt(ctx.query, ctx.agencyId));
  if (typeof next.assignee_id === 'string' && may.has(next.assignee_id === 'me' ? ctx.userId : next.assignee_id)) return;
  if (!ctx.system && typeof next.assignee_id === 'string') throw fieldError('assignee_id', 'Assigned to: this person is not approved for this restricted case.');
  next.assignee_id = (found!.lead && may.has(found!.lead) ? found!.lead : null) ?? (await (await import('../compliance/settings.js')).officerFor(ctx.agencyId)) ?? next.assignee_id;
  if (typeof next.assignee_id === 'string') next.owner_id = next.assignee_id;
}
