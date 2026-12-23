// What a corrected claim changes against the claim it replaces, field by field, as the payer will see it (BILL-207).
// Compares the original's frozen approval snapshot with the replacement's current document. Follows Waystar's
// claim-edit history, which lists each changed field with its old and new value.
import { usDay } from '../../lib/words.js';
import type { ClaimDoc, ClaimLineDoc } from './edi837.js';

export interface ClaimDifference {
  /** null for the claim header; otherwise the line's number on the replacement (or on the original if removed). */
  line: number | null;
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (Array.isArray(v)) return v.length ? v.join(', ') : null;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(2);
  return String(v);
};
const money = (v: unknown): string | null => (v === null || v === undefined ? null : `$${Number(v).toFixed(2)}`);
const person = (p: { lastName?: string | null; firstName?: string | null; npi?: string | null } | null | undefined) =>
  (p ? [[p.firstName, p.lastName].filter(Boolean).join(' '), p.npi ? `NPI ${p.npi}` : null].filter(Boolean).join(', ') || null : null);

const HEADER: Array<[string, string, (d: ClaimDoc) => string | null]> = [
  ['subscriber.memberId', 'Member ID', (d) => text(d.subscriber?.memberId)],
  ['subscriber.name', 'Member name', (d) => text([d.subscriber?.firstName, d.subscriber?.lastName].filter(Boolean).join(' '))],
  ['subscriber.dob', 'Date of birth', (d) => text(d.subscriber?.dob)],
  ['payer.payerId', 'Payer ID', (d) => text(d.payer?.payerId)],
  ['billingProvider.npi', 'Billing NPI', (d) => text(d.billingProvider?.npi)],
  ['billingProvider.taxId', 'Tax ID', (d) => text(d.billingProvider?.taxId)],
  ['billingProvider.taxonomy', 'Billing taxonomy', (d) => text(d.billingProvider?.taxonomy)],
  ['rendering', 'Rendering provider', (d) => person(d.rendering)],
  ['placeOfService', 'Place of service', (d) => text(d.placeOfService)],
  ['diagnoses', 'Diagnoses', (d) => text(d.diagnoses)],
  ['authorizationNumber', 'Authorization', (d) => text(d.authorizationNumber)],
  ['serviceFrom', 'Service from', (d) => text(d.serviceFrom)],
  ['serviceTo', 'Service to', (d) => text(d.serviceTo)],
  ['totalCharge', 'Total charge', (d) => money(d.totalCharge)],
  ['delayReason', 'Delay reason', (d) => text(d.delayReason)],
  ['note', 'Claim note', (d) => text(d.note)],
  ['facility.billType', 'Type of bill', (d) => text(d.facility ? `${d.facility.billType}${d.facility.billFrequency}` : null)],
  ['facility.statement', 'Statement period', (d) => text(d.facility ? `${usDay(d.facility.statementFrom)} to ${usDay(d.facility.statementTo)}` : null)],
  ['facility.admission', 'Admission', (d) => text([d.facility?.admissionDate, d.facility?.admissionHour].filter(Boolean).join(' '))],
  ['facility.admissionType', 'Admission type', (d) => text(d.facility?.admissionType)],
  ['facility.pointOfOrigin', 'Point of origin', (d) => text(d.facility?.pointOfOrigin)],
  ['facility.dischargeHour', 'Discharge hour', (d) => text(d.facility?.dischargeHour)],
  ['facility.dischargeStatus', 'Patient discharge status', (d) => text(d.facility?.dischargeStatus)],
  ['facility.medicalRecordNumber', 'Medical record number', (d) => text(d.facility?.medicalRecordNumber)],
  ['facility.conditionCodes', 'Condition codes', (d) => text(d.facility?.conditionCodes)],
  ['facility.occurrences', 'Occurrence codes', (d) => text(d.facility?.occurrences.map((o) => `${o.code} ${usDay(o.date)}`))],
  ['facility.occurrenceSpans', 'Occurrence span codes', (d) => text(d.facility?.occurrenceSpans.map((o) => `${o.code} ${o.from} to ${o.to}`))],
  ['facility.values', 'Value codes', (d) => text(d.facility?.values.map((v) => `${v.code} ${money(v.amount)}`))],
  ['facility.accidentState', 'Accident state', (d) => text(d.facility?.accidentState)],
  ['facility.admittingDiagnosis', 'Admitting diagnosis', (d) => text(d.facility?.admittingDiagnosis)],
  ['facility.visitReasons', 'Reason for visit', (d) => text(d.facility?.visitReasons)],
  ['facility.externalCauses', 'External causes', (d) => text(d.facility?.externalCauses)],
  ['facility.presentOnAdmission', 'Present on admission', (d) => text(Object.entries(d.facility?.presentOnAdmission ?? {}).sort().map(([c, v]) => `${c} ${v}`))],
  ['facility.drg', 'DRG', (d) => text(d.facility?.drg)],
  ['facility.procedures', 'Procedures', (d) => text([d.facility?.principalProcedure, ...(d.facility?.otherProcedures ?? [])].filter(Boolean).map((p) => `${p!.code} ${usDay(p!.date)}`))],
  ['facility.attending', 'Attending provider', (d) => person(d.facility?.attending)],
  ['facility.operating', 'Operating provider', (d) => person(d.facility?.operating)],
  ['facility.otherOperating', 'Other operating provider', (d) => person(d.facility?.otherOperating)],
  ['facility.referring', 'Referring provider', (d) => person(d.facility?.referring)],
];

const LINE: Array<[string, string, (l: ClaimLineDoc) => string | null]> = [
  ['serviceDate', 'Date of service', (l) => text(l.serviceDate)],
  ['code', 'Code', (l) => text(l.code)],
  ['revenueCode', 'Revenue code', (l) => text(l.revenueCode)],
  ['nonCovered', 'Non-covered charge', (l) => money(l.nonCovered)],
  ['modifiers', 'Modifiers', (l) => text(l.modifiers)],
  ['units', 'Units', (l) => text(l.units)],
  ['charge', 'Charge', (l) => money(l.charge)],
  ['placeOfService', 'Place of service', (l) => text(l.placeOfService)],
  ['pointers', 'Diagnosis pointers', (l) => text(l.pointers)],
  ['authorizationNumber', 'Authorization', (l) => text(l.authorizationNumber)],
  ['rendering', 'Rendering provider', (l) => person(l.rendering)],
];

const lineKey = (l: ClaimLineDoc) => l.serviceLineId ?? l.controlNumber;
const describe = (l: ClaimLineDoc) => `${usDay(l.serviceDate)} ${l.code || l.revenueCode || ''}${l.modifiers.length ? ` ${l.modifiers.join(' ')}` : ''} × ${l.units}, ${money(l.charge)}`;

export function diffClaimDocs(before: ClaimDoc, after: ClaimDoc): ClaimDifference[] {
  const out: ClaimDifference[] = [];
  for (const [field, label, get] of HEADER) {
    const a = get(before); const b = get(after);
    if (a !== b) out.push({ line: null, field, label, before: a, after: b });
  }
  const old = new Map(before.lines.map((l) => [lineKey(l), l]));
  const seen = new Set<string>();
  for (const l of after.lines) {
    const prior = old.get(lineKey(l));
    if (!prior) { out.push({ line: l.lineNumber, field: 'line', label: 'Line added', before: null, after: describe(l) }); continue; }
    seen.add(lineKey(l));
    for (const [field, label, get] of LINE) {
      const a = get(prior); const b = get(l);
      if (a !== b) out.push({ line: l.lineNumber, field, label, before: a, after: b });
    }
  }
  for (const l of before.lines) if (!seen.has(lineKey(l))) out.push({ line: l.lineNumber, field: 'line', label: 'Line removed', before: describe(l), after: null });
  return out;
}
