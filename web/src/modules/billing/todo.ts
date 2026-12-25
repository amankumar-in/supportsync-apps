// What a person has to do next, in ordinary words and with the doing first, for the wide column of a billing list. The payer's
// code and words and the full message of a check stand in the panel that opens and in the title of the cell.

/** By the reason a charge is held. */
const HOLD: Record<string, string> = {
  note_not_signed: 'Sign the note', no_authorization: 'Get an authorization', authorization_units_used_up: 'Ask the plan for more units',
  outside_authorization_dates: 'Ask the plan to cover this date', authorization_to_link: 'Link the authorization', coding_edit: 'Correct the codes',
  coverage_not_verified: 'Check coverage', invalid_diagnosis: 'Correct the diagnosis', coverage_inactive_on_date_of_service: 'Find the coverage for this date',
  missing_diagnosis: 'Add a diagnosis', missing_staff_classification: 'Add the staff member’s license', possible_duplicate: 'Check for a duplicate',
  possible_overlap_with_another_program: 'Check the overlap with another program', rate_not_set: 'Set the rate', past_timely_filing: 'Decide on the late charge',
  supervisor_review: 'Ask the supervisor to review', benefit_limit: 'Check the benefit limit', staff_classification_unverified: 'Verify the staff member’s license',
  trainee_review: 'Review the trainee’s service', unit_rule_unconfirmed: 'Confirm the unit rule', units_to_confirm: 'Confirm the units',
  duration_missing: 'Add the duration', place_of_service_unmapped: 'Add the place of service', setup_incomplete: 'Finish the billing setup',
  eligibility_conflict: 'Settle the coverage change', share_of_cost_unmet: 'Confirm the share of cost is met', no_mapping: 'Choose a procedure code',
  pending_authorization: 'Wait for the plan’s authorization', member_not_enrolled: 'Enroll the member', funding_source_conflict: 'Correct the funding source',
  no_published_code: 'Ask the plan how to report this service', medicare_id: 'Correct the Medicare ID', medicare_enrollment: 'Add the Medicare enrollment',
  supervising_provider: 'Add the supervising provider', payer_rule_missing: 'Add the payer’s rule', abn: 'Check the Advance Beneficiary Notice',
  bill_medicare_first: 'Bill Medicare first', monthly_time: 'Wait for the monthly minutes', initiating_visit: 'Add the first visit and consent',
  participation_evidence: 'Sign or verify the attendance', plan_variation_unconfirmed: 'Get the plan’s written confirmation',
  provider_credential_expired: 'Renew the credential', provider_not_enrolled: 'Check the provider’s enrollment', worker_qualification: 'Check the staff qualification',
  sensitive_disclosure: 'Review the disclosure', edition_review: 'Check the code’s dates', waiting_for_answer: 'Wait for the answer',
};
/** By the finding of a check, where the finding says more than the hold reason does. */
const FINDING: Record<string, string> = {
  homeless_code_missing: 'Add a housing code (Z59)', no_payer: 'Add the member’s coverage', custody_billing_unconfirmed: 'Nothing to do: waiting for Medi-Cal’s rule',
  ndc_missing: 'Add the drug’s NDC', cin_format: 'Correct the member’s CIN', mbi_missing: 'Add the Medicare ID',
  no_npi: 'Add the staff member’s NPI', no_npi_rule: 'Add the staff member’s NPI or the payer’s rule', telehealth_modifier: 'Add the telehealth modifier',
  telehealth_pos: 'Correct the place of service', abn_modifier_missing: 'Add the notice’s modifier', consent_missing: 'Add the member’s consent', referring_missing: 'Add the referring provider',
};
export const holdTodo = (code: string | null | undefined, reason: string | null | undefined, fallback: string) => FINDING[String(code ?? '')] ?? HOLD[String(reason ?? '')] ?? fallback;

/** A finding of the checks of a claim. A warning carried up from a charge is known by its words. */
export function findingTodo(finding: { code?: string; message: string } | undefined): string {
  if (!finding) return '';
  return own(findingWords(finding));
}
/** The number of another record inside a sentence says nothing to a reader: "on AUTH-000033" goes. */
const own = (words: string) => words.replace(/\s+(on|for|of|to)\s+(charge\s+)?[A-Z]{1,6}-\d{4,}/g, '');
function findingWords(finding: { code?: string; message: string }): string {
  if (/housing status is homeless/.test(finding.message)) return FINDING.homeless_code_missing!;
  return FINDING[finding.code ?? ''] ?? HOLD[finding.code ?? ''] ?? finding.message.replace(/^Charge [A-Z]+-\d+: /, '');
}

/** By the root cause the reason codes of a denial point to (api, modules/billing/reference.ts). */
const DENIAL: Record<string, string> = {
  eligibility: 'Check coverage and bill the right plan', authorization: 'Get the authorization and resend',
  coding: 'Correct the codes and resend', duplicate: 'Check whether it was already paid', timely_filing: 'Prove it was sent in time',
  missing_information: 'Add what is missing and resend', provider_enrollment: 'Check the provider’s enrollment with the payer',
  coordination_of_benefits: 'Bill the other payer first', medical_necessity: 'Send the supporting notes and appeal', payer_error: 'Ask the payer to process it again',
};
export function followUpTodo(item: { type?: unknown; root_cause?: unknown; payer_reason_text?: unknown; payer_reason_codes?: unknown }): string {
  const said = String(item.payer_reason_text ?? item.payer_reason_codes ?? '');
  if (item.type === 'underpayment') return said ? `Ask for the difference. ${said}` : 'Ask for the difference';
  if (item.type === 'no_response') return 'Ask the payer where the claim stands';
  if (item.type === 'rejection') return said ? `Correct and send again: ${said}` : 'Correct and send the claim again';
  return DENIAL[String(item.root_cause ?? '')] ?? (said || 'Read the payer’s answer');
}
