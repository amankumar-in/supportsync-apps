// National code tables kept by edition (BILL-036 to BILL-038): reason and remark codes, claim status codes, places of
// service, modifiers, type-of-bill codes, procedure and revenue codes. Each release an agency loads is its own edition
// with the date it takes effect; loading a new one never changes an earlier one, so a payment posted last year still
// reads with the wording in force then. The lists built into the product are the starting edition. A code set that
// needs a license (CPT) is loaded only after the license is recorded.
import { DEFAULT_ZONE, agencyToday, dayIn } from '../../lib/agency-date.js';
import { an, count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, fits } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { benefitCodes, followUpActions, rejectReasons, serviceTypes } from '../eligibility/codes.js';
import { MODIFIERS } from './modifiers.js';
import { CARC, CLAIM_STATUS, CLAIM_STATUS_CATEGORY, PLACE_OF_SERVICE, RARC } from './reference.js';

registerDdl(
  `create table if not exists code_set_edition (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, code_set text not null, edition text not null,
     effective_from date not null, source text, license_reference text, row_count int not null default 0, loaded_by text, loaded_by_name text, loaded_at timestamptz not null default now(),
     unique (agency_id, code_set, edition))`,
  `create table if not exists code_set_row (
     edition_id uuid not null references code_set_edition(id) on delete cascade, code text not null, description text not null, start_date date, end_date date, primary key (edition_id, code))`,
  `create index if not exists code_set_edition_lookup on code_set_edition (agency_id, code_set, effective_from desc)`,
);

export interface CodeSet { key: string; label: string; about: string; builtIn: Record<string, string> | null; license?: string; pattern: RegExp; /** The reader works from the built-in list, so an agency looks at it and cannot load another. */ fixed?: true }
const UB_LICENSE = 'The UB-04 codes are licensed by the American Hospital Association for the National Uniform Billing Committee. Record the agency’s license before loading them.';
export const CODE_SETS: CodeSet[] = [
  { key: 'carc', label: 'Claim adjustment reason codes (CARC)', about: 'Why a payer paid less than billed.', builtIn: CARC, pattern: /^[A-Z]?\d{1,3}$/ },
  { key: 'rarc', label: 'Remittance advice remark codes (RARC)', about: 'Extra detail a payer adds to a reason code.', builtIn: RARC, pattern: /^[A-Z]{1,2}\d{1,4}$/ },
  { key: 'claim_status', label: 'Claim status codes', about: 'What a payer says about a claim it has received.', builtIn: CLAIM_STATUS, pattern: /^\d{1,4}$/ },
  { key: 'claim_status_category', label: 'Claim status category codes', about: 'The broad result of an acknowledgment.', builtIn: CLAIM_STATUS_CATEGORY, pattern: /^[A-Z]\d{1,2}[A-Z]?$/ },
  { key: 'medi_cal_aid', label: 'Medi-Cal aid codes', about: 'The program a member is covered under, as the state reports it. Meanings are not confirmed until a table is loaded.', builtIn: null, pattern: /^[0-9A-Z]{1,2}$/ },
  { key: 'medi_cal_ohc', label: 'State other health coverage codes', about: 'What the state says about other insurance. Meanings are not confirmed until a table is loaded.', builtIn: null, pattern: /^[0-9A-Z]$/ },
  { key: 'eligibility_service_type', label: 'Eligibility service type codes', about: 'What a coverage question asks about, and what an answer covers.', builtIn: serviceTypes, fixed: true, pattern: /^[A-Z0-9]{1,2}$/ },
  { key: 'eligibility_benefit', label: 'Eligibility benefit codes', about: 'What a line of an answer says: active, not active, a copay or a limit.', builtIn: benefitCodes, fixed: true, pattern: /^[A-Z0-9]{1,2}$/ },
  { key: 'eligibility_rejection', label: 'Eligibility rejection reason codes', about: 'Why a payer did not answer a coverage question.', builtIn: Object.fromEntries(Object.entries(rejectReasons).map(([code, r]) => [code, r.meaning])), fixed: true, pattern: /^[A-Z0-9]{1,2}$/ },
  { key: 'eligibility_follow_up', label: 'Eligibility follow-up codes', about: 'What a payer says to do after a rejection.', builtIn: followUpActions, fixed: true, pattern: /^[A-Z]$/ },
  { key: 'place_of_service', label: 'Place of service codes', about: 'Where the service took place.', builtIn: PLACE_OF_SERVICE, pattern: /^\d{2}$/ },
  { key: 'modifier', label: 'Modifiers', about: 'Two-character additions to a procedure code.', builtIn: MODIFIERS, pattern: /^[A-Z0-9]{2}$/ },
  { key: 'type_of_bill', label: 'Type of bill codes', about: 'Institutional claims: the kind of facility and bill.', builtIn: null, license: UB_LICENSE, pattern: /^0\d{2}[0-9A-Z]$/ },
  { key: 'admission_type', label: 'Admission type codes', about: 'Institutional claims: priority of the admission or visit.', builtIn: null, license: UB_LICENSE, pattern: /^\d$/ },
  { key: 'point_of_origin', label: 'Point of origin codes', about: 'Institutional claims: where the member came from.', builtIn: null, license: UB_LICENSE, pattern: /^[0-9A-Z]$/ },
  { key: 'discharge_status', label: 'Patient discharge status codes', about: 'Institutional claims: where the member went, or still a patient.', builtIn: null, license: UB_LICENSE, pattern: /^\d{2}$/ },
  { key: 'condition_code', label: 'Condition codes', about: 'Institutional claims: facts that affect payment.', builtIn: null, license: UB_LICENSE, pattern: /^[0-9A-Z]{2}$/ },
  { key: 'occurrence_code', label: 'Occurrence codes', about: 'Institutional claims: events with a date.', builtIn: null, license: UB_LICENSE, pattern: /^[0-9A-Z]{2}$/ },
  { key: 'occurrence_span_code', label: 'Occurrence span codes', about: 'Institutional claims: events with a period.', builtIn: null, license: UB_LICENSE, pattern: /^[0-9A-Z]{2}$/ },
  { key: 'value_code', label: 'Value codes', about: 'Institutional claims: amounts and counts.', builtIn: null, license: UB_LICENSE, pattern: /^[0-9A-Z]{2}$/ },
  { key: 'hcpcs', label: 'HCPCS Level II procedure codes', about: 'Public procedure codes such as G9008 and T1016.', builtIn: null, pattern: /^[A-V]\d{4}$/ },
  { key: 'revenue_code', label: 'Revenue codes', about: 'Institutional claims: the kind of service on each line.', builtIn: null, license: UB_LICENSE, pattern: /^\d{4}$/ },
  { key: 'cpt', label: 'CPT procedure codes', about: 'Procedure codes owned by the American Medical Association.', builtIn: null, license: 'CPT is licensed by the American Medical Association. Record the agency’s license before loading it.', pattern: /^\d{4}[0-9A-Z]$/ },
];
const setOf = (key: string) => { const s = CODE_SETS.find((x) => x.key === key); if (!s) throw badRequest('That is not one of the code tables.'); return s; };

// A small memory of each agency's editions, so a meaning can be looked up while a payment is being posted without a query per code.
interface Edition { id: string; edition: string; effective_from: string; rows: Map<string, { description: string; start: string | null; end: string | null }> }
const cache = new Map<string, Map<string, Edition[]>>();

/** Loads an agency's editions into memory. Call before reading meanings in bulk. */
export async function primeCodeSets(agencyId: string, force = false): Promise<void> {
  if (cache.has(agencyId) && !force) return;
  const editions = await query<{ id: string; code_set: string; edition: string; effective_from: string }>(`select id, code_set, edition, to_char(effective_from, 'YYYY-MM-DD') as effective_from from code_set_edition where agency_id = $1 order by effective_from desc, loaded_at desc`, [agencyId]);
  const rows = editions.length ? await query<{ edition_id: string; code: string; description: string; start: string | null; end: string | null }>(
    `select edition_id, code, description, to_char(start_date, 'YYYY-MM-DD') as start, to_char(end_date, 'YYYY-MM-DD') as "end" from code_set_row where edition_id = any($1::uuid[])`, [editions.map((e) => e.id)]) : [];
  const bySet = new Map<string, Edition[]>();
  for (const e of editions) { const list = bySet.get(e.code_set) ?? []; list.push({ id: e.id, edition: e.edition, effective_from: e.effective_from, rows: new Map() }); bySet.set(e.code_set, list); }
  const byId = new Map([...bySet.values()].flat().map((e) => [e.id, e]));
  for (const r of rows) byId.get(r.edition_id)?.rows.set(r.code, { description: r.description, start: r.start, end: r.end });
  cache.set(agencyId, bySet);
}

/**
 * What a code means on a date: from the agency's edition in force that day, otherwise from the list built into the
 * product. Returns null when the code is in neither. The agency's editions must have been primed.
 */
export function codeMeaning(agencyId: string | null, setKey: string, code: string, on?: string | null): { description: string; edition: string; ended: boolean } | null {
  const day = on ?? dayIn(DEFAULT_ZONE);
  const edition = agencyId ? (cache.get(agencyId)?.get(setKey) ?? []).find((e) => e.effective_from <= day) : undefined;
  const row = edition?.rows.get(code);
  if (edition && row) return { description: row.description, edition: edition.edition, ended: Boolean(row.end && row.end < day) };
  const builtIn = setOf(setKey).builtIn?.[code];
  return builtIn ? { description: builtIn, edition: 'Built into SupportSync', ended: false } : null;
}

/**
 * May this code be used on a date? Stricter than codeMeaning: once an edition is in force, only the codes it lists
 * (and has not ended) count, so a code a release dropped stops being accepted from that release's date.
 */
export function codeInForce(agencyId: string, setKey: string, code: string, on?: string | null): boolean {
  const day = on ?? dayIn(DEFAULT_ZONE);
  const edition = (cache.get(agencyId)?.get(setKey) ?? []).find((e) => e.effective_from <= day);
  if (!edition) return Boolean(setOf(setKey).builtIn?.[code]);
  const row = edition.rows.get(code);
  return Boolean(row && !(row.end && row.end < day) && !(row.start && row.start > day));
}

/** Is a code in the edition the agency loaded? Null when no edition is loaded for that date, so nothing can be said. */
export function codeListed(agencyId: string, setKey: string, code: string, on?: string | null): boolean | null {
  const day = on ?? dayIn(DEFAULT_ZONE);
  return (cache.get(agencyId)?.get(setKey) ?? []).some((e) => e.effective_from <= day) ? codeInForce(agencyId, setKey, code, day) : null;
}

/** Every table with its editions, newest first, and which one is in force today. */
export async function listCodeSets(ctx: Ctx) {
  if (!(ctx.can('service_code.view') || ctx.can('payer_contract.view') || ctx.can('claim.view'))) throw forbidden('Your role does not include billing setup.');
  const editions = await query<{ id: string; code_set: string; edition: string; effective_from: string; source: string | null; license_reference: string | null; row_count: number; loaded_by_name: string | null; loaded_at: Date }>(
    `select id, code_set, edition, to_char(effective_from, 'YYYY-MM-DD') as effective_from, source, license_reference, row_count, loaded_by_name, loaded_at from code_set_edition where agency_id = $1 order by effective_from desc, loaded_at desc`, [ctx.agency.id]);
  const today = agencyToday(ctx); const icd = await import('../clinical/icd10.js'); const codes = await icd.ensureCodes();
  return {
    can_load: ctx.can('service_code.create') || ctx.can('setup.agency'),
    can_hide: ctx.can('setup.agency') || ctx.can('service_code.edit'),
    sets: [{ key: 'icd10', label: 'Diagnosis codes (ICD-10-CM)', about: 'Diagnoses on notes, charges and claims.', license: null, fixed: true, built_in: 0, in_force: { edition: icd.RELEASE, effective_from: null as string | null, rows: codes }, editions: [] as Array<Record<string, unknown>> }, ...CODE_SETS.map((s) => {
      const mine = editions.filter((e) => e.code_set === s.key);
      const current = mine.find((e) => e.effective_from <= today) ?? null;
      return { key: s.key, label: s.label, about: s.about, fixed: Boolean(s.fixed), license: s.license ?? null, built_in: s.builtIn ? Object.keys(s.builtIn).length : 0,
        in_force: current ? { edition: current.edition, effective_from: current.effective_from, rows: current.row_count } : s.builtIn ? { edition: 'Built into SupportSync', effective_from: null, rows: Object.keys(s.builtIn).length } : null,
        editions: mine.map((e) => ({ ...e, loaded_at: e.loaded_at.toISOString(), starts_later: e.effective_from > today })) };
    })],
  };
}

export interface EditionInput { set: string; edition: string; effectiveFrom: string; source?: string | null; licenseReference?: string | null; text: string }
interface ParsedRow { code: string; description: string; start: string | null; end: string | null }

/** Reads a pasted or uploaded table: code, description, and optionally the code's own start and end dates. Commas or tabs; a heading row is skipped. */
export function parseCodeTable(setKey: string, text: string): { rows: ParsedRow[]; problems: string[] } {
  const set = setOf(setKey);
  const rows: ParsedRow[] = []; const problems: string[] = []; const seen = new Set<string>();
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const split = (line: string): string[] => {
    if (line.includes('\t')) return line.split('\t').map((c) => c.trim());
    const out: string[] = []; let cur = ''; let quoted = false;
    for (let i = 0; i < line.length; i++) { const ch = line[i]!; if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; } else if (ch === ',' && !quoted) { out.push(cur.trim()); cur = ''; } else cur += ch; }
    out.push(cur.trim()); return out;
  };
  const day = (v: string | undefined, n: number, what: string): string | null => {
    if (!v) return null;
    const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return v;
    const us = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (us) return `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
    problems.push(`Line ${n}: the ${what} date “${v}” is not a date (use 2027-01-01 or 1/1/2027).`);
    return null;
  };
  lines.forEach((line, index) => {
    const cells = split(line); const n = index + 1;
    const code = (cells[0] ?? '').toUpperCase();
    if (index === 0 && /^(code|codes?|id)\b/i.test(cells[0] ?? '')) return;
    if (!set.pattern.test(code)) { problems.push(`Line ${n}: “${cells[0] ?? ''}” is not ${an(set.label.replace(/ \(.*$/, '').toLowerCase().replace(/s$/, ''))}.`); return; }
    if (!cells[1]) { problems.push(`Line ${n}: ${code} has no description.`); return; }
    if (seen.has(code)) { problems.push(`Line ${n}: ${code} is in the table twice.`); return; }
    seen.add(code);
    rows.push({ code, description: cells[1].slice(0, 2000), start: day(cells[2], n, 'start'), end: day(cells[3], n, 'end') });
  });
  return { rows, problems: problems.slice(0, 50) };
}

/** Loads a new edition. Earlier editions are left exactly as they were. */
export async function loadEdition(ctx: Ctx, input: EditionInput, options: { preview?: boolean } = {}) {
  if (!(ctx.can('service_code.create') || ctx.can('setup.agency'))) throw forbidden('Your role does not allow you to load code tables.');
  const set = setOf(input.set);
  if (set.fixed) throw badRequest('This list is part of SupportSync and is updated with it.');
  const edition = input.edition.trim();
  if (edition.length < 2) throw badRequest('Name the edition, for example “2027 annual update” or “July 2027 release”.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) throw badRequest('Enter the date this edition takes effect.');
  if (set.license && !String(input.licenseReference ?? '').trim()) throw badRequest(`${set.license} Enter the license reference (the agreement or order number and its date).`);
  const { rows, problems } = parseCodeTable(set.key, input.text);
  if (!rows.length && !problems.length) throw badRequest('The table is empty. Paste or upload the code list.');
  const [same] = await query(`select 1 from code_set_edition where agency_id = $1 and code_set = $2 and lower(edition) = lower($3)`, [ctx.agency.id, set.key, edition]);
  if (same) throw conflict('An edition with this name is already loaded. Editions are never overwritten: give this one its own name.');
  // What changes against the edition it replaces on that date, so the person loading it can see it is the right file.
  await primeCodeSets(ctx.agency.id);
  const before = (cache.get(ctx.agency.id)?.get(set.key) ?? []).find((e) => e.effective_from <= input.effectiveFrom);
  const beforeCodes = new Map<string, string>(before ? [...before.rows].map(([code, r]) => [code, r.description]) : Object.entries(set.builtIn ?? {}));
  const added = rows.filter((r) => !beforeCodes.has(r.code)).length;
  const reworded = rows.filter((r) => beforeCodes.has(r.code) && beforeCodes.get(r.code) !== r.description).length;
  const dropped = [...beforeCodes.keys()].filter((code) => !rows.some((r) => r.code === code)).length;
  const summary = { set: set.key, edition, rows: rows.length, problems, added, reworded, dropped, compared_with: before?.edition ?? (set.builtIn ? 'Built into SupportSync' : 'nothing (first edition)') };
  if (options.preview || problems.length) return { loaded: false, ...summary };
  const [made] = await query<{ id: string }>(
    `insert into code_set_edition (agency_id, code_set, edition, effective_from, source, license_reference, row_count, loaded_by, loaded_by_name, loaded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
    [ctx.agency.id, set.key, edition, input.effectiveFrom, fits(input.source?.trim() ?? '', 300, 'source') || null, fits(input.licenseReference?.trim() ?? '', 300, 'licenseReference') || null, rows.length, ctx.user.id, ctx.user.name, now()]);
  for (let i = 0; i < rows.length; i += 500) {
    const part = rows.slice(i, i + 500);
    await query(`insert into code_set_row (edition_id, code, description, start_date, end_date) select $1, x.code, x.description, x.start_date::date, x.end_date::date from jsonb_to_recordset($2::jsonb) as x(code text, description text, start_date text, end_date text)`,
      [made!.id, JSON.stringify(part.map((r) => ({ code: r.code, description: r.description, start_date: r.start, end_date: r.end })))]);
  }
  await primeCodeSets(ctx.agency.id, true);
  const { audit } = await import('../../platform/audit.js');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'code_set_edition', recordId: made!.id, recordLabel: `${set.label}: ${edition}`, summary: `Loaded ${count(rows.length, 'code')}, in effect from ${input.effectiveFrom}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { loaded: true, id: made!.id, ...summary };
}

/** Looks codes up in the edition in force on a date. */
export async function searchCodes(ctx: Ctx, setKey: string, q: string | undefined, on?: string | null, show: 'used' | 'all' | 'hidden' = 'used') {
  const { hiddenCodes, DIAGNOSES } = await import('./code-dates.js'); const hidden = await hiddenCodes(ctx.agency.id, setKey); const fits = (code: string) => (show === 'all' ? true : hidden.has(code) === (show === 'hidden'));
  if (setKey === DIAGNOSES) {
    const icd = await import('../clinical/icd10.js'); const at = on ?? agencyToday(ctx);
    const found = show === 'hidden' ? (await Promise.all([...hidden].sort().map((c) => icd.codeOn(c, at)))).filter((c) => c !== null) : q && q.trim().length > 1 ? await icd.searchCodes(q, at, 200) : [];
    const codes = found.filter((c) => fits(c.code)).map((c) => ({ code: c.code, description: c.description, ended: false, hidden: hidden.has(c.code) })); return { set: setKey, edition: icd.RELEASE, as_of: at, count: codes.length, codes };
  }
  const set = setOf(setKey);
  await primeCodeSets(ctx.agency.id);
  const day = on ?? agencyToday(ctx);
  const edition = (cache.get(ctx.agency.id)?.get(set.key) ?? []).find((e) => e.effective_from <= day);
  const all: Array<{ code: string; description: string; ended: boolean }> = edition ? [...edition.rows].map(([code, r]) => ({ code, description: r.description, ended: Boolean(r.end && r.end < day) })) : Object.entries(set.builtIn ?? {}).map(([code, description]) => ({ code, description, ended: false }));
  const needle = q?.trim().toLowerCase();
  const codes = all.filter((c) => fits(c.code)).filter((c) => !needle || c.code.toLowerCase().startsWith(needle) || c.description.toLowerCase().includes(needle)).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  return { set: set.key, edition: edition?.edition ?? (set.builtIn ? 'Built into SupportSync' : null), as_of: day, count: codes.length, codes: codes.slice(0, 200).map((c) => ({ ...c, hidden: hidden.has(c.code) })) };
}
