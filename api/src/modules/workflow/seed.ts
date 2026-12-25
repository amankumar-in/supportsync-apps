// The starter pack for an agency: the CenCal Health ECM workflow (published, and started for episodes
// that already exist), outline workflows for other programs (left as drafts for the agency to finish),
// the starter automation rules and the starter approval processes. Safe to run again: nothing is duplicated.
import { onRecordEvent } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { isEcmType } from '../casework/program-rules.js';
import { installStarterApprovals } from './approvals.js';
import { installStarterRules } from './automation.js';
import { createDefinition, startForExisting, upgradeFromTemplate } from './definitions.js';
import { systemActor, type Actor } from './runtime.js';
import { ensureWorkflowTables } from './store.js';

/** The workflow of one kind of program. The outline for Community Supports is a draft: every step in it is still "to verify", so nothing runs until the agency publishes. */
async function programWorkflow(agencyId: string, type: string, actor: Actor) {
  const [program] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = $2 order by created_at limit 1`, [agencyId, type]); if (!program) return null;
  if (type === 'cs') return { definitionId: (await createDefinition(agencyId, actor, { name: 'Community Supports: Housing Transition Navigation', subjectObject: 'episode', programId: program.id, templateKey: 'cs_housing_navigation', publish: false })).definition.id, status: 'draft' };
  // The template is written for CenCal Health, so it is tied to that payer when the agency has it on file.
  const [cencal] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and name ilike 'CenCal%' order by created_at limit 1`, [agencyId]);
  const installed = await createDefinition(agencyId, actor, { name: `${cencal ? 'CenCal Health ECM' : 'Enhanced Care Management'}${type === 'ecm' ? '' : ' after release'}`, subjectObject: 'episode', programId: program.id, payerId: cencal?.id ?? null, templateKey: 'cencal_ecm', publish: true });
  const started = await startForExisting(agencyId, installed.definition.id, actor); const upgrade = installed.existing ? await upgradeFromTemplate(agencyId, installed.definition.id, actor) : null;
  return { definitionId: installed.definition.id, alreadyInstalled: installed.existing, upgrade, steps: 186, started: started.started, notStarted: started.skipped };
}

export async function seedWorkflowDefaults(agencyId: string, actor: Actor = systemActor) {
  await ensureWorkflowTables();
  const [ecm] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = 'ecm' order by created_at limit 1`, [agencyId]);
  const [cs] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = 'cs' order by created_at limit 1`, [agencyId]);
  const out: Record<string, unknown> = {};
  out.ecm = ecm ? await programWorkflow(agencyId, 'ecm', actor) : 'No ECM program on file, so the ECM workflow was not installed.';
  const [release] = await query(`select 1 from o_program where agency_id = $1 and deleted_at is null and type = 'reentry' limit 1`, [agencyId]);
  if (release) out.ecmAfterRelease = await programWorkflow(agencyId, 'reentry', actor);
  if (cs) out.communitySupports = await programWorkflow(agencyId, 'cs', actor);
  out.referral = { definitionId: (await createDefinition(agencyId, actor, { name: 'Referral to enrollment', subjectObject: 'referral', templateKey: 'referral_to_enrollment', publish: false, autoStart: false })).definition.id, status: 'draft' };
  out.rules = await installStarterRules(agencyId);
  out.approvals = await installStarterApprovals(agencyId);
  return out;
}

// An agency is made before it has programs. With its first ECM or Community Supports program it gets the workflow of that program (ECM after release is ECM, with the same steps):
// otherwise the first case would start without steps and nobody would know why. Only the first, so a workflow that the agency deleted stays deleted.
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (type !== 'created' || object !== 'program' || !(isEcmType(record.type) || record.type === 'cs')) return;
  const [other] = await query(`select 1 from o_program where agency_id = $1 and type = $2 and id <> $3 limit 1`, [ctx.agency.id, record.type, record.id]); if (other) return;
  await programWorkflow(ctx.agency.id, String(record.type), systemActor);
});
