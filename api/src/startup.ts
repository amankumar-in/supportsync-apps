// What the server does once at every start, after the tables are there or, for a few long steps, right after it began to answer (`later`): setup that came with a newer version reaches the agencies that existed before it, and old data takes its new form.
// Each step is safe to run again. A step that fails never keeps the server from starting, and never passes unseen: the log names it, the console opens an alert (health.ts, `start:<key>`), and
// test/startup.db.test.ts runs them all and accepts no failure. The files are loaded here at once and not step by step, because a file that registers a table must be loaded before the tables are made.
import { subjectsWithoutNumbers } from './modules/tasks/plain-subjects.js';
import { shortWordsOnFile } from './modules/tasks/on-file.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { moveSignInSecrets } from './auth/secret-change.js';
import { rewrapAgencyKeys } from './modules/migration/agency-key.js';
import { keysWithoutIds } from './modules/exchange/keys.js';
import { moveFilesOut } from './platform/files-moved.js';
import { sealStoredValues } from './platform/sealed-values.js';
import { freeTextOn } from './modules/messaging/settings.js';
import { countSignedSessions } from './modules/workforce/supervision.js';
import { query } from './db/client.js';
import { startMark } from './db/start-mark.js';
import { now } from './lib/clock.js';
import { repairClaimMoney, repairOldBillingTasks } from './modules/billing/old-tasks.js';
import { repairRemittanceDates } from './modules/billing/remittance-dates.js';
import { repairProgramRequirements } from './modules/casework/program-repair.js';
import { markAreasWithoutNeed, removePartsOfDeletedPlans } from './modules/clinical/careplans.js';
import { moveGroupsToCalendar } from './modules/clinical/group-notes.js';
import { ensureCodes } from './modules/clinical/icd10.js';
import { ensurePlanLibrary } from './modules/clinical/plan-start.js';
import { ensureStarterConsentForms, fillKnownEverywhere, renameMemberWebsite } from './modules/consents/forms.js';
import { prepareCrm } from './modules/crm/start.js';
import { ensureRetention } from './modules/compliance/keeping.js';
import { fillAcceptanceDates, moveReferralPaths } from './modules/clinical/referrals.js';
import { adoptAgreements } from './modules/partners/agreements.js';
import { ensureNeeds } from './modules/resources/needs.js';
import { adoptPortalRequests } from './modules/compliance/member-app.js';
import { completeStandardRoles } from './modules/setup/standard-roles.js';
import { closeAuditToSupervisors, leaveHoldsToSafety, grantModulePermissions, keepPlanFormRoles, keepPlanFileRoles, keepReportApprovers, removeReferralsFromPartnerRole, keepPortalContentRoles, keepAutomationRoles, grantRecordRights, keepIntakeMailboxRoles, keepEligibilityRights, keepMemberMessageRoles, keepTaskRoles, keepFundingRoles } from './modules/compliance/role-sync.js';
import { grantExportOfHealthLeads, grantImportPermissions } from './modules/imports/permissions.js';
import { removeAuditorsFromChat } from './modules/messaging/chat.js';
import { moveDiscreet } from './modules/messaging/discreet.js';
import { fillAgreements, moveSafePhones } from './modules/messaging/agreements.js';
import { fillLinkCopies } from './modules/messaging/service.js';
import { restoreEngagement } from './modules/casework/engagement.js';
import { moveOldAppMessages } from './modules/messaging/member-app.js';
import { syncCatalog } from './modules/platform-console/catalog-sync.js';
import { ensureFirstOperator } from './modules/platform-console/first-operator.js';
import { translateDemoPage } from './modules/platform-console/sales/company.js';
import { grantFromServer, removeFromServer } from './modules/platform-console/server-operator.js';
import { demoHoursFromServer } from './modules/platform-console/server-demo-hours.js';
import { clearAutoClose } from './modules/messaging/settings.js';
import { moveNumbers } from './modules/messaging/numbers.js';
import { moveReminderWords } from './modules/scheduling/member-words.js';
import { ensureStarterAppointmentTypes } from './modules/scheduling/starter.js';
import { moveRuleTemplates } from './modules/workflow/messages.js';
import { adoptOpenInvitations } from './modules/workforce/access.js';
import { closeRemovedAreas } from './modules/workforce/removed-areas.js';
import { adoptTimeOff } from './modules/workforce/time-off.js';
import { markRestrictedScores } from './modules/clinical/forms.js';
import { tagsCatchUp } from './modules/security/sensitive-records.js';
import { endAskedTasks } from './modules/casework/authorization.js';
import { nameWorkflowTasks } from './modules/workflow/task-names.js';
import { joinComments } from './modules/documents/comments.js';
import { limitsOnFile } from './modules/tasks/limit-keeping.js';
import { namesOnFile } from './modules/tasks/name-keeping.js';
import { joinSameWork } from './modules/tasks/same-work.js';
import { joinOwnFunds } from './modules/time/funding.js';
import { countBroadcasts } from './modules/messaging/broadcast.js';
import { sortBlockers } from './modules/billing/lines.js';
import { factsChanged, settleEverywhere } from './platform/facts.js';
import { repairSignatureNames } from './platform/signatures.js';

export interface StartStep { key: string; /** What is not done when it fails, for the log and the console. */ failed: string; run: () => Promise<unknown>;
  /** A step runs before the server answers anybody, so that nobody reads data that is half moved. Only a long one that moves nothing runs right after: `later` says what people see until it is done.
   *  `first` still puts it before the answer when it finds that this release changed what the step works out. */ later?: string; first?: () => Promise<boolean> }
export const START_STEPS: StartStep[] = [
  { key: 'sign_in_secrets', failed: 'Authenticator apps could not be moved to the new sign-in secret', run: moveSignInSecrets },
  { key: 'agency_keys', failed: 'Older keys of agencies could not be wrapped again', run: rewrapAgencyKeys },
  // Before anything else reads a row whose file now lies in the file store.
  { key: 'files_moved', failed: 'Files could not be moved out of the database', run: moveFilesOut },
  { key: 'sealed_values', failed: 'Stored numbers of members could not be encrypted', run: sealStoredValues },
  { key: 'plan_file_keys', failed: 'Medi-Cal numbers could not be taken out of the keys of plan files', run: keysWithoutIds },
  { key: 'restricted_records', failed: 'Records of restricted cases could not get their tags', run: tagsCatchUp },
  { key: 'task_subjects', failed: 'Tasks could not get their sentence without a record number', run: subjectsWithoutNumbers },
  { key: 'restricted_scores', failed: 'Scores made from restricted answers could not be marked', run: markRestrictedScores },
  { key: 'deleted_plan_parts', failed: 'Goals of deleted care plans could not be removed', run: removePartsOfDeletedPlans },
  { key: 'comments', failed: 'Comments on files could not be joined with the other comments', run: joinComments },
  { key: 'crm', failed: 'Older leads and campaigns could not be prepared', run: prepareCrm },
  // Permissions that came with later modules (grants, workforce and so on) reach the standard roles of agencies made before them.
  { key: 'module_permissions', failed: 'Module permissions could not be granted', run: grantModulePermissions },
  { key: 'audit_supervisor', failed: 'The audit log could not be closed to supervisors', run: closeAuditToSupervisors },
  { key: 'hold_lifters', failed: 'Lifting safety holds could not be left to supervisors and safety administrators', run: leaveHoldsToSafety },
  { key: 'partner_role', failed: 'Referrals could not be taken from the partner role', run: removeReferralsFromPartnerRole },
  { key: 'plan_form_roles', failed: 'Roles for plan forms could not be kept', run: keepPlanFormRoles },
  { key: 'plan_file_roles', failed: 'Roles for plan files could not be kept', run: keepPlanFileRoles },
  { key: 'report_approvers', failed: 'Roles that approve reports could not be kept', run: keepReportApprovers },
  { key: 'intake_mailbox_roles', failed: 'Roles for the intake mailbox could not be kept', run: keepIntakeMailboxRoles },
  { key: 'eligibility_rights', failed: 'Roles could not keep their eligibility rights', run: keepEligibilityRights },
  { key: 'task_roles', failed: 'Roles for tasks could not be kept', run: keepTaskRoles },
  { key: 'funding_roles', failed: 'Roles for funding and contracts could not be kept', run: keepFundingRoles },
  { key: 'member_message_roles', failed: 'Roles for member messages could not be kept', run: keepMemberMessageRoles },
  { key: 'portal_content_roles', failed: 'Roles for member website content could not be kept', run: keepPortalContentRoles },
  { key: 'automation_roles', failed: 'Roles for automation rules could not be kept', run: keepAutomationRoles },
  { key: 'record_rights', failed: 'Rights per record type could not be given', run: grantRecordRights },
  { key: 'auditor_chat', failed: 'Outside auditors could not be taken out of staff chat', run: () => removeAuditorsFromChat() },
  { key: 'group_sessions', failed: 'Group sessions could not be moved to the calendar', run: () => moveGroupsToCalendar() },
  { key: 'plan_areas', failed: 'Care plan areas without a need could not be marked', run: markAreasWithoutNeed },
  { key: 'import_permissions', failed: 'Import permissions could not be granted', run: grantImportPermissions },
  { key: 'lead_export_health', failed: 'The permission to export leads with health information could not be granted', run: grantExportOfHealthLeads },
  // After every step that moves a permission or takes one away.
  { key: 'standard_roles', failed: 'New permissions could not be added to the standard roles', run: completeStandardRoles },
  { key: 'catalog', failed: 'New modules could not be added to packages', run: syncCatalog },
  { key: 'removed_areas', failed: 'Removed areas could not be closed', run: closeRemovedAreas },
  { key: 'plan_library', failed: 'The care plan library could not be made', run: () => ensurePlanLibrary() },
  { key: 'consent_forms', failed: 'Starter consent forms could not be added', run: () => ensureStarterConsentForms() },
  { key: 'consent_blanks', failed: 'The blanks of consent forms could not be filled in from the agency’s records', run: fillKnownEverywhere },
  { key: 'website_name', failed: 'The member website could not be renamed in consent wording', run: renameMemberWebsite },
  { key: 'app_messages', failed: 'Older member website messages could not be moved to the Inbox', run: moveOldAppMessages },
  { key: 'conversation_links', failed: 'Episodes of older conversations could not be filled in', run: fillLinkCopies },
  { key: 'agreements', failed: 'Agreements to texts and email could not be written', run: fillAgreements },
  { key: 'safe_phones', failed: 'Safe phone numbers could not be moved to the member', run: moveSafePhones },
  { key: 'engagement', failed: 'Older engagement statuses could not be restored', run: restoreEngagement },
  { key: 'discreet', failed: 'Discreet notifications could not be moved to the member', run: moveDiscreet },
  { key: 'rule_templates', failed: 'Message templates of automation rules could not be moved', run: moveRuleTemplates },
  { key: 'reminder_words', failed: 'Reminder wording could not be moved to message templates', run: moveReminderWords },
  { key: 'free_texts', failed: 'Staff-typed texts could not be turned on', run: freeTextOn },
  { key: 'text_numbers', failed: 'The texting numbers could not be moved out of the sending rules', run: moveNumbers },
  { key: 'auto_close', failed: 'Closing conversations by themselves could not be turned off', run: clearAutoClose },
  { key: 'signature_names', failed: 'Names of signatures could not be repaired', run: () => repairSignatureNames() },
  { key: 'billing_tasks', failed: 'Old billing tasks could not be repaired', run: repairOldBillingTasks },
  { key: 'claim_money', failed: 'Balances of replaced claims could not be repaired', run: repairClaimMoney },
  { key: 'remittance_dates', failed: 'Remittance dates could not be repaired', run: repairRemittanceDates },
  { key: 'program_requirements', failed: 'Requirements of other programs could not be corrected', run: repairProgramRequirements },
  { key: 'appointment_types', failed: 'Starter appointment types could not be made', run: ensureStarterAppointmentTypes },
  { key: 'open_invitations', failed: 'Open invitations could not be given staff records', run: adoptOpenInvitations },
  { key: 'time_off', failed: 'Out of office entries could not be made time off requests', run: adoptTimeOff },
  { key: 'supervision_hours', failed: 'Signed supervision sessions could not be added to the hours', run: countSignedSessions },
  { key: 'first_operator', failed: 'The first Operator could not be set', run: ensureFirstOperator },
  { key: 'server_operator', failed: 'The Operator of the server setting could not be added', run: grantFromServer },
  { key: 'server_operator_removal', failed: 'The Operator of the server setting could not be removed', run: removeFromServer },
  { key: 'server_demo_hours', failed: 'The demo hours of the server setting could not be set', run: demoHoursFromServer },
  { key: 'demo_page', failed: 'The demo booking page could not be translated', run: translateDemoPage },
  { key: 'portal_requests', failed: 'Records requests from the member website could not be moved', run: adoptPortalRequests },
  { key: 'retention_schedule', failed: 'The retention schedule could not be made', run: () => ensureRetention() },
  { key: 'referral_paths', failed: 'Older outgoing referrals could not be given their status', run: moveReferralPaths },
  { key: 'referral_acceptance', failed: 'Older outgoing referrals could not be given their acceptance date', run: fillAcceptanceDates },
  { key: 'partner_agreements', failed: 'Agreements of organizations could not be made records', run: adoptAgreements },
  { key: 'need_categories', failed: 'Starter need categories could not be made', run: () => ensureNeeds() },
  // Copies of facts on other records (platform/facts.ts), after every step that moves such a record. What a person entered by hand is kept first, agency by agency; where that fails, nothing of the agency is touched.
  { key: 'kept_facts', failed: 'Facts kept on cases and authorizations could not be worked out again', run: settleEverywhere, later: 'The copies as the last server left them, each one right for its time', first: factsChanged },
  { key: 'asked_requests', failed: 'Tasks for authorization requests that were already decided could not be closed', run: endAskedTasks },
  { key: 'own_funds', failed: 'The agency’s own funds, listed twice, could not be joined', run: joinOwnFunds },
  { key: 'broadcast_counts', failed: 'Older broadcasts could not be counted again', run: countBroadcasts },
  // Before the same work is joined, because a workflow may close or open tasks here.
  { key: 'workflow_task_names', failed: 'Tasks of workflows could not be named', run: () => onceFor('workflow_task_names', ['modules/workflow/task-names', 'modules/workflow/runtime', 'modules/workflow/runtime-approval', 'modules/workflow/definitions', 'modules/workflow/templates/cencal-ecm.json', 'modules/workflow/templates/index', 'modules/tasks/same-work'], nameWorkflowTasks), later: 'Tasks in the words of the edition before; each case is brought up in one step of its own' },
  { key: 'same_work', failed: 'Tasks that ask for the same work could not be joined', run: joinSameWork, later: 'Two tasks for the same work, as before' },
  // After the workflows named theirs.
  { key: 'task_short_words', failed: 'Open tasks could not be given their short words', run: () => onceFor('task_short_words', ['modules/tasks/on-file', 'modules/tasks/earlier-sentences'], shortWordsOnFile), later: 'The full sentence of such a task, as before' },
  // After the same work is joined: a task that stands after the last day of its case comes forward to it.
  { key: 'task_limits', failed: 'Tasks due after the last day of their case could not be corrected', run: limitsOnFile, later: 'A task that is due after the last day of its case, as before' },
  { key: 'task_names', failed: 'Open tasks could not be given the name a member goes by', run: namesOnFile, later: 'The legal first name in the sentence of such a task, as before' },
  // After the facts, because a check reads them.
  { key: 'blockers', failed: 'Held charges could not be sorted by what holds them', run: sortBlockers },
  // The diagnosis codes that ship with the product, once per edition.
  { key: 'diagnosis_codes', failed: 'Diagnosis codes could not be loaded', run: ensureCodes, later: 'The diagnosis codes of the edition before' },
];

export interface StartFailure { key: string; failed: string; error: unknown }
/** Which steps run now: those before the first answer, or the rest. */
export async function startStepsNow(): Promise<{ first: StartStep[]; later: StartStep[] }> {
  const wait = await Promise.all(START_STEPS.map(async (s) => Boolean(s.later) && !(await s.first?.()))); return { first: START_STEPS.filter((_, i) => !wait[i]), later: START_STEPS.filter((_, i) => wait[i]) };
}

/** Long work that a start repeats only when one of the files that decide its result changed, or an agency became active. The files are named from `src`, without their ending. A run that fails leaves no mark, so the next start does it again. */
async function onceFor(key: string, files: string[], run: () => Promise<unknown>): Promise<unknown> {
  const hash = createHash('sha256').update(JSON.stringify(await query(`select id from agency where coalesce(status, 'active') = 'active' order by id`)));
  for (const f of files) { const at = (end: string) => readFile(new URL(`./${f}${end}`, import.meta.url)); hash.update(await (f.endsWith('.json') ? at('') : at('.js').catch(() => at('.ts')))); }
  const mark = hash.digest('hex').slice(0, 20); if ((await startMark(key)) === mark) return 'unchanged';
  const done = await run(); await startMark(key, mark); return done;
}

/** Runs the steps in order and answers which failed. Each result stands in the console's checks, so an alert closes by itself after a start that went well. */
export async function runStartSteps(log: { error: (o: unknown, m: string) => void; info?: (m: string) => void }, steps: StartStep[] = START_STEPS): Promise<StartFailure[]> {
  const failures: StartFailure[] = [];
  const one = async (s: StartStep) => {
    let error: unknown = null; try { const said = await s.run(); const setting = { server_operator: 'OPERATOR_GRANT', server_operator_removal: 'OPERATOR_REMOVE', server_demo_hours: 'DEMO_HOURS' }[s.key]; if (setting && said !== 'none') log.info?.(`${setting}: ${String(said)}`); } catch (e) { error = e ?? new Error('Unknown'); }
    if (error) { failures.push({ key: s.key, failed: s.failed, error }); log.error(error, s.failed); }
    await query(`insert into pc_check (name, agency_id, ok, n, detail, at) values ($1, null, $2, null, $3, $4) on conflict (name, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set ok = excluded.ok, detail = excluded.detail, at = excluded.at`,
      [`start:${s.key}`, !error, error ? s.failed : null, now()]).catch((e: unknown) => log.error(e, `The result of the start step ${s.key} could not be kept`));
  };
  for (const s of steps) await one(s);
  return failures;
}
