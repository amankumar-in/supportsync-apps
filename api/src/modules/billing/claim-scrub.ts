// The checks a whole claim must pass before a person can approve it. Errors block approval;
// warnings must be read and accepted. Each message says what is wrong and where to fix it.
import { count } from '../../lib/words.js';
import type { ClaimDoc } from './edi837.js';
import { PLACE_OF_SERVICE } from './data/pos.js';

export interface ScrubIssue { code: string; message: string; field?: string; line?: number; /** The staff member a warning is about, so the screen can open their credentials. */ staff_user_id?: string }
export interface ScrubResult { passed: boolean; errors: ScrubIssue[]; warnings: ScrubIssue[]; checked_at?: string }

export interface ScrubFacts {
  route: 'edi_837p' | 'portal' | 'invoice' | 'paper';
  maxLines: number;
  /** Is this a place of service code in the table in force on the service date? Without it, the built-in list. */
  knownPlace?: (code: string) => boolean;
  authorizationRequired: boolean;
  termsConfirmed: boolean;
  /** Charges on the claim that are still held, by charge number. */
  heldLines: string[];
  /** Warnings carried up from the charges. */
  lineWarnings: Array<{ line: string; message: string; staff_user_id?: string }>;
  filing: { state: string; message: string };
  today: string;
  /** Another claim that is not voided or replaced already bills one of these charges. */
  duplicateOf: string | null;
  payerActive: boolean;
}

const icd10 = /^[A-TV-Z]\d[0-9A-Z](\.?[0-9A-Z]{1,4})?$/;

export function validNpi(npi: string | null | undefined): boolean {
  if (!npi || !/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi}`.split('').map(Number);
  let sum = 0;
  for (let i = digits.length - 1, alt = false; i >= 0; i--, alt = !alt) {
    let d = digits[i]!;
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function scrubClaim(doc: ClaimDoc, f: ScrubFacts): ScrubResult {
  const errors: ScrubIssue[] = [];
  const warnings: ScrubIssue[] = [];
  const err = (code: string, message: string, field?: string, line?: number) => errors.push({ code, message, field, line });
  const warn = (code: string, message: string, field?: string, line?: number) => warnings.push({ code, message, field, line });
  const bp = doc.billingProvider;
  const s = doc.subscriber;
  const electronic = f.route === 'edi_837p';

  if (!bp.name) err('billing_provider_name', 'The billing provider has no legal name.', 'billing_provider');
  if (!validNpi(bp.npi)) err('billing_provider_npi', 'The billing provider’s NPI is missing or not valid.', 'billing_provider');
  if (!/^\d{9}$/.test(bp.taxId ?? '')) err('billing_provider_tax_id', 'The billing provider’s tax ID (EIN) is missing. Enter all 9 digits.', 'billing_provider');
  if (!bp.street || !bp.city || !bp.state || !bp.zip) err('billing_provider_address', 'The billing provider’s street address, city, state and ZIP code are needed.', 'billing_provider');
  else if (electronic && (bp.zip ?? '').replace(/\D/g, '').length !== 9) err('billing_provider_zip9', 'Electronic claims need the billing provider’s 9-digit ZIP code (ZIP+4). Enter it under Billing setup, Billing providers.', 'billing_provider');
  if (/^p\.?\s*o\.?\s*box/i.test(bp.street ?? '')) warn('billing_provider_po_box', 'The billing provider address should be a street address, not a PO box.', 'billing_provider');
  if (!bp.taxonomy) warn('billing_provider_taxonomy', 'The billing provider has no taxonomy code. Many payers require it.', 'billing_provider');

  if (!s.memberId) err('member_id', 'The member’s ID with this payer is missing. Add it to their coverage.', 'coverage');
  if (!s.lastName || !s.firstName) err('member_name', 'The member’s first and last name are needed.', 'member');
  if (!s.dob) err('member_dob', 'The member’s date of birth is missing.', 'member');
  if (s.sex === 'U') warn('member_sex', 'The member’s sex is recorded as unknown. Some payers reject this.', 'member');
  if (!s.street || !s.city || !s.state || !s.zip) err('member_address', 'The member’s address is incomplete. Enter the street, city, state and ZIP code.', 'member');

  if (!doc.payer.name) err('payer_name', 'The payer has no name.', 'payer');
  if (electronic && !doc.payer.payerId) err('payer_id', 'The payer has no payer ID for electronic claims.', 'payer');
  if (!f.payerActive) warn('payer_inactive', 'The payer is marked inactive.', 'payer');

  if (!doc.lines.length) err('no_lines', 'The claim has no charges.');
  if (doc.lines.length > f.maxLines) err('too_many_lines', `The claim has ${count(doc.lines.length, 'charge')}; the most allowed is ${f.maxLines}. Split it into more than one claim.`);
  if (!doc.diagnoses.length) err('no_diagnosis', 'The claim needs at least one diagnosis code.', 'diagnosis_codes');
  if (doc.diagnoses.length > 12) err('too_many_diagnoses', 'A claim holds at most 12 diagnosis codes.', 'diagnosis_codes');
  for (const d of doc.diagnoses) if (!icd10.test(d)) err('diagnosis_format', `${d} is not a valid ICD-10 code.`, 'diagnosis_codes');
  if (new Set(doc.diagnoses.map((d) => d.replace('.', ''))).size !== doc.diagnoses.length) err('diagnosis_repeated', 'A diagnosis code appears twice on the claim.', 'diagnosis_codes');
  if (!doc.placeOfService) err('place_of_service', 'The place of service is missing.', 'place_of_service');
  else if (!(f.knownPlace ? f.knownPlace(doc.placeOfService) : PLACE_OF_SERVICE[doc.placeOfService])) err('place_of_service', `${doc.placeOfService} is not a place of service code.`, 'place_of_service');

  if (f.authorizationRequired && !doc.authorizationNumber && doc.lines.some((l) => !l.authorizationNumber)) err('authorization_number', 'The contract requires an authorization number and one or more charges have none.', 'authorization_number');
  if (doc.frequency !== '1' && !doc.originalPayerClaimNumber) err('original_claim_number', 'A replacement or void needs the payer’s claim number of the original claim. Record it on the original claim first.', 'payer_claim_number');

  let total = 0;
  doc.lines.forEach((l, i) => {
    const n = i + 1;
    total += l.charge;
    if (!/^[A-Z0-9]\d{3}[A-Z0-9]$/.test(l.code)) err('line_code', `Line ${n}: the procedure code is missing or not valid.`, 'service_code', n);
    if (l.modifiers.some((m) => !/^[A-Z0-9]{2}$/.test(m))) err('line_modifier', `Line ${n}: each modifier must be 2 characters.`, 'modifiers', n);
    if (new Set(l.modifiers).size !== l.modifiers.length) err('line_modifier_repeated', `Line ${n}: a modifier appears twice.`, 'modifiers', n);
    if (!(l.units > 0)) err('line_units', `Line ${n}: units must be more than zero.`, 'units', n);
    if (!(l.charge >= 0) || !Number.isFinite(l.charge)) err('line_charge', `Line ${n}: the charge is missing.`, 'charge', n);
    else if (l.charge === 0) warn('line_zero_charge', `Line ${n}: the charge is $0.00 (reported only).`, 'charge', n);
    if (!l.serviceDate) err('line_date', `Line ${n}: the date of service is missing.`, 'service_date', n);
    else if (l.serviceDate > f.today) err('line_future', `Line ${n}: the date of service is in the future.`, 'service_date', n);
    else if (s.dob && l.serviceDate < s.dob) err('line_before_birth', `Line ${n}: the date of service is before the member was born.`, 'service_date', n);
    if (!l.pointers.length) err('line_pointer', `Line ${n}: the charge does not point to a diagnosis.`, 'diagnosis', n);
    else if (l.pointers.some((p) => p < 1 || p > doc.diagnoses.length)) err('line_pointer', `Line ${n}: the charge points to a diagnosis that is not on the claim.`, 'diagnosis', n);
    const pos = l.placeOfService ?? doc.placeOfService;
    if (l.modifiers.includes('GQ') && pos && !['02', '10'].includes(pos)) warn('line_telehealth_pos', `Line ${n}: the service is coded as phone or telehealth (GQ) but the place of service is ${pos}. Confirm what the payer expects.`, 'place_of_service', n);
    if (l.rendering && !validNpi(l.rendering.npi)) err('line_rendering_npi', `Line ${n}: the rendering provider’s NPI is not valid.`, 'rendering_npi', n);
    else if (l.rendering?.npi && bp.npi && l.rendering.npi === bp.npi) err('line_rendering_is_org', `Line ${n}: the rendering provider ${[l.rendering.firstName, l.rendering.lastName].filter(Boolean).join(' ')} carries the organization’s NPI (${bp.npi}). A person needs their own individual (type 1) NPI, or no rendering provider at all.`, 'rendering_npi', n);
  });
  if (!doc.rendering && doc.lines.some((l) => !l.rendering)) warn('no_rendering_provider', 'One or more staff members have no NPI, so no rendering provider is reported for their lines. Confirm how the payer wants this shown.', 'rendering_npi');
  if (Math.abs(total - doc.totalCharge) > 0.005) err('total', 'The claim total does not equal the sum of its charges.');
  const seen = new Set<string>();
  for (const [i, l] of doc.lines.entries()) {
    const key = `${l.serviceDate}|${l.code}|${[...l.modifiers].sort().join(',')}`;
    if (seen.has(key)) warn('line_repeated', `Line ${i + 1}: same date, code and modifiers as another line on this claim.`, 'service_code', i + 1);
    seen.add(key);
  }

  for (const number of f.heldLines) err('line_held', `Charge ${number} is on hold. Resolve the hold or take it off the claim.`);
  for (const w of f.lineWarnings) warnings.push({ code: 'line_warning', message: `Charge ${w.line}: ${w.message}`, ...(w.staff_user_id ? { staff_user_id: w.staff_user_id } : {}) });
  if (f.duplicateOf) err('duplicate_claim', `Claim ${f.duplicateOf} already bills one of these charges.`);
  if (!f.termsConfirmed) err('terms_not_confirmed', 'The contract terms have not been confirmed against the signed contract. Confirm them in Billing setup before this claim can be approved.', 'contract');
  if (f.filing.state === 'past' && !doc.delayReason) err('past_timely_filing', `${f.filing.message} Add a delay reason code if the payer accepts one.`, 'delay_reason');
  else if (f.filing.state === 'past' || f.filing.state === 'reduced' || f.filing.state === 'due_soon') warn('filing', f.filing.message);
  else if (f.filing.state === 'no_rule') warn('no_filing_rule', f.filing.message, 'contract');

  return { passed: errors.length === 0, errors, warnings };
}
