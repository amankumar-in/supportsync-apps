// Cases of other programs that were given ECM's requirements before the rules followed the program: the open tasks that asked for ECM's steps are cancelled with the
// reason, and the ECM outreach minimum is taken off. Safe to run again: it finds nothing the second time.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { updateRecord } from '../../platform/engine.js';
import { isEcmSql } from './program-rules.js';
import { outreachRule } from '../programs/outreach.js';
import { systemCtx } from '../workflow/store.js';

export async function repairProgramRequirements(): Promise<{ tasks: number; cases: number }> {
  const why = 'This was required by ECM rules, but the case is in another program.';
  const tasks = await query<{ id: string; agency_id: string }>(
    `select t.id, t.agency_id from o_task t join o_episode e on e.id = t.episode_id join o_program p on p.id = e.program_id
      where t.deleted_at is null and t.status in ('open', 'in_progress', 'waiting') and e.deleted_at is null and not ${isEcmSql('p')} and (t.subject like 'Enrollment on hold:%' or t.subject like 'Enrollment is waiting%' or t.source_key = 'episode:' || e.id::text || ':enroll')`);
  for (const t of tasks) await inAgency(t.agency_id, async () => { await updateRecord(await systemCtx(t.agency_id), 'task', t.id, { status: 'cancelled', cancel_reason: why }, { system: true, reason: why }); });
  const cases = await query<{ id: string; agency_id: string; program_id: string; payer_id: string | null }>(
    `select e.id, e.agency_id, e.program_id, e.payer_id from o_episode e join o_program p on p.id = e.program_id where e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and not ${isEcmSql('p')} and (e.outreach_attempts_required is not null or e.outreach_minimum_met is not null)`);
  for (const c of cases) await inAgency(c.agency_id, async () => {
    // A plan's own outreach minimum for this program is kept.
    if (await outreachRule(query, c.agency_id, c, agencyToday(await systemCtx(c.agency_id)))) return;
    await updateRecord(await systemCtx(c.agency_id), 'episode', c.id, { outreach_attempts_required: null, outreach_minimum_met: null }, { system: true, reason: why });
  });
  return { tasks: tasks.length, cases: cases.length };
}
