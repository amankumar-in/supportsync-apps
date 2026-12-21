// What a corrected claim changes against the claim it replaces, field by field, as the payer will see it (BILL-207).
// Compares the original's frozen approval snapshot with the replacement's current document. Follows Waystar's
// claim-edit history, which lists each changed field with its old and new value.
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
];

const LINE: Array<[string, string, (l: ClaimLineDoc) => string | null]> = [
  ['serviceDate', 'Date of service', (l) => text(l.serviceDate)],
  ['code', 'Code', (l) => text(l.code)],
  ['modifiers', 'Modifiers', (l) => text(l.modifiers)],
  ['units', 'Units', (l) => text(l.units)],
  ['charge', 'Charge', (l) => money(l.charge)],
  ['placeOfService', 'Place of service', (l) => text(l.placeOfService)],
  ['pointers', 'Diagnosis pointers', (l) => text(l.pointers)],
  ['authorizationNumber', 'Authorization', (l) => text(l.authorizationNumber)],
  ['rendering', 'Rendering provider', (l) => person(l.rendering)],
];

const lineKey = (l: ClaimLineDoc) => l.serviceLineId ?? l.controlNumber;
const describe = (l: ClaimLineDoc) => `${l.serviceDate} ${l.code}${l.modifiers.length ? ` ${l.modifiers.join(' ')}` : ''} × ${l.units}, ${money(l.charge)}`;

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
