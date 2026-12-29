// Compliance registers: grievances and appeals, member incident reports, privacy incidents, records requests,
// corrective actions, and the compliance program (duties, policies, legal holds, retention, access reviews).
// Workflows follow docs/requirements/17-compliance.md. The leading products are RLDatix and Symplr for incidents and
// grievances, and MRO and Epic Release of Information for records requests.
// Nothing here appears on the member's chart or timeline: a complaint must not change how a member is treated.
import { An } from '../lib/words.js';
import { isSystemWrite } from './clinical.js';
import { area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, text, url, user } from './helpers.js';
import { mustBeFictional, platformInfo } from '../modules/platform-console/tenant-info.js';
import { defineObject, getObject, definePicklist as list } from '../platform/registry.js';
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import type { Ctx } from '../lib/context.js';
import type { FieldDef, ObjectHooks, RecordRow } from '../platform/types.js';
import { protectedInfoIn } from '../modules/compliance/rules.js';
import { clockFields } from '../modules/compliance/clocks.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Lists -----
list('grievance_kind', 'Grievance type', [c('grievance', 'Grievance'), c('appeal', 'Appeal')], true);
list('grievance_status', 'Grievance status', [c('received', 'Received', 'blue'), c('acknowledged', 'Acknowledged', 'gold'), c('under_review', 'Under review', 'gold'), c('with_plan', 'With health plan', 'geekblue'), c('next_level', 'Hearing or outside review', 'purple'), c('resolved', 'Resolved', 'green'), c('closed', 'Closed', 'default', true)], true);
list('grievance_priority', 'Priority', [c('standard', 'Standard'), c('expedited', 'Expedited', 'red')], true);
list('grievance_category', 'Grievance category', ['Quality of care', 'Access to services', 'Staff conduct', 'Privacy', 'Discrimination', 'Language or interpreter', 'Disability access', 'Billing', 'Service denied, reduced or ended', 'Facility', 'Other']);
list('grievance_outcome', 'Outcome', [c('substantiated', 'Substantiated', 'orange'), c('partly_substantiated', 'Partly substantiated', 'gold'), c('not_substantiated', 'Not substantiated'), c('withdrawn', 'Withdrawn'), c('referred', 'Referred to health plan', 'blue'), c('overturned', 'Appeal granted', 'green'), c('partly_overturned', 'Appeal granted in part', 'gold'), c('dismissed', 'Dismissed'), c('upheld', 'Decision upheld')]);
// Who decides a complaint that a health plan keeps for itself, and the levels after the plan's own decision (42 CFR 438.402, 438.408 and 422.592).
list('grievance_filer', 'Filed with the health plan by', [c('member', 'The member, with agency help'), c('agency', 'The agency, for the member')], true);
list('appealed_decision', 'Decision appealed', [c('denied', 'Service denied'), c('reduced', 'Service reduced'), c('ended', 'Service ended'), c('payment', 'Payment denied'), c('other', 'Other')], true);
list('continue_services', 'Continue services during the appeal', [c('asked', 'Asked for'), c('not_asked', 'Not asked for'), c('continuing', 'Services continue', 'green'), c('refused', 'Refused by the health plan', 'orange')], true);
list('appeal_level', 'Appeal level', [c('health_plan', 'Health plan'), c('state_hearing', 'State hearing'), c('independent_medical_review', 'Independent medical review'), c('medicare_review', 'Medicare independent review')], true);
list('compliance_method', 'Method', ['Phone call', 'In person', 'Mail', 'Email', 'Fax', { value: 'member_app', label: 'Member website' }, 'Through a helper', 'Other']);
list('incident_status', 'Incident status', [c('draft', 'Draft'), c('submitted', 'Supervisor review', 'blue'), c('compliance_review', 'Compliance review', 'gold'), c('returned', 'Returned', 'orange'), c('closed', 'Closed', 'default', true)], true);
list('incident_type', 'Incident type', ['Fall or injury', 'Medical emergency', 'Medication error', 'Death', 'Suicide attempt or self-harm', 'Overdose', 'Assault or threat', 'Abuse, neglect or exploitation', 'Missing member', 'Property loss or damage', 'Vehicle accident', 'Infection or exposure', 'Service interruption', 'Other']);
list('incident_severity', 'Severity', [c('minor', 'Minor'), c('moderate', 'Moderate', 'gold'), c('major', 'Major', 'orange'), c('critical', 'Critical', 'red')], true);
list('incident_place', 'Place', ['Member’s home', 'Agency site', 'Community', 'Vehicle', 'Health care facility', 'Telehealth', 'Other']);
list('compliance_yes_no', 'Answer', [c('yes', 'Yes'), c('no', 'No'), c('undecided', 'Not decided', 'gold')], true);
list('privacy_stage', 'Privacy incident status', [c('reported', 'Reported', 'blue'), c('triage', 'Triage', 'gold'), c('contained', 'Contained', 'geekblue'), c('assessment', 'Risk assessment', 'gold'), c('notices', 'Notices', 'orange'), c('review', 'Post-incident review', 'purple'), c('closed', 'Closed', 'default', true)], true);
list('privacy_category', 'Privacy incident category', ['Sent to the wrong person', 'Seen by the wrong person', 'Shared without consent or other legal basis', 'Lost or stolen device', 'Lost or stolen paper', 'Shared account or password', 'Phishing or malware', 'System outage', 'Vendor incident', 'Improper disposal', 'Attempt, no access', 'Other']);
list('privacy_severity', 'Severity', [c('1', '1 Critical', 'red'), c('2', '2 High', 'orange'), c('3', '3 Medium', 'gold'), c('4', '4 Low')], true);
list('privacy_risk', 'Risk level', [c('low', 'Low'), c('medium', 'Medium', 'gold'), c('high', 'High', 'red')], true);
// 45 CFR 164.402: a breach is presumed unless the risk assessment shows a low probability of compromise, or one of three exceptions applies.
list('privacy_decision', 'Breach decision', [c('breach', 'Breach', 'red'), c('low_probability', 'Low probability of compromise'), c('exception', 'Exception applies'), c('not_breach', 'Not a breach')], true);
list('privacy_exception', 'Breach exception', [c('good_faith', 'Unintentional access by staff in good faith'), c('inadvertent', 'Inadvertent disclosure between authorized people'), c('not_retained', 'Recipient could not have kept the information')], true);
list('containment_action', 'Containment action', [c('sessions_ended', 'Sessions ended'), c('password_reset', 'Password or credential revoked'), c('integration_off', 'Integration turned off'), c('device_locked', 'Device locked or wiped'), c('return_asked', 'Recipient asked to return or destroy'), c('destruction_confirmed', 'Destruction confirmed by recipient'), c('retrieved', 'Information retrieved'), c('access_removed', 'Access removed'), c('other', 'Other')]);
list('delay_form', 'Law enforcement request', [c('written', 'In writing'), c('oral', 'Spoken')], true);
list('outside_method', 'Method sent', [c('plan_portal', 'Website or portal'), c('secure_email', 'Secure email'), c('email', 'Email'), c('phone', 'Phone'), c('fax', 'Fax'), c('mail', 'Mail'), c('in_person', 'In person')], true);
list('concern_from', 'Reported by', [c('staff', 'Staff'), c('member', 'Member'), c('family', 'Family or helper'), c('outside', 'Someone outside the agency')], true);
list('grievance_handling', 'Grievances decided by', [c('plan', 'Health plan'), c('agency', 'Agency')], true);
list('privacy_notice_to', 'Outside notice', [c('hhs', 'Federal regulator (HHS)'), c('ag', 'California Attorney General'), c('state', 'State agency'), c('plan', 'Health plan'), c('owner', 'Owner of the data'), c('media', 'Media'), c('other', 'Other')], true);
list('records_kind', 'Request type', [c('copies', 'Copies'), c('inspect', 'Inspection'), c('amendment', 'Correction'), c('accounting', 'Accounting of disclosures'), c('limit', 'Limit on sharing')], true);
// 45 CFR 164.522(a). The words are those of the model privacy notice of HHS: “Ask us to limit what we use or share”.
list('limit_who', 'Do not share with', [c('organization', 'Organization'), c('contact', 'Family or helper'), c('person', 'Another person'), c('health_plan', 'Health plan')], true);
list('limit_decision', 'Answer', [c('agreed', 'Agreed', 'green'), c('declined', 'Declined')], true);
list('limit_end', 'How it ended', [c('asked', 'The member asked in writing'), c('said', 'The member said so')], true);
list('amendment_decision', 'Correction decision', [c('accepted', 'Accepted', 'green'), c('denied', 'Denied', 'orange')], true);
list('accounting_entry', 'Entry of an accounting', [c('list', 'List it'), c('leave_out', 'Leave it out')], true);
// The grounds of 45 CFR 164.524(a) and Health and Safety Code 123115(a)(2), named in letters.ts with the words of the letter.
list('withhold_ground', 'Legal ground', [c('danger', 'Danger to someone’s life or physical safety, 45 CFR 164.524(a)(3)(i)'), c('other_person', 'Substantial harm to another person named in it, 45 CFR 164.524(a)(3)(ii)'), c('representative_harm', 'Substantial harm if a representative gets it, 45 CFR 164.524(a)(3)(iii)'), c('minor_harm', 'Harm to the minor or to the work with the minor, Health and Safety Code 123115(a)(2)'), c('psychotherapy_notes', 'Psychotherapy notes, 45 CFR 164.524(a)(1)(i)'), c('legal_proceeding', 'Prepared for a legal proceeding, 45 CFR 164.524(a)(1)(ii)'), c('confidential_source', 'Would name a confidential source, 45 CFR 164.524(a)(2)(v)'), c('other_law', 'Another law, named in the reason')], true);
// 45 CFR part 171, the exceptions that can fit one record.
list('sharing_exception', 'Information-blocking exception', [c('171.201', 'Preventing harm, 45 CFR 171.201'), c('171.202', 'Privacy, 45 CFR 171.202'), c('171.203', 'Security, 45 CFR 171.203'), c('171.204', 'Infeasibility, 45 CFR 171.204'), c('171.206', 'Protecting care access, 45 CFR 171.206')], true);
list('records_refusal', 'Refusal reason', [c('no_authority', 'No release or authority on file'), c('not_covered', 'The release does not cover it'), c('not_ours', 'We do not have the records'), c('other', 'Other')], true);
list('amendment_ground', 'Ground for denial', [c('not_ours', 'Not created by the agency'), c('not_in_record', 'Not part of the record'), c('not_available', 'The member may not see this record'), c('accurate', 'Accurate and complete')], true);
list('benefit_program', 'Benefit program', [c('medi_cal', 'Medi-Cal'), c('ihss', 'In-Home Supportive Services (IHSS)'), c('calworks', 'CalWORKs'), c('ssdi', 'Social Security Disability Insurance (SSDI)'), c('ssi_ssp', 'SSI/SSP'), c('veterans', 'Veterans disability benefits'), c('calfresh', 'CalFresh'), c('capi', 'Cash Assistance Program for Immigrants (CAPI)'), c('housing', 'Government-funded housing subsidy'), c('u_visa', 'U visa petition'), c('vawa', 'Self-petition under the Violence Against Women Act')], true);
list('second_review_decision', 'Second review decision', [c('upheld', 'Withholding upheld'), c('released', 'Release the records', 'green')], true);
list('records_requester', 'Requested by', [c('member', 'Member'), c('representative', 'Personal representative'), c('third_party', 'Third party'), c('court', 'Subpoena or court order')], true);
list('records_status', 'Request status', [c('received', 'Received', 'blue'), c('gathering', 'Gathering records', 'gold'), c('review', 'In review', 'gold'), c('ready', 'Ready to release', 'geekblue'), c('completed', 'Completed', 'green', true), c('denied', 'Denied', 'orange', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
list('records_format', 'Format', [c('electronic', 'Electronic'), c('paper', 'Paper')], true);
list('records_delivery', 'Delivery method', [c('member_app', 'Member website'), c('pickup', 'Picked up in person'), c('mail', 'Mail'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('inspected', 'Inspected in person'), c('other', 'Other')], true);
list('records_section', 'Records', [c('member', 'Demographics and contacts'), c('episode', 'Episodes and authorizations'), c('appointment', 'Appointments'), c('assessment', 'Assessments'), c('care_plan', 'Care plans'), c('note', 'Notes'), c('health', 'Health information'), c('referral', 'Referrals'), c('placement', 'Placement'), c('consent', 'Consents'), c('document', 'Documents'), c('message', 'Messages'), c('billing', 'Billing records')], true);
list('mandated_answer', 'Reporter’s answer', [c('made', 'I made the report'), c('not_yet', 'Not yet', 'gold'), c('not_required', 'I do not think a report is required')], true);
list('chart_audit_status', 'Chart audit status', [c('open', 'In progress', 'blue'), c('completed', 'Completed', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('chart_audit_draw', 'Charts chosen', [c('random', 'At random'), c('targeted', 'By hand')], true);
list('chart_audit_per', 'Charts for', [c('total', 'The whole audit'), c('staff', 'Each lead care manager'), c('program', 'Each program')], true);
list('chart_audit_cases', 'Episodes to draw from', [c('open', 'Open in the period'), c('enrolled', 'Enrolled in the period'), c('closed', 'Closed in the period')], true);
list('chart_audit_answer', 'Audit answer', [c('met', 'Met', 'green'), c('partly', 'Partly met', 'gold'), c('not_met', 'Not met', 'red'), c('na', 'Not applicable')], true);
list('corrective_plan_status', 'Corrective action plan status', [c('open', 'Open', 'blue'), c('closed', 'Closed', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('corrective_source', 'Started from', [c('chart_audit', 'Chart audit'), c('incident', 'Incident report'), c('grievance', 'Grievance'), c('privacy', 'Privacy incident'), c('outside_audit', 'Audit by a health plan, county or state'), c('own_review', 'The agency’s own review')], true);
list('corrective_status', 'Corrective action status', [c('open', 'Open', 'blue'), c('done', 'Done, not verified', 'gold'), c('verified', 'Verified', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('duty_frequency', 'Frequency', [c('once', 'Once'), c('monthly', 'Monthly'), c('quarterly', 'Quarterly'), c('semiannual', 'Every 6 months'), c('yearly', 'Yearly'), c('two_years', 'Every 2 years'), c('three_years', 'Every 3 years')], true);
list('duty_area', 'Area', ['Privacy', 'Security', 'Quality', 'Health plan reporting', 'Licensing', 'Billing compliance', 'Staff', 'Safety', 'Other']);
list('policy_status', 'Policy status', [c('draft', 'Draft'), c('active', 'In effect', 'green'), c('retired', 'Retired', 'default', true)], true);

list('restricted_open_reason', 'Reason for opening restricted records', ['Treatment or care of the member', 'Care coordination', 'The member asked', 'Safety concern', 'Quality or compliance review', 'Other']);
list('emergency_access_reason', 'Emergency access reason', ['Medical or mental health emergency', 'Safety concern', 'Covering for an absent colleague', 'Member asked for help and the care team is unavailable', 'Other']);

// ----- Who sees what -----
/** People who run compliance see everything except items about themselves; everyone else sees what they reported or were given. */
const register = (assignee: string, extra: string[] = [], also?: (me: string) => string) => (ctx: Ctx, p: (v: unknown) => string): string => {
  const me = p(ctx.user.id);
  const notAboutMe = `t.subject_user_id is distinct from ${me}`;
  return ctx.can('compliance.manage') ? notAboutMe : `${notAboutMe} and (${[`t.created_by = ${me}`, `t."${assignee}" = ${me}`, ...extra.map((f) => `t."${f}" = ${me}`), ...(also ? [also(me)] : [])].join(' or ')})`;
};
const managersOnly = (ctx: Ctx, p: (v: unknown) => string): string | null => (ctx.can('compliance.manage') ? null : `t.assignee_id = ${p(ctx.user.id)}`);

const appealOnly = (fields: FieldDef[]): FieldDef[] => fields.map((f) => ({ ...f, visibleWhen: { field: 'kind', in: ['appeal'] } }));

/** Registers are changed through their own steps, so a stage, a decision or a date sent cannot be typed over. */
const viaSteps = (label: string, closed: (existing: RecordRow) => boolean, checked: string[] = []): ObjectHooks => ({
  beforeSave: (_ctx, next, existing) => {
    const system = isSystemWrite(next);
    if (existing && !system && closed(existing)) throw badRequest(`This ${label} is closed and can no longer be changed.`);
    for (const key of checked) if (typeof next[key] === 'string') {
      const found = protectedInfoIn(next[key] as string);
      if (found) throw badRequest(`Remove the ${found}. People without member access can see this register. Link the member instead.`);
    }
  },
  beforeDelete: () => { throw badRequest(`${An(label)} is kept for the record and cannot be deleted. Close it instead.`); },
});

/** The legal clocks count from the day of discovery, which follows from the moment in the agency's time zone. */
const dayOfDiscovery = (hooks: ObjectHooks): ObjectHooks => ({
  ...hooks,
  beforeSave: async (ctx, next, existing) => {
    if (next.discovered_at) { if (new Date(String(next.discovered_at)) > now()) throw badRequest('Discovery date can’t be in the future.'); next.discovered_on = (await ctx.query<{ d: string }>(`select agency_day($1, $2::timestamptz)::text as d`, [ctx.agencyId, next.discovered_at]))[0]!.d; }
    return hooks.beforeSave?.(ctx, next, existing);
  },
});

// ----- What each health plan asks for -----
// Set up once for each plan: how fast it wants to hear of a privacy incident, and who decides its members' grievances. Filled in from the
// plan's own manual or the contract, with the page or section it comes from.
defineObject({
  key: 'plan_requirement', label: 'Health plan requirement', plural: 'Health plan requirements', group: 'compliance', icon: 'insurance', hidden: true, noClone: true,
  description: 'What each health plan requires for incidents, grievances and quality', nameTemplate: '{payer_id}',
  fields: [
    ref('payer_id', 'Health plan', 'payer', { required: true }), text('source', 'Source document', { required: true }), text('source_edition', 'Edition'), date('effective_from', 'Effective from'), text('contract_reference', 'Contract reference', { help: 'Without one, the terms are shown as not confirmed.' }), user('confirmed_by', 'Confirmed by', { readOnly: true }), date('confirmed_on', 'Confirmed on', { readOnly: true }),
    num('incident_hours', 'Report a privacy incident within (hours)', { min: 1, max: 1440 }), phone('incident_phone', 'Incident phone'), email('incident_email', 'Incident email'), url('incident_web', 'Incident report page'), text('incident_fax', 'Incident fax'), area('incident_address', 'Incident address'), text('incident_source', 'Section'),
    pick('grievances', 'Grievances and appeals decided by', 'grievance_handling', { required: true, default: 'plan' }), phone('grievance_phone', 'Member services phone'), url('grievance_web', 'Grievance page'), area('grievance_address', 'Grievance address'),
    num('refer_business_days', 'Send a grievance to the plan within (business days)', { min: 1, max: 30, help: 'Agency target. Leave blank if none.' }), num('ack_days', 'Acknowledgment (days)', { min: 1, max: 30 }), num('resolution_days', 'Standard decision (days)', { min: 1, max: 90 }), num('expedited_hours', 'Expedited decision (hours)', { min: 1, max: 720 }), num('appeal_days', 'Member appeal (days from the notice)', { min: 1, max: 365 }), num('hearing_days', 'State hearing (days from the appeal decision)', { min: 1, max: 365 }), text('grievance_source', 'Section'),
    email('quality_email', 'Quality issue email'), text('quality_source', 'Section'), num('retention_years', 'Keep records (years)', { min: 1, max: 99 }), text('retention_source', 'Section'),
  ],
  sections: [
    { key: 'plan', label: 'Health plan', columns: 2, fields: ['payer_id', 'source', 'source_edition', 'effective_from', 'contract_reference', 'confirmed_by', 'confirmed_on'] },
    { key: 'incident', label: 'Privacy incidents', columns: 2, fields: ['incident_hours', 'incident_source', 'incident_phone', 'incident_email', 'incident_web', 'incident_fax', 'incident_address'] },
    { key: 'grievance', label: 'Grievances and appeals', columns: 2, fields: ['grievances', 'grievance_source', 'grievance_phone', 'grievance_web', 'refer_business_days', 'ack_days', 'resolution_days', 'expedited_hours', 'appeal_days', 'hearing_days', 'grievance_address'] },
    { key: 'other', label: 'Quality and records', columns: 2, fields: ['quality_email', 'quality_source', 'retention_years', 'retention_source'] },
  ],
  listColumns: ['payer_id', 'incident_hours', 'grievances', 'source', 'contract_reference'], defaultSort: { field: 'created_at', dir: 'asc' }, writePermission: 'compliance.manage',
  hooks: { beforeSave: async (ctx, next, existing) => {
    // Whoever enters the contract reference confirms the terms, as with the rules of a program.
    if (next.contract_reference !== undefined && next.contract_reference !== existing?.contract_reference) Object.assign(next, next.contract_reference ? { confirmed_by: ctx.userId, confirmed_on: (await ctx.query<{ d: string }>(`select agency_day($1, $2)::text as d`, [ctx.agencyId, now()]))[0]!.d } : { confirmed_by: null, confirmed_on: null });
    const payer = next.payer_id ?? existing?.payer_id; if (!payer) return;
    if ((await ctx.query(`select 1 from o_plan_requirement where agency_id = $1 and payer_id = $2 and deleted_at is null and id is distinct from $3 limit 1`, [ctx.agencyId, payer, existing?.id ?? null])).length) throw badRequest('This health plan already has its requirements on file. Change those instead.');
  } },
});

// ----- Grievances and appeals -----
defineObject({
  key: 'grievance', label: 'Grievance', plural: 'Grievances and appeals', group: 'compliance', icon: 'comment', numberPrefix: 'GRV', phi: true, noClone: true, hidden: true, route: '/compliance/grievances', dateField: 'received_on',
  description: 'Grievances and appeals', nameTemplate: '{number}',
  fields: [
    pick('kind', 'Type', 'grievance_kind', { required: true, default: 'grievance' }), pick('priority', 'Priority', 'grievance_priority', { required: true, default: 'standard' }),
    ref('member_id', 'Member', 'member', { help: 'Or name the person who is not a member.' }), text('complainant_name', 'Person who is not a member'), text('filed_by_name', 'Filed by', { help: 'When someone files for the member.' }), text('filed_by_relationship', 'Relationship'),
    date('received_on', 'Received date', { required: true, default: '$today', dates: 'not_future' }), pick('method', 'Method', 'compliance_method', { required: true }), pick('language', 'Language', 'language'),
    area('own_words', 'Grievance in the member’s words', { required: true }), area('wanted_outcome', 'Outcome requested'),
    pick('category', 'Category', 'grievance_category', { required: true }), ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'), user('subject_user_id', 'Staff member involved'),
    // An appeal of a service that was denied, reduced or ended.
    ...appealOnly([ref('authorization_id', 'Authorization', 'authorization'), pick('decision_type', 'Decision appealed', 'appealed_decision'), text('service_appealed', 'Service'), date('notice_on', 'Date on the notice', { max: 0 }), date('effective_on', 'Change takes effect'), pick('continue_services', 'Services during the appeal', 'continue_services'), date('continue_asked_on', 'Continuation asked for on', { max: 0 }), ref('work_item_id', 'Related claim appeal', 'work_item')]),
    date('appeal_by', 'Last day to appeal', { readOnly: true }), date('continue_by', 'Last day to ask that services continue', { readOnly: true }), date('hearing_by', 'Last day to ask for a state hearing', { readOnly: true }),
    pick('handled_by', 'Decided by', 'grievance_handling', { readOnly: true }), date('send_by', 'Send to health plan by', { readOnly: true }),
    pick('status', 'Status', 'grievance_status', { required: true, default: 'received', readOnly: true }), user('assigned_to', 'Reviewer', { readOnly: true }),
    date('ack_due', 'Acknowledgment due', { readOnly: true }), date('acknowledged_on', 'Acknowledged date', { readOnly: true }), pick('ack_method', 'Acknowledgment method', 'compliance_method', { readOnly: true }), user('ack_by', 'Acknowledged by', { readOnly: true }),
    date('resolution_due', 'Resolution due', { readOnly: true }), area('findings', 'Findings', { readOnly: true }), area('resolution', 'Resolution', { readOnly: true }), pick('outcome', 'Outcome', 'grievance_outcome', { readOnly: true }), date('resolved_on', 'Resolved date', { readOnly: true }), user('resolved_by', 'Resolved by', { readOnly: true }),
    date('notified_on', 'Resolution letter date', { readOnly: true }), pick('notified_method', 'Resolution letter method', 'compliance_method', { readOnly: true }),
    ref('payer_id', 'Health plan', 'payer', { readOnly: true }), date('plan_filed_on', 'Date sent to health plan', { readOnly: true }), text('plan_reference', 'Health plan reference', { readOnly: true }), pick('plan_method', 'Method', 'compliance_method', { readOnly: true }),
    pick('plan_filer', 'Filed by', 'grievance_filer', { readOnly: true }), date('consent_on', 'Member’s written consent', { readOnly: true }), ref('consent_file_id', 'Consent on file', 'document', { readOnly: true }), ref('plan_proof_id', 'Proof of sending', 'document', { readOnly: true }), date('plan_decided_on', 'Date of the plan’s decision', { readOnly: true }), ref('plan_decision_id', 'Decision letter', 'document', { readOnly: true }),
    json('levels', 'Appeal levels', { readOnly: true }), json('letters', 'Letters', { readOnly: true }), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident', { readOnly: true }), text('portal_account_id', 'Member website account', { readOnly: true }),
    ref('original_id', 'Original grievance', 'grievance', { readOnly: true }), num('appeal_level', 'Appeal level', { readOnly: true }), num('times_reopened', 'Times reopened', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }),
    text('source', 'Source', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    ...clockFields('grievance'),
  ],
  sections: [
    { key: 'who', label: 'Who', columns: 2, fields: ['member_id', 'complainant_name', 'filed_by_name', 'filed_by_relationship', 'language'] },
    { key: 'what', label: 'Grievance', columns: 2, fields: ['kind', 'priority', 'received_on', 'method', 'category', 'subject_user_id', 'program_id', 'site_id', 'own_words', 'wanted_outcome'] },
    { key: 'appeal', label: 'Service appealed', columns: 2, fields: ['decision_type', 'service_appealed', 'authorization_id', 'notice_on', 'effective_on', 'continue_services', 'continue_asked_on', 'work_item_id'] },
  ],
  listColumns: ['number', 'member_id', 'status', 'received_on', 'category', 'assigned_to'], defaultSort: { field: 'received_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: register('assigned_to'),
  hooks: ((base: ObjectHooks): ObjectHooks => ({ ...base, beforeSave: (ctx, next, existing) => {
    const value = (k: string) => (next[k] === undefined ? existing?.[k] : next[k]);
    if (!value('member_id') && !String(value('complainant_name') ?? '').trim()) throw fieldError('member_id', 'Choose the member, or name the person who is not a member.');
    return base.beforeSave?.(ctx, next, existing);
  } }))(viaSteps('grievance', (r) => r.status === 'closed')),
});

// ----- Member incident reports -----
defineObject({
  key: 'incident_report', label: 'Incident report', plural: 'Incident reports', group: 'compliance', icon: 'alert', numberPrefix: 'IR', phi: true, noClone: true, hidden: true, route: '/compliance/incidents', dateField: 'occurred_at',
  description: 'Member incident reports', nameTemplate: '{number}',
  fields: [
    pick('type', 'Incident type', 'incident_type', { required: true }), pick('severity', 'Severity', 'incident_severity', { required: true }), ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), ref('site_id', 'Site', 'site'),
    datetime('occurred_at', 'Date and time', { required: true, dates: 'not_future' }), pick('place', 'Place', 'incident_place', { required: true }), text('place_detail', 'Place details'), user('subject_user_id', 'Staff member involved'),
    text('people_present', 'People present'), area('description', 'What happened', { required: true }), area('immediate_action', 'Immediate action taken', { required: true }), area('injuries', 'Injuries'), bool('medical_attention', 'Medical attention given'),
    bool('emergency_services', 'Emergency services called'), area('people_notified', 'People notified'),
    pick('status', 'Status', 'incident_status', { required: true, default: 'draft', readOnly: true }), datetime('submitted_at', 'Submitted', { readOnly: true }), user('supervisor_id', 'Supervisor', { readOnly: true }), area('supervisor_note', 'Supervisor review', { readOnly: true }), datetime('supervisor_at', 'Supervisor review date', { readOnly: true }),
    user('assigned_to', 'Compliance reviewer', { readOnly: true }), area('compliance_note', 'Compliance review', { readOnly: true }), area('return_reason', 'Return reason', { readOnly: true }),
    pick('outside_report', 'Outside report required', 'compliance_yes_no', { default: 'undecided', readOnly: true }), text('outside_agency', 'Reported to', { readOnly: true }), datetime('outside_due', 'Outside report due', { readOnly: true }), text('outside_due_basis', 'Deadline source', { readOnly: true }), datetime('outside_reported_at', 'Outside report date', { readOnly: true }), text('outside_reference', 'Outside report reference', { readOnly: true }), json('outside_reports', 'Outside reports', { readOnly: true }), text('outside_no_reason', 'Why no outside report', { readOnly: true }),
    pick('mandated_answer', 'Reporter’s answer on a mandated report', 'mandated_answer', { readOnly: true }), json('mandated_checked', 'Checked by the reporter', { readOnly: true }),
    pick('mandated_report', 'Mandated report', 'compliance_yes_no', { default: 'undecided', readOnly: true }), json('addenda', 'Addenda', { readOnly: true }), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    ...clockFields('incident_report'),
  ],
  sections: [
    { key: 'what', label: 'Incident', columns: 2, fields: ['type', 'severity', 'member_id', 'occurred_at', 'place', 'place_detail', 'site_id', 'subject_user_id', 'people_present'] },
    { key: 'detail', label: 'Description', columns: 1, fields: ['description', 'immediate_action', 'injuries', 'medical_attention', 'emergency_services', 'people_notified'] },
  ],
  listColumns: ['type', 'member_id', 'occurred_at', 'severity', 'status', 'number'], defaultSort: { field: 'occurred_at', dir: 'desc' },
  ownAccessRule: true, rowFilter: register('assigned_to', ['supervisor_id']),
  hooks: {
    ...viaSteps('incident report', () => false),
    beforeSave: (_ctx, next, existing) => {
      const system = isSystemWrite(next);
      if (existing && !system && !['draft', 'returned'].includes(String(existing.status))) throw badRequest('A submitted incident report cannot be changed. Add an addendum instead.');
    },
  },
});

// ----- Privacy and security incidents -----
defineObject({
  key: 'privacy_incident', label: 'Privacy incident', plural: 'Privacy incidents', group: 'compliance', icon: 'lock', numberPrefix: 'PI', noClone: true, hidden: true, route: '/compliance/privacy', dateField: 'discovered_on',
  description: 'Privacy and security incidents', nameTemplate: '{number}',
  fields: [
    pick('category', 'Category', 'privacy_category', { required: true }), pick('severity', 'Severity', 'privacy_severity', { readOnly: true }), date('occurred_on', 'Incident date', { dates: 'not_future' }), datetime('discovered_at', 'Discovered', { help: 'When anyone at the agency first knew.', dates: 'not_future' }), date('discovered_on', 'Discovery date', { readOnly: true }),
    area('what_happened', 'What happened', { required: true, help: 'No names, birth dates or ID numbers.' }), area('done_so_far', 'Action taken so far'), bool('ongoing', 'Information still exposed'), pick('phi_involved', 'Member information involved', 'compliance_yes_no', { default: 'undecided' }),
    user('subject_user_id', 'Staff member involved'), ref('vendor_id', 'Vendor', 'organization'), bool('practice', 'Practice exercise'), text('source', 'Source', { readOnly: true }), text('device', 'Device'),
    pick('reported_from', 'Reported by', 'concern_from'), ref('reporter_member_id', 'Member who reported it', 'member', { visibleWhen: { field: 'reported_from', in: ['member'] } }), text('reporter_name', 'Reporter name', { visibleWhen: { field: 'reported_from', in: ['family', 'outside'] } }), pick('report_method', 'Received via', 'compliance_method', { visibleWhen: { field: 'reported_from', in: ['member', 'family', 'outside'] } }),
    text('rule_key', 'Detection rule key', { readOnly: true }), text('rule_name', 'Detected by', { readOnly: true }), json('rule_facts', 'Finding', { readOnly: true }), bool('false_alarm', 'False alarm', { readOnly: true }), area('false_alarm_reason', 'False alarm reason', { readOnly: true }),
    num('attempts', 'Attempts', { readOnly: true }), date('attempts_until', 'Last attempt', { readOnly: true }), datetime('reported_at', 'Reported', { readOnly: true }),
    pick('stage', 'Status', 'privacy_stage', { required: true, default: 'reported', readOnly: true }), user('assigned_to', 'Owner', { readOnly: true }), datetime('triage_due', 'Triage due', { readOnly: true }), datetime('triaged_at', 'Triaged', { readOnly: true }),
    area('containment', 'Containment', { readOnly: true }), date('contained_on', 'Contained date', { readOnly: true }), json('containment_actions', 'Containment actions', { readOnly: true }), bool('part2', 'Substance use treatment records (Part 2)', { readOnly: true }), pick('california', 'Unencrypted computer data of California residents', 'compliance_yes_no', { default: 'undecided', readOnly: true }), date('vendor_discovered_on', 'Vendor discovery date', { readOnly: true }), ref('data_owner_id', 'Owner of the data', 'organization', { readOnly: true }),
    json('payer_ids', 'Health plans involved', { listOf: 'payer', readOnly: true }), json('disclosure_ids', 'Disclosures', { listOf: 'disclosure', readOnly: true }), json('document_ids', 'Documents', { listOf: 'document', readOnly: true }), json('related_ids', 'Related incidents', { listOf: 'privacy_incident', readOnly: true }), num('affected_count', 'Members affected', { readOnly: true }),
    area('risk_information', 'Information involved', { readOnly: true }), pick('risk_information_level', 'Information risk', 'privacy_risk', { readOnly: true }), area('risk_recipient', 'Who received or used it', { readOnly: true }), pick('risk_recipient_level', 'Recipient risk', 'privacy_risk', { readOnly: true }),
    area('risk_acquired', 'Whether it was viewed or acquired', { readOnly: true }), pick('risk_acquired_level', 'Acquisition risk', 'privacy_risk', { readOnly: true }), area('risk_mitigation', 'Mitigation', { readOnly: true }), pick('risk_mitigation_level', 'Remaining risk', 'privacy_risk', { readOnly: true }),
    pick('decision', 'Breach decision', 'privacy_decision', { readOnly: true }), pick('decision_exception', 'Exception', 'privacy_exception', { readOnly: true }), area('decision_reason', 'Decision reason', { readOnly: true }), text('went_to', 'Who received or saw the information', { readOnly: true }), multi('went_kinds', 'Kinds of information', 'disclosure_category', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decision date', { readOnly: true }),
    date('notice_due', 'Member notices due', { readOnly: true }), date('delay_until', 'Law enforcement delay until', { readOnly: true }), text('delay_basis', 'Delay requested by', { readOnly: true }), text('delay_official', 'Official', { readOnly: true }), pick('delay_form', 'Request', 'delay_form', { readOnly: true }), date('delay_stated_on', 'Request date', { readOnly: true }), ref('delay_document_id', 'Written statement', 'document', { readOnly: true }), json('outside_notices', 'Outside notices', { readOnly: true }),
    area('root_cause', 'Root cause', { readOnly: true }), area('timeline', 'Timeline', { readOnly: true }), area('fixes', 'Fixes made', { readOnly: true }), area('tests_added', 'Tests and checks added', { readOnly: true }), area('lessons', 'Lessons learned', { readOnly: true }), date('review_due', 'Post-incident review due', { readOnly: true }), date('reviewed_on', 'Post-incident review date', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    ...clockFields('privacy_incident'),
  ],
  sections: [{ key: 'what', label: 'Privacy incident', columns: 2, fields: ['category', 'occurred_on', 'discovered_at', 'phi_involved', 'ongoing', 'subject_user_id', 'vendor_id', 'device', 'reported_from', 'reporter_member_id', 'reporter_name', 'report_method', 'what_happened', 'done_so_far', 'practice'] }],
  listColumns: ['category', 'severity', 'stage', 'assigned_to', 'next_due_on', 'number'], defaultSort: { field: 'created_at', dir: 'desc' },
  ownAccessRule: true, rowFilter: register('assigned_to'), hooks: dayOfDiscovery(viaSteps('privacy incident', (r) => r.stage === 'closed', ['what_happened', 'done_so_far', 'containment', 'risk_information', 'risk_recipient', 'risk_acquired', 'risk_mitigation', 'decision_reason', 'root_cause', 'lessons', 'timeline', 'fixes', 'tests_added', 'false_alarm_reason'])),
});

// ----- Records requests -----
const LIMIT_TARGET: Record<string, string> = { organization: 'limit_organization_id', contact: 'limit_contact_id', person: 'limit_name', health_plan: 'limit_payer_id' };
/** A request to limit sharing says whom it is about or what the person said. With neither there is nothing to answer. */
const saysWhom = (hooks: ObjectHooks): ObjectHooks => ({
  ...hooks,
  beforeSave: async (ctx, next, existing) => {
    const by = existing && isSystemWrite(next); await hooks.beforeSave?.(ctx, next, existing); const r = { ...existing, ...next } as Record<string, unknown>; if (by || r.kind !== 'limit' || String(r.request_note ?? '').trim()) return;
    const target = LIMIT_TARGET[String(r.limit_who ?? '')]; if (!target) throw fieldError('limit_who', 'Say whom not to share with, or write under Request details what the person said.'); if (!r[target]) throw fieldError(target, 'Say who this is, or write under Request details what the person said.');
  },
});
const NOT_LIMIT = { field: 'kind', in: ['copies', 'inspect', 'amendment', 'accounting'] }; const LIMIT = { field: 'kind', in: ['limit'] };
defineObject({
  key: 'records_request', label: 'Records request', plural: 'Records requests', group: 'compliance', icon: 'folder', numberPrefix: 'RR', phi: true, noClone: true, hidden: true, route: '/compliance/records', dateField: 'received_on',
  description: 'Records requests', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('kind', 'Request type', 'records_kind', { required: true, default: 'copies' }), pick('requester', 'Requested by', 'records_requester', { required: true, default: 'member' }),
    text('requester_name', 'Requester name', { visibleWhen: { field: 'requester', in: ['representative', 'third_party', 'court'] } }), ref('requester_organization_id', 'Requester organization', 'organization', { visibleWhen: { field: 'requester', in: ['third_party', 'court'] } }), ref('contact_id', 'Representative on file', 'member_contact', { visibleWhen: { field: 'requester', in: ['representative'] } }), phone('requester_phone', 'Phone', { visibleWhen: NOT_LIMIT }), email('requester_email', 'Email', { visibleWhen: NOT_LIMIT }), area('deliver_to', 'Delivery address', { visibleWhen: NOT_LIMIT }),
    date('received_on', 'Received date', { required: true, default: '$today', dates: 'not_future' }), pick('method', 'Method received', 'compliance_method', { required: true }), pick('format', 'Format', 'records_format', { default: 'electronic', visibleWhen: { field: 'kind', in: ['copies'] } }),
    multi('scope', 'Records requested', 'records_section', { help: 'Leave empty for the whole record.', visibleWhen: NOT_LIMIT }), date('from_date', 'From date', { visibleWhen: NOT_LIMIT }), date('to_date', 'To date', { visibleWhen: NOT_LIMIT }), bool('for_benefits', 'For a public benefits claim or appeal', { help: 'The copy is free.', visibleWhen: { field: 'kind', in: ['copies'] } }), pick('benefit_program', 'Benefit program', 'benefit_program', { visibleWhen: { field: 'for_benefits', in: [true] } }), area('request_note', 'Request details', { help: 'What is wrong, for a correction. What the person said, for a limit on sharing.' }), area('amend_to', 'What it should say', { visibleWhen: { field: 'kind', in: ['amendment'] } }),
    pick('status', 'Status', 'records_status', { required: true, default: 'received', readOnly: true }), user('assigned_to', 'Assigned to', { readOnly: true }), user('subject_user_id', 'Staff member involved', { readOnly: true }),
    date('completed_on', 'Completed date', { readOnly: true }), bool('late', 'Late', { readOnly: true }), date('due_on', 'Due date', { readOnly: true }), date('outer_due_on', 'Legal limit', { readOnly: true }), text('due_basis', 'Deadline source', { readOnly: true }), date('extended_on', 'Extension date', { readOnly: true }), area('extension_reason', 'Extension reason', { readOnly: true }),
    ref('consent_id', 'Signed release', 'consent', { readOnly: true }), text('legal_basis', 'Legal basis', { readOnly: true }), user('basis_by', 'Legal basis recorded by', { readOnly: true }),
    money('fee', 'Fee', { readOnly: true }), text('fee_basis', 'Fee basis', { readOnly: true }), ref('packet_id', 'Records packet', 'document', { readOnly: true }), text('packet_sha256', 'Packet hash', { readOnly: true }), multi('packet_kinds', 'Kinds of information in the packet', 'disclosure_category', { readOnly: true }),
    pick('delivery', 'Delivery method', 'records_delivery', { readOnly: true }), datetime('released_at', 'Released', { readOnly: true }), user('released_by', 'Released by', { readOnly: true }), ref('disclosure_id', 'Disclosure', 'disclosure', { readOnly: true }), ref('inspection_id', 'Inspection appointment', 'calendar_event', { readOnly: true }),
    bool('some_withheld', 'Some records withheld', { readOnly: true }), date('second_review_on', 'Second review requested', { readOnly: true }), user('second_reviewer', 'Second reviewer', { readOnly: true }), pick('second_decision', 'Second review decision', 'second_review_decision', { readOnly: true }),
    pick('amendment_decision', 'Correction decision', 'amendment_decision', { readOnly: true }), area('amendment_reason', 'Decision reason', { readOnly: true }), pick('amendment_ground', 'Ground for denial', 'amendment_ground', { readOnly: true }), json('amend_records', 'Records to correct', { readOnly: true }), json('amend_told', 'Told about the correction', { readOnly: true }), bool('amend_attach', 'Request and denial are attached to the record', { readOnly: true }), ref('amend_document_id', 'Correction on the chart', 'document', { readOnly: true }),
    area('disagreement', 'Statement of disagreement', { readOnly: true }), date('disagreement_on', 'Statement received', { readOnly: true }), area('rebuttal', 'Our answer to the statement', { readOnly: true }), pick('denial_ground', 'Denial reason', 'records_refusal', { readOnly: true }), area('denial_reason', 'Denial details', { readOnly: true }),
    pick('limit_who', 'Do not share with', 'limit_who', { visibleWhen: LIMIT }), ref('limit_organization_id', 'Organization', 'organization', { visibleWhen: { field: 'limit_who', in: ['organization'] } }), ref('limit_contact_id', 'Family or helper', 'member_contact', { visibleWhen: { field: 'limit_who', in: ['contact'] } }), text('limit_name', 'Name', { visibleWhen: { field: 'limit_who', in: ['person'] } }), ref('limit_payer_id', 'Health plan', 'payer', { visibleWhen: { field: 'limit_who', in: ['health_plan'] } }),
    multi('limit_kinds', 'What not to share', 'disclosure_category', { help: 'Leave empty for everything.', visibleWhen: { field: 'limit_who', in: ['organization', 'contact', 'person'] } }), bool('limit_paid', 'The member paid for this care in full', { help: 'Then we must agree, unless a law requires us to tell the plan.', visibleWhen: { field: 'limit_who', in: ['health_plan'] } }),
    date('limit_care_from', 'Care from', { help: 'Leave the dates empty for all care.', visibleWhen: { field: 'limit_who', in: ['health_plan'] } }), date('limit_care_to', 'Care to', { visibleWhen: { field: 'limit_who', in: ['health_plan'] } }),
    pick('limit_decision', 'Answer', 'limit_decision', { readOnly: true }), area('limit_reason', 'Reason', { readOnly: true }), date('limit_since', 'In force since', { readOnly: true }), date('limit_ended_on', 'Ended', { readOnly: true }), pick('limit_end_how', 'How it ended', 'limit_end', { readOnly: true }), area('limit_end_note', 'What the member said', { readOnly: true }),
    datetime('limit_lifted_until', 'Set aside for an emergency until', { readOnly: true }), text('limit_lifted_reason', 'Emergency', { readOnly: true }),
    json('letters', 'Letters', { readOnly: true }), ref('written_request_id', 'Written request', 'document', { readOnly: true }), ref('benefits_proof_id', 'Proof for the benefits claim', 'document', { readOnly: true }), ref('grievance_id', 'For the appeal', 'grievance', { readOnly: true }), text('member_note', 'Note to the member', { readOnly: true }),
    json('accounting_decisions', 'Entries decided', { readOnly: true }), text('source', 'Source', { readOnly: true }), text('portal_account_id', 'Member website account', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    // What a member chose when they asked, on the member website, for records to go to someone else. The release form is filled from these.
    multi('release_categories', 'Information the member agreed to send', 'disclosure_category', { readOnly: true }), date('release_until', 'Release ends', { readOnly: true }), text('release_purpose', 'Purpose', { readOnly: true }), text('release_request_id', 'Release form sent to sign', { readOnly: true }),
    ...clockFields('records_request'),
  ],
  sections: [
    { key: 'who', label: 'Requester', columns: 2, fields: ['member_id', 'requester', 'requester_name', 'requester_organization_id', 'contact_id', 'requester_phone', 'requester_email', 'deliver_to'] },
    { key: 'what', label: 'Request', columns: 2, fields: ['kind', 'received_on', 'method', 'format', 'scope', 'from_date', 'to_date', 'for_benefits', 'benefit_program', 'limit_who', 'limit_organization_id', 'limit_contact_id', 'limit_name', 'limit_payer_id', 'limit_kinds', 'limit_paid', 'limit_care_from', 'limit_care_to', 'request_note', 'amend_to'] },
  ],
  listColumns: ['number', 'member_id', 'kind', 'status', 'due_on', 'assigned_to'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: register('assigned_to', ['second_reviewer'], (me) => `exists (select 1 from records_request_item ri where ri.request_id = t.id and ri.reviewer_id = ${me})`), hooks: saysWhom(viaSteps('records request', (r) => ['completed', 'denied', 'withdrawn'].includes(String(r.status)))),
});

// ----- Corrective actions -----
defineObject({
  key: 'corrective_action', label: 'Corrective action', plural: 'Corrective actions', group: 'compliance', icon: 'tool', numberPrefix: 'CA', noClone: true, hidden: true, dateField: 'due_on',
  description: 'Corrective actions', nameField: 'action',
  fields: [
    text('action', 'Corrective action', { required: true, searchable: true }), area('cause', 'Cause addressed'), user('assignee_id', 'Assigned to', { required: true }), date('due_on', 'Due date', { required: true }), pick('status', 'Status', 'corrective_status', { required: true, default: 'open', readOnly: true }),
    area('evidence', 'Evidence of completion', { readOnly: true }), date('done_on', 'Completed date', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), date('verified_on', 'Verified date', { readOnly: true }), area('verify_note', 'Verification note', { readOnly: true }),
    ref('grievance_id', 'Grievance', 'grievance'), ref('incident_report_id', 'Incident report', 'incident_report'), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident'),
    ref('plan_id', 'Corrective action plan', 'corrective_plan'), ref('chart_audit_id', 'Chart audit', 'chart_audit'), json('steps', 'Steps', { readOnly: true }),
    ...clockFields('corrective_action'),
  ],
  sections: [{ key: 'main', label: 'Corrective action', columns: 2, fields: ['action', 'assignee_id', 'due_on', 'cause', 'plan_id', 'chart_audit_id', 'grievance_id', 'incident_report_id', 'privacy_incident_id'] }, { key: 'result', label: 'Result', columns: 2, fields: ['status', 'done_on', 'evidence', 'verified_by', 'verified_on', 'verify_note'] }],
  listColumns: ['action', 'assignee_id', 'due_on', 'status', 'number'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: managersOnly, writePermission: 'compliance.manage', hooks: viaSteps('corrective action', (r) => ['verified', 'cancelled'].includes(String(r.status))),
});

/** The people who run compliance, the person in charge of the plan, and everybody who has one of its actions. */
const planReaders = (ctx: Ctx, p: (v: unknown) => string): string | null => { if (ctx.can('compliance.manage')) return null; const me = p(ctx.user.id); return `t.assignee_id = ${me} or exists (select 1 from o_corrective_action pa where pa.agency_id = t.agency_id and pa.plan_id = t.id and pa.assignee_id = ${me} and pa.deleted_at is null)`; };
defineObject({
  key: 'corrective_plan', label: 'Corrective action plan', plural: 'Corrective action plans', group: 'compliance', icon: 'tool', numberPrefix: 'CAP', noClone: true, hidden: true, route: '/compliance/plans', dateField: 'due_on',
  description: 'Corrective action plans', nameField: 'name',
  fields: [
    text('name', 'Plan', { required: true, searchable: true }), pick('source', 'Started from', 'corrective_source', { required: true }), text('source_detail', 'Who audited, and what', { visibleWhen: { field: 'source', in: ['outside_audit', 'own_review'] } }), area('finding', 'Finding', { required: true, help: 'No names, birth dates or ID numbers.' }), area('cause', 'Cause'),
    user('assignee_id', 'Person in charge', { required: true, default: '$me' }), date('due_on', 'Due date', { required: true }), text('requirement', 'Requirement not met', { placeholder: 'Contract section, law or policy' }), pick('status', 'Status', 'corrective_plan_status', { required: true, default: 'open', readOnly: true }),
    ref('chart_audit_id', 'Chart audit', 'chart_audit', { visibleWhen: { field: 'source', in: ['chart_audit'] } }), ref('incident_report_id', 'Incident report', 'incident_report', { visibleWhen: { field: 'source', in: ['incident'] } }), ref('grievance_id', 'Grievance', 'grievance', { visibleWhen: { field: 'source', in: ['grievance'] } }), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident', { visibleWhen: { field: 'source', in: ['privacy'] } }),
    date('closed_on', 'Closed date', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), area('close_note', 'Result', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    ...clockFields('corrective_plan'),
  ],
  sections: [{ key: 'main', label: 'Finding', columns: 2, fields: ['name', 'source', 'source_detail', 'chart_audit_id', 'incident_report_id', 'grievance_id', 'privacy_incident_id', 'finding', 'cause', 'requirement', 'assignee_id', 'due_on'] }],
  listColumns: ['name', 'source', 'assignee_id', 'due_on', 'status', 'number'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: planReaders, writePermission: 'compliance.manage', hooks: viaSteps('corrective action plan', (r) => r.status !== 'open', ['finding', 'cause']),
});

// ----- Chart audits -----
/** One question on each line, so that a checklist is written and read like a list. */
export const linesOf = (value: unknown): string[] => [...new Set(String(value ?? '').split('\n').map((x) => x.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean))];
defineObject({
  key: 'chart_checklist', label: 'Chart audit checklist', plural: 'Chart audit checklists', group: 'compliance', icon: 'audit', hidden: true, noClone: false,
  description: 'What a chart audit asks about each chart', nameField: 'name',
  fields: [
    text('name', 'Checklist', { required: true, searchable: true }), ref('program_id', 'Program', 'program', { help: 'Leave empty for every program.' }), area('questions', 'Questions', { required: true, help: 'One on each line. Each is answered Met, Partly met, Not met or Not applicable.' }), text('source', 'Source', { placeholder: 'Contract, law or policy' }), bool('active', 'Active', { default: true }),
    pick('frequency', 'Repeat', 'duty_frequency', { help: 'Leave empty to start each audit by hand.' }), date('next_on', 'Next audit', { visibleWhen: { field: 'frequency', in: ['once', 'monthly', 'quarterly', 'semiannual', 'yearly', 'two_years', 'three_years'] } }), pick('per', 'Charts for', 'chart_audit_per', { default: 'staff' }), num('sample', 'Charts', { min: 1, max: 100, default: 5 }), pick('cases', 'Episodes to draw from', 'chart_audit_cases', { default: 'open' }), user('reviewer_id', 'Reviewer'),
  ],
  sections: [{ key: 'main', label: 'Checklist', columns: 2, fields: ['name', 'program_id', 'questions', 'source', 'active'] }, { key: 'repeat', label: 'Repeating audit', columns: 2, fields: ['frequency', 'next_on', 'per', 'sample', 'cases', 'reviewer_id'] }],
  listColumns: ['name', 'program_id', 'frequency', 'next_on', 'reviewer_id', 'active'], defaultSort: { field: 'name', dir: 'asc' }, writePermission: 'compliance.manage',
  hooks: { beforeSave: (_ctx, next, existing) => {
    const now_ = { ...existing, ...next } as RecordRow; const n = linesOf(now_.questions).length; if (!n) throw fieldError('questions', 'Questions is required.'); if (n > 60) throw fieldError('questions', 'Enter 60 questions or fewer.');
    if (now_.frequency) for (const [key, label] of [['next_on', 'Next audit'], ['reviewer_id', 'Reviewer'], ['sample', 'Charts']] as const) if (!now_[key]) throw fieldError(key, `${label} is required for a repeating audit.`);
  } },
});
defineObject({
  key: 'chart_audit', label: 'Chart audit', plural: 'Chart audits', group: 'compliance', icon: 'audit', numberPrefix: 'AU', hidden: true, noClone: true, route: '/compliance/audits', dateField: 'started_on',
  description: 'Samples of charts scored against a checklist', nameField: 'name',
  fields: [
    text('name', 'Audit', { required: true, searchable: true, readOnly: true }), ref('checklist_id', 'Checklist', 'chart_checklist', { required: true, readOnly: true }), pick('draw', 'Charts chosen', 'chart_audit_draw', { required: true, readOnly: true }), pick('per', 'Charts for', 'chart_audit_per', { readOnly: true }), pick('cases', 'Episodes drawn from', 'chart_audit_cases', { readOnly: true }),
    date('period_from', 'From date', { readOnly: true }), date('period_to', 'To date', { readOnly: true }), ref('program_id', 'Program', 'program', { readOnly: true }), user('staff_id', 'Lead care manager', { readOnly: true }), user('assignee_id', 'Reviewer', { required: true, readOnly: true }), date('due_on', 'Due date', { readOnly: true }), date('started_on', 'Started', { readOnly: true }),
    pick('status', 'Status', 'chart_audit_status', { required: true, default: 'open', readOnly: true }), num('charts', 'Charts', { readOnly: true }), num('reviewed', 'Reviewed', { readOnly: true }), num('score', 'Score (percent met)', { readOnly: true }), json('questions', 'Questions', { readOnly: true }), date('completed_on', 'Completed date', { readOnly: true }), area('summary', 'Summary', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Chart audit', columns: 2, fields: ['name', 'checklist_id', 'period_from', 'period_to', 'program_id', 'assignee_id', 'due_on', 'status'] }],
  listColumns: ['name', 'assignee_id', 'due_on', 'status', 'reviewed', 'charts', 'score', 'number'], defaultSort: { field: 'started_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: managersOnly, writePermission: 'compliance.manage', hooks: viaSteps('chart audit', (r) => r.status !== 'open'),
});

// ----- The compliance program -----
defineObject({
  key: 'compliance_duty', label: 'Compliance duty', plural: 'Compliance duties', group: 'compliance', icon: 'calendar', hidden: true, noClone: true, dateField: 'next_due',
  description: 'Recurring compliance duties', nameField: 'name',
  fields: [
    text('name', 'Duty', { required: true, searchable: true }), pick('area', 'Area', 'duty_area', { required: true }), pick('frequency', 'Frequency', 'duty_frequency', { required: true, default: 'yearly' }), date('next_due', 'Next due', { required: true }), user('assignee_id', 'Assigned to', { required: true }), num('remind_days', 'Reminder (days before)', { min: 0, max: 180, default: 14 }),
    area('instructions', 'Instructions'), text('requirement_source', 'Requirement source', { placeholder: 'Contract, law or policy' }), text('evidence', 'Evidence required', { placeholder: 'Signed report, test result', help: 'What must be on file to mark it done.' }), text('standard_key', 'Standard duty', { readOnly: true }), bool('active', 'Active', { default: true }), date('last_done_on', 'Last completed', { readOnly: true }), json('completions', 'Completions', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Compliance duty', columns: 2, fields: ['name', 'area', 'frequency', 'next_due', 'assignee_id', 'remind_days', 'requirement_source', 'evidence', 'active', 'instructions', 'last_done_on'] }],
  listColumns: ['name', 'next_due', 'assignee_id', 'area', 'frequency', 'last_done_on', 'active'], defaultSort: { field: 'next_due', dir: 'asc' }, ownAccessRule: true, rowFilter: managersOnly, writePermission: 'compliance.manage',
});
defineObject({
  key: 'policy', label: 'Policy', plural: 'Policies', group: 'compliance', icon: 'book', numberPrefix: 'POL', hidden: true, noClone: true, dateField: 'review_due',
  description: 'Policies and procedures', nameField: 'name',
  fields: [
    text('name', 'Policy', { required: true, searchable: true }), pick('area', 'Area', 'duty_area', { required: true }), num('version', 'Version', { default: 1, readOnly: true }), pick('status', 'Status', 'policy_status', { required: true, default: 'draft', readOnly: true }), date('effective_on', 'Effective date', { readOnly: true }), date('review_due', 'Next review date'),
    user('assignee_id', 'Policy owner', { required: true, default: '$me' }), ref('document_id', 'Policy document', 'document'), area('summary', 'Summary'), multi('ack_roles', 'Only these roles', 'wf_role', { help: 'Leave empty to ask all staff.' }), bool('needs_ack', 'Staff must acknowledge', { default: true }), num('ack_days', 'Days to acknowledge', { min: 1, max: 365, visibleWhen: { field: 'needs_ack', in: ['true'] } }), bool('is_runbook', 'Incident runbook'), user('approved_by', 'Approved by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Policy', columns: 2, fields: ['name', 'area', 'document_id', 'review_due', 'assignee_id', 'needs_ack', 'ack_days', 'ack_roles', 'is_runbook', 'summary', 'status', 'version', 'effective_on', 'approved_by'] }],
  listColumns: ['name', 'area', 'status', 'assignee_id', 'review_due'], defaultSort: { field: 'name', dir: 'asc' },
  ownAccessRule: true, rowFilter: (ctx, p) => (ctx.can('compliance.manage') ? null : `t.status = 'active' or t.assignee_id = ${p(ctx.user.id)}`), writePermission: 'compliance.manage', everyoneViews: true,
});
list('hold_scope', 'Records covered', [c('member', 'One member'), c('episode', 'One Episode'), c('folder', 'One folder of documents'), c('agency', 'The whole agency')], true);
list('hold_status', 'Legal hold status', [c('active', 'In effect', 'blue'), c('released', 'Released', undefined, true)], true);
defineObject({
  key: 'legal_hold', label: 'Legal hold', plural: 'Legal holds', group: 'compliance', icon: 'stop', numberPrefix: 'LH', hidden: true, route: '/compliance/holds', noClone: true, dateField: 'placed_on',
  description: 'Legal holds', nameTemplate: '{number}',
  fields: [
    text('matter', 'Name', { required: true, searchable: true }), text('matter_reference', 'Matter reference', { searchable: true, placeholder: 'Case or claim number' }), text('ordered_by', 'Ordered by', { required: true, placeholder: 'Attorney, court or agency' }), area('reason', 'Reason', { required: true }), ref('order_file_id', 'Written order', 'document'),
    pick('scope', 'Records covered', 'hold_scope', { required: true }), ref('member_id', 'Member', 'member', { visibleWhen: { field: 'scope', in: ['member', 'episode'] }, requiredWhen: [{ field: 'scope', in: ['member', 'episode'] }] }), ref('episode_id', 'Episode', 'episode', { visibleWhen: { field: 'scope', in: ['episode'] }, requiredWhen: [{ field: 'scope', in: ['episode'] }] }), ref('folder_id', 'Folder', 'document_folder', { visibleWhen: { field: 'scope', in: ['folder'] }, requiredWhen: [{ field: 'scope', in: ['folder'] }] }),
    date('from_on', 'Records from'), date('to_on', 'Records to', { help: 'Leave both dates empty to hold records of every date.' }), date('placed_on', 'Start date', { required: true, default: '$today', readOnly: true }), user('placed_by', 'Placed by', { default: '$me', readOnly: true }), pick('status', 'Status', 'hold_status', { required: true, default: 'active', readOnly: true }), num('record_count', 'Records held', { readOnly: true }), date('counted_on', 'Counted on', { readOnly: true }),
    date('released_on', 'Released date', { readOnly: true }), user('released_by', 'Released by', { readOnly: true }), area('release_reason', 'Release reason', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Legal hold', columns: 2, fields: ['matter', 'matter_reference', 'ordered_by', 'placed_on', 'placed_by', 'reason', 'order_file_id'] }, { key: 'scope', label: 'Records covered', columns: 2, fields: ['scope', 'member_id', 'episode_id', 'folder_id', 'from_on', 'to_on'] }, { key: 'released', label: 'Release', columns: 2, fields: ['released_on', 'released_by', 'release_reason'] }],
  listColumns: ['matter', 'member_id', 'placed_on', 'placed_by', 'status', 'scope'], defaultSort: { field: 'placed_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('compliance.manage') || ctx.can('compliance.legal_hold') ? null : 'false'),
  writePermission: 'compliance.legal_hold', hooks: { ...viaSteps('legal hold', (r) => Boolean(r.released_on)), beforeSave: async (ctx, next, existing) => {
    await viaSteps('legal hold', (r) => Boolean(r.released_on)).beforeSave!(ctx, next, existing); const all = { ...existing, ...next };
    // What a hold covers never shrinks quietly: a new hold is placed, and the old one is released with its reason.
    if (existing) { for (const k of ['scope', 'member_id', 'episode_id', 'folder_id', 'from_on', 'to_on']) if (next[k] !== undefined && String(next[k] ?? '').slice(0, 36) !== String((existing[k] instanceof Date ? (existing[k] as Date).toISOString().slice(0, 10) : existing[k]) ?? '').slice(0, 36) && existing.scope) throw badRequest('You can’t change which records a hold covers. Place a new hold, then release this one.'); return; }
    if (all.scope === 'episode') {
      if (!all.episode_id) throw fieldError('episode_id', 'Episode is required.');
      const [e] = await ctx.query<{ member_id: string }>(`select member_id from o_episode where agency_id = $1 and id = $2`, [ctx.agencyId, all.episode_id]); if (all.member_id && e?.member_id !== all.member_id) throw fieldError('episode_id', 'This Episode belongs to another member.'); next.member_id = e?.member_id ?? null;
    } else next.episode_id = null;
    if (all.scope === 'folder') { if (!all.folder_id) throw fieldError('folder_id', 'Folder is required.'); } else next.folder_id = null;
    if (all.scope === 'agency' || all.scope === 'folder') next.member_id = null; else if (!next.member_id) throw fieldError('member_id', 'Member is required.');
    if (all.from_on && all.to_on && String(all.from_on) > String(all.to_on)) throw fieldError('to_on', 'Records to must be after Records from.');
  } },
});
list('retention_class', 'Record type', [c('member_service', 'Member service records'), c('billing', 'Billing records'), c('audit_disclosure', 'Audit trail and disclosure log'), c('compliance', 'Compliance records'), c('operational_log', 'System logs'), c('reference', 'Reference editions'), c('transient', 'Temporary files')], true);
list('keep_unit', 'Period', [c('years', 'Years'), c('months', 'Months'), c('days', 'Days'), c('permanent', 'Permanently')], true);
list('retention_status', 'Retention status', [c('unconfirmed', 'Not confirmed', 'gold'), c('approved', 'Approved', 'green')], true);
defineObject({
  key: 'retention_rule', label: 'Retention period', plural: 'Retention schedule', items: 'Retention periods', group: 'compliance', icon: 'history', hidden: true, addOnly: true, kept: true, route: '/compliance/retention', noClone: true,
  description: 'How long each type of record is kept', nameField: 'record_kind',
  // One line for each type of record. A period changes through its own step, with a reason, and needs a new approval.
  fields: [
    text('record_kind', 'Record type', { required: true, searchable: true, readOnly: true }), pick('record_class', 'Type', 'retention_class', { readOnly: true }), text('includes', 'Includes', { readOnly: true }), num('years', 'Years kept', { readOnly: true, min: 1, max: 100 }), num('keep_for', 'Keep for', { readOnly: true, min: 1, max: 1000 }), pick('keep_unit', 'Period', 'keep_unit', { readOnly: true }), text('period', 'Kept for', { readOnly: true }),
    text('counted_from', 'Counted from', { readOnly: true }), num('minor_age', 'For minors, at least until age', { readOnly: true, min: 18, max: 30 }), text('minor_rule', 'Rule for minors', { readOnly: true }), text('requirement_source', 'Source', { readOnly: true }), pick('status', 'Status', 'retention_status', { required: true, default: 'unconfirmed', readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), date('approved_on', 'Approved date', { readOnly: true }), ref('approval_file_id', 'Signed approval', 'document', { readOnly: true }), user('changed_by', 'Changed by', { readOnly: true }), date('reviewed_on', 'Last reviewed', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }),
    bool('audit_open', 'Audit in progress', { readOnly: true }), date('audit_completed_on', 'Last audit completed', { readOnly: true }), json('terms', 'Contract terms', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Retention', columns: 2, fields: ['period', 'counted_from', 'includes', 'minor_age', 'requirement_source', 'audit_open', 'audit_completed_on'] }, { key: 'approval', label: 'Approval', columns: 2, fields: ['approved_by', 'approved_on', 'approval_file_id', 'reviewed_on', 'reviewed_by'] }],
  listColumns: ['record_kind', 'period', 'counted_from', 'requirement_source', 'status', 'reviewed_on'], defaultSort: { field: 'created_at', dir: 'asc' }, writePermission: 'compliance.manage',
  hooks: { beforeSave: (_ctx, next, existing) => { if (!isSystemWrite(next)) throw badRequest(existing ? 'Use Change retention period so the reason is saved.' : 'The retention schedule has one entry for each record type.'); }, beforeDelete: () => { throw badRequest('Retention schedule entries can’t be deleted.'); } },
});
defineObject({
  key: 'access_review', label: 'Access review', plural: 'Access reviews', group: 'compliance', icon: 'audit', numberPrefix: 'AR', hidden: true, noClone: true, dateField: 'started_on',
  description: 'Reviews of staff access', nameTemplate: '{number}',
  fields: [
    date('started_on', 'Started date', { required: true, default: '$today', readOnly: true }), user('reviewer_id', 'Reviewer', { default: '$me', readOnly: true }), json('people', 'People', { readOnly: true }), num('people_count', 'People', { readOnly: true }), num('change_count', 'Changes requested', { readOnly: true }), num('remove_count', 'Access to remove', { readOnly: true }), text('fingerprint', 'Fingerprint (SHA-256)', { readOnly: true }),
    datetime('signed_at', 'Signed', { readOnly: true }), text('signer_name', 'Signed by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Access review', columns: 2, fields: ['started_on', 'reviewer_id', 'people_count', 'change_count', 'remove_count', 'signed_at', 'signer_name', 'fingerprint'] }],
  listColumns: ['number', 'started_on', 'reviewer_id', 'people_count', 'change_count', 'signed_at'], defaultSort: { field: 'started_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('privacy.access_review') ? null : 'false'), writePermission: 'privacy.access_review', hooks: viaSteps('access review', (r) => Boolean(r.signed_at)),
});

/** A register that holds people takes no entry of a real agency before the signed privacy agreement with SupportSync is on record (COMP-235). A demo or practice agency holds fictional people only. */
for (const key of ['grievance', 'incident_report', 'privacy_incident', 'records_request']) {
  const def = getObject(key)!; const own = def.hooks?.beforeSave;
  def.hooks = { ...def.hooks, beforeSave: async (ctx, next, existing) => {
    if (!existing) {
      const [agency] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
      if (agency && mustBeFictional(agency) && platformInfo(agency).kind === 'production') throw badRequest(`${def.plural} open when SupportSync has recorded your signed business associate agreement. Contact SupportSync.`);
    }
    return own?.(ctx, next, existing);
  } };
}

// ----- Refused disclosures -----
defineObject({
  key: 'disclosure_refusal', label: 'Refused disclosure', plural: 'Refused disclosures', group: 'compliance', icon: 'stop', hidden: true, addOnly: true, kept: true, route: '/compliance/disclosures', phi: true, dateField: 'tried_at', description: 'Attempts to share information that was blocked',
  nameTemplate: '{place} {recipient_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), text('recipient_name', 'Recipient', { readOnly: true, searchable: true }), multi('categories', 'Information categories', 'disclosure_category', { readOnly: true }), pick('purpose', 'Purpose', 'disclosure_purpose', { readOnly: true }),
    area('reason', 'Reason', { required: true, readOnly: true }), text('place', 'Tried from', { required: true, readOnly: true }), user('tried_by', 'Tried by', { readOnly: true }), datetime('tried_at', 'Last tried', { required: true, readOnly: true }), num('tries', 'Tries', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Refused disclosure', columns: 2, fields: ['member_id', 'recipient_name', 'categories', 'purpose', 'reason', 'place', 'tried_by', 'tried_at', 'tries'] }],
  listColumns: ['tried_at', 'member_id', 'recipient_name', 'categories', 'reason', 'place', 'tried_by', 'tries'], defaultSort: { field: 'tried_at', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('compliance.manage') ? null : 'false'),
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Refused disclosures are recorded automatically and can’t be changed.'); }, beforeDelete: () => { throw badRequest('Refused disclosures are kept and cannot be deleted.'); } },
});
