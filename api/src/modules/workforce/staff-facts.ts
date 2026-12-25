// Two facts about staff that follow from others. A checklist is finished when its tasks are, not when somebody looks at the list; and somebody with an open onboarding checklist is onboarding, on the
// overview, in the directory, on the profile and in reports alike. Precedent: BambooHR, where the state of a new hire comes from the open tasks.
import { query } from '../../db/client.js';
import { both, defineCopy, type Change } from '../../platform/facts.js';

export const CHECKLIST_DONE = 'staff_checklist'; export const STAFF_STATUS = 'staff_status';
const tasksOf = (r: string, which = 'true') => `exists (select 1 from o_task k where k.agency_id = ${r}.agency_id and k.deleted_at is null and ${r}.task_ids ? k.id::text and ${which})`;
// The checklist of somebody who leaves also names who takes over the work on the last day, so it stays open until their access has ended, whoever ticked its steps before.
const gone = (r: string) => `(${r}.kind <> 'offboarding' or not exists (select 1 from membership m where m.agency_id = ${r}.agency_id and m.user_id = ${r}.user_id and m.status = 'active'))`;
defineCopy({
  key: CHECKLIST_DONE, rule: true, reason: 'Every task of the checklist is finished', object: 'staff_checklist_run',
  when: (r) => `coalesce(${r}.status, 'in_progress') = 'in_progress' and jsonb_typeof(${r}.task_ids) = 'array' and ${tasksOf(r)} and not ${tasksOf(r, `coalesce(k.status, 'open') not in ('done', 'cancelled')`)} and ${gone(r)}`,
  sets: { status: () => `'completed'`, completed_on: (r) => `(select agency_day(${r}.agency_id, coalesce(max(k.completed_at), max(k.updated_at))) from o_task k where k.agency_id = ${r}.agency_id and k.deleted_at is null and ${r}.task_ids ? k.id::text)` },
  follows: { task: async (c: Change) => (c.changes.status || c.type === 'deleted' ? (await query<{ id: string }>(`select id from o_staff_checklist_run where agency_id = $1 and deleted_at is null and status = 'in_progress' and task_ids ? $2::text`, [c.ctx.agency.id, c.record.id])).map((r) => r.id) : []) },
});

const runs = (p: string, which = 'true') => `exists (select 1 from o_staff_checklist_run x where x.agency_id = ${p}.agency_id and x.user_id = ${p}.user_id and x.kind = 'onboarding' and x.deleted_at is null and ${which})`;
const open = `x.status = 'in_progress'`; const ended = (p: string) => `exists (select 1 from membership m where m.agency_id = ${p}.agency_id and m.user_id = ${p}.user_id and m.status = 'deactivated')`;
const status = (p: string) => `case when ${ended(p)} then 'former' when coalesce(${p}.status, 'active') = 'active' and ${runs(p, open)} then 'onboarding' when ${p}.status = 'onboarding' and ${runs(p)} and not ${runs(p, open)} then 'active' else ${p}.status end`;
defineCopy({
  key: STAFF_STATUS, rule: true, reason: 'The onboarding checklist and the access of the person', object: 'staff_profile', when: (p) => `${status(p)} is distinct from ${p}.status`, sets: { status },
  follows: {
    staff_checklist_run: async (c) => (c.type !== 'updated' || c.changes.status || c.changes.user_id ? (await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and deleted_at is null and user_id = any($2::text[])`, [c.ctx.agency.id, both(c, 'user_id').filter(Boolean)])).map((r) => r.id) : []),
    staff_profile: (c) => (c.type === 'created' || c.changes.status ? [c.record.id] : []),
  },
});
