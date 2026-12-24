// Sets one entry from an outside record beside the member's chart. Pure: it finds the entry the chart already has, and lists
// what differs. It decides nothing; a person adds, updates or leaves out each entry.
import type { Entry } from './model.js';

export interface ChartRow { id: string; [key: string]: unknown }
export interface Difference { field: string; ours: unknown; theirs: unknown }
export interface Compared { standing: 'new' | 'same' | 'different'; match: ChartRow | null; differences: Difference[] }

export const plain = (v: unknown) => String(v ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const FORMS = /\b(\d+([.,]\d+)?|mg|mcg|ml|g|units?|oral|tablets?|tabs?|capsules?|caps?|solution|suspension|injection|injectable|extended|release|delayed|er|xr|sr|dr|hcl|hydrochloride|sodium|sulfate|succinate|tartrate|maleate|fumarate|mesylate|potassium|calcium|cream|ointment|gel|patch|spray|inhaler|per|actuat|day|hr|hour|24|12|pack|kit)\b/g;
/** The medicine itself, without strength, form or salt: "Metformin hydrochloride 500 MG Oral Tablet" and "metformin 500 mg" agree. */
export const drugOf = (name: unknown) => plain(name).replace(FORMS, ' ').replace(/\s+/g, ' ').trim() || plain(name);
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10) || null;
const number = (v: unknown) => { const n = Number(String(v ?? '').replace(/,/g, '')); return String(v ?? '').trim() !== '' && Number.isFinite(n) ? n : null; };

/** Fields compared for each kind. A field the sender left empty never counts as a difference. */
const FIELDS: Partial<Record<Entry['kind'], string[]>> = {
  problem: ['status', 'onset_date', 'resolved_date', 'code'], medication: ['dose', 'route', 'frequency', 'status', 'prescriber', 'start_date', 'stop_date'], allergy: ['reaction', 'severity', 'status', 'type'], immunization: ['given_on', 'lot_number', 'status'],
  goal: ['target_date'], procedure: ['happened_on', 'provider'], family: ['age_at_onset', 'deceased'], social: ['status', 'detail'],
  result: ['value', 'unit', 'reference_range', 'flag', 'result_status'], vital: ['height_in', 'weight_lb', 'systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation', 'pain'], team: ['role', 'organization_name', 'phone', 'npi'], stay: ['discharge_date', 'disposition', 'reason', 'diagnosis_code'],
};
const DATES = ['onset_date', 'resolved_date', 'start_date', 'stop_date', 'given_on', 'discharge_date', 'happened_on', 'target_date'];
const UNSAID = ['unknown', 'other'];

function sameValue(field: string, ours: unknown, theirs: unknown): boolean {
  if (DATES.includes(field)) return day(ours) === day(theirs);
  if (field === 'phone') return String(ours ?? '').replace(/\D/g, '').slice(-10) === String(theirs ?? '').replace(/\D/g, '').slice(-10);
  const a = number(ours); const b = number(theirs); if (a !== null && b !== null) return a === b;
  return plain(ours).replace(/ /g, '') === plain(theirs).replace(/ /g, '');
}

export function findMatch(e: Entry, chart: ChartRow[]): ChartRow | null {
  const d = e.data;
  switch (e.kind) {
    case 'problem': return chart.find((r) => r.code && d.code && String(r.code).toUpperCase() === String(d.code).toUpperCase()) ?? chart.find((r) => plain(r.description) === plain(d.description)) ?? null;
    case 'medication': { const same = chart.filter((r) => (r.rxnorm_code && r.rxnorm_code === d.rxnorm_code) || drugOf(r.name) === drugOf(d.name)); return same.find((r) => r.status === 'active') ?? same[0] ?? null; }
    case 'allergy': return chart.find((r) => (d.no_known_allergies ? r.no_known_allergies === true : !r.no_known_allergies && drugOf(r.allergen) === drugOf(d.allergen))) ?? null;
    case 'immunization': return chart.find((r) => ((r.cvx_code && r.cvx_code === d.cvx_code) || plain(r.vaccine) === plain(d.vaccine)) && (!day(r.given_on) || !d.given_on || day(r.given_on) === d.given_on)) ?? null;
    case 'result': return chart.find((r) => ((r.loinc_code && r.loinc_code === d.loinc_code) || plain(r.test_name) === plain(d.test_name)) && day(r.collected_on ?? r.resulted_on) === (d.collected_on ?? d.resulted_on ?? null)) ?? null;
    case 'vital': { const at = new Date(String(d.taken_at)).getTime(); return chart.find((r) => Math.abs(new Date(r.taken_at as string | Date).getTime() - at) < 60_000) ?? null; }
    case 'team': return chart.find((r) => plain(r.name).replace(/\b(dr|md|do|np|rn|lcsw|phd)\b/g, '').trim() === plain(d.name).replace(/\b(dr|md|do|np|rn|lcsw|phd)\b/g, '').trim()) ?? null;
    case 'stay': return chart.find((r) => r.type === d.type && d.admit_date && day(r.admit_date) === d.admit_date) ?? null;
    case 'procedure': return chart.find((r) => r.kind === 'procedure' && plain(r.name) === plain(d.name) && (!day(r.happened_on) || !d.happened_on || day(r.happened_on) === d.happened_on)) ?? null;
    case 'family': return chart.find((r) => r.kind === 'family' && plain(r.name) === plain(d.name) && r.relationship === d.relationship) ?? null;
    case 'social': return chart.find((r) => r.kind === 'social' && plain(r.name) === plain(d.name)) ?? null;
    case 'goal': return chart.find((r) => plain(r.goal) === plain(d.goal)) ?? null;
    default: return null;
  }
}

export function compareEntry(e: Entry, chart: ChartRow[]): Compared {
  const match = findMatch(e, chart); if (!match) return { standing: 'new', match: null, differences: [] };
  const differences = (FIELDS[e.kind] ?? []).filter((f) => { const v = e.data[f]; return v !== null && v !== undefined && v !== '' && !(UNSAID.includes(String(v)) && f !== 'status') && !sameValue(f, match[f], v); }).map((field) => ({ field, ours: match[field] ?? null, theirs: e.data[field] }));
  return { standing: differences.length ? 'different' : 'same', match, differences };
}
