// Health records in bulk (FHIR US Core, one resource on a line, or a bundle) laid out as tables, so that they go through the
// same manifest, mapping, review and reconciliation as a spreadsheet. Precedent: HL7 FHIR Bulk Data Access; 45 CFR 170.315(b)(10).
import { badRequest } from '../../lib/errors.js';
const idOf = (ref) => String(ref?.reference ?? '').split('/').pop() ?? '';
const word = (c) => c?.text ?? c?.coding?.find((x) => x.display)?.display ?? c?.coding?.[0]?.code ?? '';
const code = (c) => c?.coding?.[0]?.code ?? '';
const day = (v) => (typeof v === 'string' ? v.slice(0, 10) : '');
const tele = (r, system, use) => (r.telecom ?? []).find((t) => t.system === system && (!use || t.use === use))?.value ?? '';
const ident = (r, test) => (r.identifier ?? []).find((i) => test.test(`${i.system ?? ''} ${word(i.type)} ${code(i.type)}`))?.value ?? '';
const SHEETS = {
    Patient: { ID: (r) => r.id, 'First name': (r) => name(r)?.given?.[0], 'Middle name': (r) => name(r)?.given?.slice(1).join(' '), 'Last name': (r) => name(r)?.family, 'Date of birth': (r) => r.birthDate, 'Date of death': (r) => day(r.deceasedDateTime), 'Sex assigned at birth': (r) => r.gender, Phone: (r) => tele(r, 'phone', 'mobile') || tele(r, 'phone'), Email: (r) => tele(r, 'email'), Street: (r) => r.address?.[0]?.line?.join(' '), City: (r) => r.address?.[0]?.city, State: (r) => r.address?.[0]?.state, 'ZIP code': (r) => r.address?.[0]?.postalCode, 'Spoken language': (r) => word(r.communication?.[0]?.language), 'Medi-Cal ID (CIN)': (r) => ident(r, /medicaid|medi-?cal|\bMC\b|\bMA\b/i), 'Medicare ID (MBI)': (r) => ident(r, /medicare|mbi|2\.16\.840\.1\.113883\.4\.927/i), Updated: (r) => r.meta?.lastUpdated },
    Coverage: { ID: (r) => r.id, Member: (r) => idOf(r.beneficiary), Payer: (r) => r.payor?.[0]?.display ?? idOf(r.payor?.[0]), 'Member ID': (r) => r.subscriberId ?? r.identifier?.[0]?.value, 'Effective date': (r) => day(r.period?.start), 'End date': (r) => day(r.period?.end), Status: (r) => r.status, Updated: (r) => r.meta?.lastUpdated },
    Encounter: { ID: (r) => r.id, Member: (r) => idOf(r.subject), 'Start date and time': (r) => r.period?.start, 'End date and time': (r) => r.period?.end, Status: (r) => r.status, 'Appointment type': (r) => word(r.type?.[0]), Staff: (r) => r.participant?.[0]?.individual?.display, Updated: (r) => r.meta?.lastUpdated },
    Condition: { ID: (r) => r.id, Member: (r) => idOf(r.subject), Diagnosis: (r) => word(r.code), Code: (r) => (r.code?.coding ?? []).find((c) => /icd-10/i.test(c.system ?? ''))?.code ?? '', 'Onset date': (r) => day(r.onsetDateTime), Status: (r) => word(r.clinicalStatus), Updated: (r) => r.meta?.lastUpdated },
    DocumentReference: { ID: (r) => r.id, Member: (r) => idOf(r.subject), Title: (r) => r.description ?? word(r.type), Type: (r) => word(r.type), Author: (r) => r.author?.[0]?.display, 'Service date': (r) => day(r.context?.period?.start ?? r.date), 'File name': (r) => String(r.content?.[0]?.attachment?.url ?? '').split('/').pop(), Status: (r) => r.docStatus ?? r.status, Updated: (r) => r.meta?.lastUpdated },
};
const name = (r) => (r.name ?? []).find((n) => n.use === 'official') ?? r.name?.[0];
export const FHIR_KINDS = Object.keys(SHEETS);
function resources(data) {
    const text = data.toString('utf8').replace(/^\uFEFF/, '').trim();
    let list = [];
    try {
        const whole = JSON.parse(text);
        list = whole.resourceType === 'Bundle' ? (whole.entry ?? []).map((e) => e.resource) : [whole];
    }
    catch {
        for (const [i, line] of text.split('\n').entries())
            if (line.trim())
                try {
                    list.push(JSON.parse(line));
                }
                catch {
                    throw badRequest(`Line ${i + 1} cannot be read, so the file was not taken.`);
                }
    }
    return list;
}
/** Kinds of records in the file that this import has no place for, with how many. They are said, not dropped in silence. */
export function fhirLeftOut(data) { const out = {}; for (const r of resources(data))
    if (!FHIR_KINDS.includes(r?.resourceType))
        out[String(r?.resourceType ?? 'unknown')] = (out[String(r?.resourceType ?? 'unknown')] ?? 0) + 1; return out; }
export function fhirTables(_file, data) {
    const list = resources(data);
    return FHIR_KINDS.flatMap((kind) => { const mine = list.filter((r) => r?.resourceType === kind); if (!mine.length)
        return []; const cols = SHEETS[kind]; const headers = Object.keys(cols); return [{ headers, rows: mine.map((r) => headers.map((h) => { const v = cols[h](r); return v === undefined || v === null ? '' : String(v); })), sheet: kind, sheetNames: [] }]; });
}
