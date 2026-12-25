// Where a person goes to fix what a check found on a charge: the record, and the field on it. Used by the charge panel, the list of a
// person's own fixes and the notes, so that one check always leads to the same place.
import { paths } from './shared';
import type { Finding } from './types';

/** What a finding can point at. */
export interface FixRefs { id: string; member_id: string | null; note_id: string | null; outreach_attempt_id?: string | null; authorization_id: string | null; contract_id: string | null; coverage_id?: string | null; episode_id?: string | null; rendering_user_id: string | null; service_date?: string | null }
/** `field` is a field of the charge itself; `to` is a page, opened at the field where it has one. */
export interface Fix { label: string; to?: string; field?: string }

/** The field of the note, and of the charge, that a finding is about. */
const FIELDS: Record<string, { note: string; charge: string }> = {
  minutes_missing: { note: 'duration_minutes', charge: 'minutes' }, missing_diagnosis: { note: 'diagnosis_code', charge: 'diagnosis_1' }, invalid_diagnosis: { note: 'diagnosis_code', charge: 'diagnosis_1' }, diagnosis_sex: { note: 'diagnosis_code', charge: 'diagnosis_1' }, diagnosis_age: { note: 'diagnosis_code', charge: 'diagnosis_1' },
  referring_missing: { note: 'referring_provider_id', charge: 'referring_provider_id' }, homeless_code_missing: { note: 'diagnosis_code', charge: 'diagnosis_2' }, place_of_service_unmapped: { note: 'place_of_service', charge: 'place_of_service' }, telehealth_pos: { note: 'place_of_service', charge: 'place_of_service' }, no_code: { note: 'service_code', charge: 'service_code' }, no_published_code: { note: 'service_code', charge: 'service_code' },
  unknown_code: { note: 'service_code', charge: 'service_code' }, unlisted_modifiers: { note: 'modifiers', charge: 'modifier_1' }, telehealth_modifier: { note: 'modifiers', charge: 'modifier_1' }, cs_telehealth_modifier: { note: 'modifiers', charge: 'modifier_1' }, incident_to_modifier: { note: 'modifiers', charge: 'modifier_1' },
  abn_modifier_missing: { note: 'modifiers', charge: 'modifier_1' }, coding_units: { note: 'units', charge: 'units' }, units_changed: { note: 'units', charge: 'units' }, daily_maximum: { note: 'units', charge: 'units' }, monthly_maximum: { note: 'units', charge: 'units' }, amount_missing: { note: 'units', charge: 'charge' }, supervisor_missing: { note: 'author_id', charge: 'supervising_user_id' },
};
const COVERAGE = ['coverage_inactive', 'coverage_not_verified', 'coverage_conflict', 'eligibility_conflict', 'no_payer', 'other_coverage', 'share_of_cost_unmet', 'bill_medicare_first', 'mbi_missing', 'mbi_format', 'mbi_is_ssn'];
const TERMS = ['rate_not_set', 'no_contract', 'unit_rule_missing', 'no_filing_rule', 'terms_not_confirmed', 'telehealth_rule_missing', 'incident_to_rule_missing', 'plan_variation_unconfirmed', 'setup_incomplete'];
const STAFF = ['missing_staff_classification', 'staff_classification_unverified', 'staff_classification_changed', 'provider_not_enrolled', 'provider_credential_expired', 'provider_credential_warning', 'supervisor_not_enrolled', 'staff_type_manual'];

export function fixFor(finding: Pick<Finding, 'code'>, line: FixRefs, o: { /** The person may correct the charge itself. */ canCorrect?: boolean } = {}): Fix | null {
  const { code } = finding; const own = FIELDS[code];
  if (code.startsWith('agency_rule:')) return line.note_id && !o.canCorrect ? { label: 'Note', to: `/notes/${line.note_id}` } : o.canCorrect ? { label: 'Correct charge', field: 'service_code' } : null;
  if (code.startsWith('group_hold:')) return { label: 'Holds', to: `${paths.charges}?tab=holds` };
  if (own) return o.canCorrect ? { label: 'Correct charge', field: own.charge } : line.note_id ? { label: 'Note', to: `/notes/${line.note_id}?field=${own.note}` } : line.outreach_attempt_id ? { label: 'Outreach attempt', to: `/o/outreach_attempt/${line.outreach_attempt_id}?edit=1&field=${own.note}` } : null;
  if (code === 'member_address_incomplete') return line.member_id ? { label: 'Member', to: `/o/member/${line.member_id}` } : null;
  if (code === 'units_not_confirmed') return { label: 'Notes to code', to: '/notes?tab=code' };
  if (code === 'note_not_signed' || code === 'trainee_review' || code === 'participation_evidence' || code === 'consent_missing') return line.note_id ? { label: 'Note', to: `/notes/${line.note_id}${code === 'participation_evidence' ? '?field=participants' : ''}` } : line.outreach_attempt_id ? { label: 'Outreach attempt', to: `/o/outreach_attempt/${line.outreach_attempt_id}` } : null;
  if (COVERAGE.includes(code)) return code === 'coverage_not_verified' ? { label: 'Check coverage', to: `/eligibility?member=${line.member_id}${line.service_date ? `&date=${String(line.service_date).slice(0, 10)}` : ''}` } : line.coverage_id && code.startsWith('mbi') ? { label: 'Coverage', to: `/o/coverage/${line.coverage_id}?edit=1&field=member_number_text` } : { label: 'Coverage', to: `/eligibility?member=${line.member_id}` };
  if (['no_authorization', 'authorization_to_link'].includes(code)) return line.authorization_id && code === 'authorization_to_link' ? { label: 'Authorization', to: `/o/authorization/${line.authorization_id}` } : { label: 'Authorizations', to: `/o/member/${line.member_id}?tab=case-authorization` };
  if (['outside_authorization_dates', 'authorization_units_used_up', 'pending_authorization', 'authorization_other_provider', 'authorization_provider_name'].includes(code)) return line.authorization_id ? { label: 'Authorization', to: `/o/authorization/${line.authorization_id}` } : { label: 'Authorizations', to: `/o/member/${line.member_id}?tab=case-authorization` };
  if (TERMS.includes(code)) return { label: 'Contract', to: paths.setupAt('contracts', line.contract_id ? String(line.contract_id) : undefined) };
  if (STAFF.includes(code)) return line.rendering_user_id ? { label: 'Staff member', to: `/workforce/staff/${line.rendering_user_id}` } : { label: 'Staff', to: '/workforce/staff' };
  if (code === 'member_not_enrolled' && line.episode_id) return { label: 'Case', to: `/o/member/${line.member_id}?tab=case` };
  if (['edition_review', 'fee_schedule_missing'].includes(code)) return { label: 'Codes', to: paths.setupAt('codes') };
  return null;
}
