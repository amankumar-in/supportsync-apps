// What an administrator should know about a picklist: why its values are fixed, and where a list stands that is not only a field of a record.

/** Values that files, forms and reports carry as they are. Every other locked list drives the software's own steps. */
const STANDARD = ['abn_option', 'claim_accident', 'claim_epsdt_referral', 'claim_form', 'claim_frequency', 'claim_special_program', 'drug_unit', 'edi_transaction', 'place_of_service', 'us_state', 'vaccine_body_site', 'vaccine_eligibility', 'vaccine_route', 'vaccine_unit', 'x12_component_separator', 'x12_element_separator', 'x12_id_qualifier', 'x12_segment_terminator', 'x12_taxonomy', 'x12_usage'];
const MEDI_CAL = ['closure_reason', 'cs_discontinue', 'ecm_core_service', 'ecm_population', 'not_enrolled_reason', 'plan_service', 'referral_loop_closure', 'referral_loop_status', 'tr_household', 'tr_pof'];
const LAW = ['amendment_decision', 'delay_form', 'disclosure_basis', 'disclosure_category', 'med_schedule_class', 'privacy_decision', 'privacy_exception', 'privacy_risk'];
/** Lists whose values and order are fixed and whose labels the agency may change: the stages that health plans and the state count. */
// Lists the product decides by, whose words an agency may still change (ELIG-244): every value stays, in its place.
const DECIDED_BY = ['auth_type', 'auth_evidence', 'coverage_change_outcome'];
export const RENAMED_ONLY = ['episode_stage', ...DECIDED_BY];
export const LOCK_LISTS = [...STANDARD, ...MEDI_CAL, ...LAW];
export function lockReason(key: string): string {
  if (key === 'appointment_agency_status') return 'Set these values in the calendar settings, under Status names.';
  if (DECIDED_BY.includes(key)) return 'SupportSync uses these values to decide what happens, so they can be renamed, but none added, removed or moved.';
  if (RENAMED_ONLY.includes(key)) return 'Health plans and the state count cases by these stages, so none can be added, removed, moved or skipped.';
  if (STANDARD.includes(key)) return 'These values come from a national standard and can’t be changed.';
  if (MEDI_CAL.includes(key)) return 'These values come from Medi-Cal and can’t be changed.';
  if (LAW.includes(key)) return 'These values follow federal and state law.';
  return 'SupportSync uses these values to drive workflows, so they can’t be changed.';
}

/** Screens that offer a list outside the fields of a record. Their values cannot be counted, so a value there is deactivated and never deleted. */
export const LIST_PLACES: Record<string, { name: string; to?: string }> = {
  billing_rule_category: { name: 'Billing rules', to: '/billing/setup/rules' },
  action_duration: { name: 'Care plan actions' }, action_frequency: { name: 'Care plan actions' }, appointment_staff_role: { name: 'Staff on an appointment' },
  clinical_finding: { name: 'Notes' }, clinical_history_item: { name: 'Notes' }, clinical_intervention: { name: 'Notes' }, clinical_reason: { name: 'Notes' }, clinical_symptom: { name: 'Notes' }, member_response_type: { name: 'Notes' },
  containment_action: { name: 'Privacy incidents' }, crm_relationship_role: { name: 'Relationships of contacts and organizations' }, emergency_access_reason: { name: 'Emergency access' }, group_attendance: { name: 'Group attendance' }, schedule_override_reason: { name: 'Scheduling conflicts' },
};
/** Lists whose values are stages: their rules are set with the values, on one page. */
export const STAGE_LISTS: Record<string, string> = { opportunity_stage: '/admin/crm/pipelines', opportunity_pipeline: '/admin/crm/pipelines', lead_status: '/admin/crm/pipelines?of=leads' };
