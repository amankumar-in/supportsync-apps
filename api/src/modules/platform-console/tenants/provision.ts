// Making an agency from the console: the agency and its roles, its package, its first administrator, its plans and
// programs, its onboarding project and, for a demo or trial, fictional records. Also its life afterwards: the BAA, a
// change of kind, pausing, and the end of a demo.
import { saveWorkforceSettings } from '../../workforce/settings.js';
import { handOverLink } from '../../../auth/held-link.js';
import { newCode } from '../../portal/recovery.js';
import { reachesOutside } from '../outside.js';
import { usDay } from '../../../lib/words.js';
import { STATUSES, type Status } from '../holdings.js';
import { query, queryAs } from '../../../db/client.js';
import { DEFAULT_ZONE, addDays, dayIn } from '../../../lib/agency-date.js';
import { createAgency } from '../../../lib/agencies.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, notFound, fieldError } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { invalidateAgencySetup, validNpi } from '../../../platform/engine.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { ensureStarterAppointmentTypes } from '../../scheduling/starter.js';
import { inAgency, operatorWork } from '../../../db/scope.js';
import { agencyKey } from '../../migration/agency-key.js';
import { queueOutbox } from '../../scheduling/tables.js';
import { systemCtx } from '../../workflow/store.js';
import { addStaffMember, renewInvitation, cancelInvitation } from '../../workforce/access.js';
import { assertMayOpen, consoleAudit, type Operator } from '../access.js';
import { projectView, startProject } from '../onboarding/projects.js';
import { operatorCtx } from '../packs/sections.js';
import { openCell } from '../readiness/cells.js';
import { clauseMissing } from '../../security/part2-mode.js';
import { createLink } from '../readiness/questionnaire.js';
import { loadAgency, NO_AGREEMENTS, patchPlatformInfo, platformInfo, TENANT_KINDS, type Agreements, type TenantKind } from '../tenant-info.js';
import { openFor } from '../holdings.js';
import { addDemoStaff, loadDemoRecords, loadDemoVisits } from './demo-data.js';
import { assignPackage } from './packages.js';
import { closeRequest, getRequest } from './requests.js';
import { setLimit } from '../usage.js';
import { APPEND_ONLY } from '../../../db/shared-tables.js';
import { AGENCY_COUNTS } from '../../setup/agency-facts.js';

/** What a reset keeps: people, roles and configuration, and the lists that the database only lets grow (the audit trail, the AI log). Every other row of the agency is a fictional record. */
const KEPT = [...Object.keys(APPEND_ONLY), 'membership', 'role', 'team', 'invitation', 'custom_field', 'object_override', 'picklist_override', 'setup_change', 'setup_draft', 'setup_translation', 'setup_request', 'approval_process', 'auto_rule', 'auto_rule_version', 'dashboard', 'report', 'report_favorite', 'report_folder', 'report_home', 'report_schedule', 'report_settings', 'report_version', 'saved_view',
  'wf_definition', 'wf_definition_version', 'wf_agency_settings', 'doc_template_version', 'doc_template_next', 'doc_blob', 'lead_form', 'exchange_settings', 'calendar_connection', 'calendar_startup_step', 'code_set_edition', 'ref_icd10', 'msg_rule', 'msg_user_setting', 'counter', 'marketing_brand', 'ob_project', 'client_error',
  'o_program', 'o_payer', 'o_care_plan_set', 'approval_process', 'o_staff_profile', 'o_appointment_type', 'o_calendar', 'o_form_definition', 'o_form_version', 'o_document_template', 'o_message_template', 'o_agency_holiday', 'o_task_template', 'o_task_queue', 'o_care_plan_template', 'o_training_course', 'o_training_requirement', 'o_staff_availability', 'o_service_code', 'o_plan_form', 'o_schedule_resource', 'o_staff_checklist_template'];
registerDdl(
  // Tables point at each other, so a table that cannot be emptied yet is tried again on the next pass.
  `create or replace function pc_clear_agency(target uuid, kept text[]) returns integer language plpgsql as $$
   declare t record; stuck integer; pass integer := 0;
   begin
     loop
       stuck := 0; pass := pass + 1;
       for t in select c.table_name from information_schema.columns c join information_schema.tables b on b.table_name = c.table_name and b.table_schema = c.table_schema and b.table_type = 'BASE TABLE'
                 where c.table_schema = 'public' and c.column_name = 'agency_id' and c.table_name not like 'pc\\_%' and not (c.table_name = any(kept)) loop
         begin execute format('delete from %I where agency_id = $1', t.table_name) using target;
         exception when foreign_key_violation then stuck := stuck + 1; end;
       end loop;
       exit when stuck = 0 or pass > 8;
     end loop;
     return stuck;
   end $$`,
);

export interface ProvisionInput {
  name: string; slug: string; kind: TenantKind; legalName?: string | null; npi?: string | null; timezone?: string | null; packageKey: string; packageFrom?: string | null; packageTo?: string | null;
  orderReference?: string | null; baaReference?: string | null; baaSignedOn?: string | null; admin?: { name: string; email: string } | null; cells?: Array<{ planId: string; program: string }>;
  endsOn?: string | null; demoRecords?: boolean; onboarding?: boolean; targetOn?: string | null; requestId?: string | null;
  /** A pack of configuration put in before anybody signs in: a template, or the setup of another agency. */
  setupPackId?: string | null; copyOf?: string | null;
  /** Told the moment the agency exists, before anything else is done, so that a guided setup finds it again after the server stopped (work/setup-run.ts). */
  onMade?: (id: string) => Promise<void>;
}
export interface Provisioned { id: string; name: string; slug: string; inviteUrl: string | null; /** Read to the administrator by phone; it is not in the email. */ inviteCode: string | null; questionnaireUrl: string | null; onboardingUrl: string | null; setup: { applied: number; skipped: Array<{ section: string; label: string; reason: string }> } | null }

/** Problems with the form, all at once, before anything is made. */
export function provisionProblems(input: ProvisionInput, today: string): string[] {
  const out: string[] = [];
  if (input.name.trim().length < 2) out.push('Agency name is required.');
  if (!/^[a-z0-9][a-z0-9-]{2,58}[a-z0-9]$/.test(input.slug)) out.push('The web address name must be 4 to 60 lowercase letters, numbers, or dashes.');
  // The same check as on the agency profile, so that what is accepted here is accepted there.
  if (input.npi && !validNpi(input.npi)) out.push('This is not a valid NPI. Check the 10 digits.');
  if (input.baaSignedOn && input.baaSignedOn > today) out.push('The date the BAA was signed cannot be in the future.');
  const temporary = input.kind === 'demo' || input.kind === 'trial';
  if (temporary && !input.endsOn) out.push('End date is required for a demo or trial.');
  if (input.endsOn && input.endsOn <= today) out.push('The end date must be in the future.');
  if (input.kind === 'production' && !input.admin) out.push('The first administrator is required.');
  if (input.kind === 'production' && !input.orderReference?.trim()) out.push('The signed order reference is required.');
  if (input.kind === 'production' && input.demoRecords) out.push('Fictional records can be added only to a demo, trial, or practice agency.');
  if (input.onboarding && input.targetOn && input.targetOn < today) out.push('The go-live date cannot be in the past.');
  if (input.demoRecords && input.packageFrom && input.packageFrom > today) out.push('Fictional records need a package that has started. Set Starts to today or earlier, or clear Add fictional members.');
  if (temporary && input.endsOn && input.packageFrom && input.packageFrom > input.endsOn) out.push(`The ${input.kind} must end after the package starts.`);
  if (input.admin && (!input.admin.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.admin.email))) out.push('Enter the administrator’s name and email.');
  return out;
}

async function adminCtx(agencyId: string, operator: Operator): Promise<Ctx> { return operatorCtx(await loadAgency(agencyId), operator); }

export async function provisionAgency(input: ProvisionInput, operator: Operator): Promise<Provisioned> {
  const problems = provisionProblems(input, dayIn(DEFAULT_ZONE));
  if (problems.length) throw badRequest(problems.join(' '));
  const request = input.requestId ? await getRequest(input.requestId) : null;
  if (request && request.status !== 'open') throw badRequest('This request is already closed.');
  const made = await createAgency({ name: input.name.trim(), slug: input.slug, ...(input.timezone ? { timezone: input.timezone } : {}), ...(input.legalName?.trim() ? { legalName: input.legalName.trim() } : {}), ...(input.npi ? { npi: input.npi } : {}) });
  const id = made.id;
  try {
    await input.onMade?.(id);
    // Its own data key before anyone can sign in; files folder and audit chain are its own by their names (CONS-016).
    await inAgency(id, () => agencyKey(id));
    await patchPlatformInfo(id, { kind: input.kind, orderReference: input.orderReference?.trim() || null, trialEndsOn: input.endsOn || null, prospectId: request?.opportunity_id ?? null, copyOf: input.copyOf ?? null, ...(input.baaReference?.trim() ? { baaReference: input.baaReference.trim(), baaRecordedBy: operator.user.name, baaRecordedAt: now().toISOString(), agreements: { ...NO_AGREEMENTS, baaSignedOn: input.baaSignedOn || null } } : {}) });
    await assignPackage(id, { packageKey: input.packageKey, from: input.packageFrom ?? null, to: input.packageTo ?? null, orderRef: input.orderReference ?? null, reason: 'First package' }, operator);
    await ensureStarterAppointmentTypes();
    await (await import('../../clinical/plan-start.js')).ensurePlanLibrary(id);
    await (await import('../../consents/forms.js')).ensureStarterConsentForms(id);
    await (await import('../../documents/templates.js')).ensureStarterLetters(id);
    await (await import('../../resources/needs.js')).ensureNeeds(id);
    const { seedWorkflowDefaults } = await import('../../workflow/seed.js');
    // A test copy starts with the setup of its agency, and nothing beside it.
    if (!input.copyOf) await seedWorkflowDefaults(id);
    // A test copy also needs the names of the payers its workflows are tied to. No contract, rate or number of the agency comes along.
    if (input.copyOf) await query(`insert into o_payer (agency_id, name, short_name, type, status, created_at, updated_at) select $1, name, short_name, type, status, $3, $3 from o_payer where agency_id = $2 and deleted_at is null`, [id, input.copyOf, now()]);
    let setup: Provisioned['setup'] = null;
    if (input.setupPackId) { const { installIntoAgency } = await import('../packs/store.js'); const r = await installIntoAgency(operator, input.setupPackId, { agencyId: id, confirm: true, exact: Boolean(input.copyOf) }); if (!r.ok) throw badRequest(r.message ?? 'The setup could not be copied.'); setup = { applied: r.applied ?? 0, skipped: r.skipped ?? [] }; }
    // After the setup of a pack, which may carry the role as another agency has it.
    if (input.kind === 'production') await (await import('../../../platform/staff-roles.js')).adminWithoutCases(id);
    if (input.demoRecords) await seedDemo(id, made.roles);
    // A new agency starts with staff clearance enforced. The administrator's role is not on the list, so setting up is never locked.
    await saveWorkforceSettings(id, { clearance: { on: true } });
    const refused: string[] = [];
    for (const cell of input.cells ?? []) await openCell({ agencyId: id, planId: cell.planId, program: cell.program, operator, prepare: !input.demoRecords }).catch((e: Error) => { refused.push(e.message); });
    if (refused.length) throw badRequest(refused.join(' '));
    let inviteUrl: string | null = null; let inviteCode: string | null = null;
    // The seat and storage limits of the signed order (CONS-018). Limits are soft: they are shown and told, and stop nothing.
    for (const [meter, key] of [['seats', 'c_seats'], ['storage', 'c_storage_gb']] as const) {
      const max = Number(request?.custom?.[key] ?? 0);
      if (max > 0) await setLimit(operator, id, { meter, max, order_ref: input.orderReference?.trim() || 'Order request' });
    }
    if (input.admin) {
      const invitation = await addStaffMember(await adminCtx(id, operator), { name: input.admin.name, email: input.admin.email, roleId: made.roles.agency_admin! });
      inviteUrl = `${publicBaseUrl()}/invite/${invitation.token}`;
      inviteCode = invitation.code;
    }
    let questionnaireUrl: string | null = null;
    let onboardingUrl: string | null = null;
    if (input.onboarding !== false && input.kind === 'production') {
      const token = await createLink(id, operator);
      questionnaireUrl = `${publicBaseUrl()}/questionnaire/${token}`;
      const company = request?.opportunity_id ? await (await import('../sales/company.js')).companyAgency() : null;
      const sold = company ? await (await import('../sales/onboarding-plan.js')).salePlan(company.id, request!.opportunity_id!) : null;
      await startProject({ agencyId: id, startOn: sold?.started_on ?? null, handover: request?.opportunity_id ? await (await import('../sales/company.js')).handoverOf(request.opportunity_id) : null, targetOn: input.targetOn ?? null, contactName: input.admin?.name ?? null, contactEmail: input.admin?.email ?? null }, operator);
      onboardingUrl = (await projectView({ agencyId: id }, 'supportsync')).link;
    }
    if (request) {
      await closeRequest(request.id, { status: 'done', tenantId: id }, operator);
      if (request.opportunity_id) await afterRequest(request.opportunity_id, input, operator);
    }
    await consoleAudit(operator, { action: 'tenant.create', area: 'tenants', agencyId: id, summary: `${TENANT_KINDS[input.kind]} agency "${input.name.trim()}" was created.`, after: { kind: input.kind, package: input.packageKey, endsOn: input.endsOn ?? null }, agencySummary: 'SupportSync created this agency.' });
    return { id, name: input.name.trim(), slug: input.slug, inviteUrl, inviteCode, questionnaireUrl, onboardingUrl, setup };
  } catch (error) {
    // Half an agency is worse than none: the attempt is taken back so the same name can be used again.
    await query(`delete from agency where id = $1`, [id]).catch(() => undefined);
    throw error;
  }
}

async function afterRequest(opportunityId: string, input: ProvisionInput, operator: Operator): Promise<void> {
  const [opp] = await query<{ agency_id: string; organization_id: string | null; contact_id: string | null; name: string; owner_id: string | null; stage: string }>(`select agency_id, organization_id, contact_id, name, owner_id, stage from o_opportunity where id = $1`, [opportunityId]);
  if (!opp) return;
  const { openRenewal, companyAgency } = await import('../sales/company.js');
  const { crmSettings } = await import('../../crm/settings.js');
  const { notifyUsers } = await import('../../scheduling/notify.js');
  if (input.kind === 'production') {
    const company = await companyAgency();
    // With a number of days set, the daily run opens the renewal when the time comes.
    if (opp.organization_id && input.packageTo && !crmSettings(company?.settings).renewal_days) await openRenewal({ organizationId: opp.organization_id, contactId: opp.contact_id, name: opp.name, termEnd: input.packageTo, ownerId: opp.owner_id });
  } else if (['ag_new', 'ag_qualified', 'demo_booked', 'demo_held'].includes(opp.stage)) {
    const { updateRecord } = await import('../../../platform/engine.js');
    await updateRecord(await systemCtx(opp.agency_id), 'opportunity', opportunityId, { stage: 'ag_trial', next_step: 'Follow up before the demo agency ends', next_step_date: addDays(input.endsOn!, -7) }, { system: true });
  }
  if (opp.owner_id !== operator.user.id) await notifyUsers(opp.agency_id, [opp.owner_id], { kind: 'info', title: input.kind === 'production' ? `${input.name} is ready` : `Demo agency ready: ${input.name}`, body: null, link: `/o/opportunity/${opportunityId}` });
}

export async function seedDemo(...input: Parameters<typeof runSeedDemo>) { return operatorWork('set-up', () => runSeedDemo(...input)); }
async function runSeedDemo(agencyId: string, roles: Record<string, string>): Promise<void> {
  const ids = await addDemoStaff(agencyId, roles);
  const ctx = await systemCtx(agencyId);
  // Before enforcement on a new agency, and needed again after a reset: the fictional staff have their requirements on file.
  const { clearDemoStaff } = await import('./demo-data.js');
  await clearDemoStaff(ctx, Object.values(ids));
  const { members } = await loadDemoRecords({ ...ctx, user: { id: ids.supervisor!, name: 'ZZTEST Sam Supervisor', email: '' } }, ids);
  await loadDemoVisits({ ...ctx, user: { id: ids.supervisor!, name: 'ZZTEST Sam Supervisor', email: '' } }, ids, members);
}

/** Puts a demo, trial or practice agency back to the fictional records it started with. People, roles and settings stay. */
export async function resetDemo(...input: Parameters<typeof runResetDemo>) { return operatorWork('set-up', () => runResetDemo(...input)); }
async function runResetDemo(agencyId: string, confirmName: string, operator: Operator): Promise<void> {
  const agency = await loadAgency(agencyId);
  const info = platformInfo(agency);
  if (!(agency.settings.platform as { kind?: string } | undefined)?.kind || !['demo', 'trial', 'practice'].includes(info.kind) || info.company) throw badRequest('Only a demo, trial or practice agency can be reset.');
  if (confirmName.trim() !== agency.name) throw badRequest('Type the agency’s name exactly as it is shown.');
  // The records are made again right after the old ones are taken out, so nothing may refuse them then.
  if (!openFor(agency, 'billing', dayIn(agency.timezone))) throw badRequest('Billing is not running for this agency today, so the fictional records can’t be made again. Change the package first.');
  if (!agency.name.trim()) throw badRequest('Name is required.');
  const [left] = await query<{ stuck: number }>(`select pc_clear_agency($1, $2) as stuck`, [agencyId, KEPT]);
  const roles = await query<{ key: string; id: string }>(`select key, id from role where agency_id = $1`, [agencyId]);
  invalidateAgencySetup(agencyId);
  await seedDemo(agencyId, Object.fromEntries(roles.map((r) => [r.key, r.id])));
  await consoleAudit(operator, { action: 'tenant.reset', area: 'tenants', agencyId, summary: `The fictional records of "${agency.name}" were reset${left?.stuck ? ` (${left.stuck} tables kept rows)` : ''}.`, agencySummary: 'SupportSync reset the fictional records.' });
}

const AGREEMENT_WORDS: Record<keyof Agreements, string> = { baaSignedOn: 'date of the business associate agreement', baaExhibits: 'exhibits of the business associate agreement', servicesReference: 'services agreement', servicesSignedOn: 'date of the services agreement', part2Reference: 'Part 2 clause', part2SignedOn: 'date of the Part 2 clause', textVendorSignedOn: 'date of the texting vendor agreement', textRegisteredOn: 'date the texting number was registered', textReviewedOn: 'date of the legal review of texting', emailVendorSignedOn: 'date of the email vendor agreement' };
export async function changeTenant(agencyId: string, patch: { kind?: TenantKind; baaReference?: string | null; orderReference?: string | null; endsOn?: string | null; graceDays?: number | null; status?: Status; reason?: string | null; name?: string; agreements?: Partial<Agreements> }, operator: Operator): Promise<void> {
  const agency = await loadAgency(agencyId);
  const info = platformInfo(agency);
  const reason = patch.reason?.trim() || null;
  const said: string[] = [];
  if (info.company && (patch.kind || patch.status || patch.baaReference !== undefined)) throw badRequest('This is SupportSync’s own workspace.');
  if (patch.kind && patch.kind !== info.kind) {
    if (!reason) throw badRequest('Reason is required.');
    const [members] = await operatorWork('figures', () => query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null and concat_ws(' ', first_name, last_name) not like '%ZZTEST%'`, [agencyId]));
    const [fictional] = await operatorWork('figures', () => query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null and concat_ws(' ', first_name, last_name) like '%ZZTEST%'`, [agencyId]));
    if (patch.kind === 'production' && ['demo', 'trial', 'practice'].includes(info.kind)) throw badRequest(`A ${info.kind} agency can’t become a production agency. Create a production agency and copy this setup into it.`);
    if (patch.kind === 'production' && fictional!.n) throw badRequest('This agency has fictional members. Create a production agency instead, so fictional and real records never mix.');
    if (patch.kind !== 'production' && members!.n) throw badRequest('This agency has member records, so it stays a production agency.');
    said.push(`kind changed from ${TENANT_KINDS[info.kind]} to ${TENANT_KINDS[patch.kind]}`);
  }
  if (patch.baaReference !== undefined && (patch.baaReference?.trim() || null) !== info.baaReference) {
    if (!patch.baaReference?.trim() && !reason) throw badRequest('Reason is required to remove the BAA reference.');
    said.push(patch.baaReference?.trim() ? `BAA ${patch.baaReference.trim()} recorded` : 'BAA reference removed');
  }
  if (patch.orderReference !== undefined && (patch.orderReference?.trim() || null) !== info.orderReference) said.push(`order reference ${patch.orderReference?.trim() || 'removed'}`);
  if (patch.endsOn !== undefined && patch.endsOn !== info.trialEndsOn) said.push(patch.endsOn ? `end date set to ${patch.endsOn}` : 'end date removed');
  if (patch.graceDays !== undefined && patch.graceDays !== info.graceDays) said.push(patch.graceDays === null ? 'ended packages stay readable' : `ended packages are hidden after ${patch.graceDays} days`);
  if (patch.status && patch.status !== agency.status) {
    // An open closing ends in Closed by its own steps and gives access back only when it is stopped: Active or Closed set here would contradict it.
    // Suspended and Read-only stay possible at once (a security problem); after the closing is stopped, access is restored here.
    if ((patch.status === 'active' || patch.status === 'closed') && (await query(`select 1 from pc_closing where agency_id = $1 and state = 'open'`, [agencyId])).length) throw badRequest(patch.status === 'active' ? 'This agency is being closed. Stop the closing under Closing to give access back.' : 'This agency is being closed. Finish the closing under Closing.');
    if (patch.status !== 'active' && !reason) throw badRequest('Reason is required.');
    said.push(patch.status === 'active' ? 'access restored' : `status set to ${STATUSES[patch.status].toLowerCase()}`);
  }
  if (patch.name && patch.name.trim() !== agency.name) said.push(`renamed to ${patch.name.trim()}`);
  const clean = (v: string | null | undefined) => v?.trim() || null; const agreed = { ...info.agreements, ...Object.fromEntries(Object.entries(patch.agreements ?? {}).map(([k, v]) => [k, clean(v)])) } as Agreements;
  const changed = (Object.keys(AGREEMENT_WORDS) as Array<keyof Agreements>).filter((k) => agreed[k] !== info.agreements[k]);
  for (const [ref, on] of [['servicesReference', 'servicesSignedOn'], ['part2Reference', 'part2SignedOn']] as const) if (changed.some((k) => k === ref || k === on) && Boolean(agreed[ref]) !== Boolean(agreed[on])) throw fieldError(agreed[ref] ? on : ref, agreed[ref] ? 'Date signed is required.' : 'Reference is required.');
  for (const k of ['baaSignedOn', 'servicesSignedOn', 'part2SignedOn', 'textVendorSignedOn', 'textRegisteredOn', 'textReviewedOn', 'emailVendorSignedOn'] as const) if (changed.includes(k) && agreed[k] && agreed[k]! > dayIn(agency.timezone, now())) throw fieldError(k, 'Date signed cannot be in the future.');
  if (changed.some((k) => info.agreements[k] && !agreed[k]) && !reason) throw badRequest('Reason is required to remove an agreement.');
  for (const k of changed) said.push(`${AGREEMENT_WORDS[k]} ${agreed[k] ? `set to ${k.endsWith('On') ? usDay(agreed[k]!) : agreed[k]}` : 'removed'}`);
  if (!said.length) return;
  const next = { ...agency.settings, platform: { ...info, agreements: agreed, ...(patch.kind ? { kind: patch.kind } : {}), ...(patch.baaReference !== undefined ? { baaReference: clean(patch.baaReference) } : {}) } };
  if (clauseMissing(next) && !clauseMissing(agency.settings)) throw badRequest('This agency uses Part 2 mode. Record the reference and date of the service organization clause (42 CFR Part 2) first.');
  await patchPlatformInfo(agencyId, {
    ...(changed.length ? { agreements: agreed } : {}),
    ...(patch.kind ? { kind: patch.kind } : {}), ...(patch.orderReference !== undefined ? { orderReference: patch.orderReference?.trim() || null } : {}), ...(patch.endsOn !== undefined ? { trialEndsOn: patch.endsOn } : {}), ...(patch.graceDays !== undefined ? { graceDays: patch.graceDays } : {}),
    ...(patch.baaReference !== undefined ? { baaReference: patch.baaReference?.trim() || null, baaRecordedBy: patch.baaReference?.trim() ? operator.user.name : null, baaRecordedAt: patch.baaReference?.trim() ? now().toISOString() : null } : {}),
    ...(patch.status ? { suspendedReason: patch.status === 'active' ? null : reason } : {}),
  });
  if (patch.status || patch.name) await query(`update agency set status = $2, name = $3, updated_at = $4 where id = $1`, [agencyId, patch.status ?? agency.status, patch.name?.trim() || agency.name, now()]);
  await consoleAudit(operator, { action: 'tenant.change', area: 'tenants', agencyId, summary: `${agency.name}: ${said.join(', ')}.`, reason, agencySummary: `SupportSync changed this agency: ${said.join(', ')}.` });
}

export async function revokeInvitation(agencyId: string, userId: string, operator: Operator): Promise<void> {
  await cancelInvitation(await adminCtx(agencyId, operator), { userId });
  await consoleAudit(operator, { action: 'tenant.invite', area: 'tenants', agencyId, summary: 'An invitation was revoked.' });
}

/** An account for a new Operator. The invitation is SupportSync's own, not an agency's, and by itself it opens nothing: what the person may do is their Operator account. */
export async function inviteOperator(operator: Operator, person: { name: string; email: string }): Promise<{ url: string; code: string | null }> {
  const { companyAgency } = await import('../sales/company.js'); const company = await companyAgency(); if (!company) throw badRequest('Set up Sales first, so that the invitation can come from SupportSync.');
  const [role] = await query<{ id: string }>(`select id from role where agency_id = $1 and key = 'outreach_marketing'`, [company.id]);
  const invitation = await inAgency(company.id, async () => addStaffMember(await adminCtx(company.id, operator), { ...person, roleId: role!.id }));
  return { url: `${publicBaseUrl()}/invite/${invitation.token}`, code: invitation.code };
}

export async function resendInvitation(agencyId: string, userId: string, operator: Operator): Promise<{ url: string; code: string | null }> {
  await loadAgency(agencyId); await assertMayOpen(operator, userId);
  const ctx = await adminCtx(agencyId, operator);
  const invitation = await renewInvitation(ctx, userId);
  const [user] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
  const url = `${publicBaseUrl()}/invite/${invitation.token}`;
  await consoleAudit(operator, { action: 'tenant.invite', area: 'tenants', agencyId, summary: `The invitation for ${user!.name} was sent again.` });
  return { url, code: invitation.code };
}

/** A new password link for an administrator of an agency whose email is held, to hand over. */
export async function passwordLink(agencyId: string, userId: string, operator: Operator): Promise<{ url: string; code: string }> {
  const [member] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, userId]);
  if (!member) throw notFound('Person');
  await assertMayOpen(operator, userId);
  if (await reachesOutside(agencyId, 'email')) throw badRequest('This agency sends real email. The person asks for a link with “Forgot password”.');
  const url = await handOverLink(userId); const code = await newCode(userId, agencyId, 'admin', operator.user.name, null);
  await consoleAudit(operator, { action: 'tenant.invite', area: 'tenants', agencyId, summary: `A password link for ${member.name} was made to hand over.` });
  return { url, code };
}

/** How many days before the end the owner asked to be told: seven unless the demo request says otherwise (SCRM-228). */
async function warnDaysOf(agencyId: string): Promise<number> {
  const [r] = await query<{ days: number | null }>(`select (details->>'warnDays')::int as days from pc_request where tenant_id = $1 and kind = 'demo' order by requested_at desc limit 1`, [agencyId]);
  return r?.days ?? 7;
}

/** Once a day: warns the owner some days before a demo ends, and pauses access on the day after its end date. */
export async function runTenantEndDates(at: Date = now()): Promise<{ warned: number; paused: number }> {
  const today = dayIn(DEFAULT_ZONE, at);
  const rows = await query<{ id: string; name: string; settings: Record<string, unknown> }>(`select id, name, settings from agency where status = 'active' and settings->'platform'->>'trialEndsOn' is not null and settings->'platform'->>'kind' in ('demo', 'trial', 'practice')`);
  let warned = 0; let paused = 0;
  for (const agency of rows) {
    const info = platformInfo(agency);
    if (info.trialEndsOn! < today) {
      await patchPlatformInfo(agency.id, { suspendedReason: `The ${info.kind} ended on ${usDay(info.trialEndsOn!)}.` });
      await query(`update agency set status = 'suspended', updated_at = $2 where id = $1`, [agency.id, at]);
      await consoleAudit(null, { action: 'tenant.ended', area: 'tenants', agencyId: agency.id, summary: `Access to "${agency.name}" was paused because its end date passed.`, agencySummary: 'Access was paused because the end date passed.' });
      paused++;
    } else if (info.prospectId && info.trialEndsOn === addDays(today, await warnDaysOf(agency.id))) {
      const [opp] = await query<{ agency_id: string; owner_id: string | null }>(`select agency_id, owner_id from o_opportunity where id = $1 and deleted_at is null`, [info.prospectId]);
      if (!opp) continue;
      const { createTask } = await import('../../clinical/common.js');
      const task = await createTask(await systemCtx(opp.agency_id), { subject: `Demo agency ends on ${usDay(info.trialEndsOn!)}: ${agency.name}`, assignee_id: opp.owner_id, due_date: addDays(today, 2), source: 'sales', source_key: `tenant_end:${agency.id}:${info.trialEndsOn}` });
      await query(`update o_task set opportunity_id = $2 where id = $1`, [task.id, info.prospectId]);
      warned++;
    }
  }
  return { warned, paused };
}

export async function listTenants(...input: Parameters<typeof runListTenants>) { return operatorWork('figures', () => runListTenants(...input)); }
async function runListTenants() {
  const rows = await query<{ id: string; name: string; slug: string; status: string; settings: Record<string, unknown>; created_at: Date; staff: number; members: number; last_seen: Date | null; cells: number; live: number; seats: number; seat_limit: number | null; bytes: string; alerts: number }>(
    `select a.id, a.name, a.slug, a.status, a.settings, a.created_at,
       (select count(*)::int from pc_seat s where s.agency_id = a.id and s.released_at is null) as seats, (select max::int from pc_limit l where l.agency_id = a.id and l.meter = 'seats' and l.dim = '') as seat_limit,
       (select coalesce(sum(size), 0) from doc_blob d where d.agency_id = a.id) as bytes, (select count(*)::int from pc_alert x where x.agency_id = a.id and x.state <> 'closed') as alerts,
       ${AGENCY_COUNTS.staff('a.id')} as staff, ${AGENCY_COUNTS.members('a.id')} as members,
       (select max(l.at) from audit_log l where l.agency_id = a.id and l.user_id is not null) as last_seen,
       (select count(*)::int from pc_cell c where c.agency_id = a.id) as cells, (select count(*)::int from pc_cell c where c.agency_id = a.id and c.production = 'on') as live
      from agency a where a.settings->'platform'->>'company' is distinct from 'true' order by lower(a.name)`);
  return rows.map(({ settings, bytes, ...a }) => { const info = platformInfo({ settings }); return { ...a, bytes: Number(bytes), kind: info.kind, copy_of: info.copyOf ? rows.find((x) => x.id === info.copyOf)?.name ?? null : null, company: info.company, baa: Boolean(info.baaReference), ends_on: info.trialEndsOn, package: (settings.entitlements as { packageKey?: string } | undefined)?.packageKey ?? null }; });
}

export async function tenantDetail(...input: Parameters<typeof runTenantDetail>) { return operatorWork('figures', () => runTenantDetail(...input)); }
async function runTenantDetail(agencyId: string) {
  const agency = await loadAgency(agencyId);
  const info = platformInfo(agency);
  const admins = await query<{ user_id: string; two_factor: boolean; passkey?: boolean } & Record<string, unknown>>(`select m.user_id, u.name, u.email, m.status, r.name as role, coalesce(u.two_factor_enabled, false) as two_factor, (select max(expires_at) from invitation i where i.agency_id = m.agency_id and i.email = u.email and i.accepted_at is null and i.revoked_at is null) as invitation_expires
    from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and 'agency_admin' = any(held_role_keys(m.agency_id, m.user_id)) and m.status <> 'deactivated' order by m.created_at`, [agencyId]);
  // A passkey is a second step of its own: whoever has one is not shown as having none.
  const withKeys = new Set((await queryAs<{ user_id: string }>('sign-in', `select distinct user_id from passkey where user_id = any($1)`, [admins.map((a) => a.user_id)])).map((k) => k.user_id));
  for (const a of admins) a.passkey = withKeys.has(a.user_id);
  const [counts] = await query<{ staff: number; members: number; claims: number; message_templates: number; document_templates: number }>(`select (select count(*)::int from o_message_template where agency_id = $1 and deleted_at is null) as message_templates, (select count(*)::int from o_document_template where agency_id = $1 and deleted_at is null) as document_templates, ${AGENCY_COUNTS.staff('$1')} as staff, ${AGENCY_COUNTS.members('$1')} as members, (select count(*)::int from o_claim where agency_id = $1 and deleted_at is null) as claims`, [agencyId]);
  const { settings, ...rest } = agency;
  return { agency: rest, info, emailHeld: !(await reachesOutside(agencyId, 'email')), entitlements: settings.entitlements ?? null, admins, counts };
}
