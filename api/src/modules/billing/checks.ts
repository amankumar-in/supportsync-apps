// The rules a charge must pass before it can go on a claim, and how a code is chosen for a note.
// Everything here is plain calculation on facts handed in, so each rule can be tested on its own.
// A charge that fails is held with a reason a person can act on; nothing is guessed or defaulted.
import { isEcmType } from '../casework/program-rules.js';
import { REVIEWED, type Limit } from '../benefits/rules.js';
import { count, usMonth } from '../../lib/words.js';
import { readableDay } from '../workforce/logic.js';
import type { CodingFacts as EditFacts } from './coding-edits.js';
import type { FilingStatus } from './deadlines.js';
import type { ExtraFinding, OverlapKind } from './check-extras.js';

export type Verdict = 'accepted' | 'warn' | 'review' | 'refused';
export type FindingLevel = 'refuse' | 'hold' | 'warning' | 'info';

export interface Finding {
  /** Stable key for the rule, used for overrides and reports. */
  code: string;
  level: FindingLevel;
  /** Value of the "Hold reason" dropdown list this maps to. */
  reason: string;
  message: string;
  /** Who usually fixes it. */
  owner: string;
  /** A person with billing rights may accept this and release the charge. */
  overridable?: boolean;
  overridden?: boolean;
}

export interface RateFacts {
  /** What the rate is found by: its procedure code, or its revenue code when a facility service has no procedure code. */
  id: string; service_code: string; revenue_code?: string | null; modifiers: string[]; staff_classification: string | null; telehealth: boolean; outreach: boolean;
  amount: number | null; charge_amount: number | null; payment_basis: string; max_units_per_day: number | null; max_units_per_month: number | null;
  effective_from: string; effective_to: string | null;
}

export interface CodeRow {
  code: string; modifiers: string[]; staff_classification: string | null; telehealth: boolean; outreach: boolean; auto_select: boolean; unit_rule: string | null; program_type: string | null; active: boolean;
  /** The service the row belongs to, how the table states its unit, and (for a plan's own variation) which plan and whether its written confirmation is on file. */
  name?: string | null; unit_basis?: string | null; amount_required?: boolean; standard?: boolean; variation_payer_id?: string | null; variation_confirmed?: boolean;
  /** The dates the stored guidance edition covers, and its name. */
  effective_from?: string | null; effective_to?: string | null; source?: string | null;
}

/** Facts for the Community Supports rules (DHCS coding guidance; BILL-068 to BILL-071). */
export interface CommunitySupportsFacts {
  /** The service the program delivers has no code in the agency's code library (Transitional Rent, until DHCS publishes one). */
  noPublishedCode: boolean; service: string | null;
  /** The code is one of those billed for what was actually spent, and whether a person has entered that amount. */
  amountRequired: boolean; amountEntered: boolean;
  /** Other charges for the same member and day that use the other unit (15 minutes against per day) of the same service. */
  otherOption: string[];
  telehealthModifier: boolean;
  variation: 'none' | 'unconfirmed' | 'other_payer';
}

/** The Community Supports service a row belongs to: the table's name up to its first colon ("Assisted Living Facility Transitions: ..."). */
export const csServiceOf = (name: string | null | undefined) => String(name ?? '').split(':')[0]!.replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
const dayOrTime = (basis: string | null | undefined): 'time' | 'day' | null => (/15\s*min/i.test(String(basis ?? '')) ? 'time' : /per diem|per day/i.test(String(basis ?? '')) ? 'day' : null);
/** Are these two rows the 15-minute and the per-day option of one Community Supports service? DHCS allows one of them a day, not both. */
export function csOptionsClash(a: Pick<CodeRow, 'name' | 'unit_basis' | 'program_type'>, b: Pick<CodeRow, 'name' | 'unit_basis' | 'program_type'>): boolean {
  if (a.program_type !== 'cs' || b.program_type !== 'cs') return false;
  const [x, y] = [dayOrTime(a.unit_basis), dayOrTime(b.unit_basis)];
  return Boolean(x && y && x !== y && csServiceOf(a.name) && csServiceOf(a.name) === csServiceOf(b.name));
}

export interface CodingFacts { date: string; classification: string | null; telehealth: boolean; outreach: boolean; code?: string | null; modifiers?: string[] | null; programType?: string | null }

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(',') === [...b].sort().join(',');
const inForce = (r: { effective_from: string; effective_to: string | null }, date: string) => r.effective_from <= date && (!r.effective_to || r.effective_to >= date);

/**
 * Picks the contract rate for a service. When the note names a code, only that code's rates are
 * considered. Otherwise the staff classification, contact method and phase choose the row.
 */
export function selectRate(rates: RateFacts[], f: CodingFacts): { rate: RateFacts | null; why: string } {
  const current = rates.filter((r) => inForce(r, f.date));
  if (f.code) {
    const forCode = current.filter((r) => r.service_code === f.code);
    if (!forCode.length) return { rate: null, why: `The contract has no rate for ${f.code} on ${f.date}.` };
    if (f.modifiers?.length) {
      const exact = forCode.find((r) => sameSet(r.modifiers, f.modifiers!));
      return exact ? { rate: exact, why: 'Code and modifiers from the note.' } : { rate: null, why: `The contract has no rate for ${f.code} with modifiers ${f.modifiers.join(', ')}.` };
    }
    const match = forCode.filter((r) => r.telehealth === f.telehealth && r.outreach === f.outreach && (!r.staff_classification || r.staff_classification === f.classification));
    if (match.length) return { rate: match.sort((a, b) => Number(Boolean(b.staff_classification)) - Number(Boolean(a.staff_classification)))[0]!, why: 'Code from the note; modifiers from the contact method and phase.' };
    return forCode.length === 1 ? { rate: forCode[0]!, why: 'Code from the note.' } : { rate: null, why: `The contract has more than one rate for ${f.code} and none fits this contact.` };
  }
  if (!f.classification) return { rate: null, why: 'The staff member has no classification (clinical or non-clinical), so a code cannot be chosen.' };
  const match = current.filter((r) => r.staff_classification === f.classification && r.telehealth === f.telehealth && r.outreach === f.outreach);
  if (match.length === 1) return { rate: match[0]!, why: describeChoice(f) };
  if (!match.length) return { rate: null, why: `The contract has no rate for ${describeChoice(f).toLowerCase()}` };
  return { rate: null, why: `The contract has ${count(match.length, 'rate')} that fit ${describeChoice(f).toLowerCase()} Put the code on the note.` };
}

/** When the contract has no rate, the code library can still say how the service is reported. */
export function selectCode(codes: CodeRow[], f: CodingFacts): CodeRow | null {
  const active = codes.filter((c) => c.active);
  if (f.code) {
    const forCode = active.filter((c) => c.code === f.code);
    if (f.modifiers?.length) return forCode.find((c) => sameSet(c.modifiers, f.modifiers!)) ?? null;
    return forCode.find((c) => c.telehealth === f.telehealth && c.outreach === f.outreach && (!c.staff_classification || c.staff_classification === f.classification)) ?? (forCode.length === 1 ? forCode[0]! : null);
  }
  if (!f.classification) return null;
  const match = active.filter((c) => c.auto_select && (!f.programType || c.program_type === codeProgramOf(f.programType)) && c.staff_classification === f.classification && c.telehealth === f.telehealth && c.outreach === f.outreach);
  return match.length === 1 ? match[0]! : null;
}

const describeChoice = (f: CodingFacts) => `${f.classification === 'clinical' ? 'Clinical' : 'Non-clinical'} staff, ${f.telehealth ? 'by phone or telehealth' : 'in person'}, ${f.outreach ? 'outreach attempt' : 'enrolled service'}.`;

/** A charge is known by its procedure code, or by its four-digit revenue code when a facility service has none. */
export const lineCode = (line: Record<string, unknown>): string | null => (line.service_code as string) || (line.revenue_code as string) || null;
/** The two code fields from the one code a rate or person gave. */
export const codeFields = (code: string | null): { service_code: string | null; revenue_code?: string } => (code && /^\d{4}$/.test(code) ? { service_code: null, revenue_code: code } : { service_code: code });

/** Is this code and modifier combination in the agency's code library? */
export function codeStatus(codes: CodeRow[], code: string, modifiers: string[]): 'known' | 'unknown_code' | 'unlisted_modifiers' {
  const forCode = codes.filter((c) => c.active && c.code === code);
  if (!forCode.length) return 'unknown_code';
  return forCode.some((c) => sameSet(c.modifiers, modifiers)) ? 'known' : 'unlisted_modifiers';
}

export interface LineFacts {
  line: {
    number?: string | null; service_date: string; service_code: string | null; modifiers: string[]; units: number; minutes: number | null;
    diagnoses: string[]; staff_classification: string | null; start_time: string | null; end_time: string | null; overrides: string[];
    is_outreach: boolean; has_note: boolean;
  };
  code: 'known' | 'unknown_code' | 'unlisted_modifiers';
  noteStatus: string | null;
  /** A group participant with no signature or identity check, when the agency asks for one. */
  evidenceMissing?: string | null;
  /** What the limits of community health worker, doula and asthma services say about this charge. */
  benefit?: Limit[] | null;
  /** A hold a person put on the charge. */
  manualHold?: { reason: string; label: string; note: string | null; by_name: string } | null;
  /** The charge names the drug given (NDC). */
  hasDrug?: boolean;
  payerFound: boolean;
  /** The contract's or the agency's billing provider is not in effect on the date of service. */
  providerProblem?: string | null;
  /** What the payer's recorded rules ask of this charge (payer-rules.ts). */
  payerRules?: { npi: 'no_npi_rule' | 'no_npi_hold' | 'supervisor_missing' | 'supervisor_no_npi' | null; supervisor: string | null; supervised: boolean; missingModifiers: string[]; codeOption: string | null; /** The payer wants a referring provider, and none is on the charge. */ referringMissing?: boolean } | null;
  contract: { found: boolean; hold_other_coverage?: boolean; auth_required: boolean; auth_exempt_outreach: boolean; terms_confirmed: boolean; unit_rule: string | null } ;
  rate: { found: boolean; amountSet: boolean; max_units_per_day: number | null; max_units_per_month: number | null };
  units: { needsMinutes: boolean; notReportable: boolean; ruleKnown: boolean; /** The day's units stand on an earlier charge, because the contract adds up the day. */ countedIn?: string | null; /** The agency has every note’s units confirmed, and nobody did yet. */ toConfirm?: boolean; /** Typed units that differ from the rule. */ changed?: string | null };
  /** Why a diagnosis code on the charge cannot be billed for its date. */
  badDiagnoses?: string[];
  coverage: { found: boolean; activeOnDate: boolean; verified: boolean; verifiedActive: boolean | null; otherCoverage: boolean; /** Another health plan that pays before Medi-Cal on this date. */ otherFirst?: string | null; detail: string; /** An open coverage change that puts this date in doubt. */ doubt?: { number: string; summary: string } | null };
  authorization: { found: boolean; inDates: boolean; number: string | null; authorized: number | null; usedByOthers: number; /** The plan's limits per day, week, month or amount that this charge would pass. */ limits?: Array<{ per: 'day' | 'week' | 'month' | 'amount'; max: number; used: number; needs: number }>; /** The plan approved another provider. */ provider?: { approved: string; certain: boolean } | null; window: string | null; /** A request is with the plan and not decided. */ pending?: boolean ; /** Approved later than the flag on this service: a person links it. */ toLink?: boolean };
  duplicates: string[];
  coding?: EditFacts | null;
  /** Other services of the member that day whose time touches this one. */
  overlaps: Array<{ number: string; kind: OverlapKind; otherProgram: boolean }>;
  /** What the agency's own rules, its holds on groups of charges, and the privacy and member checks say. */
  extra?: ExtraFinding[];
  /** The charge has no amount although one is needed. */
  noAmount?: boolean;
  /** The code library's row for this code does not cover the date of service. */
  edition?: { from: string | null; to: string | null; source: string | null } | null;
  /** A grant or the agency pays for part of the service, yet the charge is still open for the plan. */
  fundedElsewhere?: string | null;
  otherUnitsSameDay: number;
  otherUnitsSameMonth: number;
  filing: FilingStatus;
  placeOfService?: string | null;
  /** The charge is an ECM service on a case that has not reached Enrolled. */
  notEnrolled?: boolean;
  /** The program is about a release from custody (CUSTODY_TYPES). */
  custody?: boolean;
  /** Unmet Medi-Cal share of cost for the month of service (0 when none). */
  shareOfCost?: number;
  /** Where the billed charge came from; 'fee_schedule_missing' when the agency bills its fee schedule and it has no row (BILL-013). */
  chargeSource?: string | null;
  /** The rendering staff member's type on the date of service, from their license or certification, or set by hand. */
  staff?: { source: string | null; problem: string | null; classification: string | null; trainee?: boolean } | null;
  /** Nobody is named as the rendering provider. */
  noProvider?: boolean;
  /** Present only for a charge in a Community Supports program. */
  cs?: CommunitySupportsFacts | null;
  /** The rendering staff member's credentials and payer enrollment on the date of service, from Workforce. */
  workforce?: { credential: { blocks: Array<{ name: string; expiredOn: string }>; warnings: Array<{ name: string; expiredOn: string }> }; enrollment: { active: boolean; known: boolean } | null; /** The code lies outside what the agency lists for the person's license level. */ scope?: string | null;
    /** Present for community health worker, doula and asthma services: whether the person's qualification is on file, and what is open. */ worker?: { benefit: 'chw' | 'doula' | 'asthma'; payer: string | null; file: boolean; problem: string | null } | null } | null;
  /** Set when the claim would carry a member’s CIN that does not have the usual form. */
  cinProblem?: string | null;
  /** A visit by video or phone for a payer, other than Medi-Cal ECM, with no rule on file for how it is coded (TELE-067). */
  noTelehealthRule?: boolean;
  /** Present only for a Medicare Part B charge. */
  medicare?: import('./medicare.js').MedicareFacts | null;
  /** Present only for a monthly CHI or PIN charge. */
  monthly?: import('./monthly-codes.js').MonthlyFacts | null;
  /** The member has Medicare Part B on the date, this charge goes to Medi-Cal, and Medicare has not been billed for it. */
  medicareFirst?: string | null;
}

export interface LineCheckResult {
  verdict: Verdict;
  /** ready or held. Callers turn "ready" into "encounter only" where the charge is report-only. */
  status: 'ready' | 'held' | 'non_billable';
  holdReason: string | null;
  holdReasons: string[];
  holdDetail: string | null;
  findings: Finding[];
  /** The charge's units count against the authorization. */
  authCounted: boolean;
}

export const overridableCodes = [...REVIEWED, 'no_authorization', 'cin_format', 'bill_medicare_first', 'possible_duplicate', 'possible_overlap', 'past_timely_filing', 'daily_maximum', 'monthly_maximum', 'share_of_cost_unmet', 'trainee_review', 'edition_review', 'units_changed', 'unit_rule_missing'];
/** Programs around a release from custody. Two published sources disagree about their billing, so nothing is billed until the rule is confirmed (PROG-185). */
export const CUSTODY_TYPES: readonly string[] = ['reentry', 'prerelease'];
/** The kind of program that service codes are listed under: care after a release is ECM and uses the ECM codes. */
export const codeProgramOf = (type: string | null | undefined): string | null => (isEcmType(type) ? 'ecm' : type ?? null);
/** Findings a person clears through a step of their own, never by accepting the check. */
const CLEARED_ELSEWHERE = ['sensitive_disclosure'];

/** Holds that mean the payer's setup is not finished: the charge waits as “Setup incomplete”, beside the reason that names what is missing (BILL-035). */
/** For any payer but Medi-Cal ECM, how a video or phone visit is coded comes from something on file: the payer's own telehealth rule, or a contract rate or code that is a telehealth one.
 *  Medicare asks its own dated table, and a person may code the charge by hand (TELE-067). */
export function telehealthRuleMissing(c: { telehealth: boolean; payerType: string | null; medicare: boolean; ecm: boolean; byHand: boolean; method: string; ruleKinds: string[]; telehealthRate: boolean }): boolean {
  if (!c.telehealth || c.payerType === null || c.medicare || c.byHand || c.telehealthRate || (c.payerType.startsWith('medi_cal') && c.ecm)) return false;
  return !c.ruleKinds.includes(['phone', 'text', 'email'].includes(c.method) ? 'telehealth_audio' : 'telehealth_video');
}

export const SETUP_FINDINGS: readonly string[] = ['no_contract', 'rate_not_set', 'unit_rule_missing', 'terms_not_confirmed', 'no_npi_rule', 'billing_provider_not_in_effect', 'medicare_agency_enrollment', 'incident_to_rule_missing', 'telehealth_rule_missing'];

export function checkLine(f: LineFacts): LineCheckResult {
  const out: Finding[] = [];
  const add = (code: string, level: FindingLevel, reason: string, message: string, owner: string) => {
    const overridable = overridableCodes.includes(code) || level === 'warning';
    const overridden = (overridable || CLEARED_ELSEWHERE.includes(code)) && level !== 'warning' && f.line.overrides.includes(code);
    out.push({ code, level: overridden ? 'info' : level, reason, message, owner, overridable, overridden });
  };
  const L = f.line;
  let authCounted = false;
  if (f.manualHold) add('manual_hold', 'hold', f.manualHold.reason, `${f.manualHold.label}${f.manualHold.note ? `: ${f.manualHold.note}` : ''}. Put on hold by ${f.manualHold.by_name}.`, 'Billing specialist');
  for (const x of f.extra ?? []) add(x.code, x.level, x.reason, x.message, x.owner);
  if (f.custody) add('custody_billing_unconfirmed', 'hold', 'payer_rule_missing', 'Medi-Cal hasn\'t confirmed how to pay for care around release from custody, so this charge is on hold. You don\'t need to do anything.', 'SupportSync');
  if (f.fundedElsewhere) add('funding_conflict', 'hold', 'funding_source_conflict', `${f.fundedElsewhere} pays for this service, so it can't also be billed to the plan. Correct the funding source.`, 'Billing specialist');
  // HCPCS J codes are drugs given by a clinician; Medi-Cal and most payers want the NDC with them.
  if (/^J\d/.test(String(L.service_code ?? '')) && !f.hasDrug) add('ndc_missing', 'warning', 'other', `${L.service_code} is a drug code and the charge has no NDC. Add the drug from its package.`, 'Billing specialist');
  // Workforce: an expired credential the agency chose to block on stops the charge; any other expired essential
  // credential is a warning. A provider whose enrollment with this payer is on file but not active on the date is held.
  if (f.workforce) {
    for (const b of f.workforce.credential.blocks) add('provider_credential_expired', 'hold', 'provider_credential_expired', `The rendering provider’s ${b.name} expired on ${readableDay(b.expiredOn)}, before the date of service. Renew it under Staff > Credentials.`, 'Credentialing');
    for (const w of f.workforce.credential.warnings) add('provider_credential_warning', 'warning', 'other', `The rendering provider’s ${w.name} expired on ${readableDay(w.expiredOn)}, before the date of service.`, 'Credentialing');
    if (f.workforce.scope) add('outside_scope', 'warning', 'other', f.workforce.scope, 'Credentialing');
    if (f.workforce.enrollment?.known && !f.workforce.enrollment.active) add('provider_not_enrolled', 'hold', 'provider_not_enrolled', `The rendering provider’s payer enrollment is not active on ${L.service_date}. Check Staff > Credentials > Payer enrollment.`, 'Credentialing');
    const w = f.workforce.worker;
    // No file yet is said; a file that shows the person does not qualify holds. For asthma, a worker's general qualification is never enough.
    if (w?.problem) add('worker_not_qualified', w.file || w.benefit === 'asthma' ? 'hold' : 'warning', 'worker_qualification', `${w.problem} Complete it on the staff page, under Credentials and training.`, 'Credentialing');
    if (w?.benefit === 'doula' && f.workforce.enrollment && !f.workforce.enrollment.known) add('provider_not_enrolled', 'hold', 'provider_not_enrolled', `No participation of the doula with ${w.payer ?? 'the payer'} is on file. An application that was sent does not count. Add it under Staff > Credentials > Payer enrollment.`, 'Credentialing');
  }

  const cs = f.cs ?? null;
  if (!L.service_code && cs?.noPublishedCode) add('no_published_code', 'hold', 'no_published_code', `DHCS hasn't published a procedure code for ${cs.service ?? 'this service'}, so the charge is on hold and won't be sent. Ask the plan how to report the service. When DHCS publishes a code or the plan confirms one in writing, add it under Service codes and this charge will use it.`, 'Billing specialist');
  else if (!L.service_code) add('no_code', 'hold', 'no_mapping', 'No procedure code could be chosen for this service. Put the code on the charge or add a matching rate to the contract.', 'Billing specialist');
  else if (f.code === 'unknown_code') add('unknown_code', 'refuse', 'other', `Procedure code ${L.service_code} is not in the agency’s code library. Add it under Service codes if it is a real code for this program.`, 'Billing specialist');
  else if (f.code === 'unlisted_modifiers') add('unlisted_modifiers', 'refuse', 'other', `${L.service_code} with ${L.modifiers.length ? `modifiers ${L.modifiers.join(', ')}` : 'no modifier'} isn't a valid combination in the code library.`, 'Billing specialist');

  else if (f.edition) add('edition_review', 'hold', 'edition_review', `${f.edition.source ?? 'The code library'} covers ${L.service_code} ${f.edition.from ? `from ${readableDay(f.edition.from)}` : ''}${f.edition.to ? ` to ${readableDay(f.edition.to)}` : ''}, and the date of service is outside it. Check the guidance in force on that date.`.replace('  ', ' '), 'Billing specialist');

  if (cs && L.service_code) {
    if (cs.amountRequired && !cs.amountEntered) add('amount_missing', 'refuse', 'other', `${L.service_code} is billed for what was actually spent. Enter the amount on the charge, with the receipt or invoice in the member’s documents.`, 'Billing specialist');
    if (cs.otherOption.length) add('cs_both_options', 'refuse', 'other', `This service was already billed for this member on ${L.service_date} with the other unit type (${cs.otherOption.join(', ')}). DHCS allows the 15-minute code or the per-day code on one day, not both. Keep one of the two charges.`, 'Billing specialist');
    if (cs.telehealthModifier) add('cs_telehealth_modifier', 'warning', 'other', 'This Community Supports charge carries a telehealth modifier. The DHCS table lists it only for housing outreach by phone; check that the service was one that can be given remotely.', 'Billing specialist');
    if (cs.variation === 'unconfirmed') add('plan_variation_unconfirmed', 'hold', 'plan_variation_unconfirmed', `${L.service_code} ${L.modifiers.join(' ')} isn't a combination in the DHCS table. Bill it only as a plan-specific variation with the plan’s written confirmation on file. Record the plan and the confirmation’s location under Service codes.`.replace('  ', ' '), 'Agency administrator');
    if (cs.variation === 'other_payer') add('plan_variation_other_payer', 'refuse', 'other', `${L.service_code} ${L.modifiers.join(' ')} is a variation confirmed for a different plan. Use the DHCS table’s code for this plan.`.replace('  ', ' '), 'Billing specialist');
  }
  if (f.noTelehealthRule) add('telehealth_rule_missing', 'hold', 'payer_rule_missing', `This payer has no telehealth coding rule in force on ${L.service_date}. Add the place of service and modifiers from the payer’s current instructions under Billing setup.`, 'Billing specialist');
  if (f.cinProblem) add('cin_format', 'hold', 'other', `${f.cinProblem} Check it against the member’s card and correct it on the member.`, 'Intake coordinator');
  const mc = f.medicare ?? null;
  if (mc) {
    if (mc.mbi === 'missing') add('mbi_missing', 'hold', 'medicare_id', 'The member’s Medicare coverage has no Medicare Beneficiary Identifier (MBI). Enter the 11-character MBI from the member’s Medicare card on the coverage.', 'Intake coordinator');
    else if (mc.mbi === 'looks_like_ssn') add('mbi_is_ssn', 'hold', 'medicare_id', 'The Member ID on the Medicare coverage looks like a Social Security number or an old Medicare number. Claims can\'t include either. Enter the 11-character MBI from the member’s Medicare card.', 'Intake coordinator');
    else if (mc.mbi === 'bad_format') add('mbi_format', 'hold', 'medicare_id', 'The Member ID on the Medicare coverage is not a valid MBI (11 characters, for example 1EG4-TE5-MK73). Check it against the member’s Medicare card.', 'Intake coordinator');
    if (!mc.agencyEnrolled) add('medicare_agency_enrollment', 'hold', 'medicare_enrollment', `No Medicare enrollment for the billing provider covers ${L.service_date}. Add it in Billing setup, under Medicare.`, 'Agency administrator');
    if (mc.billing.who === 'none') add('supervisor_missing', 'hold', 'supervising_provider', 'The staff member who gave this service is not enrolled in Medicare, and no supervising provider is on the charge. Add the supervising provider.', 'Supervisor');
    else if (!mc.billing.enrolled) add('supervisor_not_enrolled', 'hold', 'supervising_provider', `${mc.billing.name ?? 'The supervising provider'} has no Medicare enrollment covering ${L.service_date}. Add the enrollment in Billing setup, under Medicare, or choose another supervising provider.`, 'Agency administrator');
    else if (!mc.billing.typeAllowed) add('medicare_type_not_allowed', 'hold', 'medicare_enrollment', `${mc.billing.name ?? 'The billing practitioner'}’s practitioner type may not bill Medicare directly on ${L.service_date}. Check Medicare billing practitioner types in Billing setup.`, 'Agency administrator');
    if (mc.incidentTo && mc.billing.who === 'supervisor' && !mc.reportingRuleSet) add('incident_to_rule_missing', 'hold', 'payer_rule_missing', 'This payer has no Incident-to reporting rule, so the claim cannot name the practitioners. Set Incident-to reporting on the payer.', 'Agency administrator');
    const missingIncident = mc.incidentTo ? mc.incidentRuleModifiers.filter((m) => !L.modifiers.includes(m)) : [];
    if (missingIncident.length) add('incident_to_modifier', 'hold', 'payer_rule_missing', `This payer’s incident-to rule requires modifier ${missingIncident.join(', ')} on the charge.`, 'Billing specialist');
    if (mc.telehealth && !mc.telehealth.rule) add('telehealth_rule_missing', 'hold', 'payer_rule_missing', `This payer has no telehealth coding rule in force on ${L.service_date}. Add the place of service and modifiers from the payer’s current guidance in Billing setup, under Medicare.`, 'Agency administrator');
    else if (mc.telehealth) {
      const missing = mc.telehealth.modifiers.filter((m) => !L.modifiers.includes(m));
      if (mc.telehealth.pos && f.placeOfService && f.placeOfService !== mc.telehealth.pos) add('telehealth_pos', 'hold', 'place_of_service_unmapped', `This payer’s telehealth rule requires place of service ${mc.telehealth.pos}; the charge has ${f.placeOfService}.`, 'Billing specialist');
      if (missing.length) add('telehealth_modifier', 'hold', 'payer_rule_missing', `This payer’s telehealth rule requires modifier ${missing.join(', ')} on the charge.`, 'Billing specialist');
    }
    if (mc.abn.onFile && !mc.abn.modifierOnLine) add('abn_modifier_missing', 'hold', 'abn', `A signed Advance Beneficiary Notice covers this service. Add modifier ${mc.abn.modifier} to the charge.`, 'Billing specialist');
    if (!mc.abn.onFile && mc.abn.modifierOnLine) add('abn_missing', 'hold', 'abn', `The charge carries modifier ${mc.abn.modifier}, but no signed Advance Beneficiary Notice covering ${L.service_date} is on file for the member.`, 'Billing specialist');
  }
  const mo = f.monthly ?? null;
  if (mo) {
    if (mo.minutes < mo.baseMinutes) add('monthly_time_short', 'hold', 'monthly_time', `${mo.minutes} of ${count(mo.baseMinutes, 'minute')} are recorded for ${mo.label} in ${mo.month}. The code is billed only when the month reaches ${count(mo.baseMinutes, 'minute')}.`, 'Staff member who wrote the note');
    if (mo.setup === 'missing') add('initiating_visit_missing', 'hold', 'initiating_visit', `No initiating visit is recorded for ${mo.label} for this member on or before ${mo.month}. Add the CHI/PIN initiation on the member’s billing tab.`, 'Supervisor');
    else if (mo.setup === 'other_practitioner') add('initiating_visit_other_practitioner', 'hold', 'initiating_visit', 'The supervising provider on the charge is not the billing practitioner who made the initiating visit. The same practitioner bills the monthly code.', 'Billing specialist');
    if (mo.setup !== 'missing' && !mo.consent) add('consent_missing', 'hold', 'initiating_visit', `The member’s consent for ${mo.label} is not recorded. Add the consent date and type to the CHI/PIN initiation.`, 'Supervisor');
  }
  if (f.medicareFirst) add('bill_medicare_first', 'hold', 'bill_medicare_first', `The member has Medicare Part B (${f.medicareFirst}) on ${L.service_date}. Bill Medicare first, then Medi-Cal. If Medicare doesn't cover this service, accept this check and give the reason.`, 'Billing specialist');
  if (L.has_note && !['signed', 'amended'].includes(f.noteStatus ?? '')) add('note_not_signed', 'hold', 'note_not_signed', 'The note for this service is not signed yet.', 'Staff member who wrote the note');
  if (f.chargeSource === 'fee_schedule_missing') add('fee_schedule_missing', 'warning', 'other', `The agency bills its own fee schedule, but it has no charge for ${L.service_code ?? 'this code'} on ${L.service_date}. The contract’s charge was used. Add the code to the fee schedule in Billing setup.`, 'Billing specialist');
  // A trainee's service waits until a billing specialist applies the agency's approved trainee rule, recorded as an override with its reason.
  if (f.staff?.trainee && !f.payerRules?.supervised) add('trainee_review', 'hold', 'trainee_review', 'A trainee provided this service. Apply the agency’s trainee rule (for example, a co-signed note billed under the supervisor), then release the hold and enter the rule as the reason.', 'Billing specialist');
  if (f.staff?.problem) add('staff_classification_unverified', 'hold', 'staff_classification_unverified', `${f.staff.problem} Verify the license under Staff > Credentials.`, 'Supervisor');
  else if (!L.staff_classification && f.noProvider) add('missing_staff_classification', 'hold', 'missing_staff_classification', 'No rendering provider is on the charge. Choose who gave the service.', 'Billing specialist');
  else if (!L.staff_classification) add('missing_staff_classification', 'hold', 'missing_staff_classification', 'The staff member has no classification (clinical or non-clinical). Add their license or certification under Staff > Credentials, or set Staff classification in their staff profile.', 'Supervisor');
  else if (f.staff?.classification && f.staff.classification !== L.staff_classification) add('staff_classification_changed', 'hold', 'staff_classification_unverified', `The charge was coded for ${L.staff_classification === 'clinical' ? 'clinical' : 'non-clinical'} staff, but the staff member’s license and certification records make them ${f.staff.classification === 'clinical' ? 'clinical' : 'non-clinical'} on ${L.service_date}. Correct the code and modifier.`, 'Billing specialist');
  else if (f.staff?.source === 'manual') add('staff_type_manual', 'warning', 'other', 'Staff classification was set manually. No license or certification is on file under Staff > Credentials to support it.', 'Supervisor');
  if (f.placeOfService === null) add('place_of_service_unmapped', 'hold', 'place_of_service_unmapped', 'SupportSync couldn\'t determine the place of service for this contact. Add it on the note or charge, or map the contact method in Billing setup.', 'Billing specialist');
  if (f.badDiagnoses?.length) add('invalid_diagnosis', 'hold', 'invalid_diagnosis', f.badDiagnoses.join(' '), 'Billing specialist');
  if (!L.diagnoses.length) add('missing_diagnosis', 'hold', 'missing_diagnosis', 'No diagnosis code is on this charge.', 'Billing specialist');

  // A member with a Medi-Cal share of cost must meet it for the month before Medi-Cal pays. Billing holds until a person
  // records (accepts with a reason) that the share of cost was met or certified for that month.
  if ((f.shareOfCost ?? 0) > 0) add('share_of_cost_unmet', 'hold', 'share_of_cost_unmet', `The member has a Medi-Cal share of cost of $${(f.shareOfCost ?? 0).toFixed(2)} for ${usMonth(L.service_date)}. Medi-Cal pays only after it’s met. Once it’s met or certified for the month, accept this check and enter the date and how you verified it.`, 'Billing specialist');
  if (!f.payerFound) add('no_payer', 'hold', 'coverage_not_verified', 'No payer was found for this member on the date of service. Add their coverage.', 'Intake coordinator');
  else {
    if (!f.coverage.found || !f.coverage.activeOnDate) add('coverage_inactive', 'hold', 'coverage_inactive_on_date_of_service', f.coverage.detail || `The member has no active coverage with this payer on ${L.service_date}.`, 'Intake coordinator');
    else if (f.coverage.verified && f.coverage.verifiedActive === false) add('coverage_inactive', 'hold', 'coverage_inactive_on_date_of_service', f.coverage.detail || `The latest eligibility check says coverage was not active on ${L.service_date}.`, 'Intake coordinator');
    else if (!f.coverage.verified) add('coverage_not_verified', 'hold', 'coverage_not_verified', f.coverage.detail || `Coverage has not been verified for ${L.service_date}. Run an eligibility check.`, 'Intake coordinator');
    if (f.coverage.doubt) add('coverage_conflict', 'hold', 'eligibility_conflict', `Coverage change ${f.coverage.doubt.number} is open: ${f.coverage.doubt.summary}`, 'Lead care manager');
    if (f.coverage.otherFirst) add('other_coverage', f.contract.hold_other_coverage ? 'hold' : 'warning', 'other', `The member also has ${f.coverage.otherFirst} on ${L.service_date}. Medi-Cal pays after it, so bill ${f.coverage.otherFirst} first.`, 'Billing specialist');
    else if (f.coverage.otherCoverage) add('other_coverage', f.contract.hold_other_coverage ? 'hold' : 'warning', 'other', 'The member has other health coverage. Check whether it must be billed first.', 'Billing specialist');
  }

  // How the payer wants the provider, the modifiers and the code reported (BILL-005, 007, 020, 041). Without a recorded rule the charge waits.
  const pr = f.payerRules ?? null;
  if (pr?.npi === 'no_npi_rule') add('no_npi_rule', 'hold', 'payer_rule_missing', 'The staff member has no NPI, and nothing is on file about how this payer wants such a service reported. Add the NPI under Staff, or the payer’s rule “Staff without an NPI” in Billing setup.', 'Agency administrator');
  else if (pr?.npi === 'no_npi_hold') add('no_npi', 'hold', 'payer_rule_missing', 'This payer doesn\'t accept services from staff without an NPI. Add the NPI under Staff.', 'Credentialing');
  else if (pr?.npi === 'supervisor_missing') add('supervisor_missing', 'hold', 'supervising_provider', 'This payer wants the service reported with the supervising practitioner, and none is on the charge or on the staff member’s supervision record.', 'Supervisor');
  else if (pr?.npi === 'supervisor_no_npi') add('supervisor_no_npi', 'hold', 'supervising_provider', `${pr.supervisor ?? 'The supervising practitioner'} has no NPI on their staff record, and this payer wants them on the claim.`, 'Credentialing');
  if (pr?.missingModifiers.length) add('payer_modifier_missing', 'hold', 'payer_rule_missing', `This payer requires modifier ${pr.missingModifiers.join(', ')}, but the charge already has four modifiers.`, 'Billing specialist');
  if (pr?.referringMissing) add('referring_missing', 'hold', 'payer_rule_missing', 'This payer wants the referring provider on the claim. Add it to the charge.', 'Billing specialist');
  if (pr?.codeOption) add('payer_code_option', 'hold', 'payer_rule_missing', pr.codeOption, 'Billing specialist');
  if (f.providerProblem) add('billing_provider_not_in_effect', 'hold', 'setup_incomplete', f.providerProblem, 'Agency administrator');

  if (f.notEnrolled) add('member_not_enrolled', 'hold', 'member_not_enrolled', 'The member isn’t enrolled yet. This charge is on hold until the case moves to Enrolled.', 'Lead care manager');
  if (!f.contract.found) add('no_contract', 'hold', 'setup_incomplete', 'No contract with this payer covers this program on the date of service.', 'Agency administrator');
  else {
    if (!f.rate.found || !f.rate.amountSet) add('rate_not_set', 'hold', 'rate_not_set', f.rate.found ? 'The contract rate for this service is empty or zero. Enter the rate from the signed contract.' : 'The contract has no rate for this code and modifiers on the date of service.', 'Agency administrator');
    // One situation, one line: no rule gives the units, a person typed other units, or the agency wants every note’s units confirmed.
    if (f.units.changed) add('units_changed', 'hold', 'units_to_confirm', f.units.changed, 'Billing specialist');
    else if (f.units.toConfirm && f.units.ruleKnown) add('units_not_confirmed', 'hold', 'units_to_confirm', 'The units on this note aren’t confirmed yet. Your agency requires billing to confirm units on every note.', 'Billing specialist');
    if (!f.units.ruleKnown) add('unit_rule_missing', 'hold', 'setup_incomplete', 'No contract rule sets the units. Set the unit rule on the contract, or ask billing to confirm the units for this charge.', 'Billing specialist');
    // Research default (BILL-048, BILL-052): no unit, modifier or rate rule is used for billing until someone confirms it against the signed contract.
    if (!f.contract.terms_confirmed) add('terms_not_confirmed', 'hold', 'unit_rule_unconfirmed', 'This charge is on hold: the contract’s unit rule, rates and filing rule aren’t confirmed against the signed contract. An administrator confirms them in Billing setup > Payer contracts.', 'Agency administrator');

    const needsAuth = f.contract.auth_required && !(L.is_outreach && f.contract.auth_exempt_outreach);
    if (needsAuth) {
      // While a request is with the plan the charge waits for the plan's number; the service record is kept and care continues.
      if (f.authorization.pending && !f.authorization.inDates) add('pending_authorization', 'hold', 'pending_authorization', 'An authorization request is pending with the plan. The charge won\'t be sent until the plan decides.', 'Lead care manager');
      else if (!f.authorization.found) add('no_authorization', 'hold', 'no_authorization', 'No approved authorization covers this service.', 'Lead care manager');
      else if (!f.authorization.inDates) add('outside_authorization_dates', 'hold', 'outside_authorization_dates', `The date of service is outside the authorization’s dates${f.authorization.window ? ` (${f.authorization.window})` : ''}.`, 'Lead care manager');
      else if (f.authorization.authorized !== null && f.authorization.usedByOthers + L.units > f.authorization.authorized) {
        const left = Math.max(0, f.authorization.authorized - f.authorization.usedByOthers);
        add('authorization_units_used_up', 'hold', 'authorization_units_used_up', `Authorization ${f.authorization.number ?? ''} has ${left} of ${count(f.authorization.authorized, 'unit')} left and this charge needs ${L.units}.`.replace('  ', ' '), 'Lead care manager');
      } else if (f.authorization.limits?.length) {
        const name = `Authorization ${f.authorization.number ?? ''}`.trim();
        for (const x of f.authorization.limits) add(`authorization_limit_${x.per}`, 'hold', 'authorization_units_used_up', x.per === 'amount' ? `${name} is approved for $${x.max.toFixed(2)}. Other charges use $${x.used.toFixed(2)} and this one needs $${x.needs.toFixed(2)}.` : `${name} allows ${count(x.max, 'unit')} per ${x.per}. Other charges in that ${x.per} use ${x.used} and this one needs ${x.needs}.`, 'Lead care manager');
      } else if (f.authorization.provider?.certain) add('authorization_other_provider', 'hold', 'no_authorization', `The plan approved ${f.authorization.provider.approved}. Neither the staff member nor the billing provider of this charge has that NPI.`, 'Lead care manager');
      else if (f.authorization.toLink) add('authorization_to_link', 'hold', 'authorization_to_link', `Authorization ${f.authorization.number ?? ''} was approved after this service was flagged and may cover it. Link the service to it under Authorizations.`, 'Lead care manager');
      else authCounted = true;
    } else if (f.authorization.found && f.authorization.inDates && (f.authorization.authorized === null || f.authorization.usedByOthers + L.units <= f.authorization.authorized) && !f.authorization.limits?.length) authCounted = true;
    if (needsAuth && f.authorization.inDates && f.authorization.provider && !f.authorization.provider.certain) add('authorization_provider_name', 'warning', 'other', `The plan approved “${f.authorization.provider.approved}”. Make sure that is the staff member or billing provider on this charge.`, 'Billing specialist');
  }

  for (const b of f.benefit ?? []) add(b.code, b.level, 'benefit_limit', b.message, REVIEWED.includes(b.code) || b.code.endsWith('_minutes') ? 'Billing specialist' : 'Lead care manager');
  if (f.evidenceMissing) add('participation_evidence', 'hold', 'participation_evidence', f.evidenceMissing, 'Staff member who wrote the note');
  if (f.units.needsMinutes) add('minutes_missing', 'hold', 'duration_missing', 'This contract counts units from minutes, and the note has no minutes.', 'Staff member who wrote the note');
  if (f.duplicates.length) add('possible_duplicate', 'hold', 'possible_duplicate', `Same member, date, code and modifiers as ${f.duplicates.join(', ')}. If these were separate contacts, confirm and release.`, 'Billing specialist');
  if (f.coding?.loaded) {
    const level = f.coding.use === 'applies' ? 'hold' as const : 'warning' as const;
    for (const p of f.coding.pairs) add('coding_pair', level, 'coding_edit', `${L.service_code} and ${p.with} (charge ${p.charge}) are not billed together on one day${p.modifier_ok ? ' unless a modifier such as 59 says they were separate services' : ''}. (National coding edits)`, 'Billing specialist');
    if (f.coding.limit !== null && f.coding.dayUnits > f.coding.limit) add('coding_units', level, 'coding_edit', `${count(f.coding.dayUnits, 'unit')} of ${L.service_code} on ${L.service_date}; the national limit for a day is ${f.coding.limit}.`, 'Billing specialist');
  }
  // Back to back is a normal day; only shared time goes to a person. An overlap is never taken for a billable team conference.
  const shared = f.overlaps.filter((o) => o.kind !== 'back_to_back' && !f.duplicates.includes(o.number)); const next = f.overlaps.filter((o) => o.kind === 'back_to_back');
  if (shared.length) add('possible_overlap', 'hold', 'possible_overlap_with_another_program', `${shared.map((o) => `${o.kind === 'full' ? 'All of the time is shared' : 'Part of the time is shared'} with ${o.number}${o.otherProgram ? ' in another program' : ''}`).join('. ')}. Choose which services count.`, 'Supervisor');
  if (next.length) add('back_to_back', 'info', 'other', `This service overlaps ${next.map((o) => o.number).join(', ')}: one ends as the other starts.`, 'Supervisor');
  if (f.rate.max_units_per_day !== null && f.otherUnitsSameDay + L.units > f.rate.max_units_per_day) add('daily_maximum', 'hold', 'other', `This brings the day to ${count(f.otherUnitsSameDay + L.units, 'unit')}; the contract allows ${f.rate.max_units_per_day} a day for this code.`, 'Billing specialist');
  if (f.rate.max_units_per_month !== null && f.otherUnitsSameMonth + L.units > f.rate.max_units_per_month) add('monthly_maximum', 'hold', 'other', `This brings the month to ${count(f.otherUnitsSameMonth + L.units, 'unit')}; the contract allows ${f.rate.max_units_per_month} a month for this code.`, 'Billing specialist');

  if (f.filing.state === 'past') add('past_timely_filing', 'hold', 'past_timely_filing', f.filing.message, 'Billing specialist');
  else if (f.filing.state === 'reduced') add('late_filing_reduction', 'warning', 'past_timely_filing', f.filing.message, 'Billing specialist');
  else if (f.filing.state === 'due_soon') add('filing_due_soon', 'warning', 'other', f.filing.message, 'Billing specialist');
  else if (f.filing.state === 'no_rule') add('no_filing_rule', 'warning', 'other', f.filing.message, 'Agency administrator');

  if (f.units.notReportable && !f.units.needsMinutes) {
    return { verdict: 'refused', status: 'non_billable', holdReason: null, holdReasons: [], holdDetail: f.units.countedIn ? `The contract adds up the day’s minutes, and the units of the day are on ${f.units.countedIn}.` : 'The time is too short to report under the contract’s unit rule.', findings: out, authCounted: false };
  }
  // Said last, and only when nothing above already says why there is no amount: the reason on the charge names what to repair first.
  if (f.noAmount && !out.some((x) => ['hold', 'refuse'].includes(x.level) && ['rate_not_set', 'no_published_code', 'no_code', 'amount_missing'].includes(x.code))) add('amount_not_set', 'hold', 'rate_not_set', 'The charge has no amount. Enter the price on the charge, or set the rate on the contract.', 'Billing specialist');
  // A cause stands before what follows from it: without a payer, a contract or a classification there is no code and no price.
  const CAUSES = ['no_payer', 'no_contract', 'missing_staff_classification'];
  out.sort((a, b) => Number(!CAUSES.includes(a.code)) - Number(!CAUSES.includes(b.code)));
  const refusals = out.filter((x) => x.level === 'refuse');
  const holds = out.filter((x) => x.level === 'hold');
  const blocking = [...refusals, ...holds];
  const verdict: Verdict = refusals.length ? 'refused' : holds.length ? 'review' : out.some((x) => x.level === 'warning') ? 'warn' : 'accepted';
  return {
    verdict,
    status: blocking.length ? 'held' : 'ready',
    holdReason: blocking[0]?.reason ?? null,
    holdReasons: [...new Set([...blocking.map((x) => x.reason), ...(blocking.some((x) => SETUP_FINDINGS.includes(x.code)) ? ['setup_incomplete'] : [])])],
    holdDetail: blocking.length ? blocking.map((x) => x.message).join(' ') : null,
    findings: out,
    authCounted: authCounted && !blocking.some((x) => x.code === 'unknown_code' || x.code === 'unlisted_modifiers'),
  };
}

/** Do two same-day services overlap in time? Times are "HH:MM"; a service without both times cannot be judged. */
export function timesOverlap(aStart: string | null, aEnd: string | null, bStart: string | null, bEnd: string | null): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return false;
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return m(aStart) < m(bEnd) && m(bStart) < m(aEnd);
}
