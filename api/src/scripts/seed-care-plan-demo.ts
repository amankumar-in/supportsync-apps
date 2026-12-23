// Demo data: gives one enrolled demo member who has an approved authorization a care plan with three fictional
// goals, so the plan's care plan form can be shown with goals brought in. Does nothing where goals already exist.
// node dist/scripts/seed-care-plan-demo.js
import '../db/as-script.js';
import { pool, query } from '../db/client.js';
import '../objects/index.js';
import { systemCtx } from '../modules/workflow/store.js';
import { createRecord } from '../platform/engine.js';

const [target] = await query<{ agency_id: string; member_id: string; episode_id: string }>(
  `select a.agency_id, a.member_id, a.episode_id from o_authorization a join agency g on g.id = a.agency_id
    where a.deleted_at is null and a.status = 'approved' and a.plan_reference ~ '^W[0-9]{7}$' and a.episode_id is not null and coalesce(a.type, 'initial') <> 'outreach' and g.slug like '%demo%'
      and not exists (select 1 from o_care_plan_goal x where x.member_id = a.member_id and x.deleted_at is null) order by a.created_at limit 1`);
if (!target) { console.log(JSON.stringify({ made: false, reason: 'No demo member with an approved authorization and no goals.' })); await pool.end(); process.exit(0); }
const ctx = await systemCtx(target.agency_id);
const [who] = await query<{ id: string }>(`select coalesce(e.care_manager_id, (select m.user_id from membership m where m.agency_id = e.agency_id and m.status = 'active' order by m.created_at limit 1)) as id from o_episode e where e.id = $1`, [target.episode_id]);
const plan = await createRecord(ctx, 'care_plan', { member_id: target.member_id, episode_id: target.episode_id, title: 'Care plan (fictional demo)', author_id: who!.id, owner_id: who!.id }, { system: true, skipHooks: true });
const goals: Array<[string, string, string]> = [['physical_developmental', 'See the primary care doctor every three months', 'in_progress'], ['housing', 'Move into stable housing', 'not_started'], ['mental_health', 'Attend counseling twice a month', 'in_progress']];
for (const [domain, goal, status] of goals) {
  const g = await createRecord(ctx, 'care_plan_goal', { care_plan_id: plan.id, member_id: target.member_id, domain, goal, status, target_date: '2027-03-31' }, { system: true, skipHooks: true });
  await createRecord(ctx, 'care_plan_intervention', { care_plan_id: plan.id, goal_id: g.id, member_id: target.member_id, description: 'Care manager helps book and attend (fictional)', responsible_type: 'staff' }, { system: true, skipHooks: true });
}
console.log(JSON.stringify({ made: true, episode: target.episode_id, member: target.member_id }));
await pool.end();
