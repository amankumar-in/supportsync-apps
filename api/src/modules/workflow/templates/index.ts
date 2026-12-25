// The template library: ready-made workflows an agency installs and then reshapes. A new plan or
// program is added by adding a template here (or by an agency building its own from a blank one).
import type { Branch, Completion, ConditionGroup, StepDef, WorkflowBody, WorkflowTemplate } from '../types.js';
import cencalEcm from './cencal-ecm.json' with { type: 'json' };

const all = (...conditions: ConditionGroup['conditions']): ConditionGroup => ({ match: 'all', conditions });
const manual: Completion = { mode: 'manual', allowManual: true };

interface Draft {
  key: string; phase: string; title: string; description: string; kind?: StepDef['kind']; lane?: string; role?: string; completion?: Completion; next?: Array<Partial<Branch> & { to: string }>;
  ends?: StepDef['ends']; deadline?: StepDef['deadline']; citation?: string; exclusive?: boolean; /** What its task is called, when the title is a question. */ subject?: string; /** The same for a row that shows the member. */ short?: string;
}

/** Skeleton steps are a starting outline: every one is marked "to verify" until the agency confirms it against its own contract. */
function outline(drafts: Draft[], sourceNote: string): StepDef[] {
  return drafts.map((d, index) => ({
    key: d.key, phase: d.phase, title: d.title, description: d.description, kind: d.kind ?? 'action', lane: d.lane ?? 'agency', ...(d.role ? { role: d.role } : {}),
    completion: d.completion ?? (d.kind === 'milestone' ? { mode: 'auto' } : manual),
    ...(d.deadline ? { deadline: d.deadline } : {}), ...(d.exclusive ? { exclusive: true } : {}), ...(d.subject || d.short ? { task: { create: true, ...(d.subject ? { subject: d.subject } : {}), ...(d.short ? { short: d.short } : {}) } } : {}),
    source: { labels: ['TV'], confirmed: false, citations: [{ label: 'TV', text: d.citation ?? sourceNote }], sources: [], openItems: ['Confirm this step against the agency’s contract and the plan’s current instructions.'] },
    next: (d.next ?? []).map((b) => ({ kind: 'flow' as const, ...b })),
    ...(d.ends ? { ends: d.ends } : {}),
    layout: { col: index, row: 0 },
  }));
}

const csSource = 'Outline from the Community Supports research digest (DHCS Community Supports guidance as summarized in the project research). Plan-specific forms, deadlines and routes are not confirmed.';

const csHousingNavigation: WorkflowBody = {
  lanes: [
    { key: 'agency', name: 'Agency staff', type: 'agency' }, { key: 'plan', name: 'Health plan', type: 'payer' }, { key: 'member', name: 'Member', type: 'member' }, { key: 'system', name: 'SupportSync', type: 'system' },
  ],
  responsibilities: [
    { key: 'lead_care_manager', label: 'Housing navigator', resolve: [{ type: 'field', path: 'subject.care_manager_id' }, { type: 'field', path: 'subject.owner_id' }] },
    { key: 'supervisor', label: 'Supervisor', resolve: [{ type: 'field', path: 'subject.supervisor_id' }, { type: 'supervisor_of', role: 'lead_care_manager' }, { type: 'agency_role', roleKey: 'supervisor', pick: 'least_loaded' }] },
    { key: 'intake', label: 'Intake Coordinator', resolve: [{ type: 'agency_role', roleKey: 'intake_coordinator', pick: 'least_loaded' }, { type: 'responsibility', role: 'supervisor' }] },
    { key: 'biller', label: 'Billing Specialist', resolve: [{ type: 'agency_role', roleKey: 'billing_specialist', pick: 'least_loaded' }, { type: 'responsibility', role: 'supervisor' }] },
  ],
  phases: [
    { key: 'receive', n: 1, title: 'Receive and verify', mode: 'once', entry: ['cs_receive'], summary: 'A referral arrives by plan roster, referral platform notice or direct referral. Membership, service criteria and exclusions are checked independently.' },
    { key: 'packet', n: 2, title: 'Consent and packet', mode: 'once', entry: ['cs_consent'], summary: 'Consent is recorded and the packet is assembled: housing assessment, search plan and consent.' },
    { key: 'authorization', n: 3, title: 'Authorization', mode: 'once', entry: ['cs_auth_request'], summary: 'The plan is asked to authorize the service and its decision is recorded.' },
    { key: 'deliver', n: 4, title: 'Navigation services', mode: 'once', entry: ['cs_deliver'], summary: 'Applications, barriers and landlord contacts, each recorded with its date, staff member and outcome.' },
    { key: 'close', n: 5, title: 'Follow-up and closure', mode: 'once', entry: ['cs_outcome'], summary: 'Placement or an unresolved need leads to a review for housing deposits or tenancy services, a financial check and closure.' },
  ],
  steps: outline([
    { key: 'cs_receive', phase: 'receive', role: 'intake', title: 'Record the referral and who sent it', short: 'Record the referral', description: 'Record the outside reference number, owner, sender and purpose. Opening a notice does not approve anything and sends nothing out.', next: [{ to: 'cs_verify' }] },
    { key: 'cs_verify', phase: 'receive', role: 'intake', title: 'Check plan membership, service criteria and exclusions', subject: 'Check the member’s plan, whether they meet the criteria, and other services', short: 'Check plan and criteria', description: 'Check each one independently and keep the dated evidence. A plan listing a service is a lead, not permission.', next: [{ to: 'cs_qualify' }] },
    { key: 'cs_qualify', phase: 'receive', role: 'lead_care_manager', kind: 'decision', title: 'Does the member qualify?', subject: 'Decide whether the member qualifies for {{vars.program}}', short: 'Does the member qualify?', description: 'Housing risk, the member’s own goal and location.', next: [{ to: 'cs_consent', label: 'Yes' }, { to: 'cs_close', label: 'No' }] },
    { key: 'cs_consent', phase: 'packet', role: 'lead_care_manager', title: 'Record consent', subject: 'Record the member’s consent', short: 'Record the consent', description: 'Method, scope, who gave it and on what authority, when, and the evidence. Taking part and sharing information are separate permissions.', next: [{ to: 'cs_packet' }] },
    { key: 'cs_packet', phase: 'packet', role: 'lead_care_manager', kind: 'document', title: 'Assemble the packet', subject: 'Put together the documents for the plan', short: 'Prepare the documents', description: 'Housing assessment, housing search plan and consent.', next: [{ to: 'cs_auth_request' }] },
    { key: 'cs_auth_request', phase: 'authorization', role: 'lead_care_manager', title: 'Ask the plan to authorize the service', short: 'Request the authorization', description: 'Send the request the way the plan accepts and record the confirmation.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'authorization.status', op: 'in', value: ['submitted', 'pended', 'approved', 'partial', 'denied'] }) }, next: [{ to: 'cs_auth_decision' }] },
    { key: 'cs_auth_decision', phase: 'authorization', lane: 'plan', role: 'lead_care_manager', kind: 'decision', title: 'Plan decision: approved?', subject: 'Record {{vars.plan}}’s decision on the authorization request', short: 'Record the plan’s decision', description: 'Recorded from the plan’s own record: approved, more information needed, or denied.',
      next: [{ to: 'cs_deliver', label: 'Approved', when: all({ field: 'authorization.status', op: 'in', value: ['approved', 'partial'] }) }, { to: 'cs_auth_request', label: 'More information needed', kind: 'loop_back' }, { to: 'cs_close', label: 'Denied', when: all({ field: 'authorization.status', op: 'eq', value: 'denied' }) }] },
    { key: 'cs_deliver', phase: 'deliver', role: 'lead_care_manager', title: 'Deliver navigation services', subject: 'Help the member find housing and record each contact', short: 'Help find housing', description: 'Applications, barriers and landlord contacts. Record the actual dates, staff member, outcome and evidence before anything is charged.', next: [{ to: 'cs_outcome' }] },
    { key: 'cs_outcome', phase: 'close', role: 'lead_care_manager', kind: 'decision', title: 'Was housing found?', subject: 'Record whether the member found housing', short: 'Was housing found?', description: 'Placement, or a need that is still unresolved.', next: [{ to: 'cs_handoff', label: 'Placed' }, { to: 'cs_review', label: 'Need unresolved' }] },
    { key: 'cs_handoff', phase: 'close', role: 'lead_care_manager', title: 'Review for housing deposits or tenancy services', subject: 'Check whether the member needs help with a deposit or keeping the home', short: 'Check whether help is needed', description: 'Each further service is its own episode with its own authorization.', next: [{ to: 'cs_financial' }] },
    { key: 'cs_review', phase: 'close', role: 'supervisor', title: 'Review the unresolved need', subject: 'Decide what to do for a member who still has no housing', short: 'Decide on the open need', description: 'Decide the next support and who owns it.', next: [{ to: 'cs_financial' }] },
    { key: 'cs_financial', phase: 'close', role: 'biller', title: 'Financial check', subject: 'Check that everything is billed and paid', short: 'Check billing is settled', description: 'Match service dates to recorded contacts. No duplicate coordination with other case management.', next: [{ to: 'cs_close' }] },
    { key: 'cs_close', phase: 'close', role: 'lead_care_manager', title: 'Record the outcome and close the service', subject: 'Record how it ended and close the service', short: 'Close the service', description: 'Record why the service ended and report it to the plan the way the plan asks.', next: [{ to: 'cs_end' }] },
    { key: 'cs_end', phase: 'close', kind: 'milestone', lane: 'system', title: 'Service closed', description: 'The housing navigation service has ended.', ends: 'instance' },
  ], csSource),
  clocks: [],
  anchors: { referral_received: 'referral.received_at', assignment: 'subject.assigned_on', enrollment: 'subject.enrolled_on', authorization_decision: 'authorization.decision_on' },
  context: [{ alias: 'authorization', object: 'authorization', linkField: 'episode_id', sort: { field: 'created_at', dir: 'desc' } }],
  start: [{ when: all({ field: 'subject.stage', op: 'eq', value: 'closed' }), skip: true, note: 'The episode is already closed.' }, { step: 'cs_receive' }],
  notes: ['A starting outline, not a confirmed process. No deadline is set because none is confirmed for the agency; add them as clocks once the plan’s instructions are on record.'],
};

const referralToEnrollment: WorkflowBody = {
  lanes: [{ key: 'agency', name: 'Agency staff', type: 'agency' }, { key: 'system', name: 'SupportSync', type: 'system' }, { key: 'partner', name: 'Referrer', type: 'partner' }],
  responsibilities: [
    { key: 'intake', label: 'Referral owner', resolve: [{ type: 'field', path: 'subject.owner_id' }, { type: 'agency_role', roleKey: 'intake_coordinator', pick: 'least_loaded' }] },
    { key: 'supervisor', label: 'Supervisor', resolve: [{ type: 'supervisor_of', role: 'intake' }, { type: 'agency_role', roleKey: 'supervisor', pick: 'least_loaded' }] },
  ],
  phases: [
    { key: 'receive', n: 1, title: 'Receive', mode: 'once', entry: ['r_received'], summary: 'The referral is on file with an owner and is acknowledged.' },
    { key: 'review', n: 2, title: 'Review', mode: 'once', entry: ['r_identity'], summary: 'The person is matched to a member record and eligibility is checked.' },
    { key: 'decide', n: 3, title: 'Decide and close the loop', mode: 'once', entry: ['r_decide'], summary: 'The referral is accepted or declined, and the referrer is told the outcome.' },
  ],
  steps: outline([
    { key: 'r_received', phase: 'receive', kind: 'milestone', lane: 'system', title: 'Referral received', description: 'The referral is kept exactly as it arrived.', next: [{ to: 'r_acknowledge' }] },
    { key: 'r_acknowledge', phase: 'receive', role: 'intake', title: 'Acknowledge the referral', subject: 'Tell the sender that the referral arrived', short: 'Confirm the referral arrived', description: 'Let the referrer know it arrived and who is handling it.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.acknowledged_at', op: 'is_not_empty' }) }, deadline: { clock: 'acknowledge_referral' }, next: [{ to: 'r_identity' }] },
    { key: 'r_identity', phase: 'review', role: 'intake', title: 'Find or create the member record', subject: 'Find the member’s record or make a new one', short: 'Find or make the record', description: 'Search for an existing record before creating a new one. Records are never merged automatically.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.member_id', op: 'is_not_empty' }) }, next: [{ to: 'r_eligibility' }] },
    { key: 'r_eligibility', phase: 'review', role: 'intake', title: 'Check eligibility and keep the evidence', short: 'Check eligibility', description: 'Record what was checked, when, by whom and the result.', next: [{ to: 'r_decide' }] },
    { key: 'r_decide', phase: 'decide', role: 'supervisor', kind: 'decision', title: 'Accept the referral?', subject: 'Accept or decline the referral', short: 'Accept or decline', description: 'Accept and open an episode, or decline with a reason.',
      next: [{ to: 'r_open', label: 'Accept', when: all({ field: 'subject.status', op: 'eq', value: 'converted' }) }, { to: 'r_decline', label: 'Decline', when: all({ field: 'subject.status', op: 'in', value: ['declined', 'duplicate'] }) }] },
    { key: 'r_open', phase: 'decide', role: 'intake', title: 'Open the episode and assign a care manager', subject: 'Open the case and assign a care manager', short: 'Open the case', description: 'One episode for this member in this program, with an owner.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.episode_id', op: 'is_not_empty' }) }, next: [{ to: 'r_loop' }] },
    { key: 'r_decline', phase: 'decide', role: 'intake', title: 'Record why the referral was declined', short: 'Record why it was declined', description: 'Keep the reason on the referral.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.decline_reason', op: 'is_not_empty' }) }, next: [{ to: 'r_loop' }] },
    { key: 'r_loop', phase: 'decide', role: 'intake', title: 'Tell the referrer the outcome', subject: 'Tell the person who referred the member how it went', short: 'Tell the referrer', description: 'Close the loop with the person or organization that referred.', completion: { mode: 'field_value', allowManual: true, field: all({ field: 'subject.loop_status', op: 'is_not_empty' }) }, next: [{ to: 'r_end' }] },
    { key: 'r_end', phase: 'decide', kind: 'milestone', lane: 'system', title: 'Referral complete', description: 'Decided and the loop is closed.', ends: 'instance' },
  ], 'A general outline for any program. Add the plan’s own steps, forms and deadlines.'),
  clocks: [{ key: 'acknowledge_referral', name: 'Acknowledge a referral', amount: null, unit: 'business_days', direction: 'after', anchor: { type: 'date_field', path: 'subject.received_at' }, label: 'AGENCY', text: 'Not set. Enter the number of days your agency or the plan allows.', confirmed: false }],
  anchors: { referral_received: 'subject.received_at' },
  context: [],
  start: [{ when: all({ field: 'subject.direction', op: 'eq', value: 'out' }), skip: true, note: 'This workflow is for referrals coming in.' }, { when: all({ field: 'subject.status', op: 'in', value: ['converted', 'declined', 'duplicate'] }), skip: true, note: 'The referral is already decided.' }, { step: 'r_received' }],
  notes: ['A general outline. Nothing in it is a plan rule.'],
};

export const templates: WorkflowTemplate[] = [
  cencalEcm as unknown as WorkflowTemplate,
  { key: 'cs_housing_navigation', name: 'Community Supports: Housing Transition Navigation', subject: 'episode', programType: 'cs', version: '0.2 outline', status: 'skeleton', description: 'A starting outline for housing transition navigation: receive and verify, consent and packet, authorization, navigation services, follow-up and closure. Every step is marked “to verify”.', body: csHousingNavigation },
  { key: 'referral_to_enrollment', name: 'Referral to enrollment', subject: 'referral', version: '0.2 outline', status: 'skeleton', description: 'A general flow for any program: acknowledge the referral, match the person, check eligibility, accept or decline, and close the loop with the referrer.', body: referralToEnrollment },
];

export const getTemplate = (key: string) => templates.find((t) => t.key === key);

export const templateSummary = (t: WorkflowTemplate) => ({
  key: t.key, name: t.name, description: t.description, subject: t.subject, programType: t.programType ?? null, payerName: t.payerName ?? null, version: t.version, status: t.status,
  phases: t.body.phases.length, steps: t.body.steps.length, clocks: t.body.clocks.length, unconfirmedSteps: t.body.steps.filter((s) => !s.source.confirmed).length, unconfirmedClocks: t.body.clocks.filter((c) => !c.confirmed).length,
});
