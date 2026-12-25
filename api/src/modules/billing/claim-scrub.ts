// The checks a whole claim must pass before a person can approve it. Errors block approval;
// warnings must be read and accepted. Each message says what is wrong and where to fix it.
import { addressLacks } from '../../lib/address.js';
import { count } from '../../lib/words.js';
import { isLabCode, type ClaimDoc } from './edi837.js';
import { PLACE_OF_SERVICE } from './data/pos.js';
import { isStay, needsAdmissionDate, typeOfBill, type FacilityDoc } from './facility.js';

export interface ScrubIssue { code: string; message: string; field?: string; line?: number; /** The staff member a warning is about, so the screen can open their credentials. */ staff_user_id?: string; /** The county referral a finding is about. */ county_id?: string }
export interface ScrubResult { passed: boolean; errors: ScrubIssue[]; warnings: ScrubIssue[]; checked_at?: string; /** The edition of the checks that gave this answer. */ version?: string }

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
  /** The payer's rule says that no rendering provider is named. */
  noRendering?: boolean;
  /** Facility codes: is this code in the table the agency loaded? Null when no table is loaded. */
  listed?: (set: string, code: string) => boolean | null;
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

type Say = (code: string, message: string, field?: string, line?: number) => void;

/** What a facility claim (837I, UB-04) needs and a professional one does not. */
function checkFacility(doc: ClaimDoc, d: FacilityDoc, f: ScrubFacts, err: Say, warn: Say): void {
  const at = 'facility';
  const unlisted = (set: string, code: string | null, what: string) => { if (code && f.listed?.(set, code) === false) err('facility_code_unlisted', `${what} ${code} is not in the code table in force.`, at); };
  const bill = typeOfBill(doc);
  if (!d.billType) err('type_of_bill', 'Type of bill is required.', at);
  else {
    if (doc.frequency === '1' && ['7', '8'].includes(d.billFrequency)) err('type_of_bill', `Type of bill ${bill} says this is a ${d.billFrequency === '7' ? 'replacement' : 'void'}. Use Replace or Void on the original claim.`, at);
    unlisted('type_of_bill', bill, 'Type of bill');
  }
  if (!d.statementFrom || !d.statementTo) err('statement_dates', 'The statement period is required.', at);
  else {
    if (d.statementTo < d.statementFrom) err('statement_dates', 'The statement period ends before it starts.', at);
    if (d.statementTo > f.today) err('statement_dates', 'The statement period ends in the future.', at);
    const outside = doc.lines.findIndex((l) => l.serviceDate && (l.serviceDate < d.statementFrom || l.serviceDate > d.statementTo));
    if (outside >= 0) err('statement_dates', `Line ${outside + 1}: the date of service is outside the statement period.`, at, outside + 1);
  }
  const stay = isStay(d.billType);
  if (needsAdmissionDate(d.billType) && !d.admissionDate) err('admission_date', 'Admission or start of care date is required for this type of bill.', at);
  if (d.admissionDate && d.statementTo && d.admissionDate > d.statementTo) err('admission_date', 'The admission date is after the statement period.', at);
  if (stay && !d.admissionHour) warn('admission_hour', 'The admission hour is empty. Many payers require it for a stay.', at);
  if (!d.admissionType) err('admission_type', 'Admission type is required.', at);
  if (!d.pointOfOrigin && d.billType !== '014') err('point_of_origin', 'Point of origin is required.', at);
  if (!d.dischargeStatus) err('discharge_status', 'Patient discharge status is required.', at);
  if (stay && !d.admittingDiagnosis) err('admitting_diagnosis', 'Admitting diagnosis is required for a stay.', at);
  if (d.dischargeHour && !d.admissionDate) err('admission_date', 'A discharge hour needs an admission date.', at);
  unlisted('admission_type', d.admissionType, 'Admission type'); unlisted('point_of_origin', d.pointOfOrigin, 'Point of origin'); unlisted('discharge_status', d.dischargeStatus, 'Patient discharge status');
  for (const c of d.conditionCodes) unlisted('condition_code', c, 'Condition code');
  for (const o of d.occurrences) { unlisted('occurrence_code', o.code, 'Occurrence code'); if (!o.date) err('occurrence_date', `Occurrence code ${o.code} needs a date.`, at); }
  for (const o of d.occurrenceSpans) { unlisted('occurrence_span_code', o.code, 'Occurrence span code'); if (!o.from || !o.to) err('occurrence_date', `Occurrence span code ${o.code} needs a first and last date.`, at); else if (o.to < o.from) err('occurrence_date', `Occurrence span code ${o.code} ends before it starts.`, at); }
  for (const v of d.values) unlisted('value_code', v.code, 'Value code');
  for (const c of [d.admittingDiagnosis, ...d.visitReasons, ...d.externalCauses]) if (c && !icd10.test(c)) err('diagnosis_format', `${c} is not a valid ICD-10 code.`, at);
  if (!d.attending) err('attending_provider', 'Attending provider is required.', at);
  for (const [who, p] of [['attending', d.attending], ['operating', d.operating], ['other operating', d.otherOperating], ['referring', d.referring]] as const) {
    if (p && !validNpi(p.npi)) err(`${who.replace(' ', '_')}_npi`, `The ${who} provider’s NPI is missing or not valid.`, at);
    else if (p && p.npi === doc.billingProvider.npi) err(`${who.replace(' ', '_')}_npi`, `The ${who} provider has the organization’s NPI. A person’s own NPI is needed.`, at);
  }
  if ((d.principalProcedure || d.otherProcedures.length) && !d.operating) warn('operating_provider', 'The claim has a procedure and no operating provider.', at);
  if (d.otherProcedures.length && !d.principalProcedure) err('principal_procedure', 'Other procedures need a principal procedure.', at);
  if (f.route === 'paper' && d.occurrences.length > 8) warn('ub04_overflow', 'The UB-04 holds 8 occurrence codes. The rest are not printed.', at);
  doc.lines.forEach((l, i) => {
    const n = i + 1;
    if (!/^\d{4}$/.test(l.revenueCode ?? '')) err('line_revenue_code', `Line ${n}: revenue code is required.`, 'revenue_code', n);
    else if (l.revenueCode === '0001') err('line_revenue_code', `Line ${n}: revenue code 0001 is the total line, which is added when the claim is printed.`, 'revenue_code', n);
    else if (f.listed?.('revenue_code', l.revenueCode!) === false) err('line_revenue_code', `Line ${n}: revenue code ${l.revenueCode} is not in the code table in force.`, 'revenue_code', n);
    if ((l.nonCovered ?? 0) > l.charge) err('line_non_covered', `Line ${n}: the non-covered charge is more than the charge.`, 'non_covered', n);
  });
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
  if (!s.street || !s.city || !s.state || !s.zip) err('member_address', (() => { const lacks = addressLacks(s); return lacks.length ? `The member’s address has no ${lacks.join(', no ')}.` : 'The member’s address is missing. Enter the street, city, state and ZIP code.'; })(), 'member');

  if (!doc.payer.name) err('payer_name', 'The payer has no name.', 'payer');
  if (electronic && !doc.payer.payerId) err('payer_id', 'The payer has no payer ID for electronic claims.', 'payer');
  if (!f.payerActive) warn('payer_inactive', 'The payer is marked inactive.', 'payer');

  if (!doc.lines.length) err('no_lines', 'The claim has no charges.');
  if (doc.lines.length > f.maxLines) err('too_many_lines', `The claim has ${count(doc.lines.length, 'charge')}; the most allowed is ${f.maxLines}. Split it into more than one claim.`);
  if (!doc.diagnoses.length) err('no_diagnosis', 'The claim needs at least one diagnosis code.', 'diagnosis_codes');
  if (doc.diagnoses.length > (doc.facility ? 25 : 12)) err('too_many_diagnoses', `A claim holds at most ${doc.facility ? 25 : 12} diagnosis codes.`, 'diagnosis_codes');
  for (const d of doc.diagnoses) if (!icd10.test(d)) err('diagnosis_format', `${d} is not a valid ICD-10 code.`, 'diagnosis_codes');
  if (new Set(doc.diagnoses.map((d) => d.replace('.', ''))).size !== doc.diagnoses.length) err('diagnosis_repeated', 'A diagnosis code appears twice on the claim.', 'diagnosis_codes');
  if (doc.facility) checkFacility(doc, doc.facility, f, err, warn);
  else if (!doc.placeOfService) err('place_of_service', 'The place of service is missing.', 'place_of_service');
  else if (!(f.knownPlace ? f.knownPlace(doc.placeOfService) : PLACE_OF_SERVICE[doc.placeOfService])) err('place_of_service', `${doc.placeOfService} is not a place of service code.`, 'place_of_service');

  if (f.authorizationRequired && !doc.authorizationNumber && doc.lines.some((l) => !l.authorizationNumber && !l.authorizationExempt)) err('authorization_number', 'The contract requires an authorization number and one or more charges have none.', 'authorization_number');
  if (doc.frequency !== '1' && !doc.originalPayerClaimNumber) err('original_claim_number', 'A replacement or void needs the payer’s claim number of the original claim. Record it on the original claim first.', 'payer_claim_number');

  let total = 0;
  doc.lines.forEach((l, i) => {
    const n = i + 1;
    total += l.charge;
    if (doc.facility ? l.code && !/^[A-Z0-9]\d{3}[A-Z0-9]$/.test(l.code) : !/^[A-Z0-9]\d{3}[A-Z0-9]$/.test(l.code)) err('line_code', `Line ${n}: the procedure code is missing or not valid.`, 'service_code', n);
    if (l.modifiers.some((m) => !/^[A-Z0-9]{2}$/.test(m))) err('line_modifier', `Line ${n}: each modifier must be 2 characters.`, 'modifiers', n);
    if (new Set(l.modifiers).size !== l.modifiers.length) err('line_modifier_repeated', `Line ${n}: a modifier appears twice.`, 'modifiers', n);
    if (!(l.units > 0)) err('line_units', `Line ${n}: units must be more than zero.`, 'units', n);
    if (!(l.charge >= 0) || !Number.isFinite(l.charge)) err('line_charge', `Line ${n}: the charge is missing.`, 'charge', n);
    else if (l.charge === 0) warn('line_zero_charge', `Line ${n}: the charge is $0.00 (reported only).`, 'charge', n);
    if (!l.serviceDate) err('line_date', `Line ${n}: the date of service is missing.`, 'service_date', n);
    else if (l.serviceDate > f.today) err('line_future', `Line ${n}: the date of service is in the future.`, 'service_date', n);
    else if (s.dob && l.serviceDate < s.dob) err('line_before_birth', `Line ${n}: the date of service is before the member was born.`, 'service_date', n);
    if (doc.facility) { /* A facility line does not point to a diagnosis. */ }
    else if (!l.pointers.length) err('line_pointer', `Line ${n}: the charge does not point to a diagnosis.`, 'diagnosis', n);
    else if (l.pointers.some((p) => p < 1 || p > doc.diagnoses.length)) err('line_pointer', `Line ${n}: the charge points to a diagnosis that is not on the claim.`, 'diagnosis', n);
    const pos = l.placeOfService ?? doc.placeOfService;
    if (!doc.facility && l.modifiers.includes('GQ') && pos && !['02', '10'].includes(pos)) warn('line_telehealth_pos', `Line ${n}: the service is coded as phone or telehealth (GQ) but the place of service is ${pos}. Confirm what the payer expects.`, 'place_of_service', n);
    if (l.rendering && !validNpi(l.rendering.npi)) err('line_rendering_npi', `Line ${n}: the rendering provider’s NPI is not valid.`, 'rendering_npi', n);
    else if (l.rendering?.npi && bp.npi && l.rendering.npi === bp.npi) err('line_rendering_is_org', `Line ${n}: the rendering provider ${[l.rendering.firstName, l.rendering.lastName].filter(Boolean).join(' ')} carries the organization’s NPI (${bp.npi}). A person needs their own individual (type 1) NPI, or no rendering provider at all.`, 'rendering_npi', n);
  });
  const lab = doc.lines.filter((l) => isLabCode(l.code));
  if (lab.length && !bp.clia && !doc.extra?.outsideLab) warn('clia_number', 'The claim has laboratory services and the billing provider has no CLIA number.', 'billing_provider');
  if (doc.extra?.outsideLab) {
    if (!lab.length) err('outside_lab', 'Outside laboratory is marked, and no charge on the claim is a laboratory service.', 'outside_lab');
    else if (lab.length > 1) err('outside_lab', 'A claim holds one test bought from an outside laboratory. Move the others to a claim of their own.', 'outside_lab');
    if (!validNpi(doc.extra.outsideLab.npi)) err('outside_lab_npi', 'The NPI of the outside laboratory is missing or not valid.', 'outside_lab_npi');
  }
  for (const x of doc.boxes ?? []) if (x.problem) err('claim_box', x.problem === 'empty' ? `Box ${x.box}, ${x.label.toLowerCase()}, is empty, and this payer needs it.` : `The value for box ${x.box}, ${x.label.toLowerCase()}, is longer than the box.`, 'claim_boxes');
  if (!f.noRendering && !bp.person && !doc.facility && !doc.rendering && doc.lines.some((l) => !l.rendering)) warn('no_rendering_provider', 'Staff NPI missing. These lines have no rendering provider. Confirm the payer’s requirement.', 'rendering_npi');
  if (Math.abs(total - doc.totalCharge) > 0.005) err('total', 'The claim total does not equal the sum of its charges.');
  const seen = new Set<string>();
  for (const [i, l] of doc.lines.entries()) {
    const key = `${l.serviceDate}|${l.revenueCode ?? ''}|${l.code}|${[...l.modifiers].sort().join(',')}`;
    if (seen.has(key)) warn('line_repeated', `Line ${i + 1}: same date, code and modifiers as another line on this claim.`, 'service_code', i + 1);
    seen.add(key);
  }

  const lineOf = (number: string) => { const i = doc.lines.findIndex((l) => l.controlNumber === number); return i < 0 ? undefined : i + 1; };
  for (const number of f.heldLines) err('line_held', `Charge ${number} is on hold. Resolve the hold or take it off the claim.`, undefined, lineOf(number));
  for (const w of f.lineWarnings) warnings.push({ code: 'line_warning', message: `Charge ${w.line}: ${w.message}`, line: lineOf(w.line), ...(w.staff_user_id ? { staff_user_id: w.staff_user_id } : {}) });
  if (f.duplicateOf) err('duplicate_claim', `Claim ${f.duplicateOf} already bills one of these charges.`);
  if (!f.termsConfirmed) err('terms_not_confirmed', 'The contract terms have not been confirmed against the signed contract. Confirm them in Billing setup before this claim can be approved.', 'contract');
  if (f.filing.state === 'past' && !doc.delayReason) err('past_timely_filing', `${f.filing.message} Add a delay reason code if the payer accepts one.`, 'delay_reason');
  else if (f.filing.state === 'past' || f.filing.state === 'reduced' || f.filing.state === 'due_soon') warn('filing', f.filing.message);
  else if (f.filing.state === 'no_rule') warn('no_filing_rule', f.filing.message, 'contract');

  return { passed: errors.length === 0, errors, warnings };
}
