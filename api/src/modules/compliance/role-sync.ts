// Special permissions added with the compliance, workforce and funding modules. Agencies that
// existed before these modules get them on their standard roles once, at start-up. An agency that later
// removes one from a role keeps its choice: each permission is only ever handed out one time per agency.
import { lockOf, withoutCases } from '../../platform/staff-roles.js';
import { rightsBeside } from '../../platform/record-rights.js';
import { allObjects } from '../../platform/registry.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { roleTemplates } from '../../platform/default-roles.js';

export const MODULE_SPECIAL_PERMISSIONS = [
  'compliance.manage', 'compliance.review_withheld', 'compliance.legal_hold', 'privacy.grant_sensitive', 'privacy.access_review', 'safety.lift_hold', 'address.reveal', 'data.export_health', 'data.approve_export', 'data.approve_disposal',
  'workforce.manage', 'workforce.hr', 'time.manage', 'credentialing.manage', 'training.manage', 'grants.manage', 'grants.flag_review', 'funding.manage', 'grants.budget', 'contracts.manage', 'reports.approve',
  'foster.manage', 'foster.pay', 'meds.give', 'meds.inject', 'meds.manage', 'orders.sign', 'rx.prepare', 'rx.prescribe', 'rx.manage', 'dv.roster', 'notes.approve_funds',
  'eligibility.evidence', 'eligibility.medicare_number', 'eligibility.messages', 'authorization.link', 'billing.release_held', 'coverage.confirm_change', 'plan_files.send', 'plan_files.manage', 'intake.mailbox', 'reports.run_as', 'data.merge_members', 'task.extend', 'document.purge', 'forms.build', 'forms.publish', 'forms.assign', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'plan_form.reroute', 'episode.export_rows', 'portal.content', 'messaging.members', 'automation.build', 'automation.activate', 'resources.manage', 'partners.manage', 'reports.approve',
];

/** Which of the new permissions each standard role should gain. Pure, so it can be tested without a database. */
export function permissionsToGrant(roleKey: string, current: string[], fresh: string[]): string[] {
  const template = roleTemplates.find((t) => t.key === roleKey);
  if (!template) return [];
  return fresh.filter((p) => template.special.includes(p) && !current.includes(p));
}

export async function grantModulePermissions(): Promise<void> {
  // The standard description was once in British spelling; an agency's own wording is left alone.
  await query(`update role set description = replace(description, 'customisation', 'customization') where description = 'Manages users, roles, settings, payers and customisation. Sees everything.'`);
  const agencies = await query<{ id: string; settings: { knownSpecialPermissions?: string[] } | null }>(`select id, settings from agency`);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const known = agency.settings?.knownSpecialPermissions ?? [];
    const fresh = MODULE_SPECIAL_PERMISSIONS.filter((p) => !known.includes(p));
    if (!fresh.length) return;
    const roles = await query<{ id: string; key: string; permissions: string[]; no_cases: boolean }>(`select id, key, permissions, no_cases from role where agency_id = $1 and system`, [agency.id]);
    for (const role of roles) {
      const add = withoutCases(role, permissionsToGrant(role.key, role.permissions, fresh));
      if (add.length) await query(`update role set permissions = $2 where id = $1`, [role.id, [...role.permissions, ...add]]);
    }
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{knownSpecialPermissions}', $2::jsonb) where id = $1`, [agency.id, JSON.stringify([...known, ...fresh])]);
  });
}

/** Changing anybody's task came with editing tasks. A role the agency made, or changed, keeps that; only the untouched billing role starts without it. Once per agency. */
export async function keepTaskRights(): Promise<void> {
  await query(`update role r set permissions = r.permissions || 'task.edit_others'::text from agency a where a.id = r.agency_id and 'task.edit' = any(r.permissions) and not 'task.edit_others' = any(r.permissions) and not coalesce((a.settings->>'taskRightsKept')::boolean, false)
    and (r.key <> 'billing_specialist' or not r.system or exists (select 1 from setup_change s where s.agency_id = r.agency_id and s.kind = 'role' and s.item = r.id::text))`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{taskRightsKept}', 'true'::jsonb) where not coalesce((settings->>'taskRightsKept')::boolean, false)`);
}

/** Running a check once covered recording one by hand and reading the messages; editing authorizations and sending claims covered the rest. A role an agency made keeps what it could do; from then on the agency splits it as it likes. */
export async function keepEligibilityRights(): Promise<void> {
  const splits: Array<[string, string]> = [['eligibility.evidence', `'eligibility.run' = any(r.permissions)`], ['eligibility.messages', `'eligibility.run' = any(r.permissions)`], ['authorization.link', `'authorization.edit' = any(r.permissions)`],
    ['billing.release_held', `'billing.submit' = any(r.permissions)`], ['coverage.confirm_change', `'coverage.edit' = any(r.permissions) and r.permissions && array['notes.cosign', 'setup.agency']::text[]`]];
  for (const [permission, held] of splits) await query(`update role r set permissions = r.permissions || $1::text from agency a where a.id = r.agency_id and not r.system and not $1 = any(r.permissions) and ${held} and not coalesce((a.settings->>'eligibilityRightsKept')::boolean, false)`, [permission]);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{eligibilityRightsKept}', 'true'::jsonb) where not coalesce((settings->>'eligibilityRightsKept')::boolean, false)`);
}

/** Working on plan forms once meant finishing and sending them too. A role an agency made keeps what it could do; from then on the agency splits it as it likes. */
export async function keepPlanFormRoles(): Promise<void> {
  await query(`update role r set permissions = (select array_agg(distinct p) from unnest(r.permissions || array['plan_form.attest', 'plan_form.finalize']) p) from agency a where a.id = r.agency_id and not r.system and 'plan_form.edit' = any(r.permissions) and not coalesce((a.settings->>'planFormRolesKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{planFormRolesKept}', 'true'::jsonb) where not coalesce((settings->>'planFormRolesKept')::boolean, false)`);
}

/** Sending files to plans has its own right since plan files got their own workspace. A role an agency made that worked on them keeps what it could do. */
export async function keepPlanFileRoles(): Promise<void> {
  await query(`update role r set permissions = r.permissions || array['plan_files.send'] from agency a where a.id = r.agency_id and not r.system and 'exchange_file.create' = any(r.permissions) and not 'plan_files.send' = any(r.permissions) and not coalesce((a.settings->>'planFileRolesKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{planFileRolesKept}', 'true'::jsonb) where not coalesce((settings->>'planFileRolesKept')::boolean, false)`);
}

/** Approving a required report has its own right. Whoever could approve until now (agency setup or co-signing notes) keeps it; from then on the agency decides. */
export async function keepReportApprovers(): Promise<void> {
  await query(`update role r set permissions = r.permissions || array['reports.approve'] from agency a where a.id = r.agency_id and r.permissions && array['setup.agency', 'notes.cosign']::text[] and 'reports.view' = any(r.permissions) and not 'reports.approve' = any(r.permissions) and not coalesce((a.settings->>'reportApproversKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{reportApproversKept}', 'true'::jsonb) where not coalesce((settings->>'reportApproversKept')::boolean, false)`);
}

/** Editing a task once meant assigning, completing and canceling it too. A role an agency made keeps that; from then on the agency decides. */
export async function keepTaskRoles(): Promise<void> {
  await query(`update role r set permissions = (select array_agg(distinct p) from unnest(r.permissions || array['task.assign', 'task.complete', 'task.cancel']) p) from agency a where a.id = r.agency_id and not r.system and 'task.edit' = any(r.permissions) and not coalesce((a.settings->>'taskRolesKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{taskRolesKept}', 'true'::jsonb) where not coalesce((settings->>'taskRolesKept')::boolean, false)`);
}

/** Community Relations works with partners, not with the people they refer: a referral names a member and their needs. Taken off the standard role once per agency. */
export async function removeReferralsFromPartnerRole(): Promise<void> {
  await query(`update role r set permissions = coalesce((select array_agg(p) from unnest(r.permissions) p where p not like 'referral.%'), '{}') from agency a where a.id = r.agency_id and r.system and r.key = 'outreach_marketing' and not coalesce((a.settings->>'partnerRoleCleaned')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{partnerRoleCleaned}', 'true'::jsonb) where not coalesce((settings->>'partnerRoleCleaned')::boolean, false)`);
}

/** The intake mailbox was open to everybody who works referrals. From now on it is for intake (a message can be about any program): the roles that a program names for its intake keep it. */
export async function keepIntakeMailboxRoles(): Promise<void> {
  await query(`update role r set permissions = r.permissions || array['intake.mailbox'] from agency a where a.id = r.agency_id and not 'intake.mailbox' = any(r.permissions) and not coalesce((a.settings->>'intakeMailboxKept')::boolean, false) and exists (select 1 from o_program p where p.agency_id = r.agency_id and p.deleted_at is null and p.intake_role_ids ? r.id::text)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{intakeMailboxKept}', 'true'::jsonb) where not coalesce((settings->>'intakeMailboxKept')::boolean, false)`);
}

/** Reading what members send was once part of opening conversations. A role an agency made keeps it; from then on the agency decides. */
export async function keepPortalContentRoles(): Promise<void> {
  await query(`update role r set permissions = r.permissions || array['portal.content'] from agency a where a.id = r.agency_id and not r.system and 'conversation.view' = any(r.permissions) and not 'portal.content' = any(r.permissions) and not coalesce((a.settings->>'portalContentKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{portalContentKept}', 'true'::jsonb) where not coalesce((settings->>'portalContentKept')::boolean, false)`);
}

/** Customizing once included automation rules. A role an agency made keeps both; from then on the agency decides who builds rules and who turns them on. */
export async function keepAutomationRoles(): Promise<void> {
  await query(`update role r set permissions = (select array_agg(distinct p) from unnest(r.permissions || array['automation.build', 'automation.activate']) p) from agency a where a.id = r.agency_id and not r.system and 'setup.customize' = any(r.permissions) and not coalesce((a.settings->>'automationRolesKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{automationRolesKept}', 'true'::jsonb) where not coalesce((settings->>'automationRolesKept')::boolean, false)`);
}

/** Opening conversations once meant reading those about members. A role an agency made keeps that; from then on the agency decides. */
export async function keepMemberMessageRoles(): Promise<void> {
  await query(`update role r set permissions = r.permissions || array['messaging.members'] from agency a where a.id = r.agency_id and not r.system and 'conversation.view' = any(r.permissions) and not 'messaging.members' = any(r.permissions) and not coalesce((a.settings->>'memberMessagesKept')::boolean, false)`);
  await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{memberMessagesKept}', 'true'::jsonb) where not coalesce((settings->>'memberMessagesKept')::boolean, false)`);
}

/** Exporting was one right for everything, and printing and approving asked for none of their own. Now each record type has its own. Every role keeps, once, what it could do. */
export async function grantRecordRights(): Promise<void> {
  for (const a of await query<{ id: string }>(`insert into startup_step (key, agency_id) select 'record_rights', id from agency on conflict do nothing returning agency_id as id`)) await inAgency(a.id, async () => {
    for (const r of await query<{ id: string; key: string; based_on: string | null; permissions: string[]; no_cases: boolean }>(`select id, key, based_on, permissions, no_cases from role where agency_id = $1`, [a.id])) {
      const add = withoutCases(r, rightsBeside(r.permissions, allObjects())).filter((p) => !r.permissions.includes(p) && !lockOf(r, p));
      if (add.length) await query(`update role set permissions = $2 where id = $1`, [r.id, [...r.permissions, ...add]]);
    }
  });
}

/** The audit log was once open to supervisors. It is for the privacy officer, and for the administrator and an auditor with a reason. A role an agency made itself keeps what the agency gave it. */
export async function closeAuditToSupervisors(): Promise<void> {
  await query(`with todo as (insert into startup_step (key, agency_id) select 'audit_supervisor', id from agency on conflict do nothing returning agency_id) update role r set permissions = array_remove(r.permissions, 'audit.view') from todo where r.agency_id = todo.agency_id and r.system and r.key = 'supervisor'`);
}

/** Managing grants once meant their budgets and the funding sources too, managing staff meant the agency's contracts, and setting up the agency meant approving required reports. A role an agency made keeps what it could do. */
export async function keepFundingRoles(): Promise<void> {
  for (const [had, gets] of [['grants.manage', ['grants.budget', 'funding.manage']], ['workforce.manage', ['contracts.manage']], ['setup.agency', ['reports.approve']]] as const) await query(`with todo as (insert into startup_step (key, agency_id) select $1, id from agency on conflict do nothing returning agency_id)
    update role r set permissions = (select array_agg(distinct p) from unnest(r.permissions || $3::text[]) p) from todo where r.agency_id = todo.agency_id and not r.system and $2 = any(r.permissions)`, [`split_${had}`, had, gets]);
}

/** A safety hold is lifted by a supervisor or a safety administrator only (PLAT-160). The privacy officer and the administrator could once; either can be given the role of safety administrator as well. */
export async function leaveHoldsToSafety(): Promise<void> {
  await query(`with todo as (insert into startup_step (key, agency_id) select 'hold_lifters', id from agency on conflict do nothing returning agency_id) update role r set permissions = array_remove(r.permissions, 'safety.lift_hold') from todo where r.agency_id = todo.agency_id and r.key not in ('supervisor', 'safety_administrator') and coalesce(r.based_on, '') not in ('supervisor', 'safety_administrator')`);
}
