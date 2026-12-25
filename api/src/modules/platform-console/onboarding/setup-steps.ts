// While an agency's onboarding plan is open it is the one list of what there is to do (R-053): the setup steps of Admin that the plan
// does not already hold join it, and are ticked by the same proof or the same mark as on Admin's own list, which comes back afterwards.
import { query, transaction } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { systemCtx } from '../../workflow/store.js';

/** The steps of Admin that the plan already asks for, by the key of the plan's step. */
const SAME: Record<string, string> = { identity: 'profile', site: 'sites', staff: 'staff', program: 'programs', workflow: 'automation' };
/** The other steps of Admin, worded as steps of a plan, and the step of the plan that each stands beside. */
const JOINS: Record<string, { title: string; beside: string }> = {
  hours: { title: 'Set business hours and holidays', beside: 'site' }, branding: { title: 'Add the logo, color and letterhead', beside: 'site' },
  packages: { title: 'Install starter packages', beside: 'site' }, payers: { title: 'Add health plans and other payers', beside: 'contract' },
  referral_backup: { title: 'Have two people who can work referrals', beside: 'staff' }, roles: { title: 'Review roles and permissions', beside: 'staff' },
  security: { title: 'Set sign-in and session rules', beside: 'staff' }, names: { title: 'Choose the names for members, cases and staff', beside: 'site' },
  layouts: { title: 'Adjust fields, picklists and page layouts', beside: 'site' }, templates: { title: 'Approve message and document templates', beside: 'site' },
  defaults: { title: 'Set the agency’s defaults', beside: 'site' },
};

/** Adds them once to a plan that is not finished, also one started before this. What an Operator removes afterwards stays removed. */
export async function joinSetupSteps(projectId: string): Promise<void> {
  const { STEPS } = await import('../../setup/home.js');
  await transaction(async (q) => {
    const [mine] = await q(`update ob_project set setup_joined_at = $2 where id = $1 and setup_joined_at is null and status <> 'complete' returning id`, [projectId, now()]);
    if (!mine) return;
    const tasks = await q<{ key: string | null; stage: string; stage_position: number; due_on: string | null }>(`select key, stage, stage_position, due_on::text as due_on from ob_task where project_id = $1 order by stage_position, position`, [projectId]);
    let place = 100;
    for (const step of STEPS) {
      const join = JOINS[step.key]; if (!join) continue;
      const beside = tasks.find((t) => t.key === join.beside) ?? tasks[0]; if (!beside) return;
      await q(`insert into ob_task (project_id, key, stage, stage_position, position, title, side, link, auto_key, due_on, updated_at) values ($1,$2,$3,$4,$5,$6,'client',$7,$8,$9,$10)`,
        [projectId, `setup_${step.key}`, beside.stage, beside.stage_position, place++, join.title, step.to, `setup:${step.key}`, beside.due_on, now()]);
    }
  });
}

/** Ticks what Admin's list shows as done: the joined steps by its proof or mark, and the plan's own steps that the agency marked there. */
export async function tickSetupSteps(projectId: string, agencyId: string): Promise<void> {
  const open = await query<{ id: string; key: string | null; auto_key: string | null }>(`select id, key, auto_key from ob_task where project_id = $1 and status in ('not_started', 'in_progress')`, [projectId]);
  if (!open.length) return;
  const { setupSteps } = await import('../../setup/home.js');
  const steps = await inAgency(agencyId, async () => (await setupSteps(await systemCtx(agencyId))).steps);
  for (const task of open) {
    const joined = task.auto_key?.startsWith('setup:'); const step = steps.find((s) => s.key === (joined ? task.auto_key!.slice(6) : SAME[task.key ?? '']));
    if (!step || !(joined ? step.done : step.kept_by)) continue;
    await query(`update ob_task set status = 'done', completed_at = $2, completed_by = $3, automatic = $4, updated_at = $2 where id = $1 and status in ('not_started', 'in_progress')`, [task.id, now(), step.kept_by, !step.kept_by]);
  }
}

/** A joined step that the agency ticks or opens again in the plan counts the same on Admin's list, also after the plan is finished. */
export async function markSetupStep(agencyId: string, autoKey: string, by: string | null): Promise<void> {
  const step = autoKey.slice(6);
  if (by) await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{setup_steps}', coalesce(settings->'setup_steps', '{}') || jsonb_build_object($2::text, $3::jsonb)), updated_at = $4 where id = $1`, [agencyId, step, JSON.stringify({ by, at: now().toISOString() }), now()]);
  else await query(`update agency set settings = coalesce(settings, '{}') #- array['setup_steps', $2::text], updated_at = $3 where id = $1`, [agencyId, step, now()]);
}
