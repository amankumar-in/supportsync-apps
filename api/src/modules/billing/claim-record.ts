// What stands behind a claim: which record each value came from and its version at approval, where a finding of the checks is fixed,
// and one history of the claim from the signed service to the last posting. Reading only: nothing here changes a claim.
import { withWords } from '../../platform/audit-words.js';
import { readableChanges } from '../../platform/change-gate.js';
import { cellWords, changeLines } from '../../platform/readable.js';
import { z } from 'zod';
import { defineAction } from './access.js';
import { registerDdl } from '../../platform/ddl.js';
import { picklistOptions } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { count, usDay } from '../../lib/words.js';
import type { ClaimDoc } from './edi837.js';
import type { FormBox } from './forms.js';
import type { ScrubIssue, ScrubResult } from './claim-scrub.js';
import { get, n, rows, type Row } from './store.js';
import type { RejectionReason } from './rejection-words.js';

/** The edition of the claim checks. Raise it when a check is added, removed or changes its answer, so that an approval says which checks it passed. */
export const CHECKER_VERSION = '2026.12.1';

registerDdl(
  `create table if not exists billing_claim_check (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, claim_id uuid not null, at timestamptz not null, by_id text, by_name text, version text not null, passed boolean not null, errors jsonb not null default '[]', warnings jsonb not null default '[]')`,
  `create index if not exists billing_claim_check_claim on billing_claim_check (agency_id, claim_id, at)`,
);
export async function noteCheck(ctx: Ctx, claimId: string, result: ScrubResult): Promise<void> {
  const short = (list: ScrubIssue[]) => JSON.stringify(list.map((f) => ({ code: f.code, message: f.message, ...(f.line ? { line: f.line } : {}) })));
  await query(`insert into billing_claim_check (agency_id, claim_id, at, by_id, by_name, version, passed, errors, warnings) values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb)`, [ctx.agency.id, claimId, now(), ctx.user.id, ctx.user.name, CHECKER_VERSION, result.passed, short(result.errors), short(result.warnings)]);
}

/** Claims from before the list could be searched by staff, site and hold get those from their charges, once. */
export async function fillClaimFinders(ctx: Ctx): Promise<void> {
  await query(`update o_claim c set staff_ids = coalesce((select array_agg(distinct l.rendering_user_id::text) from o_service_line l where l.claim_id = c.id and l.deleted_at is null and l.rendering_user_id is not null), '{}'), site_ids = coalesce((select array_agg(distinct l.site_id::text) from o_service_line l where l.claim_id = c.id and l.deleted_at is null and l.site_id is not null), '{}') where c.agency_id = $1 and c.deleted_at is null and c.staff_ids is null`, [ctx.agency.id]);
  await query(`update o_claim c set rebilled = (c.frequency = '7' or (select count(*) from o_claim_submission s where s.claim_id = c.id and s.deleted_at is null and s.sent_at is not null and s.status not in ('test', 'withdrawn')) > case when c.status in ('draft', 'approved') then 0 else 1 end) where c.agency_id = $1 and c.deleted_at is null and c.rebilled is null`, [ctx.agency.id]);
  await query(`update o_work_item w set staff_ids = coalesce((select array_agg(distinct l.rendering_user_id::text) from o_service_line l where (l.id = w.service_line_id or (w.service_line_id is null and l.claim_id = w.claim_id)) and l.deleted_at is null and l.rendering_user_id is not null), '{}'),
      program_ids = coalesce((select array_agg(distinct l.program_id::text) from o_service_line l where (l.id = w.service_line_id or (w.service_line_id is null and l.claim_id = w.claim_id)) and l.deleted_at is null and l.program_id is not null), '{}') where w.agency_id = $1 and w.deleted_at is null and w.staff_ids is null`, [ctx.agency.id]);
}

/** Puts the names of people and remittances beside their ids, as record lists do. */
export async function named(ctx: Ctx, list: Row[], people: string[]): Promise<Row[]> {
  const ids = [...new Set(list.flatMap((r) => people.map((k) => r[k])).filter(Boolean).map(String))]; const files = [...new Set(list.map((r) => r.remittance_id).filter(Boolean).map(String))];
  const users = ids.length ? await query<{ id: string; name: string }>(`select u.id::text as id, u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id::text = any($2::text[])`, [ctx.agency.id, ids]) : [];
  const remits = files.length ? await query<{ id: string; number: string }>(`select id::text as id, number from o_remittance where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, files]) : [];
  return list.map((r) => ({ ...r, _labels: { ...(r._labels ?? {}), ...Object.fromEntries(people.flatMap((k) => { const u = users.find((x) => x.id === String(r[k])); return u ? [[k, u.name]] : []; })), ...(r.remittance_id ? { remittance_id: remits.find((x) => x.id === String(r.remittance_id))?.number } : {}) } }));
}

// ----- Sources -----
export interface Source { object: string; id: string; name: string; /** When the record was last changed: its version. */ version: string | null; /** Fingerprint of the values a claim takes from it. */ mark?: string; /** Which service lines it stands behind; none means the whole claim. */ lines?: number[] }
const NAMES: Record<string, string> = {
  member: `trim(concat_ws(' ', first_name, last_name))`, coverage: `coalesce(member_number_text, 'Coverage')`, payer: 'name', payer_contract: 'name', billing_provider: 'legal_name', service_line: 'number', note: 'number',
  authorization: `coalesce(plan_reference, number)`, rate: `trim(concat_ws(' ', service_code, modifier_1, modifier_2))`, staff_profile: 'display_name', contact: `trim(concat_ws(' ', first_name, last_name))`,
};
/** What a claim takes from each record. A change of anything else (a payment posted to a charge) is no change of the source. */
const TAKEN: Record<string, string[]> = {
  member: ['first_name', 'last_name', 'middle_name', 'date_of_birth', 'sex_at_birth', 'street', 'unit', 'city', 'state', 'zip', 'phone', 'cin'], coverage: ['member_number_text', 'group_number', 'payer_id', 'rank'], payer: ['name', 'payer_id', 'claim_route'],
  payer_contract: ['auth_required', 'claim_filing_indicator', 'terms_confirmed'], billing_provider: ['legal_name', 'npi', 'tax_id', 'taxonomy', 'street', 'unit', 'city', 'state', 'zip', 'phone'], service_line: ['service_date', 'service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'charge', 'place_of_service', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'rendering_npi', 'authorization_id'],
  note: ['service_date', 'start_time', 'end_time', 'duration_minutes', 'status', 'content_hash'], authorization: ['plan_reference', 'start_date', 'end_date'], rate: ['amount', 'charge_amount'], staff_profile: ['npi', 'taxonomy_code', 'display_name'], contact: ['first_name', 'last_name', 'npi'],
};
const markSql = (object: string) => `md5(concat_ws('|', ${TAKEN[object]!.map((c) => `coalesce(${c}::text, '-')`).join(', ')}))`;
/** Every record that a claim's values come from, as it stands now. Kept with the approval. */
export async function sourcesOf(ctx: Ctx, claim: Row, lines: Row[]): Promise<Source[]> {
  const wanted = new Map<string, { object: string; id: string; lines: number[]; whole: boolean }>();
  const add = (object: string, id: unknown, line?: number) => { if (!id) return; const key = `${object}:${String(id)}`; const have = wanted.get(key) ?? { object, id: String(id), lines: [], whole: false }; if (line) have.lines.push(line); else have.whole = true; wanted.set(key, have); };
  add('member', claim.member_id); add('coverage', claim.coverage_id); add('payer', claim.payer_id); add('payer_contract', claim.contract_id); add('billing_provider', claim.billing_provider_id);
  const staff = lines.map((l) => l.rendering_user_id).filter(Boolean) as string[];
  const profiles = staff.length ? await rows(ctx, 'staff_profile', 't.user_id::text = any($2::text[])', [staff.map(String)]) : [];
  lines.forEach((l, i) => { const at = i + 1; add('service_line', l.id, at); add('note', l.note_id, at); add('authorization', l.authorization_id, at); add('rate', l.rate_id, at); add('contact', l.referring_provider_id, at); add('staff_profile', profiles.find((p) => p.user_id === l.rendering_user_id)?.id, at); });
  const out: Source[] = [];
  for (const object of Object.keys(NAMES)) {
    const mine = [...wanted.values()].filter((w) => w.object === object); if (!mine.length) continue;
    const found = await query<{ id: string; name: string | null; updated_at: Date | null; mark: string }>(`select id, ${NAMES[object]} as name, updated_at, ${markSql(object)} as mark from o_${object} where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, mine.map((m) => m.id)]);
    for (const m of mine) { const r = found.find((x) => x.id === m.id); if (r) out.push({ object, id: m.id, name: r.name ?? '', version: r.updated_at ? new Date(r.updated_at).toISOString() : null, mark: r.mark, ...(m.whole ? {} : { lines: m.lines }) }); }
  }
  return out;
}
/** The sources of a claim and whether each one changed after the approval, which leaves the claim as it was. */
export async function claimSources(ctx: Ctx, claim: Row, lines: Row[]): Promise<Array<Source & { changed: boolean }>> {
  const kept = Array.isArray(claim.snapshot_sources) && claim.snapshot && claim.status !== 'draft' ? claim.snapshot_sources as Source[] : null;
  if (!kept) return (await sourcesOf(ctx, claim, lines)).map((s) => ({ ...s, changed: false }));
  const current = new Map<string, string>();
  for (const object of new Set(kept.map((s) => s.object))) if (NAMES[object]) for (const r of await query<{ id: string; mark: string }>(`select id, ${markSql(object)} as mark from o_${object} where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, kept.filter((s) => s.object === object).map((s) => s.id)])) current.set(r.id, r.mark);
  return kept.map((s) => ({ ...s, changed: current.get(s.id) !== s.mark }));
}

// ----- The place a finding is fixed -----
export interface FixPlace { object: string; id: string; field: string | null; line?: number; /** The input inside a dialog that holds several (institutional details). */ at?: string }
const FIELD_OF: Record<string, string> = {
  billing_provider_name: 'legal_name', billing_provider_npi: 'npi', billing_provider_tax_id: 'tax_id', billing_provider_address: 'street', billing_provider_zip9: 'zip', billing_provider_po_box: 'street', billing_provider_taxonomy: 'taxonomy', clia_number: 'clia_number',
  member_id: 'member_number_text', member_name: 'last_name', member_dob: 'date_of_birth', member_sex: 'sex_at_birth', member_address: 'street', payer_name: 'name', payer_id: 'payer_id', payer_inactive: 'status',
  terms_not_confirmed: 'terms_confirmed', no_filing_rule: 'filing_rule', line_code: 'service_code', line_modifier: 'modifier_1', line_modifier_repeated: 'modifier_1', line_units: 'units', line_charge: 'charge', line_zero_charge: 'charge', line_date: 'service_date', line_future: 'service_date', line_before_birth: 'service_date',
  line_pointer: 'diagnosis_1', line_telehealth_pos: 'place_of_service', line_revenue_code: 'revenue_code', line_non_covered: 'non_covered', line_repeated: 'service_code',
};
const CLAIM_FIELDS = ['diagnosis_codes', 'place_of_service', 'authorization_number', 'delay_reason', 'outside_lab', 'outside_lab_npi'];
/** Where a finding about the institutional details stands in their dialog; the rest have the name of their input. */
const FACILITY_AT: Record<string, string> = { type_of_bill: 'bill_type', statement_dates: 'statement_from', attending_provider: 'attending', attending_npi: 'attending', operating_provider: 'operating', operating_npi: 'operating', other_operating_npi: 'other_operating', referring_npi: 'referring', diagnosis_format: 'admitting_diagnosis' };
export function fixPlace(issue: ScrubIssue, claim: Row, doc: ClaimDoc, staff: Map<string, string>): FixPlace | null {
  const field = FIELD_OF[issue.code] ?? null; const line = issue.line ? doc.lines[issue.line - 1] : undefined; const place = (object: string, id: unknown, f: string | null = field): FixPlace | null => (id ? { object, id: String(id), field: f, ...(issue.line ? { line: issue.line } : {}) } : null);
  if (issue.staff_user_id && staff.get(issue.staff_user_id)) return place('staff_profile', staff.get(issue.staff_user_id), null);
  if (issue.county_id) return place('county_authorization', issue.county_id, null);
  if (/^line_rendering/.test(issue.code) && line) return place('service_line', line.serviceLineId, 'rendering_user_id');
  if (line) return place('service_line', line.serviceLineId);
  if (issue.code === 'medicare_mac') return doc.macProblem?.place && doc.macProblem.id ? place(doc.macProblem.place, doc.macProblem.id, doc.macProblem.place === 'billing_provider' ? 'state' : 'county') : place('payer', claim.payer_id, 'medicare_mac');
  if (issue.field === 'billing_provider') return place('billing_provider', claim.billing_provider_id);
  if (issue.field === 'coverage') return place('coverage', claim.coverage_id); if (issue.field === 'member') return place('member', claim.member_id);
  if (issue.field === 'payer') return place('payer', claim.payer_id); if (issue.field === 'contract') return place('payer_contract', claim.contract_id);
  if (issue.field === 'facility') return { ...place('claim', claim.id, 'facility')!, at: FACILITY_AT[issue.code] ?? issue.code }; if (issue.field === 'payer_claim_number') return place('claim', claim.original_claim_id, 'payer_claim_number');
  return issue.field && CLAIM_FIELDS.includes(issue.field) ? place('claim', claim.id, issue.field) : null;
}
/** Why the payer turned the claim back, each reason with the record and field where it is put right. */
export function placedRejection(submissions: Row[], claim: Row, doc: ClaimDoc): Array<RejectionReason & { fix: FixPlace | null }> {
  const last = submissions.find((s) => s.status === 'rejected'); if (claim.status !== 'rejected' || !last) return [];
  const owner = { billing_provider: claim.billing_provider_id, coverage: claim.coverage_id, member: claim.member_id, payer: claim.payer_id, claim: claim.id, original_claim: claim.original_claim_id };
  return ((last.rejection ?? []) as RejectionReason[]).map((r) => {
    const p = r.place; if (!p) return { ...r, fix: null };
    // A rendering provider sent for the whole claim has no line of its own: the first charge carries it.
    const id = p.object === 'service_line' ? doc.lines[(p.line ?? 1) - 1]?.serviceLineId : owner[p.object];
    return { ...r, fix: id ? { object: p.object === 'original_claim' ? 'claim' : p.object, id: String(id), field: p.field, ...(p.line ? { line: p.line } : {}) } : null };
  });
}
/** The findings on file, each with the record and field where it is put right. */
export async function placedFindings(ctx: Ctx, claim: Row, doc: ClaimDoc): Promise<{ passed: boolean; version: string | null; checked_at: string | null; errors: Array<ScrubIssue & { fix: FixPlace | null }>; warnings: Array<ScrubIssue & { fix: FixPlace | null }> } | null> {
  const r = claim.scrub_results as (ScrubResult & { version?: string }) | null; if (!r) return null;
  const people = [...new Set([...r.errors, ...r.warnings].map((x) => x.staff_user_id).filter(Boolean))];
  const staff = new Map((people.length ? await rows(ctx, 'staff_profile', 't.user_id::text = any($2::text[])', [people]) : []).map((p) => [String(p.user_id), String(p.id)]));
  // Lines without a rendering provider lead to the first staff member who has no NPI.
  const bare = doc.lines.filter((l) => !l.rendering).map((l) => l.serviceLineId); const noNpi = [...r.errors, ...r.warnings].some((x) => x.code === 'no_rendering_provider') && bare.length ? (await rows(ctx, 'service_line', 't.id = any($2::uuid[]) and t.rendering_user_id is not null', [bare], 'order by t.number limit 1'))[0]?.rendering_user_id : null;
  const put = (list: ScrubIssue[]) => list.map((f) => ({ ...f, ...(f.code === 'no_rendering_provider' && noNpi ? { staff_user_id: String(noNpi) } : {}), fix: fixPlace(f, claim, doc, staff) }));
  return { passed: r.passed, version: r.version ?? null, checked_at: r.checked_at ?? null, errors: put(r.errors), warnings: put(r.warnings) };
}

// ----- Forms with their sources and messages -----
const CMS_FROM: Record<string, string> = { '1': 'payer', '1a': 'coverage', '2': 'member', '3': 'member', '4': 'member', '5': 'member', '7': 'member', '11': 'coverage', '11a': 'member', '11c': 'payer', '10a': 'claim', '10b': 'claim', '10c': 'claim', '10d': 'claim', '14': 'claim', '15': 'claim', '16': 'claim', '17': 'contact', '17b': 'contact', '18': 'claim', '19': 'claim', '21': 'service_line', '22': 'claim', '23': 'authorization', '24': 'service_line', '25': 'billing_provider', '26': 'claim', '28': 'service_line', '33': 'billing_provider', '33a': 'billing_provider', '33b': 'billing_provider' };
const CMS_ISSUE: Record<string, string> = { member_id: '1a', member_name: '2', member_dob: '3', member_sex: '3', member_address: '5', payer_name: '11c', payer_id: '11c', no_diagnosis: '21', too_many_diagnoses: '21', diagnosis_format: '21', diagnosis_repeated: '21', original_claim_number: '22', authorization_number: '23', place_of_service: '24', billing_provider_tax_id: '25', total: '28', billing_provider_name: '33', billing_provider_address: '33', billing_provider_zip9: '33', billing_provider_po_box: '33', billing_provider_npi: '33a', billing_provider_taxonomy: '33b', no_rendering_provider: '24' };
const UB_FROM: Array<[RegExp, string]> = [[/^(1|2|5|56|57)[A-C]?$/, 'billing_provider'], [/^(8|9|10|11)[a-e]?$/, 'member'], [/^(58|59)/, 'member'], [/^(60|62)/, 'coverage'], [/^(50|51|61)/, 'payer'], [/^63/, 'authorization'], [/^(42|43|44|45|46|47|48)/, 'service_line'], [/^(66|67)/, 'service_line'], [/^64/, 'claim']];
export type SourcedBox = FormBox & { source: { object: string; id: string; name: string; changed: boolean } | null; messages: Array<{ level: 'error' | 'warning'; message: string }> };
/** Puts the source record and the messages of the checks beside each box of a paper form. */
export function sourcedBoxes(kind: 'cms1500' | 'ub04', boxes: FormBox[], claim: Row, sources: Array<Source & { changed: boolean }>): SourcedBox[] {
  const result = claim.scrub_results as ScrubResult | null; const all = [...(result?.errors ?? []).map((f) => ({ ...f, level: 'error' as const })), ...(result?.warnings ?? []).map((f) => ({ ...f, level: 'warning' as const }))];
  return boxes.map((b) => {
    const object = kind === 'cms1500' ? CMS_FROM[b.box] : UB_FROM.find(([re]) => re.test(b.box))?.[1] ?? 'claim';
    const own = object === 'claim' ? { object: 'claim', id: String(claim.id), name: String(claim.number), changed: false } : sources.find((s) => s.object === object) ?? null;
    return { ...b, source: b.value && own ? { object: own.object, id: own.id, name: own.name, changed: own.changed } : null, messages: kind === 'cms1500' ? all.filter((f) => (f.line ? b.box === '24' : CMS_ISSUE[f.code] === b.box)).map((f) => ({ level: f.level, message: f.message })) : [] };
  });
}

// ----- History -----
export interface HistoryItem { at: string; kind: string; text: string; detail: string | null; by: string | null; to: { object: string; id: string } | null; hash: string | null; version: string | null }
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)); const money = (v: unknown) => `$${n(v).toFixed(2)}`;
const WAY: Record<string, string> = { edi_837p: 'in an electronic file', portal: 'on the payer’s website', paper: 'on paper', invoice: 'as an invoice' };

/** What a claim says to the payer. A change of these is told with the old and the new value; the rest is told by the step that made it (a payment, an answer, an approval). */
const CLAIM_SAYS = ['payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form', 'frequency', 'original_claim_id', 'payer_claim_number', 'send_by', 'service_from', 'service_to', 'diagnosis_codes', 'authorization_number', 'place_of_service', 'total_charge', 'total_expected', 'line_count', 'facility', 'delay_reason', 'claim_note',
  'accident_type', 'accident_date', 'accident_state', 'onset_date', 'initial_treatment_date', 'unable_from', 'unable_to', 'admitted_on', 'discharged_on', 'referral_number', 'epsdt', 'epsdt_referral', 'special_program'];
const LINE_SAYS = ['service_date', 'service_to', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'charge', 'expected', 'non_covered', 'diagnosis_code', 'diagnosis_codes', 'place_of_service', 'rendering_user_id', 'supervising_user_id', 'referring_provider_id', 'staff_classification', 'authorization_id', 'payer_id', 'coverage_id', 'ndc', 'ndc_quantity', 'ndc_unit', 'line_note'];
/** Taken from the charges while the claim is made: the first value is no change. */
const FROM_CHARGES = ['service_from', 'service_to', 'diagnosis_codes', 'authorization_number', 'place_of_service', 'total_charge', 'total_expected', 'line_count'];
const onlyOf = (changes: Row, keys: string[]): Row => Object.fromEntries(Object.entries(changes).filter(([k]) => keys.includes(k)));

export async function claimHistory(ctx: Ctx, claimId: string): Promise<HistoryItem[]> {
  const claim = await get(ctx, 'claim', claimId); const { linesAsSent } = await import('./claims.js'); const lines = await linesAsSent(ctx, claim); const lineIds = lines.map((l) => l.id); const noteIds = lines.map((l) => l.note_id).filter(Boolean);
  const agency = ctx.agency.id; const items: HistoryItem[] = [];
  const add = (at: unknown, kind: string, text: string, more: Partial<HistoryItem> = {}) => { if (at) items.push({ at: iso(at), kind, text, detail: null, by: null, to: null, hash: null, version: null, ...more }); };
  const [notes, checks, entries, submissions, ledger, followUp, payments, statusOf, holdOf, related, users] = await Promise.all([
    noteIds.length ? rows(ctx, 'note', 't.id = any($2::uuid[])', [noteIds]) : [], query<Row>(`select * from billing_claim_check where agency_id = $1 and claim_id = $2`, [agency, claimId]),
    query<Row>(`select object, record_id, record_label, action, changes, reason, user_name, at from audit_log where agency_id = $1 and action in ('create', 'update') and ((object = 'claim' and record_id = $2) or (object = 'service_line' and record_id = any($3::text[]) and (changes ? 'status' or (changes ?| $4::text[] and at >= $5))) or (object = 'service_line' and action = 'update' and at >= $5 and $2 in (changes->'claim_id'->>'from', changes->'claim_id'->>'to'))) order by at, id`, [agency, claimId, lineIds, LINE_SAYS, claim.created_at]),
    rows(ctx, 'claim_submission', 't.claim_id = $2', [claimId]), rows(ctx, 'billing_transaction', 't.claim_id = $2', [claimId]), rows(ctx, 'work_item', 't.claim_id = $2', [claimId]),
    query<Row>(`select l.*, r.number as remittance_number, r.issued_on, r.payment_date, r.payment_reference, r.file_sha256 from o_remittance_line l join o_remittance r on r.id = l.remittance_id where l.agency_id = $1 and l.deleted_at is null and l.claim_id = $2`, [agency, claimId]),
    picklistOptions(agency, 'claim_status'), picklistOptions(agency, 'hold_reason'), rows(ctx, 'claim', '(t.original_claim_id = $2 or t.primary_claim_id = $2)', [claimId]),
    query<{ id: string; name: string }>(`select u.id::text as id, u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1`, [agency]),
  ]);
  const trail: Row[] = await readableChanges(ctx, (await withWords(agency, entries)) as Array<Row & { changes: unknown }>, (x) => ({ object: String(x.object), id: String(x.record_id) }));
  const who = (id: unknown) => (id ? users.find((u) => u.id === String(id))?.name ?? null : null); const label = (list: Array<{ value: string; label: string }>, v: unknown) => list.find((o) => o.value === v)?.label ?? String(v ?? '').replace(/_/g, ' ');
  for (const x of notes) add(x.signed_at, 'service', `Service of ${usDay(iso(x.service_date).slice(0, 10))} signed`, { by: x.signer_name ?? who(x.signed_by), to: { object: 'note', id: x.id }, detail: x.number ?? null, hash: x.content_hash ?? null });
  // Totals and prices written before the first check of a new claim are part of making it.
  const ready = checks.map((x) => new Date(x.at).getTime()).sort((a, b) => a - b)[0] ?? new Date(claim.created_at as string).getTime(); const making = (x: Row) => new Date(x.at).getTime() <= ready;
  const told = trail.map((x) => (x.action === 'update' && !making(x) ? onlyOf((x.changes ?? {}) as Row, x.object === 'claim' ? CLAIM_SAYS : LINE_SAYS) : {}));
  const words = await changeLines(ctx, trail.map((x, i) => ({ object: String(x.object), record_id: String(x.record_id), changes: told[i]! })));
  const said = (x: Row, i: number, what: string, more: Partial<HistoryItem> = {}) => { const list = words[i]!.filter((l) => (l.inside?.length || l.from !== l.to) && !(x.object === 'claim' && l.from === null && FROM_CHARGES.includes(l.field))); if (list.length) add(x.at, 'changed', what, { by: x.user_name, detail: [cellWords(list).replaceAll('\n', '. '), x.reason && `Reason: ${x.reason}`].filter(Boolean).join('. '), ...more }); };
  for (const [i, x] of trail.entries()) {
    const change = (x.changes ?? {}) as Record<string, { from: unknown; to: unknown }>; const to = { object: String(x.object), id: String(x.record_id) };
    if (x.object === 'service_line') {
      if (change.status?.to === 'held') add(x.at, 'hold', `Charge ${x.record_label} put on hold`, { by: x.user_name, to, detail: String(change.hold_detail?.to ?? '') || label(holdOf, change.hold_reason?.to) });
      if (change.claim_id && change.claim_id.to !== change.claim_id.from && !making(x)) add(x.at, 'changed', `Charge ${x.record_label} ${change.claim_id.to === claimId ? 'added to' : 'taken off'} the claim`, { by: x.user_name, to, detail: x.reason ?? null });
      if (new Date(x.at) >= new Date(claim.created_at as string)) said(x, i, `Charge ${x.record_label} changed`, { to });
      if (change.status?.from === 'held' && change.hold_detail?.from !== 'Being checked.') add(x.at, 'hold', `Hold removed from charge ${x.record_label}`, { by: x.user_name, to, detail: x.reason ?? null });
      continue;
    }
    if (x.action === 'create') { add(x.at, 'created', claim.frequency === '7' ? 'Correction started' : claim.original_claim_id && claim.frequency === '1' ? 'New claim started' : claim.frequency === '8' ? 'Void prepared' : 'Claim created', { by: x.user_name }); continue; }
    // The payer's number that comes with a submission or an answer is told by it.
    const withAnswer = ['submitted', 'accepted', 'rejected'].includes(String(change.status?.to));
    if (!withAnswer && Object.keys(told[i]!).length && !(change.send_by && Object.keys(told[i]!).length === 1)) said(x, i, 'Claim changed');
    if (change.status) {
      const s = change.status.to; const approved = s === 'approved' && change.status.from === 'draft';
      if (['submitted', 'accepted', 'rejected'].includes(String(s))) continue; // Told by the submission itself, with its file and answer.
      add(x.at, String(s), approved ? 'Approved to send' : s === 'draft' ? 'Returned to draft' : `${label(statusOf, s)}`, { by: x.user_name, detail: x.reason ?? null, version: approved ? String((change.approved_checker?.to as string) ?? '') || null : null });
    } else if (change.send_by || (x.reason && change.payer_claim_number && !Object.keys(told[i]!).length)) { if (Object.keys(told[i]!).length <= 1) add(x.at, 'changed', x.reason ?? 'Submission method changed', { by: x.user_name, detail: words[i]!.length ? cellWords(words[i]!) : null }); }
  }
  for (const x of checks) add(x.at, 'checked', x.passed ? 'Checks passed' : `Checks found ${count((x.errors as Row[]).length, 'error')}`, { by: x.by_name, version: x.version, detail: [...(x.errors as Row[]), ...(x.warnings as Row[])].map((f) => f.message).join(' ') || null });
  for (const x of submissions) {
    const test = x.status === 'test' ? 'Test file made' : x.status === 'simulated' ? 'Simulated, not sent' : null;
    // A copy kept in the same moment as the submission stands before it.
    const together = x.transport === 'manual' && x.sent_at && Math.abs(new Date(x.created_at).getTime() - new Date(x.sent_at).getTime()) < 60_000;
    add(together ? x.sent_at : x.created_at, 'output', x.transport === 'manual' ? `Copy kept of what was sent ${WAY[x.route] ?? ''}`.trim() : `File ${x.file_name ?? ''} made`.trim(), { by: who(x.created_by), hash: x.file_sha256 ?? null, detail: x.batch_id ?? null });
    if (x.sent_at) add(x.sent_at, 'submitted', test ?? `Sent ${WAY[x.route] ?? ''}`.trim(), { by: who(x.sent_by), detail: x.portal_confirmation ?? (x.set_control ? `Control number ${x.set_control}` : null) });
    add(x.ack_999_at, 'answer', 'File acknowledged (999)', { detail: x.ack_999_result }); add(x.clearinghouse_ack_at, 'answer', 'Clearinghouse answered', { detail: x.clearinghouse_ack_result }); add(x.ack_277_at, 'answer', 'Payer answered (277CA)', { detail: [x.ack_277_result, x.errors].filter(Boolean).join('. ') || null });
    if (x.answered_on) add(x.updated_at, 'answer', x.status === 'rejected' ? `Rejected by the payer on ${usDay(iso(x.answered_on).slice(0, 10))}` : `Accepted by the payer on ${usDay(iso(x.answered_on).slice(0, 10))}`, { by: who(x.answered_by), detail: x.errors ?? null });
    if (x.status === 'withdrawn') add(x.updated_at, 'changed', 'Submission taken back', { by: who(x.updated_by), detail: x.errors ?? null });
  }
  const paid = new Map<string, Row[]>(); for (const p of payments) paid.set(p.remittance_id, [...(paid.get(p.remittance_id) ?? []), p]);
  for (const [id, list] of paid) { const f = list[0]!; add(f.created_at, 'remittance', `Remittance ${f.remittance_number} received`, { to: { object: 'remittance', id }, hash: f.file_sha256 ?? null, detail: `${money(list.reduce((s, l) => s + n(l.paid), 0))} paid${f.payment_reference ? `, ${f.payment_reference}` : ''}` }); }
  const kinds = await picklistOptions(agency, 'billing_tx_type');
  for (const x of ledger) if (x.status === 'posted' || x.status === 'reversed') add(x.created_at, 'posting', `${label(kinds, x.type).replace(/^./, (c) => c.toUpperCase())} of ${money(Math.abs(n(x.amount)))} posted`, { by: who(x.approved_by ?? x.created_by), detail: x.reason_text ?? null, ...(x.remittance_id ? { to: { object: 'remittance', id: x.remittance_id } } : {}) });
  for (const x of followUp) { add(x.created_at, 'follow_up', `Follow-up ${x.number} opened`, { to: { object: 'work_item', id: x.id }, detail: x.payer_reason_text ?? null, by: who(x.created_by) }); add(x.resolved_at, 'follow_up', `Follow-up ${x.number} closed`, { to: { object: 'work_item', id: x.id }, by: who(x.updated_by), detail: x.action_taken ?? null }); }
  for (const x of related) add(x.created_at, 'related', x.original_claim_id === claimId ? (x.frequency === '8' ? `Void ${x.number} prepared` : x.frequency === '1' ? `New claim ${x.number} started` : `Correction ${x.number} started`) : `Claim ${x.number} to the next payer created`, { to: { object: 'claim', id: x.id }, by: who(x.created_by) });
  const ORDER = ['service', 'hold', 'created', 'checked', 'approved', 'output', 'submitted', 'answer', 'remittance', 'posting', 'adjudicated', 'closed']; const rank = (k: string) => { const i = ORDER.indexOf(k); return i < 0 ? 50 : i; };
  return items.sort((a, b) => a.at.localeCompare(b.at) || rank(a.kind) - rank(b.kind));
}
defineAction({
  name: 'get_claim_history', title: 'Show the history of a claim', effect: 'read', permission: ['claim.view'],
  description: 'Everything that happened to one claim, in order: the signed service, holds, each run of the checks, the approval, each file with its fingerprint, submissions, answers, remittances, postings, corrections and follow-up.',
  input: z.object({ claim_id: z.uuid().describe('The claim.') }), run: async (ctx, i) => ({ items: await claimHistory(ctx, i.claim_id) }),
});

defineAction({
  name: 'recheck_claims', title: 'Check claims again', effect: 'change', permission: ['claim.view'],
  description: 'Runs the claim checks on up to 200 claims that have not been sent and says for each one whether it is clean, has warnings or has errors.',
  input: z.object({ claim_ids: z.array(z.uuid()).min(1).max(200).describe('The claims.') }),
  run: async (ctx, i) => {
    const { scrub } = await import('./claims.js'); const results: Row[] = [];
    for (const id of new Set(i.claim_ids)) {
      const claim = await get(ctx, 'claim', id);
      if (!['draft', 'approved'].includes(String(claim.status))) { results.push({ id, number: claim.number, state: 'sent', errors: 0, warnings: 0 }); continue; }
      const r = await scrub(ctx, id); results.push({ id, number: claim.number, state: r.errors.length ? 'errors' : r.warnings.length ? 'warnings' : 'clean', errors: r.errors.length, warnings: r.warnings.length, first: r.errors[0]?.message ?? r.warnings[0]?.message ?? null });
    }
    return { results };
  },
});
