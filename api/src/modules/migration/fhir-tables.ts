// Health records in bulk (FHIR US Core, one resource on a line, or a bundle) laid out as tables, so that they go through the
// same manifest, mapping, review and reconciliation as a spreadsheet. Precedent: HL7 FHIR Bulk Data Access; 45 CFR 170.315(b)(10).
import { badRequest } from '../../lib/errors.js';
import type { Table } from '../exchange/table.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- outside data of any shape, read defensively */
type R = Record<string, any>;
const idOf = (ref: any): string => String(ref?.reference ?? '').split('/').pop() ?? ''; const word = (c: any): string => c?.text ?? c?.coding?.find((x: any) => x.display)?.display ?? c?.coding?.[0]?.code ?? ''; const code = (c: any): string => c?.coding?.[0]?.code ?? ''; const day = (v: any): string => (typeof v === 'string' ? v.slice(0, 10) : '');
const tele = (r: R, system: string, use?: string) => (r.telecom ?? []).find((t: any) => t.system === system && (!use || t.use === use))?.value ?? ''; const ident = (r: R, test: RegExp) => (r.identifier ?? []).find((i: any) => test.test(`${i.system ?? ''} ${word(i.type)} ${code(i.type)}`))?.value ?? '';
const SHEETS: Record<string, Record<string, (r: R) => unknown>> = {
  Patient: { ID: (r) => r.id, 'First name': (r) => name(r)?.given?.[0], 'Middle name': (r) => name(r)?.given?.slice(1).join(' '), 'Last name': (r) => name(r)?.family, 'Date of birth': (r) => r.birthDate, 'Date of death': (r) => day(r.deceasedDateTime), 'Sex assigned at birth': (r) => r.gender, Phone: (r) => tele(r, 'phone', 'mobile') || tele(r, 'phone'), Email: (r) => tele(r, 'email'), Street: (r) => r.address?.[0]?.line?.join(' '), City: (r) => r.address?.[0]?.city, State: (r) => r.address?.[0]?.state, 'ZIP code': (r) => r.address?.[0]?.postalCode, 'Spoken language': (r) => word(r.communication?.[0]?.language), 'Medi-Cal ID (CIN)': (r) => ident(r, /medicaid|medi-?cal|\bMC\b|\bMA\b/i), 'Medicare ID (MBI)': (r) => ident(r, /medicare|mbi|2\.16\.840\.1\.113883\.4\.927/i), Updated: (r) => r.meta?.lastUpdated },
  Coverage: { ID: (r) => r.id, Member: (r) => idOf(r.beneficiary), Payer: (r) => r.payor?.[0]?.display ?? idOf(r.payor?.[0]), 'Member ID': (r) => r.subscriberId ?? r.identifier?.[0]?.value, 'Effective date': (r) => day(r.period?.start), 'End date': (r) => day(r.period?.end), Status: (r) => r.status, Updated: (r) => r.meta?.lastUpdated },
  Encounter: { ID: (r) => r.id, Member: (r) => idOf(r.subject), 'Start date and time': (r) => r.period?.start, 'End date and time': (r) => r.period?.end, Status: (r) => r.status, 'Appointment type': (r) => word(r.type?.[0]), Staff: (r) => r.participant?.[0]?.individual?.display, Updated: (r) => r.meta?.lastUpdated },
  Condition: { ID: (r) => r.id, Member: (r) => idOf(r.subject), Diagnosis: (r) => word(r.code), Code: (r) => (r.code?.coding ?? []).find((c: any) => /icd-10/i.test(c.system ?? ''))?.code ?? '', 'Onset date': (r) => day(r.onsetDateTime), Status: (r) => word(r.clinicalStatus), Updated: (r) => r.meta?.lastUpdated },
  DocumentReference: { ID: (r) => r.id, Member: (r) => idOf(r.subject), Title: (r) => r.description ?? word(r.type), Type: (r) => word(r.type), Author: (r) => r.author?.[0]?.display, 'Service date': (r) => day(r.context?.period?.start ?? r.date), 'File name': (r) => String(r.content?.[0]?.attachment?.url ?? '').split('/').pop(), Status: (r) => r.docStatus ?? r.status, Updated: (r) => r.meta?.lastUpdated },
};
const name = (r: R) => (r.name ?? []).find((n: any) => n.use === 'official') ?? r.name?.[0];
export const FHIR_KINDS = Object.keys(SHEETS);
function resources(data: Buffer): R[] {
  const text = data.toString('utf8').replace(/^\uFEFF/, '').trim(); let list: R[] = [];
  try { const whole = JSON.parse(text) as R; list = whole.resourceType === 'Bundle' ? (whole.entry ?? []).map((e: any) => e.resource) : [whole]; } catch { for (const [i, line] of text.split('\n').entries()) if (line.trim()) try { list.push(JSON.parse(line) as R); } catch { throw badRequest(`Line ${i + 1} can’t be read, so the file wasn’t imported.`); } } return list;
}
/** Kinds of records in the file that this import has no place for, with how many. They are said, not dropped in silence. */
export function fhirLeftOut(data: Buffer): Record<string, number> { const out: Record<string, number> = {}; for (const r of resources(data)) if (!FHIR_KINDS.includes(r?.resourceType)) out[String(r?.resourceType ?? 'unknown')] = (out[String(r?.resourceType ?? 'unknown')] ?? 0) + 1; return out; }
export function fhirTables(_file: string, data: Buffer): Table[] {
  const list = resources(data);
  return FHIR_KINDS.flatMap((kind) => { const mine = list.filter((r) => r?.resourceType === kind); if (!mine.length) return []; const cols = SHEETS[kind]!; const headers = Object.keys(cols); return [{ headers, rows: mine.map((r) => headers.map((h) => { const v = cols[h]!(r); return v === undefined || v === null ? '' : String(v); })), sheet: kind, sheetNames: [] }]; });
}
