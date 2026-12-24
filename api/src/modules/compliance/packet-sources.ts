// What belongs to a member's record when somebody asks for it: the designated record set of 45 CFR 164.501, which is the medical and billing records
// and every other record used to make decisions about the person. Each record type about a member is in SOURCES or in NOT_RECORDS with its reason;
// a test fails for a new type that is in neither. Precedent: the release worklist of MRO and Epic Release of Information.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { listRecords } from '../../platform/engine.js';
import type { Filter } from '../../platform/types.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import type { Scope } from '../portal/access.js';
import { expandRows, loadRows } from '../scheduling/events.js';
import { givenAloneSql } from '../documents/minor-rules.js';

export type Section = 'member' | 'episode' | 'appointment' | 'assessment' | 'care_plan' | 'note' | 'health' | 'referral' | 'placement' | 'consent' | 'document' | 'message' | 'billing';
/** The order in the packet. */
export const SECTIONS: Section[] = ['member', 'episode', 'appointment', 'assessment', 'care_plan', 'note', 'health', 'referral', 'placement', 'consent', 'document', 'message', 'billing'];
export interface Source {
  section: Section; object: string; /** The day it belongs to, on alias t. */ day: string; /** The last day, for a record that covers a stretch of time. */ until?: string; /** Extra condition on alias t. */ where?: string;
  /** The column that marks a restricted row: `sensitive` unless named. */ sensitive?: boolean | string; /** Another way to tell, with $3 the member's restricted episodes. */ restricted?: string;
  /** What a helper must be allowed to see, when it is not the section's own. */ scope?: Scope;
  /** Many short rows that are printed as one list, with these fields. */ rolled?: { title: string; fields: string[]; by: string };
}
const made = 'agency_day($1, t.created_at)';
/** Drafts are left out: a note or form that nobody signed or finished is not yet part of the record. A record tied to a restricted Episode counts as restricted too. */
export const SOURCES: Source[] = [
  { section: 'member', object: 'member', day: made }, { section: 'member', object: 'member_contact', day: made }, { section: 'member', object: 'coverage', day: 't.effective_date', scope: 'coverage' },
  { section: 'member', object: 'member_address', day: `coalesce(t.used_from, ${made})`, rolled: { title: 'Other addresses', fields: ['contact_name', 'relationship', 'street', 'unit', 'city', 'state', 'zip', 'phone', 'used_from', 'used_until', 'notes'], by: 'used_from' } },
  { section: 'member', object: 'care_team_member', day: `coalesce(t.start_date, ${made})`, rolled: { title: 'Care team', fields: ['name', 'user_id', 'role', 'organization_name', 'phone', 'start_date', 'end_date', 'notes'], by: 'start_date' } },
  { section: 'episode', object: 'episode', day: made, restricted: 't.id = any($3::uuid[])' }, { section: 'episode', object: 'authorization', day: 't.start_date' }, { section: 'episode', object: 'outreach_attempt', day: made },
  { section: 'episode', object: 'care_transfer', day: `coalesce(t.requested_on, ${made})`, restricted: 't.from_episode_id = any($3::uuid[]) or t.to_episode_id = any($3::uuid[])' }, { section: 'episode', object: 'county_authorization', day: made, where: 't.drafted is not true' }, { section: 'episode', object: 'custody_stay', day: `coalesce(t.booked_on, ${made})` },
  { section: 'episode', object: 'service_delivery', day: `coalesce(t.delivered_on, ${made})` }, { section: 'episode', object: 'remediation_item', day: made }, { section: 'episode', object: 'flex_fund', day: `coalesce(t.requested_on, ${made})` },
  { section: 'appointment', object: 'calendar_event', day: 'agency_day($1, t.start_at)', where: `t.kind = 'appointment'`, scope: 'appointments', rolled: { title: 'Appointments', fields: [], by: 'start_at' } },
  { section: 'assessment', object: 'form_response', day: 't.administered_on', where: `t.status <> 'draft' and t.practice_mode is not true`, sensitive: true },
  { section: 'assessment', object: 'identified_need', day: `coalesce(t.found_on, ${made})`, where: `t.status = 'accepted'`, sensitive: true },
  { section: 'assessment', object: 'risk_level', day: 't.computed_on', rolled: { title: 'Risk levels', fields: ['computed_on', 'level', 'total'], by: 'computed_on' } },
  { section: 'care_plan', object: 'care_plan', day: 't.start_date', where: `t.status <> 'draft'` },
  { section: 'note', object: 'note', day: 't.service_date', where: "t.status in ('signed', 'amended')", sensitive: true },
  { section: 'health', object: 'diagnosis', day: 't.diagnosed_on', sensitive: true }, { section: 'health', object: 'medication', day: 't.start_date', sensitive: true }, { section: 'health', object: 'allergy', day: made },
  { section: 'health', object: 'health_history', day: `coalesce(t.happened_on, ${made})`, sensitive: true }, { section: 'health', object: 'medication_reconciliation', day: 't.performed_on' },
  { section: 'health', object: 'med_order', day: 'coalesce(agency_day($1, t.start_at), t.ordered_on)', until: 'agency_day($1, coalesce(t.stopped_at, t.end_at, now()))', where: `t.status not in ('unsigned', 'cancelled')`, sensitive: true },
  { section: 'health', object: 'prescription', day: `coalesce(t.written_on, ${made})`, where: `t.status not in ('draft', 'pending')`, sensitive: true }, { section: 'health', object: 'rx_request', day: `coalesce(t.received_on, ${made})`, where: `t.status <> 'pending'`, sensitive: true },
  { section: 'health', object: 'transition_decision', day: `coalesce(t.decided_on, ${made})` },
  { section: 'health', object: 'clinical_order', day: 't.ordered_on', where: `t.status <> 'unsigned'`, sensitive: true },
  { section: 'health', object: 'vital_sign', day: 'agency_day($1, t.taken_at)' }, { section: 'health', object: 'lab_result', day: 't.collected_on', sensitive: true }, { section: 'health', object: 'immunization', day: made },
  { section: 'health', object: 'transition_event', day: `coalesce(t.admit_date, ${made})` }, { section: 'health', object: 'transition_contact', day: `coalesce(t.happened_on, ${made})`, where: 't.entered_in_error is not true' }, { section: 'health', object: 'pregnancy', day: `coalesce(t.identified_on, ${made})` },
  { section: 'referral', object: 'referral', day: 'agency_day($1, t.received_at)', restricted: 'exists (select 1 from o_episode e where e.referral_id = t.id and e.id = any($3::uuid[]))' }, { section: 'referral', object: 'referral_out', day: made },
  { section: 'referral', object: 'resource_share', day: `coalesce(agency_day($1, t.shared_at), ${made})`, rolled: { title: 'Shared resources', fields: ['shared_at', 'summary', 'method', 'language', 'shared_by'], by: 'shared_at' } },
  { section: 'placement', object: 'foster_request', day: made }, { section: 'placement', object: 'foster_placement', day: `coalesce(t.start_on, ${made})` }, { section: 'placement', object: 'foster_visit', day: 'agency_day($1, t.start_at)' }, { section: 'placement', object: 'foster_absence', day: `coalesce(t.from_on, ${made})` },
  { section: 'placement', object: 'foster_hearing', day: 'agency_day($1, t.at)' }, { section: 'placement', object: 'foster_requirement', day: `coalesce(t.done_on, ${made})` }, { section: 'placement', object: 'foster_sibling', day: made },
  { section: 'consent', object: 'consent', day: 't.signed_on', restricted: givenAloneSql('t') }, { section: 'consent', object: 'monthly_service_setup', day: `coalesce(t.consent_on, ${made})` },
  { section: 'document', object: 'document', day: `coalesce(t.document_date, ${made})`, sensitive: true, restricted: `exists (select 1 from o_consent c where c.agency_id = t.agency_id and c.document_id = t.id and c.deleted_at is null and ${givenAloneSql('c')})`, where: `t.kind is distinct from 'record_copy' and t.source is distinct from 'records_request' and not exists (select 1 from doc_link l where l.document_id = t.id and l.object in ('grievance','incident_report','privacy_incident','records_request'))` },
  // Notes and documents of the prior system, as they were signed there. A later version replaces an earlier one.
  { section: 'document', object: 'legacy_record', day: `coalesce(t.service_date, ${made})`, sensitive: 'restricted', where: 't.replaced_by_id is null' },
  { section: 'message', object: 'conversation', day: made, until: 'agency_day($1, coalesce(t.last_message_at, t.created_at))', sensitive: true },
  { section: 'billing', object: 'claim', day: made, restricted: 'exists (select 1 from o_service_line s where s.claim_id = t.id and s.deleted_at is null and (cardinality(s.restricted_diagnoses) > 0 or s.episode_id = any($3::uuid[])))' }, { section: 'billing', object: 'member_statement', day: made },
  { section: 'billing', object: 'abn_notice', day: `coalesce(t.given_on, ${made})` }, { section: 'billing', object: 'payment_plan', day: `coalesce(t.start_date, ${made})` }, { section: 'billing', object: 'member_refund', day: `coalesce(t.sent_on, ${made})` }, { section: 'billing', object: 'sliding_fee_grant', day: 't.starts_on' },
  { section: 'billing', object: 'service_line', day: 't.service_date', rolled: { title: 'Charges', fields: ['service_date', 'number', 'service_code', 'charge_label', 'units', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'rendering_user_id', 'payer_id', 'charge', 'paid', 'adjusted', 'balance', 'status'], by: 'service_date' } },
  { section: 'billing', object: 'billing_transaction', day: 't.posted_on', rolled: { title: 'Payments and adjustments', fields: ['posted_on', 'number', 'type', 'amount', 'reason_text', 'reference'], by: 'posted_on' } },
  { section: 'billing', object: 'member_receipt', day: 't.received_on', rolled: { title: 'Payment receipts', fields: ['received_on', 'number', 'amount', 'method', 'payment_for', 'status'], by: 'received_on' } },
  { section: 'billing', object: 'legacy_claim', day: 't.service_date', rolled: { title: 'Claims of the prior system', fields: ['service_date', 'claim_number', 'service_code', 'units', 'rendering_name', 'payer_id', 'billed', 'paid', 'adjusted', 'balance', 'status', 'denial_reason'], by: 'service_date' } },
];

/** Record types about a member that a packet does not hold as records of their own, and why. */
export const NOT_RECORDS: Record<string, string> = {
  care_plan_goal: 'Printed inside its care plan', care_plan_intervention: 'Printed inside its care plan', med_dose: 'Printed inside its medication order',
  outside_record: 'The file received is one of the documents', plan_form: 'The finished form is one of the documents', signature_request: 'The signed document is one of the documents', document_send: 'Listed in the accounting of disclosures',
  form_assignment: 'Asks for a form; the finished form is included', measure_assignment: 'Asks for a form; the finished form is included', reassessment_offer: 'Asks staff for an assessment; the finished one is included', rx_member_pharmacy: 'The pharmacy is on each prescription', disclosure: 'Given as an accounting of disclosures', disclosure_refusal: 'Nothing was shared',
  authorization_request: 'The plan’s decision is on the authorization', eligibility_check: 'What was found is on the coverage', coverage_change: 'What was decided is on the coverage', auth_flag: 'Billing work; the service is on the charge',
  remittance_line: 'Posted to the ledger', payment_batch_item: 'Posted to the ledger', overpayment_case: 'Between the agency and the health plan', work_item: 'Billing work', processor_transaction: 'The receipt is included', payment_method: 'Payment details kept by the processor',
  task: 'Staff work, not used to decide about the member', review_item: 'Supervision of staff work', sticky_note: 'A reminder between staff', recall: 'Scheduling work', waitlist_entry: 'Scheduling work', appointment_request: 'Scheduling work; the appointment is included', schedule_contact: 'Scheduling work', visit_feedback: 'The member’s rating of the agency',
  corrective_plan: 'The agency’s own improvement work', chart_audit: 'Review of staff work', chart_checklist: 'Setup', grievance: 'Kept apart from the chart; the member has the letters', incident_report: 'Safety review, kept apart from the chart', records_request: 'This request', legal_hold: 'Not about care or payment',
  med_supply: 'Stock kept by the agency', med_movement: 'Stock kept by the agency', foster_offer: 'Names other families; the placement is included', legacy_open_item: 'Billing work from the prior system',
};

/** What a helper must be allowed to see for each part, the same words as in the member website (portal/access.ts). */
export const SCOPE_OF: Record<Section, Scope> = { member: 'documents', episode: 'care_plan', appointment: 'appointments', assessment: 'documents', care_plan: 'care_plan', note: 'documents', health: 'health', referral: 'care_plan', placement: 'documents', consent: 'documents', document: 'documents', message: 'messages', billing: 'billing' };
/** Care that a minor in California can agree to alone. A parent or guardian has no right to those records, Health and Safety Code 123115(a)(1) and (3). Whether this member agreed alone is for a person to check. */
export const MINOR_ALONE: DisclosureCategory[] = ['mental_health', 'sud_part2', 'sud_other', 'hiv', 'minor_consent_service', 'reproductive_health'];
export const MINOR_REASON = 'A minor can agree to this care alone, and a parent or guardian then has no right to the record (Health and Safety Code 123115(a)(1) and (3))';
/** Health and Safety Code 123110(a): a minor may ask only for records of care that a minor can agree to alone. */
export const MINOR_SELF_REASON = 'The member is under 18 and can ask alone only for records of care that a minor can agree to (Health and Safety Code 123110(a))';
export const PLACEMENT_REASON = 'Placement records can be part of a juvenile court file. Include them only with that authority on file';

const YEARS = 30 * 366 * 86_400_000;
/** The rows of a list that is printed as one item, between two days, without the restricted ones for anyone but the member. */
export async function rolledRows(ctx: Ctx, s: Source, memberId: string, o: { from: string | null; to: string | null; episodes: string[]; own: boolean }): Promise<Array<Record<string, unknown>>> {
  if (s.object === 'calendar_event') return appointments(ctx, memberId, o);
  const by = s.rolled!.by; const filters: Filter[] = [{ field: 'member_id', op: 'eq', value: memberId }];
  const out: Array<Record<string, unknown>> = [];
  for (let page = 1; page < 50; page++) {
    const { records } = await listRecords(ctx, s.object, { filters, sort: [{ field: by, dir: 'asc' }], page, pageSize: 1000, system: true });
    out.push(...records); if (records.length < 1000) break;
  }
  const day = (r: Record<string, unknown>) => { const v = r[by] ?? r.created_at; return v instanceof Date ? dayIn(ctx.agency.timezone, v) : String(v).slice(0, 10); };
  return out.filter((r) => (!o.from || day(r) >= o.from) && (!o.to || day(r) <= o.to)).filter((r) => o.own || !(o.episodes.includes(String(r.episode_id)) || (Array.isArray(r.restricted_diagnoses) && r.restricted_diagnoses.length > 0) || r.confidential === true));
}
/** Every date of a repeating appointment, and the group sessions the member was on the list for. Nobody else who was there is named. */
async function appointments(ctx: Ctx, memberId: string, o: { from: string | null; to: string | null; episodes: string[]; own: boolean }) {
  const ids = (await query<{ id: string }>(`select id from o_calendar_event where agency_id = $1 and deleted_at is null and kind = 'appointment' and (member_id = $2 or member_ids @> to_jsonb(array[$2::text]) or roster @> jsonb_build_array(jsonb_build_object('member_id', $2::text)))`, [ctx.agency.id, memberId])).map((r) => r.id);
  if (!ids.length) return [];
  const from = new Date(now().getTime() - YEARS); const to = new Date(now().getTime() + 366 * 86_400_000);
  const { instances } = await expandRows(ctx.agency.id, await loadRows(ctx.agency.id, from, to, { ids }), from, to, ctx.agency.timezone, { perSeriesLimit: 5000 });
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[]) union all select id::text, name from o_appointment_type where agency_id = $2 union all select id::text, name from o_site where agency_id = $2`, [[...new Set(instances.map((i) => i.row.staff_id).filter(Boolean))], ctx.agency.id])).map((x) => [x.id, x.name]));
  return instances.filter((i) => { const d = dayIn(ctx.agency.timezone, i.start); return (!o.from || d >= o.from) && (!o.to || d <= o.to) && (o.own || !o.episodes.includes(String(i.row.episode_id))); }).map((i) => {
    const mine = i.row.roster?.find((e) => e.member_id === memberId);
    return { start_at: i.start, type: names.get(String(i.row.appointment_type_id)) ?? 'Appointment', staff: names.get(String(i.row.staff_id)) ?? null, place: names.get(String(i.row.site_id)) ?? null, location_type: i.row.location_type, status: mine ? null : i.row.status, attendance: mine?.attendance ?? null, cancel_reason: i.row.cancel_reason ?? null };
  });
}
