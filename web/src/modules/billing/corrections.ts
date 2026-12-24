// What to correct when a check before billing fails, and where the check comes from (TELE-190). A suggestion only: the person
// makes the change by hand. No AI. A source is named only where the check rests on one; the rest say they are our own check.
// Precedent: the claim edit explanations of Waystar.
const AGENCY = 'Your agency’s codes and fee schedule';
const PAYER = 'The payer’s rules on file for your agency';
const CLAIM = 'X12 837 and paper claim format';
const OWN = 'SupportSync check of your records';
type Fix = [correction: string, source: string];
const FIXES: Record<string, Fix> = {
  admission_hour: ['Enter the admission hour on the claim.', CLAIM], operating_provider: ['Enter the operating provider.', CLAIM], ub04_overflow: ['Split the services over two claims.', CLAIM],
  billing_provider_po_box: ['Put a street address on the billing provider in place of the post office box.', CLAIM], billing_provider_taxonomy: ['Enter the billing provider’s taxonomy code.', CLAIM],
  member_sex: ['Enter the member’s sex as the health plan has it.', CLAIM], payer_inactive: ['Choose the member’s current coverage, or turn the payer on again.', PAYER],
  line_zero_charge: ['Enter the amount of the line.', AGENCY], line_repeated: ['Remove the second line, or add the modifier that says why the service was done twice.', OWN],
  line_telehealth_pos: ['Set the place of service that the telehealth visit needs.', PAYER], telehealth_pos: ['Set the place of service that the telehealth visit needs.', PAYER], telehealth_modifier: ['Add the telehealth modifier the payer asks for.', PAYER],
  telehealth_rule_missing: ['Add the payer’s telehealth rule, then check again.', PAYER], clia_number: ['Enter the lab’s CLIA number.', '42 CFR part 493 (laboratory certificates)'],
  no_rendering_provider: ['Choose the staff member who gave the service.', CLAIM], filing: ['Check the filing deadline and send with the reason for delay the payer accepts.', PAYER], no_filing_rule: ['Set the payer’s filing limit.', PAYER],
  bill_medicare_first: ['Bill Medicare first, then send this claim with Medicare’s answer.', PAYER], note_not_signed: ['Sign the note, then check again.', OWN], consent_missing: ['Record the member’s consent, then check again.', OWN],
  no_code: ['Choose the billing code of the service.', AGENCY], unknown_code: ['Choose a code that is in your code list, or add it there.', AGENCY], no_published_code: ['Choose a published code for the service.', AGENCY],
  unlisted_modifiers: ['Use only the modifiers listed for this code.', AGENCY], amount_missing: ['Set the price in the fee schedule.', AGENCY], fee_schedule_missing: ['Add the code to the payer’s fee schedule.', AGENCY],
  provider_credential_expired: ['Record the renewed credential, or choose a provider who holds one.', OWN], provider_not_enrolled: ['Record the provider’s enrollment with the payer, or choose an enrolled provider.', PAYER],
  supervisor_missing: ['Choose the supervising provider.', PAYER], cin_format: ['Correct the member’s client index number from the card or the eligibility answer.', PAYER],
  mbi_missing: ['Enter the Medicare beneficiary identifier from the member’s card.', 'CMS Medicare beneficiary identifier format'], mbi_format: ['Correct the Medicare beneficiary identifier from the member’s card.', 'CMS Medicare beneficiary identifier format'], mbi_is_ssn: ['Replace the Social Security number with the Medicare beneficiary identifier.', 'CMS Medicare beneficiary identifier format'],
  abn_missing: ['Record the signed Advance Beneficiary Notice.', 'CMS Advance Beneficiary Notice instructions'], abn_modifier_missing: ['Add the notice modifier to the line.', 'CMS Advance Beneficiary Notice instructions'],
  monthly_time_short: ['Record the rest of the month’s time, or leave the month unbilled.', PAYER], initiating_visit_missing: ['Record the initiating visit.', PAYER],
};
export const correctionFor = (code: string): { correction: string; source: string } => { const f = FIXES[code.split(':')[0]!]; return f ? { correction: f[0], source: f[1] } : { correction: 'Correct what the message names, then check again.', source: OWN }; };
