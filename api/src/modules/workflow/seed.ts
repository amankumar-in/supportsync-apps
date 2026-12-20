// The starter pack for an agency: the CenCal Health ECM workflow (published, and started for episodes
// that already exist), outline workflows for other programs (left as drafts for the agency to finish),
// the starter automation rules and the starter approval processes. Safe to run again: nothing is duplicated.
import { query } from '../../db/client.js';
import { installStarterApprovals } from './approvals.js';
import { installStarterRules } from './automation.js';
import { createDefinition, startForExisting, upgradeFromTemplate } from './definitions.js';
import { systemActor, type Actor } from './runtime.js';
import { ensureWorkflowTables } from './store.js';

export async function seedWorkflowDefaults(agencyId: string, actor: Actor = systemActor) {
  await ensureWorkflowTables();
  const [ecm] = await query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and deleted_at is null and type = 'ecm' order by created_at limit 1`, [agencyId]);
  const [cs] = await query<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type = 'cs' order by created_at limit 1`, [agencyId]);
  const [cencal] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and deleted_at is null and name ilike 'CenCal%' order by created_at limit 1`, [agencyId]);
  const out: Record<string, unknown> = {};
  if (ecm) {
    // The template is written for CenCal Health, so it is tied to that payer when the agency has it on file.
    const installed = await createDefinition(agencyId, actor, { name: 'CenCal Health ECM', subjectObject: 'episode', programId: ecm.id, payerId: cencal?.id ?? null, templateKey: 'cencal_ecm', publish: true });
    const started = await startForExisting(agencyId, installed.definition.id, actor);
    const upgrade = installed.existing ? await upgradeFromTemplate(agencyId, installed.definition.id, actor) : null;
    out.ecm = { definitionId: installed.definition.id, alreadyInstalled: installed.existing, upgrade, steps: 186, started: started.started, notStarted: started.skipped };
  } else out.ecm = 'No ECM program on file, so the ECM workflow was not installed.';
  // Outlines are installed as drafts: every step in them is still "to verify", so nothing runs until the agency publishes.
  if (cs) out.communitySupports = { definitionId: (await createDefinition(agencyId, actor, { name: 'Community Supports: Housing Transition Navigation', subjectObject: 'episode', programId: cs.id, templateKey: 'cs_housing_navigation', publish: false })).definition.id, status: 'draft' };
  out.referral = { definitionId: (await createDefinition(agencyId, actor, { name: 'Referral to enrollment', subjectObject: 'referral', templateKey: 'referral_to_enrollment', publish: false, autoStart: false })).definition.id, status: 'draft' };
  out.rules = await installStarterRules(agencyId);
  out.approvals = await installStarterApprovals(agencyId);
  return out;
}
