// Who owns which fact. One place writes it; every other area reads it, or asks the owner's function to change it. Taken from the connections map.
// `by` is the folder or file under api/src that may change the fact. `starts` may only give it its first value while making the record.
export interface Owned { fact: string; columns: string[]; by: string[]; starts?: string[]; owner: string }

export const OWNED: Owned[] = [
  { fact: 'Coverage in force', columns: ['o_coverage.status', 'o_coverage.effective_date', 'o_coverage.end_date', 'o_coverage.member_number_text'], by: ['modules/eligibility/'], starts: ['modules/crm/convert.ts', 'modules/exchange/inbound.ts', 'modules/intake/', 'modules/cards/', 'modules/edi/enrollment834.ts'], owner: 'Eligibility' },
  { fact: 'Coverage last verified', columns: ['o_coverage.last_verified_on', 'o_coverage.last_verified_result', 'o_coverage.last_check_id'], by: ['modules/eligibility/'], owner: 'Eligibility' },
  { fact: 'Coverage verified, as the case shows it', columns: ['o_episode.eligibility_verified_on'], by: ['modules/casework/engine.ts'], owner: 'Programs' },
  { fact: 'Lead care manager of the member, copied from the case', columns: ['o_member.care_manager_id', 'o_member.backup_care_manager_id'], by: ['modules/casework/'], owner: 'Members' },
  { fact: 'Lead care manager of the case', columns: ['o_episode.care_manager_id', 'o_episode.backup_care_manager_id'], by: ['modules/casework/', 'modules/programs/', 'modules/intake/inbox.ts'], starts: ['modules/foster/placements.ts'], owner: 'Members' },
  { fact: 'Stage of the case', columns: ['o_episode.stage', 'o_episode.enrolled_on', 'o_episode.closed_on', 'o_episode.closure_reason'], by: ['modules/casework/', 'modules/programs/', 'modules/foster/', 'modules/migration/'], owner: 'Programs' },
  { fact: 'Benefit dates of the case', columns: ['o_episode.benefit_start', 'o_episode.benefit_end'], by: ['modules/casework/', 'modules/programs/', 'modules/foster/'], owner: 'Programs' },
  { fact: 'Assessment and care plan due', columns: ['o_episode.assessment_due', 'o_episode.care_plan_due', 'o_episode.assessment_done', 'o_episode.care_plan_done'], by: ['modules/casework/', 'modules/programs/', 'modules/clinical/forms.ts', 'modules/clinical/careplans.ts'], owner: 'Programs' },
  { fact: 'Next reassessment', columns: ['o_form_response.next_due'], by: ['modules/clinical/forms.ts'], owner: 'Forms' },
  { fact: 'Active or inactive member', columns: ['o_member.status'], by: ['modules/casework/', 'modules/clinical/transitions.ts', 'modules/members/', 'modules/foster/'], starts: ['modules/crm/convert.ts', 'modules/exchange/inbound.ts', 'modules/intake/', 'modules/edi/enrollment834.ts'], owner: 'Members' },
  { fact: 'Agreement to texts and emails', columns: ['o_member.ok_text', 'o_member.ok_email'], by: ['modules/messaging/', 'modules/portal/service.ts'], starts: ['modules/crm/convert.ts', 'modules/intake/', 'modules/exchange/inbound.ts'], owner: 'Messaging' },
  { fact: 'Units used', columns: ['o_authorization.units_used'], by: ['modules/billing/lines.ts'], owner: 'Billing' },
  { fact: 'Decision on an authorization', columns: ['o_authorization.status', 'o_authorization.decision_on', 'o_authorization.units_authorized'], by: ['modules/casework/', 'modules/exchange/proposals.ts'], starts: ['modules/exchange/inbound.ts'], owner: 'Eligibility' },
  { fact: 'Charge', columns: ['o_service_line.status', 'o_service_line.balance', 'o_service_line.charge', 'o_service_line.units'], by: ['modules/billing/'], owner: 'Billing' },
  { fact: 'Claim', columns: ['o_claim.status', 'o_claim.balance', 'o_claim.total_paid', 'o_claim.total_adjusted', 'o_claim.written_off'], by: ['modules/billing/'], owner: 'Billing' },
  { fact: 'Signed note', columns: ['o_note.status', 'o_note.signed_at', 'o_note.signed_by'], by: ['modules/clinical/'], owner: 'Clinical' },
  { fact: 'Signed form', columns: ['o_form_response.status', 'o_form_response.signed_at'], by: ['modules/clinical/', 'modules/forms/'], owner: 'Forms' },
  { fact: 'Consent in force', columns: ['o_consent.status', 'o_consent.revocation_received_on'], by: ['modules/clinical/consents.ts', 'objects/clinical.ts'], owner: 'Forms' },
  { fact: 'Care plan in force', columns: ['o_care_plan.status', 'o_care_plan.approved_at'], by: ['modules/clinical/'], owner: 'Clinical' },
  { fact: 'Appointment', columns: ['o_calendar_event.status', 'o_calendar_event.start_at', 'o_calendar_event.end_at'], by: ['modules/scheduling/'], starts: ['modules/clinical/group-notes.ts'], owner: 'Calendar' },
  { fact: 'Referral decision', columns: ['o_referral.status', 'o_referral.decided_at'], by: ['modules/intake/'], starts: ['modules/crm/convert.ts', 'modules/exchange/inbound.ts', 'modules/programs/decisions.ts'], owner: 'Members' },
  { fact: 'Referral status sent to the plan', columns: ['referral_status_entry.status'], by: ['modules/intake/loop.ts'], owner: 'Members' },
  { fact: 'Outgoing referral', columns: ['o_referral_out.loop_status', 'o_referral_out.status_history'], by: ['modules/clinical/referrals.ts'], owner: 'Clinical' },
  { fact: 'Supervisor', columns: ['o_staff_profile.supervisor_id'], by: ['modules/workforce/'], owner: 'Workforce' },
  { fact: 'Clocked hours', columns: ['o_time_entry.start_at', 'o_time_entry.end_at', 'o_time_entry.status'], by: ['modules/time/'], owner: 'Workforce' },
  { fact: 'Time off', columns: ['o_time_off_request.status'], by: ['modules/workforce/'], owner: 'Workforce' },
  { fact: 'Approval', columns: ['approval_request.status'], by: ['modules/workflow/approvals.ts'], owner: 'Programs' },
  { fact: 'Review of someone’s work', columns: ['o_review_item.status'], by: ['modules/clinical/'], owner: 'Clinical' },
  { fact: 'Family, guardian, helper', columns: ['o_member_contact.is_guardian', 'o_member_contact.phone', 'o_member_contact.is_emergency'], by: ['modules/members/', 'modules/portal/'], starts: ['modules/foster/placements.ts', 'modules/exchange/inbound.ts'], owner: 'Members' },
  { fact: 'Request for records', columns: ['o_records_request.status'], by: ['modules/compliance/', 'modules/portal/releases.ts'], owner: 'Compliance' },
  { fact: 'Disclosure', columns: ['o_disclosure.member_id'], by: ['modules/compliance/', 'modules/clinical/consents.ts'], owner: 'Compliance' },
];

/** Second writers that stand today, each handed to the area named. The test fails on any other one, and also when one of these is gone, so that the list only gets shorter. */
export const OPEN_WRITERS: Array<{ column: string; file: string; owner: string; why: string }> = [
  { column: 'o_coverage.effective_date', file: 'modules/casework/engine.ts', owner: 'Eligibility', why: 'Fills empty coverage dates from an answer; eligibility/apply.ts applies answers.' },
  { column: 'o_coverage.end_date', file: 'modules/casework/engine.ts', owner: 'Eligibility', why: 'The same.' },
  { column: 'o_authorization.units_authorized', file: 'modules/billing/auth-request.ts', owner: 'Eligibility', why: 'The electronic request writes the decision itself.' },
  { column: 'o_referral.decided_at', file: 'modules/casework/engine.ts', owner: 'Members', why: 'The case dates the decision of the referral; intake/inbox.ts decides it.' },
  { column: 'o_authorization.status', file: 'modules/billing/auth-request.ts', owner: 'Eligibility', why: 'The electronic request writes the decision itself.' },
  { column: 'o_authorization.decision_on', file: 'modules/billing/auth-request.ts', owner: 'Eligibility', why: 'The electronic request writes the decision itself.' },
  { column: 'o_authorization.status', file: 'modules/planforms/hand.ts', owner: 'Eligibility', why: 'A plan form sent by hand writes “submitted” itself.' },
  { column: 'o_authorization.decision_on', file: 'modules/exchange/inbound.ts', owner: 'Eligibility', why: 'A plan file changes a proposal that already exists.' },
  { column: 'o_service_line.status', file: 'modules/clinical/note-corrections.ts', owner: 'Billing', why: 'Voids a charge itself; billing/lines.ts has setNonBillable.' },
  { column: 'o_calendar_event.status', file: 'modules/portal/wired.ts', owner: 'Calendar', why: '“I’m here” and “confirm” write the appointment themselves; scheduling has the action.' },
];

/** Two things that do the same job under two names. The test finds them by title; these stand today. */
export const OPEN_DOUBLES: Array<{ names: [string, string]; owner: string; why: string }> = [
  { names: ['comment_on_document', 'add_document_comment'], owner: 'Forms', why: 'Comments on a care plan or note, and comments on a file: two stores and two screens.' },
  { names: ['resolve_comment', 'resolve_document_comment'], owner: 'Forms', why: 'The same two stores.' },
];
