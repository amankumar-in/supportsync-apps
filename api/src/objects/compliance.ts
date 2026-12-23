// Compliance registers: grievances and appeals, member incident reports, privacy incidents, records requests,
// corrective actions, and the compliance program (duties, policies, legal holds, retention, access reviews).
// Workflows follow docs/requirements/17-compliance.md. The leading products are RLDatix and Symplr for incidents and
// grievances, and MRO and Epic Release of Information for records requests.
// Nothing here appears on the member's chart or timeline: a complaint must not change how a member is treated.
import { isSystemWrite } from './clinical.js';
import { area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, text, user } from './helpers.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { badRequest } from '../lib/errors.js';
import type { Ctx } from '../lib/context.js';
import type { ObjectHooks, RecordRow } from '../platform/types.js';
import { protectedInfoIn } from '../modules/compliance/rules.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Lists -----
list('grievance_kind', 'Grievance type', [c('grievance', 'Grievance'), c('appeal', 'Appeal')], true);
list('grievance_status', 'Grievance status', [c('received', 'Received', 'blue'), c('acknowledged', 'Acknowledged', 'gold'), c('under_review', 'Under review', 'gold'), c('resolved', 'Resolved', 'green'), c('closed', 'Closed', 'default', true)], true);
list('grievance_priority', 'Priority', [c('standard', 'Standard'), c('expedited', 'Expedited', 'red')], true);
list('grievance_category', 'Grievance category', ['Quality of care', 'Access to services', 'Staff conduct', 'Privacy', 'Discrimination', 'Language or interpreter', 'Disability access', 'Billing', 'Service denied, reduced or ended', 'Facility', 'Other']);
list('grievance_outcome', 'Outcome', [c('substantiated', 'Substantiated', 'orange'), c('partly_substantiated', 'Partly substantiated', 'gold'), c('not_substantiated', 'Not substantiated'), c('withdrawn', 'Withdrawn'), c('referred', 'Referred to health plan', 'blue'), c('overturned', 'Appeal granted', 'green'), c('upheld', 'Decision upheld')]);
list('compliance_method', 'Method', ['Phone call', 'In person', 'Mail', 'Email', 'Fax', { value: 'member_app', label: 'Member website' }, 'Through a helper', 'Other']);
list('incident_status', 'Incident status', [c('draft', 'Draft'), c('submitted', 'Supervisor review', 'blue'), c('compliance_review', 'Compliance review', 'gold'), c('returned', 'Returned', 'orange'), c('closed', 'Closed', 'default', true)], true);
list('incident_type', 'Incident type', ['Fall or injury', 'Medical emergency', 'Medication error', 'Death', 'Suicide attempt or self-harm', 'Overdose', 'Assault or threat', 'Abuse, neglect or exploitation', 'Missing member', 'Property loss or damage', 'Vehicle accident', 'Infection or exposure', 'Service interruption', 'Other']);
list('incident_severity', 'Severity', [c('minor', 'Minor'), c('moderate', 'Moderate', 'gold'), c('major', 'Major', 'orange'), c('critical', 'Critical', 'red')], true);
list('incident_place', 'Place', ['Member’s home', 'Agency site', 'Community', 'Vehicle', 'Health care facility', 'Telehealth', 'Other']);
list('compliance_yes_no', 'Answer', [c('yes', 'Yes'), c('no', 'No'), c('undecided', 'Not decided', 'gold')], true);
list('privacy_stage', 'Privacy incident status', [c('reported', 'Reported', 'blue'), c('triage', 'Triage', 'gold'), c('contained', 'Contained', 'geekblue'), c('assessment', 'Risk assessment', 'gold'), c('notices', 'Notices', 'orange'), c('review', 'Post-incident review', 'purple'), c('closed', 'Closed', 'default', true)], true);
list('privacy_category', 'Privacy incident category', ['Sent to the wrong person', 'Seen by the wrong person', 'Lost or stolen device', 'Lost or stolen paper', 'Shared account or password', 'Phishing or malware', 'System outage', 'Vendor incident', 'Improper disposal', 'Attempt, no access', 'Other']);
list('privacy_severity', 'Severity', [c('1', '1 Critical', 'red'), c('2', '2 High', 'orange'), c('3', '3 Medium', 'gold'), c('4', '4 Low')], true);
list('privacy_risk', 'Risk level', [c('low', 'Low'), c('medium', 'Medium', 'gold'), c('high', 'High', 'red')], true);
list('privacy_decision', 'Breach decision', [c('breach', 'Breach', 'red'), c('not_breach', 'Not a breach'), c('exception', 'Exception applies')], true);
list('privacy_notice_to', 'Outside notice', [c('hhs', 'Federal regulator (HHS)'), c('state', 'State agency'), c('plan', 'Health plan'), c('media', 'Media'), c('other', 'Other')], true);
list('records_kind', 'Request type', [c('copies', 'Copies'), c('inspect', 'Inspection'), c('amendment', 'Amendment'), c('accounting', 'Accounting of disclosures')], true);
list('amendment_decision', 'Amendment decision', [c('accepted', 'Accepted', 'green'), c('denied', 'Denied', 'orange')], true);
list('second_review_decision', 'Second review decision', [c('upheld', 'Withholding upheld'), c('released', 'Release the records', 'green')], true);
list('records_requester', 'Requested by', [c('member', 'Member'), c('representative', 'Personal representative'), c('third_party', 'Third party'), c('court', 'Subpoena or court order')], true);
list('records_status', 'Request status', [c('received', 'Received', 'blue'), c('gathering', 'Gathering records', 'gold'), c('review', 'In review', 'gold'), c('ready', 'Ready to release', 'geekblue'), c('completed', 'Completed', 'green', true), c('denied', 'Denied', 'orange', true), c('withdrawn', 'Withdrawn', 'default', true)], true);
list('records_format', 'Format', [c('electronic', 'Electronic'), c('paper', 'Paper')], true);
list('records_delivery', 'Delivery method', [c('member_app', 'Member website'), c('pickup', 'Picked up in person'), c('mail', 'Mail'), c('secure_email', 'Secure email'), c('fax', 'Fax'), c('inspected', 'Inspected in person'), c('other', 'Other')], true);
list('records_section', 'Records', [c('member', 'Demographics and contacts'), c('episode', 'Episodes and authorizations'), c('assessment', 'Assessments'), c('care_plan', 'Care plans'), c('note', 'Notes'), c('health', 'Health information'), c('referral', 'Referrals'), c('consent', 'Consents'), c('document', 'Documents'), c('message', 'Messages'), c('billing', 'Billing records')], true);
list('corrective_status', 'Corrective action status', [c('open', 'Open', 'blue'), c('done', 'Done, not verified', 'gold'), c('verified', 'Verified', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('duty_frequency', 'Frequency', [c('once', 'Once'), c('monthly', 'Monthly'), c('quarterly', 'Quarterly'), c('semiannual', 'Every 6 months'), c('yearly', 'Yearly'), c('two_years', 'Every 2 years'), c('three_years', 'Every 3 years')], true);
list('duty_area', 'Area', ['Privacy', 'Security', 'Quality', 'Health plan reporting', 'Licensing', 'Billing compliance', 'Staff', 'Safety', 'Other']);
list('policy_status', 'Policy status', [c('draft', 'Draft'), c('active', 'In effect', 'green'), c('retired', 'Retired', 'default', true)], true);

list('emergency_access_reason', 'Emergency access reason', ['Medical or mental health emergency', 'Safety concern', 'Covering for an absent colleague', 'Member asked for help and the care team is unavailable', 'Other']);

// ----- Who sees what -----
/** People who run compliance see everything except items about themselves; everyone else sees what they reported or were given. */
const register = (assignee: string, extra: string[] = [], also?: (me: string) => string) => (ctx: Ctx, p: (v: unknown) => string): string => {
  const me = p(ctx.user.id);
  const notAboutMe = `t.subject_user_id is distinct from ${me}`;
  return ctx.can('compliance.manage') ? notAboutMe : `${notAboutMe} and (${[`t.created_by = ${me}`, `t."${assignee}" = ${me}`, ...extra.map((f) => `t."${f}" = ${me}`), ...(also ? [also(me)] : [])].join(' or ')})`;
};
const managersOnly = (ctx: Ctx, p: (v: unknown) => string): string | null => (ctx.can('compliance.manage') ? null : `t.assignee_id = ${p(ctx.user.id)}`);

/** Registers are changed through their own steps, so a stage, a decision or a date sent cannot be typed over. */
const viaSteps = (label: string, closed: (existing: RecordRow) => boolean, checked: string[] = []): ObjectHooks => ({
  beforeSave: (_ctx, next, existing) => {
    const system = isSystemWrite(next);
    if (existing && !system && closed(existing)) throw badRequest(`This ${label} is closed and can no longer be changed.`);
    for (const key of checked) if (typeof next[key] === 'string') {
      const found = protectedInfoIn(next[key] as string);
      if (found) throw badRequest(`Remove the ${found}. This register is read by people who may not see member information. Link the member instead.`);
    }
  },
  beforeDelete: () => { throw badRequest(`A ${label} is kept for the record and cannot be deleted. Close it instead.`); },
});

// ----- Grievances and appeals -----
defineObject({
  key: 'grievance', label: 'Grievance', plural: 'Grievances and appeals', group: 'compliance', icon: 'comment', numberPrefix: 'GRV', phi: true, noClone: true, hidden: true, route: '/compliance/grievances', dateField: 'received_on',
  description: 'Grievances and appeals', nameTemplate: '{number}',
  fields: [
    pick('kind', 'Type', 'grievance_kind', { required: true, default: 'grievance' }), pick('priority', 'Priority', 'grievance_priority', { required: true, default: 'standard' }),
    ref('member_id', 'Member', 'member'), text('complainant_name', 'Name', { help: 'When the person is not a member.' }), text('filed_by_name', 'Filed by', { help: 'When someone files for the member.' }), text('filed_by_relationship', 'Relationship'),
    date('received_on', 'Received date', { required: true, default: '$today' }), pick('method', 'Method', 'compliance_method', { required: true }), pick('language', 'Language', 'language'),
    area('own_words', 'Grievance in the member’s words', { required: true }), area('wanted_outcome', 'Outcome requested'),
    pick('category', 'Category', 'grievance_category', { required: true }), ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'), user('subject_user_id', 'Staff member involved'),
    pick('status', 'Status', 'grievance_status', { required: true, default: 'received', readOnly: true }), user('assigned_to', 'Reviewer', { readOnly: true }),
    date('ack_due', 'Acknowledgment due', { readOnly: true }), date('acknowledged_on', 'Acknowledged date', { readOnly: true }), pick('ack_method', 'Acknowledgment method', 'compliance_method', { readOnly: true }), user('ack_by', 'Acknowledged by', { readOnly: true }),
    date('resolution_due', 'Resolution due', { readOnly: true }), area('findings', 'Findings', { readOnly: true }), area('resolution', 'Resolution', { readOnly: true }), pick('outcome', 'Outcome', 'grievance_outcome', { readOnly: true }), date('resolved_on', 'Resolved date', { readOnly: true }), user('resolved_by', 'Resolved by', { readOnly: true }),
    date('notified_on', 'Resolution letter date', { readOnly: true }), pick('notified_method', 'Resolution letter method', 'compliance_method', { readOnly: true }),
    ref('payer_id', 'Health plan', 'payer', { readOnly: true }), date('plan_filed_on', 'Date sent to health plan', { readOnly: true }), text('plan_reference', 'Health plan reference', { readOnly: true }), pick('plan_method', 'Method', 'compliance_method', { readOnly: true }),
    ref('original_id', 'Original grievance', 'grievance', { readOnly: true }), num('appeal_level', 'Appeal level', { readOnly: true }), num('times_reopened', 'Times reopened', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }),
    text('source', 'Source', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [
    { key: 'who', label: 'Who', columns: 2, fields: ['member_id', 'complainant_name', 'filed_by_name', 'filed_by_relationship', 'language'] },
    { key: 'what', label: 'Grievance', columns: 2, fields: ['kind', 'priority', 'received_on', 'method', 'category', 'subject_user_id', 'program_id', 'site_id', 'own_words', 'wanted_outcome'] },
  ],
  listColumns: ['number', 'received_on', 'category', 'member_id', 'status', 'priority', 'assigned_to', 'resolution_due'], defaultSort: { field: 'received_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: register('assigned_to'), hooks: viaSteps('grievance', (r) => r.status === 'closed'),
});

// ----- Member incident reports -----
defineObject({
  key: 'incident_report', label: 'Incident report', plural: 'Incident reports', group: 'compliance', icon: 'alert', numberPrefix: 'IR', phi: true, noClone: true, hidden: true, route: '/compliance/incidents', dateField: 'occurred_at',
  description: 'Member incident reports', nameTemplate: '{number}',
  fields: [
    pick('type', 'Incident type', 'incident_type', { required: true }), pick('severity', 'Severity', 'incident_severity', { required: true }), ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), ref('site_id', 'Site', 'site'),
    datetime('occurred_at', 'Date and time', { required: true }), pick('place', 'Place', 'incident_place', { required: true }), text('place_detail', 'Place details'), user('subject_user_id', 'Staff member involved'),
    text('people_present', 'People present'), area('description', 'What happened', { required: true }), area('immediate_action', 'Immediate action taken', { required: true }), area('injuries', 'Injuries'), bool('medical_attention', 'Medical attention given'),
    bool('emergency_services', 'Emergency services called'), area('people_notified', 'People notified'),
    pick('status', 'Status', 'incident_status', { required: true, default: 'draft', readOnly: true }), datetime('submitted_at', 'Submitted', { readOnly: true }), user('supervisor_id', 'Supervisor', { readOnly: true }), area('supervisor_note', 'Supervisor review', { readOnly: true }), datetime('supervisor_at', 'Supervisor review date', { readOnly: true }),
    user('assigned_to', 'Compliance reviewer', { readOnly: true }), area('compliance_note', 'Compliance review', { readOnly: true }), area('return_reason', 'Return reason', { readOnly: true }),
    pick('outside_report', 'Outside report required', 'compliance_yes_no', { default: 'undecided', readOnly: true }), text('outside_agency', 'Reported to', { readOnly: true }), datetime('outside_due', 'Outside report due', { readOnly: true }), text('outside_due_basis', 'Deadline source', { readOnly: true }), datetime('outside_reported_at', 'Outside report date', { readOnly: true }), text('outside_reference', 'Outside report reference', { readOnly: true }),
    pick('mandated_report', 'Mandated report', 'compliance_yes_no', { default: 'undecided', readOnly: true }), json('addenda', 'Addenda', { readOnly: true }), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [
    { key: 'what', label: 'Incident', columns: 2, fields: ['type', 'severity', 'member_id', 'occurred_at', 'place', 'place_detail', 'site_id', 'subject_user_id', 'people_present'] },
    { key: 'detail', label: 'Description', columns: 1, fields: ['description', 'immediate_action', 'injuries', 'medical_attention', 'emergency_services', 'people_notified'] },
  ],
  listColumns: ['number', 'occurred_at', 'type', 'severity', 'member_id', 'status', 'supervisor_id', 'assigned_to'], defaultSort: { field: 'occurred_at', dir: 'desc' },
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
    pick('category', 'Category', 'privacy_category', { required: true }), pick('severity', 'Severity', 'privacy_severity', { readOnly: true }), date('occurred_on', 'Incident date'), date('discovered_on', 'Discovery date', { help: 'The first day anyone at the agency knew.' }),
    area('what_happened', 'What happened', { required: true, help: 'No names, birth dates or ID numbers.' }), area('done_so_far', 'Action taken so far'), bool('ongoing', 'Information still exposed'), pick('phi_involved', 'Member information involved', 'compliance_yes_no', { default: 'undecided' }),
    user('subject_user_id', 'Staff member involved'), ref('vendor_id', 'Vendor', 'organization'), bool('practice', 'Practice exercise'), text('source', 'Source', { readOnly: true }), datetime('reported_at', 'Reported', { readOnly: true }),
    pick('stage', 'Status', 'privacy_stage', { required: true, default: 'reported', readOnly: true }), user('assigned_to', 'Owner', { readOnly: true }), datetime('triage_due', 'Triage due', { readOnly: true }), datetime('triaged_at', 'Triaged', { readOnly: true }),
    area('containment', 'Containment', { readOnly: true }), date('contained_on', 'Contained date', { readOnly: true }), bool('part2', 'Substance use treatment records (Part 2)', { readOnly: true }), num('affected_count', 'Members affected', { readOnly: true }),
    area('risk_information', 'Information involved', { readOnly: true }), pick('risk_information_level', 'Information risk', 'privacy_risk', { readOnly: true }), area('risk_recipient', 'Who received or used it', { readOnly: true }), pick('risk_recipient_level', 'Recipient risk', 'privacy_risk', { readOnly: true }),
    area('risk_acquired', 'Whether it was viewed or acquired', { readOnly: true }), pick('risk_acquired_level', 'Acquisition risk', 'privacy_risk', { readOnly: true }), area('risk_mitigation', 'Mitigation', { readOnly: true }), pick('risk_mitigation_level', 'Remaining risk', 'privacy_risk', { readOnly: true }),
    pick('decision', 'Breach decision', 'privacy_decision', { readOnly: true }), area('decision_reason', 'Decision reason', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decision date', { readOnly: true }),
    date('notice_due', 'Member notices due', { readOnly: true }), date('delay_until', 'Law enforcement delay until', { readOnly: true }), text('delay_basis', 'Delay requested by', { readOnly: true }), json('outside_notices', 'Outside notices', { readOnly: true }),
    area('root_cause', 'Root cause', { readOnly: true }), area('lessons', 'Lessons learned', { readOnly: true }), date('review_due', 'Post-incident review due', { readOnly: true }), date('reviewed_on', 'Post-incident review date', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
  ],
  sections: [{ key: 'what', label: 'Privacy incident', columns: 2, fields: ['category', 'occurred_on', 'discovered_on', 'phi_involved', 'ongoing', 'subject_user_id', 'vendor_id', 'what_happened', 'done_so_far', 'practice'] }],
  listColumns: ['number', 'discovered_on', 'category', 'severity', 'stage', 'assigned_to', 'affected_count', 'decision', 'notice_due'], defaultSort: { field: 'created_at', dir: 'desc' },
  ownAccessRule: true, rowFilter: register('assigned_to'), hooks: viaSteps('privacy incident', (r) => r.stage === 'closed', ['what_happened', 'done_so_far', 'containment', 'risk_information', 'risk_recipient', 'risk_acquired', 'risk_mitigation', 'decision_reason', 'root_cause', 'lessons']),
});

// ----- Records requests -----
defineObject({
  key: 'records_request', label: 'Records request', plural: 'Records requests', group: 'compliance', icon: 'folder', numberPrefix: 'RR', phi: true, noClone: true, hidden: true, route: '/compliance/records', dateField: 'received_on',
  description: 'Records requests', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('kind', 'Request type', 'records_kind', { required: true, default: 'copies' }), pick('requester', 'Requested by', 'records_requester', { required: true, default: 'member' }),
    text('requester_name', 'Requester name', { visibleWhen: { field: 'requester', in: ['representative', 'third_party', 'court'] } }), ref('requester_organization_id', 'Requester organization', 'organization', { visibleWhen: { field: 'requester', in: ['third_party', 'court'] } }), ref('contact_id', 'Representative on file', 'member_contact', { visibleWhen: { field: 'requester', in: ['representative'] } }), phone('requester_phone', 'Phone'), email('requester_email', 'Email'), area('deliver_to', 'Delivery address'),
    date('received_on', 'Received date', { required: true, default: '$today' }), pick('method', 'Method received', 'compliance_method', { required: true }), pick('format', 'Format', 'records_format', { default: 'electronic', visibleWhen: { field: 'kind', in: ['copies'] } }),
    multi('scope', 'Records requested', 'records_section', { help: 'Leave empty for the whole record.' }), date('from_date', 'From date'), date('to_date', 'To date'), bool('for_benefits', 'For a public benefits claim or appeal'), area('request_note', 'Request details'),
    pick('status', 'Status', 'records_status', { required: true, default: 'received', readOnly: true }), user('assigned_to', 'Assigned to', { readOnly: true }), user('subject_user_id', 'Staff member involved', { readOnly: true }),
    date('completed_on', 'Completed date', { readOnly: true }), bool('late', 'Late', { readOnly: true }), date('due_on', 'Due date', { readOnly: true }), date('outer_due_on', 'Legal limit', { readOnly: true }), text('due_basis', 'Deadline source', { readOnly: true }), date('extended_on', 'Extension date', { readOnly: true }), area('extension_reason', 'Extension reason', { readOnly: true }),
    ref('consent_id', 'Signed release', 'consent', { readOnly: true }), text('legal_basis', 'Legal basis', { readOnly: true }), user('basis_by', 'Legal basis recorded by', { readOnly: true }),
    money('fee', 'Fee', { readOnly: true }), text('fee_basis', 'Fee basis', { readOnly: true }), ref('packet_id', 'Records packet', 'document', { readOnly: true }), text('packet_sha256', 'Packet hash', { readOnly: true }), multi('packet_kinds', 'Kinds of information in the packet', 'disclosure_category', { readOnly: true }),
    pick('delivery', 'Delivery method', 'records_delivery', { readOnly: true }), datetime('released_at', 'Released', { readOnly: true }), user('released_by', 'Released by', { readOnly: true }), ref('disclosure_id', 'Disclosure', 'disclosure', { readOnly: true }), ref('inspection_id', 'Inspection appointment', 'calendar_event', { readOnly: true }),
    bool('some_withheld', 'Some records withheld', { readOnly: true }), date('second_review_on', 'Second review requested', { readOnly: true }), user('second_reviewer', 'Second reviewer', { readOnly: true }), pick('second_decision', 'Second review decision', 'second_review_decision', { readOnly: true }),
    pick('amendment_decision', 'Amendment decision', 'amendment_decision', { readOnly: true }), area('amendment_reason', 'Decision reason', { readOnly: true }), area('disagreement', 'Statement of disagreement', { readOnly: true }), area('denial_reason', 'Denial reason', { readOnly: true }), text('member_note', 'Note to the member', { readOnly: true }),
    text('source', 'Source', { readOnly: true }), text('portal_account_id', 'Member website account', { readOnly: true }), json('steps', 'Steps', { readOnly: true }),
    // What a member chose when they asked, on the member website, for records to go to someone else. The release form is filled from these.
    multi('release_categories', 'Information the member agreed to send', 'disclosure_category', { readOnly: true }), date('release_until', 'Release ends', { readOnly: true }), text('release_purpose', 'Why it is needed', { readOnly: true }), text('release_request_id', 'Release form sent to sign', { readOnly: true }),
  ],
  sections: [
    { key: 'who', label: 'Requester', columns: 2, fields: ['member_id', 'requester', 'requester_name', 'requester_organization_id', 'contact_id', 'requester_phone', 'requester_email', 'deliver_to'] },
    { key: 'what', label: 'Request', columns: 2, fields: ['kind', 'received_on', 'method', 'format', 'scope', 'from_date', 'to_date', 'for_benefits', 'request_note'] },
  ],
  listColumns: ['number', 'received_on', 'member_id', 'kind', 'requester', 'status', 'assigned_to', 'due_on'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: register('assigned_to', ['second_reviewer'], (me) => `exists (select 1 from records_request_item ri where ri.request_id = t.id and ri.reviewer_id = ${me})`), hooks: viaSteps('records request', (r) => ['completed', 'denied', 'withdrawn'].includes(String(r.status))),
});

// ----- Corrective actions -----
defineObject({
  key: 'corrective_action', label: 'Corrective action', plural: 'Corrective actions', group: 'compliance', icon: 'tool', numberPrefix: 'CA', noClone: true, hidden: true, dateField: 'due_on',
  description: 'Corrective actions', nameField: 'action',
  fields: [
    text('action', 'Corrective action', { required: true, searchable: true }), area('cause', 'Cause addressed'), user('assignee_id', 'Assigned to', { required: true }), date('due_on', 'Due date', { required: true }), pick('status', 'Status', 'corrective_status', { required: true, default: 'open', readOnly: true }),
    area('evidence', 'Evidence of completion', { readOnly: true }), date('done_on', 'Completed date', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), date('verified_on', 'Verified date', { readOnly: true }), area('verify_note', 'Verification note', { readOnly: true }),
    ref('grievance_id', 'Grievance', 'grievance'), ref('incident_report_id', 'Incident report', 'incident_report'), ref('privacy_incident_id', 'Privacy incident', 'privacy_incident'),
  ],
  sections: [{ key: 'main', label: 'Corrective action', columns: 2, fields: ['action', 'assignee_id', 'due_on', 'cause', 'grievance_id', 'incident_report_id', 'privacy_incident_id'] }, { key: 'result', label: 'Result', columns: 2, fields: ['status', 'done_on', 'evidence', 'verified_by', 'verified_on', 'verify_note'] }],
  listColumns: ['action', 'assignee_id', 'due_on', 'status', 'number'], defaultSort: { field: 'due_on', dir: 'asc' },
  ownAccessRule: true, rowFilter: managersOnly, writePermission: 'compliance.manage', hooks: viaSteps('corrective action', (r) => ['verified', 'cancelled'].includes(String(r.status))),
});

// ----- The compliance program -----
defineObject({
  key: 'compliance_duty', label: 'Compliance duty', plural: 'Compliance duties', group: 'compliance', icon: 'calendar', hidden: true, noClone: true, dateField: 'next_due',
  description: 'Recurring compliance duties', nameField: 'name',
  fields: [
    text('name', 'Duty', { required: true, searchable: true }), pick('area', 'Area', 'duty_area', { required: true }), pick('frequency', 'Frequency', 'duty_frequency', { required: true, default: 'yearly' }), date('next_due', 'Next due', { required: true }), user('assignee_id', 'Assigned to', { required: true }), num('remind_days', 'Reminder (days before)', { min: 0, max: 180, default: 14 }),
    area('instructions', 'Instructions'), text('requirement_source', 'Requirement source', { placeholder: 'Contract, law or policy' }), bool('active', 'Active', { default: true }), date('last_done_on', 'Last completed', { readOnly: true }), json('completions', 'Completions', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Compliance duty', columns: 2, fields: ['name', 'area', 'frequency', 'next_due', 'assignee_id', 'remind_days', 'requirement_source', 'active', 'instructions', 'last_done_on'] }],
  listColumns: ['name', 'area', 'frequency', 'next_due', 'assignee_id', 'last_done_on', 'active'], defaultSort: { field: 'next_due', dir: 'asc' }, ownAccessRule: true, rowFilter: managersOnly, writePermission: 'compliance.manage',
});
defineObject({
  key: 'policy', label: 'Policy', plural: 'Policies', group: 'compliance', icon: 'book', numberPrefix: 'POL', hidden: true, noClone: true, dateField: 'review_due',
  description: 'Policies and procedures', nameField: 'name',
  fields: [
    text('name', 'Policy', { required: true, searchable: true }), pick('area', 'Area', 'duty_area', { required: true }), num('version', 'Version', { default: 1, readOnly: true }), pick('status', 'Status', 'policy_status', { required: true, default: 'draft', readOnly: true }), date('effective_on', 'Effective date', { readOnly: true }), date('review_due', 'Next review date'),
    user('assignee_id', 'Policy owner', { required: true, default: '$me' }), ref('document_id', 'Policy document', 'document'), area('summary', 'Summary'), bool('needs_ack', 'Staff must acknowledge', { default: true }), user('approved_by', 'Approved by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Policy', columns: 2, fields: ['name', 'area', 'document_id', 'review_due', 'assignee_id', 'needs_ack', 'summary', 'status', 'version', 'effective_on', 'approved_by'] }],
  listColumns: ['name', 'area', 'status', 'version', 'effective_on', 'review_due', 'assignee_id'], defaultSort: { field: 'name', dir: 'asc' },
  ownAccessRule: true, rowFilter: (ctx, p) => (ctx.can('compliance.manage') ? null : `t.status = 'active' or t.assignee_id = ${p(ctx.user.id)}`), writePermission: 'compliance.manage', everyoneViews: true,
});
defineObject({
  key: 'legal_hold', label: 'Legal hold', plural: 'Legal holds', group: 'compliance', icon: 'stop', numberPrefix: 'LH', hidden: true, noClone: true, dateField: 'placed_on',
  description: 'Legal holds', nameTemplate: '{number}',
  fields: [
    text('matter', 'Matter', { required: true, searchable: true }), ref('member_id', 'Member', 'member', { help: 'Empty holds every record in the agency.' }), area('reason', 'Reason', { required: true }), date('placed_on', 'Placed date', { required: true, default: '$today', readOnly: true }), user('placed_by', 'Placed by', { default: '$me', readOnly: true }),
    date('released_on', 'Released date', { readOnly: true }), user('released_by', 'Released by', { readOnly: true }), area('release_reason', 'Release reason', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Legal hold', columns: 2, fields: ['matter', 'member_id', 'reason', 'placed_on', 'placed_by', 'released_on', 'released_by', 'release_reason'] }],
  listColumns: ['number', 'matter', 'member_id', 'placed_on', 'placed_by', 'released_on'], defaultSort: { field: 'placed_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('compliance.manage') || ctx.can('compliance.legal_hold') ? null : 'false'),
  writePermission: 'compliance.legal_hold', hooks: viaSteps('legal hold', (r) => Boolean(r.released_on)),
});
defineObject({
  key: 'retention_rule', label: 'Retention rule', plural: 'Retention rules', group: 'compliance', icon: 'history', hidden: true, noClone: true,
  description: 'Record retention schedule', nameField: 'record_kind',
  fields: [
    text('record_kind', 'Record type', { required: true, searchable: true }), num('years', 'Years kept', { required: true, min: 1, max: 100 }), text('counted_from', 'Counted from', { required: true, placeholder: 'Last service date' }), text('minor_rule', 'Rule for minors'), text('requirement_source', 'Requirement source', { required: true }),
    user('approved_by', 'Approved by', { readOnly: true }), date('approved_on', 'Approved date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Retention rule', columns: 2, fields: ['record_kind', 'years', 'counted_from', 'minor_rule', 'requirement_source', 'approved_by', 'approved_on'] }],
  listColumns: ['record_kind', 'years', 'counted_from', 'minor_rule', 'requirement_source', 'approved_by', 'approved_on'], defaultSort: { field: 'record_kind', dir: 'asc' },
  // A change to an approved rule needs a new approval.
  writePermission: 'compliance.manage', hooks: { beforeSave: (_ctx, next, existing) => { const system = isSystemWrite(next); if (existing && !system) { next.approved_by = null; next.approved_on = null; } } },
});
defineObject({
  key: 'access_review', label: 'Access review', plural: 'Access reviews', group: 'compliance', icon: 'audit', numberPrefix: 'AR', hidden: true, noClone: true, dateField: 'started_on',
  description: 'Reviews of staff access', nameTemplate: '{number}',
  fields: [
    date('started_on', 'Started date', { required: true, default: '$today', readOnly: true }), user('reviewer_id', 'Reviewer', { default: '$me', readOnly: true }), json('people', 'People', { readOnly: true }), num('people_count', 'People', { readOnly: true }), num('change_count', 'Changes requested', { readOnly: true }),
    datetime('signed_at', 'Signed', { readOnly: true }), text('signer_name', 'Signed by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Access review', columns: 2, fields: ['started_on', 'reviewer_id', 'people_count', 'change_count', 'signed_at', 'signer_name'] }],
  listColumns: ['number', 'started_on', 'reviewer_id', 'people_count', 'change_count', 'signed_at'], defaultSort: { field: 'started_on', dir: 'desc' },
  ownAccessRule: true, rowFilter: (ctx) => (ctx.can('privacy.access_review') ? null : 'false'), writePermission: 'privacy.access_review', hooks: viaSteps('access review', (r) => Boolean(r.signed_at)),
});
