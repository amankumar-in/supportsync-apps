// What a facility (institutional) claim carries on top of a professional one: the UB-04 fields. One copy of these facts
// feeds the 837I, the UB-04 and the portal worksheet. Values come from the claim, then the payer contract, then the site,
// then the agency's own defaults; the first one filled in is used.
import type { ClaimDoc, RenderingProvider } from './edi837.js';

export interface DatedCode { code: string; date: string }
export interface SpanCode { code: string; from: string; to: string }
export interface ValueCode { code: string; amount: number }

export interface FacilityDoc {
  /** Type of bill without its last digit: a leading 0, the kind of facility and the kind of bill (for example 086). */
  billType: string;
  /** Last digit of the type of bill on a claim that is not a replacement or void: 1 whole stay, 2 first, 3 continuing, 4 last. */
  billFrequency: string;
  statementFrom: string;
  statementTo: string;
  admissionDate: string | null;
  /** 00 to 23. */
  admissionHour: string | null;
  admissionType: string | null;
  pointOfOrigin: string | null;
  dischargeHour: string | null;
  dischargeStatus: string | null;
  medicalRecordNumber: string | null;
  conditionCodes: string[];
  occurrences: DatedCode[];
  occurrenceSpans: SpanCode[];
  values: ValueCode[];
  accidentState: string | null;
  admittingDiagnosis: string | null;
  visitReasons: string[];
  externalCauses: string[];
  /** Present on admission, by diagnosis code without its dot: Y, N, U, W, or 1 for a diagnosis that is exempt. */
  presentOnAdmission: Record<string, string>;
  drg: string | null;
  principalProcedure: DatedCode | null;
  otherProcedures: DatedCode[];
  attending: RenderingProvider | null;
  operating: RenderingProvider | null;
  otherOperating: RenderingProvider | null;
  referring: RenderingProvider | null;
  /** Name the staff member who gave the service as well as the attending provider. */
  reportRendering: boolean;
  serviceFacility: { name: string; npi: string | null; street: string; unit?: string | null; city: string; state: string; zip: string } | null;
}

/** Bills for a stay: they need an admission date and hour, a discharge status and an admitting diagnosis. */
const STAY = ['011', '018', '021', '028', '041', '065', '066', '086'];
/** Other bills that carry an admission or start of care date. */
const START_OF_CARE = ['012', '022', '032', '033', '034', '081', '082'];
/** What the page marks as needed for a type of bill, by its first three digits. */
export const NEEDED_FOR = { admission: [...STAY, ...START_OF_CARE], diagnosis: STAY };

export const isStay = (billType: string | null | undefined) => STAY.includes(String(billType ?? ''));
export const needsAdmissionDate = (billType: string | null | undefined) => isStay(billType) || START_OF_CARE.includes(String(billType ?? ''));
/** Room and board is counted in days; everything else in units. */
export const isAccommodation = (revenueCode: string | null | undefined) => /^0(1\d|2[01])\d$/.test(String(revenueCode ?? ''));

/** The four digits of form locator 4. A replacement or void sets the last one. */
export const typeOfBill = (doc: ClaimDoc): string => (doc.facility?.billType ? `${doc.facility.billType}${doc.frequency !== '1' ? doc.frequency : doc.facility.billFrequency}` : '');
export const isFacility = (doc: Pick<ClaimDoc, 'facility'>): boolean => Boolean(doc.facility);

/** Turns what a person typed for the type of bill (131, 0131) into its four stored digits. */
export function billTypeDigits(value: unknown): string | null {
  const v = String(value ?? '').trim().toUpperCase();
  if (/^0\d{2}[0-9A-Z]$/.test(v)) return v;
  return /^\d{2}[0-9A-Z]$/.test(v) ? `0${v}` : null;
}

/** What a claim, contract, site or the agency may hold. Every field is optional: an empty one falls through to the next level. */
export type FacilityInput = Partial<{
  /** The four digits as typed, for example 0861. */ bill_type: string | null; statement_from: string | null; statement_to: string | null;
  admission_date: string | null; admission_hour: string | null; admission_type: string | null; point_of_origin: string | null; discharge_hour: string | null; discharge_status: string | null;
  medical_record_number: string | null; condition_codes: string[]; occurrences: DatedCode[]; occurrence_spans: SpanCode[]; values: ValueCode[]; accident_state: string | null;
  admitting_diagnosis: string | null; visit_reasons: string[]; external_causes: string[]; present_on_admission: Record<string, string>; drg: string | null;
  principal_procedure: DatedCode | null; other_procedures: DatedCode[];
  attending: ProviderInput | null; operating: ProviderInput | null; other_operating: ProviderInput | null; referring: ProviderInput | null;
  report_rendering: boolean | null; revenue_code: string | null;
}>;
/** A provider on the claim: a staff member, or a person outside the agency by name and NPI. */
export interface ProviderInput { user_id?: string | null; first_name?: string | null; last_name?: string | null; npi?: string | null; taxonomy?: string | null }

export const DEFAULT_KEYS = ['bill_type', 'admission_type', 'point_of_origin', 'discharge_status', 'condition_codes', 'values', 'attending', 'report_rendering', 'revenue_code'] as const;

const filled = (v: unknown) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length));
/** The first level that has a value wins, field by field. A claim's own empty list or null counts as "none", so a default can be removed on one claim. */
export function resolveFacility(claim: FacilityInput | null, ...defaults: Array<FacilityInput | null | undefined>): FacilityInput {
  const out: Record<string, unknown> = {};
  for (const level of [...defaults].reverse()) for (const [k, v] of Object.entries(level ?? {})) if (filled(v)) out[k] = v;
  for (const [k, v] of Object.entries(claim ?? {})) if (v !== undefined) out[k] = v;
  return out as FacilityInput;
}
