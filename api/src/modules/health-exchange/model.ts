// The shape every health record takes on its way in or out: C-CDA, CCR, FHIR and HL7 v2 are read into it, and the chart is
// collected into it before it is written. One shape means one matching screen and one place that decides what may leave.
// `data` uses the field names of the record type an entry becomes, so accepting an entry is a plain create.
import type { DisclosureCategory } from '../clinical/rules.js';

export const KINDS = ['problem', 'medication', 'allergy', 'immunization', 'result', 'vital', 'goal', 'team', 'visit', 'procedure', 'family', 'social', 'stay', 'appointment', 'text'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABELS: Record<Kind, string> = {
  problem: 'Problems', medication: 'Medications', allergy: 'Allergies', immunization: 'Immunizations', result: 'Lab results', vital: 'Vital signs', goal: 'Goals', team: 'Care team',
  visit: 'Visits', procedure: 'Procedures', family: 'Family history', social: 'Social history', stay: 'Hospital stays', appointment: 'Appointments', text: 'Other sections',
};
/** The record type an accepted entry becomes. The others are kept with the original and shown for reading only. */
export const OBJECT_OF: Partial<Record<Kind, string>> = {
  problem: 'diagnosis', medication: 'medication', allergy: 'allergy', immunization: 'immunization', result: 'lab_result', vital: 'vital_sign', team: 'care_team_member', stay: 'transition_event', procedure: 'health_history', family: 'health_history', social: 'health_history', goal: 'care_plan_goal',
};

export interface Entry {
  kind: Kind;
  /** The record in our chart it was collected from (going out), or the sender's own identifier (coming in). */
  id?: string | null;
  name: string;
  code?: string | null;
  system?: CodeSystem | null;
  /** The day it is about: onset, start, given, collected. */
  date?: string | null;
  data: Record<string, unknown>;
  /** Going out: which kind of protected information it is, and whether staff marked it restricted. */
  category?: DisclosureCategory | 'unsorted';
  sensitive?: boolean;
}
export type CodeSystem = 'icd10' | 'icd9' | 'snomed' | 'rxnorm' | 'ndc' | 'loinc' | 'cvx' | 'cpt' | 'other';
export const SYSTEMS: Record<CodeSystem, { oid: string; uri: string; name: string }> = {
  icd10: { oid: '2.16.840.1.113883.6.90', uri: 'http://hl7.org/fhir/sid/icd-10-cm', name: 'ICD-10-CM' },
  icd9: { oid: '2.16.840.1.113883.6.103', uri: 'http://hl7.org/fhir/sid/icd-9-cm', name: 'ICD-9-CM' },
  snomed: { oid: '2.16.840.1.113883.6.96', uri: 'http://snomed.info/sct', name: 'SNOMED CT' },
  rxnorm: { oid: '2.16.840.1.113883.6.88', uri: 'http://www.nlm.nih.gov/research/umls/rxnorm', name: 'RxNorm' },
  ndc: { oid: '2.16.840.1.113883.6.69', uri: 'http://hl7.org/fhir/sid/ndc', name: 'NDC' },
  loinc: { oid: '2.16.840.1.113883.6.1', uri: 'http://loinc.org', name: 'LOINC' },
  cvx: { oid: '2.16.840.1.113883.12.292', uri: 'http://hl7.org/fhir/sid/cvx', name: 'CVX' },
  cpt: { oid: '2.16.840.1.113883.6.12', uri: 'http://www.ama-assn.org/go/cpt', name: 'CPT' },
  other: { oid: '', uri: '', name: 'Other' },
};
export const systemByOid = (oid: unknown): CodeSystem => (Object.entries(SYSTEMS).find(([, s]) => s.oid && s.oid === oid)?.[0] as CodeSystem | undefined) ?? 'other';
export const systemByUri = (uri: unknown): CodeSystem => (Object.entries(SYSTEMS).find(([, s]) => s.uri && s.uri === uri)?.[0] as CodeSystem | undefined) ?? 'other';

export interface Person {
  first_name: string; last_name: string; middle_name?: string | null; date_of_birth: string | null; sex: 'F' | 'M' | 'U' | null;
  /** Numbers that name the person: our record number (or the sender's own), and the Medi-Cal ID. */
  ids: Array<{ value: string; kind: 'record' | 'medi_cal' | 'medicare' | 'other' }>;
  phone?: string | null; email?: string | null; address?: { line1?: string | null; line2?: string | null; city?: string | null; state?: string | null; zip?: string | null } | null;
  language?: string | null; race?: string[]; ethnicity?: string | null;
}
export interface Summary {
  title: string;
  /** The day the document was made. */
  date: string | null;
  sender: string | null; author?: string | null;
  /** The sender's own identifier for the document or message, to notice a second copy. */
  outside_id: string | null;
  person: Person | null;
  entries: Entry[];
  /** What could not be read, in words for the person reviewing. */
  warnings: string[];
  /** The notice that must go with these records (42 CFR 2.32), with the scope of the consent. */
  notice?: string;
  /** Corrections of these records, and what the member wrote when one was denied, which go along with them (45 CFR 164.526(c) and (d)(5)). */
  corrections?: string;
}

// ----- Small shared readers -----

/** Dates in clinical files: 20260131, 202601311405-0800, 2026-01-31, 2026-01-31T14:05:00-08:00. A year or month alone is not a day. */
export function toDate(value: unknown): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(String(value ?? '').trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`; const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}
/** The exact moment, when the file gives a time. Without an offset the time is read in the agency's time zone by the caller. */
export function toMoment(value: unknown): { iso: string; zoned: boolean } | null {
  const v = String(value ?? '').trim();
  const m = /^(\d{4})-?(\d{2})-?(\d{2})[T ]?(\d{2}):?(\d{2})(?::?(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(v);
  if (!m || !toDate(v)) return null;
  const zone = m[7] ? (m[7] === 'Z' ? 'Z' : `${m[7].slice(0, 3)}:${m[7].slice(-2)}`) : '';
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] ?? '00'}${zone}`;
  return Number.isNaN(new Date(iso).getTime()) ? null : { iso, zoned: Boolean(zone) };
}
export const words = (...parts: Array<unknown>): string => parts.map((p) => String(p ?? '').trim()).filter(Boolean).join(' ');

/** One reading, turned into the field and unit the chart uses. Null when the test is not one of the chart's vital signs. */
export function vitalOf(loinc: string | null | undefined, value: unknown, unit: string | null | undefined): { field: string; value: number } | null {
  const field = VITAL_CODES[String(loinc ?? '')]; const n = Number(value);
  if (!field || value === null || value === undefined || value === '' || !Number.isFinite(n)) return null;
  const u = String(unit ?? '').toLowerCase().replace(/[[\]]/g, '');
  const round = (x: number) => Math.round(x * 10) / 10;
  if (field === 'height_in') return u.startsWith('cm') ? { field, value: round(n / 2.54) } : u === 'm' ? { field, value: round((n * 100) / 2.54) } : u.startsWith('in') ? { field, value: n } : null;
  if (field === 'weight_lb') return u.startsWith('kg') ? { field, value: round(n * 2.20462) } : u === 'g' ? { field, value: round((n / 1000) * 2.20462) } : u.startsWith('lb') ? { field, value: n } : null;
  if (field === 'temperature_f') return u === 'cel' || u === 'c' || u === '°c' ? { field, value: round(n * 1.8 + 32) } : u.startsWith('degf') || u === 'f' || u === '°f' ? { field, value: n } : null;
  return { field, value: n };
}
const VITAL_CODES: Record<string, string> = {
  '8302-2': 'height_in', '29463-7': 'weight_lb', '3141-9': 'weight_lb', '8480-6': 'systolic', '8462-4': 'diastolic', '8867-4': 'pulse', '9279-1': 'respirations', '8310-5': 'temperature_f',
  '59408-5': 'oxygen_saturation', '2708-6': 'oxygen_saturation', '72514-3': 'pain',
};
/** The chart's readings with the code, name and unit each is sent under. */
export const VITALS_OUT: Array<{ field: string; loinc: string; name: string; unit: string }> = [
  { field: 'height_in', loinc: '8302-2', name: 'Body height', unit: '[in_i]' }, { field: 'weight_lb', loinc: '29463-7', name: 'Body weight', unit: '[lb_av]' }, { field: 'bmi', loinc: '39156-5', name: 'Body mass index', unit: 'kg/m2' },
  { field: 'systolic', loinc: '8480-6', name: 'Systolic blood pressure', unit: 'mm[Hg]' }, { field: 'diastolic', loinc: '8462-4', name: 'Diastolic blood pressure', unit: 'mm[Hg]' },
  { field: 'pulse', loinc: '8867-4', name: 'Heart rate', unit: '/min' }, { field: 'respirations', loinc: '9279-1', name: 'Respiratory rate', unit: '/min' }, { field: 'temperature_f', loinc: '8310-5', name: 'Body temperature', unit: '[degF]' },
  { field: 'oxygen_saturation', loinc: '59408-5', name: 'Oxygen saturation by pulse oximetry', unit: '%' }, { field: 'pain', loinc: '72514-3', name: 'Pain severity, 0 to 10', unit: '{score}' },
];

/** What a sender's flag means in the chart's own list. An unknown flag stays unflagged: software does not judge a result. */
export function flagOf(code: unknown): string {
  const c = String(code ?? '').trim().toUpperCase();
  if (['HH', 'LL', 'AA', 'HU', 'LU'].includes(c)) return 'critical';
  return ({ H: 'high', L: 'low', N: 'normal', A: 'abnormal', '>': 'high', '<': 'low' } as Record<string, string>)[c] ?? 'unknown';
}
export const FLAG_OUT: Record<string, { code: string; label: string }> = {
  normal: { code: 'N', label: 'Normal' }, low: { code: 'L', label: 'Low' }, high: { code: 'H', label: 'High' }, critical: { code: 'AA', label: 'Critical abnormal' }, abnormal: { code: 'A', label: 'Abnormal' },
};
/** Severity words used by senders, in the chart's list. */
export function severityOf(text: unknown): string {
  const t = String(text ?? '').toLowerCase();
  return /life|fatal/.test(t) ? 'life_threatening' : /severe|high/.test(t) ? 'severe' : /moderate/.test(t) ? 'moderate' : /mild|low/.test(t) ? 'mild' : 'unknown';
}
/** The way a medicine is taken, from the words or codes senders use. */
export function routeOf(text: unknown): string | null {
  const t = String(text ?? '').toLowerCase().trim();
  if (!t) return null;
  const table: Array<[RegExp, string]> = [
    [/sublingual|under the tongue|^sl$|c38300/, 'under_the_tongue'], [/oral|mouth|^po$|c38288/, 'by_mouth'], [/intraven|^iv$|vein|c38276/, 'into_a_vein'], [/intramusc|subcut|inject|^im$|^sc$|^sq$|c28161|c38299/, 'injection'],
    [/transdermal|patch|c38305/, 'patch'], [/topical|skin|cutaneous|c38304/, 'on_the_skin'], [/inhal|respiratory|c38216/, 'inhaled'], [/nasal|c38284/, 'nasal'], [/ophthal|eye|c38287/, 'eye'], [/otic|ear|auric|c38192/, 'ear'],
    [/rectal|c38295/, 'rectal'], [/vaginal|c38313/, 'vaginal'],
  ];
  return table.find(([re]) => re.test(t))?.[1] ?? 'other';
}
/** NCI codes for the chart's routes. "Injection" covers several routes, so it is sent as words without a code. */
export const ROUTE_OUT: Record<string, { code: string; label: string }> = {
  by_mouth: { code: 'C38288', label: 'Oral' }, under_the_tongue: { code: 'C38300', label: 'Sublingual' }, into_a_vein: { code: 'C38276', label: 'Intravenous' }, patch: { code: 'C38305', label: 'Transdermal' }, on_the_skin: { code: 'C38304', label: 'Topical' },
  inhaled: { code: 'C38216', label: 'Respiratory (inhalation)' }, nasal: { code: 'C38284', label: 'Nasal' }, eye: { code: 'C38287', label: 'Ophthalmic' }, ear: { code: 'C38192', label: 'Auricular (otic)' }, rectal: { code: 'C38295', label: 'Rectal' }, vaginal: { code: 'C38313', label: 'Vaginal' },
};
export const LANGUAGE_OUT: Record<string, string> = { english: 'en', spanish: 'es', vietnamese: 'vi', chinese_traditional: 'zh', chinese_simplified: 'zh', armenian: 'hy', russian: 'ru', farsi: 'fa', korean: 'ko', arabic: 'ar', tagalog: 'tl', hmong: 'hmn', khmer: 'km', punjabi: 'pa', american_sign_language: 'ase' };
/** CDC race and ethnicity codes used by C-CDA and US Core. */
export const RACE_OUT: Record<string, { code: string; label: string }> = {
  american_indian_or_alaska_native: { code: '1002-5', label: 'American Indian or Alaska Native' }, asian: { code: '2028-9', label: 'Asian' }, black_or_african_american: { code: '2054-5', label: 'Black or African American' },
  native_hawaiian_or_pacific_islander: { code: '2076-8', label: 'Native Hawaiian or Other Pacific Islander' }, white: { code: '2106-3', label: 'White' }, other: { code: '2131-1', label: 'Other Race' },
};
export const ETHNICITY_OUT: Record<string, { code: string; label: string }> = { hispanic_or_latino: { code: '2135-2', label: 'Hispanic or Latino' }, not_hispanic_or_latino: { code: '2186-5', label: 'Not Hispanic or Latino' } };
