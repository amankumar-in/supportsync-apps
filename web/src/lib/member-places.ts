// The places of a member's page (modules/members/index.tsx draws them), and in which of them each kind of record about a member stands. Every page of such a record
// goes back to its place (lib/belongs.ts), so nobody lands on the overview after reading a consent. An address names a place with ?tab=.
export const MEMBER_PLACES = {
  overview: 'Overview',
  assessments: 'Assessments', 'care-plan': 'Care plan', notes: 'Notes and contacts', calls: 'Calls and contacts', tasks: 'Tasks', visits: 'Visits', referrals: 'Referrals out', messages: 'Messages',
  health: 'Health record', medicines: 'Medicines', orders: 'Orders and results',
  coverage: 'Coverage', authorization: 'Authorization', charges: 'Charges and payments',
  documents: 'Documents', person: 'Details and family', story: 'Case and history',
} as const;
export type MemberPlace = keyof typeof MEMBER_PLACES;

/** Record types about a member, by place. A type that is not named here goes back to the member's overview. */
const HOLDS: Record<Exclude<MemberPlace, 'overview'>, string[]> = {
  assessments: ['form_response', 'form_assignment', 'risk_level', 'measure_assignment', 'identified_need', 'transition_decision', 'reassessment_offer'],
  'care-plan': ['care_plan', 'care_plan_goal', 'care_plan_intervention', 'flex_fund', 'review_item'],
  notes: ['note', 'group_session', 'service_delivery'],
  calls: ['outreach_attempt', 'schedule_contact'],
  tasks: ['task'],
  referrals: ['referral_out', 'resource_share'],
  visits: ['calendar_event', 'waitlist_entry', 'recall', 'appointment_request', 'visit_feedback'],
  messages: ['conversation'],
  health: ['diagnosis', 'allergy', 'vital_sign', 'immunization', 'health_history', 'transition_event', 'pregnancy', 'transition_contact', 'outside_record'],
  medicines: ['medication', 'medication_reconciliation', 'med_order', 'med_dose', 'med_supply', 'med_movement', 'prescription', 'rx_member_pharmacy', 'rx_request'],
  orders: ['clinical_order', 'lab_result'],
  coverage: ['coverage', 'eligibility_check', 'coverage_change'],
  authorization: ['authorization', 'authorization_request', 'auth_flag', 'plan_form', 'county_authorization'],
  charges: ['service_line', 'claim', 'work_item', 'billing_transaction', 'overpayment_case', 'member_receipt', 'member_statement', 'processor_transaction', 'payment_method', 'payment_plan', 'member_refund', 'sliding_fee_grant', 'abn_notice', 'monthly_service_setup', 'legacy_claim', 'legacy_open_item'],
  documents: ['consent', 'disclosure', 'disclosure_refusal', 'document', 'document_send', 'signature_request', 'legacy_record'],
  person: ['member_contact', 'member_address'],
  story: ['episode', 'referral', 'care_team_member', 'care_transfer', 'custody_stay', 'remediation_item', 'grievance', 'incident_report', 'records_request', 'legal_hold', 'foster_requirement', 'foster_request', 'foster_offer', 'foster_placement', 'foster_absence', 'foster_visit', 'foster_hearing', 'foster_sibling'],
};
const PLACE_OF = new Map(Object.entries(HOLDS).flatMap(([place, objects]) => objects.map((o) => [o, place as MemberPlace] as const)));
export const placeOf = (object: string | undefined): MemberPlace => (object && PLACE_OF.get(object)) || 'overview';
export const memberAddress = (memberId: string, place: MemberPlace = 'overview', part?: string) => `/o/member/${memberId}${place === 'overview' && !part ? '' : `?tab=${place}`}${part ? `&sub=${part}` : ''}`;

/** A task of this member opens among the member's tasks when the way to it stands on the member: closing it leaves the person where they were. Any other link stays as it is. */
export const taskHere = (memberId: string, link: string) => { const task = /^\/tasks\?task=([\w-]+)$/.exec(link)?.[1]; return task ? `${memberAddress(memberId, 'tasks')}&task=${task}` : link; };

export interface MemberWay { to: string; label: string; above: Array<{ to: string; label: string }> }
/** The way back of a page about a member: to its place there, with the member and the list over it. `name` is how the member is called; the page of the member says it better once it was open. */
export function memberWay(memberId: string, name: string | null | undefined, place: MemberPlace = 'overview'): MemberWay {
  const list = { to: '/o/member', label: 'Members' }; const member = { to: memberAddress(memberId), label: name?.replace(/^([^,]+), (.+)$/, '$2 $1') || 'Member' };
  return place === 'overview' ? { ...member, above: [list] } : { to: memberAddress(memberId, place), label: MEMBER_PLACES[place], above: [list, member] };
}
