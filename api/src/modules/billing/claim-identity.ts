// Who a claim names and what stands in its boxes, by payer. Staff numbers (CUST-184, 185): the provider a person's services are billed under, their number with the payer, taxonomy and
// assignment, from the person's payer enrollment in effect on the date of service. Claim boxes (CUST-183): which value stands in a box for one payer, kind of claim and payer order.
// Precedent: the provider and insurance settings of the leading practice systems, where each pair of provider and payer has its own claim numbers and box rules.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { defineAction, fieldError } from './access.js';
import type { ClaimBox, ClaimDoc, ClaimLineDoc, RenderingProvider } from './edi837.js';
import { isoDate, rows, type Row } from './store.js';

// ----- Staff numbers -----
export interface StaffNumbers { user_id: string; site_id: string | null; from: string | null; to: string | null; number: string | null; id_type: string; taxonomy: string | null; assignment: 'A' | 'B' | 'C' | null; billing_provider_id: string | null; own_eligibility: boolean }
/** The numbers of these people with a payer: approved enrollments only. The number itself only where the enrollment says that claims carry it. */
export async function staffNumbers(ctx: Ctx, payerId: unknown, userIds: string[]): Promise<StaffNumbers[]> {
  if (!payerId || !userIds.length) return [];
  const list = await rows(ctx, 'payer_enrollment', `t.payer_id = $2 and t.kind = 'individual' and t.status = 'approved' and t.user_id = any($3::text[])`, [payerId, userIds], 'order by t.effective_date desc nulls last, t.created_at desc');
  return list.map((e) => ({ user_id: String(e.user_id), site_id: (e.site_id as string | null) ?? null, from: e.effective_date ? String(isoDate(e.effective_date)) : null, to: e.end_date ? String(isoDate(e.end_date)) : null, number: e.on_claims ? String(e.provider_number ?? '').trim() || null : null, id_type: String(e.id_type || 'G2'), taxonomy: (e.claim_taxonomy as string | null) || null, assignment: (e.accept_assignment as 'A' | 'B' | 'C' | null) || null, billing_provider_id: (e.billing_provider_id as string | null) ?? null, own_eligibility: e.eligibility_npi === 'own' }));
}
/** The enrollment that counts for a person on a day: the one for the site before the one for every site. One for another site never counts. Pure. */
export function numbersOn(all: StaffNumbers[], userId: string, siteId: string | null, date: string): StaffNumbers | null {
  const live = all.filter((e) => e.user_id === userId && (!e.from || e.from <= date) && (!e.to || e.to >= date)); return (siteId ? live.find((e) => e.site_id === siteId) : undefined) ?? live.find((e) => !e.site_id) ?? null;
}
/** The billing provider that a person's services go under with this payer, when their enrollment names one. */
export async function ownBiller(ctx: Ctx, line: Row, date: string): Promise<string | null> {
  if (!line.rendering_user_id || !line.payer_id) return null; const who = String(line.rendering_user_id);
  return numbersOn(await staffNumbers(ctx, line.payer_id, [who]), who, (line.site_id as string | null) ?? null, date)?.billing_provider_id ?? null;
}
/** Who asks about a member's coverage under their own NPI: the member's care manager, when their enrollment with the payer says so. Null: the agency asks. */
export async function eligibilityAsker(ctx: Ctx, payerId: string, userId: unknown, date: string): Promise<{ npi: string; firstName: string | null; lastName: string; payerNumber: string | null; taxonomy: string | null } | null> {
  if (typeof userId !== 'string' || !userId) return null; const own = numbersOn(await staffNumbers(ctx, payerId, [userId]), userId, null, date); if (!own?.own_eligibility) return null;
  const [who] = await query<{ name: string; npi: string | null; taxonomy: string | null }>(`select u.name, m.npi, m.taxonomy from staff_account m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]); if (!who?.npi) return null;
  const [first, last] = twoNames(who.name); return { npi: who.npi, firstName: first, lastName: last, payerNumber: own.number, taxonomy: own.taxonomy ?? who.taxonomy };
}
const twoNames = (name: string): [string | null, string] => { const parts = name.trim().split(/\s+/); return parts.length > 1 ? [parts.slice(0, -1).join(' '), parts[parts.length - 1]!] : [null, parts[0] ?? '']; };

// ----- Claim boxes -----
registerDdl(`create table if not exists claim_box (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, payer_id uuid not null, claim_type text not null, payer_order text not null default 'any', box text not null, source text not null, fixed text, qualifier text, needed boolean not null default false, valid_from date not null, valid_to date, updated_at timestamptz not null)`,
  `create index if not exists claim_box_payer on claim_box (agency_id, payer_id)`);
export interface BoxRule { id: string; payer_id: string; claim_type: 'professional' | 'institutional'; payer_order: 'any' | 'P' | 'S' | 'T'; box: string; source: Source; fixed: string | null; qualifier: string | null; needed: boolean; from: string; to: string | null }
const SOURCES = {
  authorization: 'Authorization number', referral: 'Payer’s referral number', staff_number: 'Staff member’s number with the payer', agency_number: 'Agency’s number with the payer', billing_taxonomy: 'Taxonomy code of the billing provider', staff_taxonomy: 'Taxonomy code of the staff member',
  member_number: 'Member ID', group_number: 'Group number', note: 'Note on the claim', fixed: 'Fixed text', nothing: 'Nothing, the box stays empty',
} as const;
type Source = keyof typeof SOURCES;
/** The boxes an agency may set. `ids`: the box starts with the kind of number. `file`: the electronic claim carries the value too; the rest are for paper and the payer's website. */
export const BOXES: Record<BoxRule['claim_type'], Record<string, { label: string; max: number; ids?: string[]; file?: boolean }>> = {
  professional: {
    '10d': { label: 'Claim codes', max: 19 }, '11': { label: 'Insured’s policy group number', max: 29 }, '11b': { label: 'Other claim ID', max: 28, ids: ['Y4'] }, '17a': { label: 'Other ID of referring provider', max: 17, ids: ['G2', '0B', '1G'], file: true },
    '19': { label: 'Additional claim information', max: 71, file: true }, '23': { label: 'Prior authorization number', max: 29 }, '24J': { label: 'Other ID of rendering provider', max: 11, ids: ['G2', '0B', '1G', 'LU'], file: true }, '32b': { label: 'Service facility other ID', max: 14, ids: ['G2', '0B', 'LU'] },
    '33b': { label: 'Billing provider other ID', max: 17, ids: ['G2', 'ZZ', 'LU'], file: true },
  },
  institutional: { '57': { label: 'Other billing provider ID', max: 15, file: true }, '63': { label: 'Authorization number', max: 30 }, '80': { label: 'Remarks', max: 67, file: true } },
};
export const ID_TYPES: Record<string, string> = { G2: 'Number with the payer', '0B': 'State license number', '1G': 'UPIN', LU: 'Location number', ZZ: 'Taxonomy code', Y4: 'Property and casualty claim number' };
const ORDERS = { any: 'Every claim', P: 'Primary', S: 'Secondary', T: 'Third payer' } as const;

const RULE = `id, payer_id, claim_type, payer_order, box, source, fixed, qualifier, needed, to_char(valid_from, 'YYYY-MM-DD') as "from", to_char(valid_to, 'YYYY-MM-DD') as "to"`;
/** The rule for each box of one claim: one for its payer order before one for every claim, and the later start first. Pure. */
export function rulesForClaim(all: BoxRule[], type: BoxRule['claim_type'], order: 'P' | 'S' | 'T', date: string): BoxRule[] {
  const live = all.filter((r) => r.claim_type === type && (r.payer_order === 'any' || r.payer_order === order) && r.from <= date && (!r.to || r.to >= date)).sort((a, b) => Number(a.payer_order === 'any') - Number(b.payer_order === 'any') || b.from.localeCompare(a.from));
  return [...new Set(live.map((r) => r.box))].map((box) => live.find((r) => r.box === box)!);
}
function valueOf(r: BoxRule, doc: ClaimDoc, line: ClaimLineDoc | null): string | null {
  const who = line?.rendering ?? doc.rendering ?? null;
  const v = { authorization: line?.authorizationNumber || doc.authorizationNumber, referral: doc.extra?.referralNumber, staff_number: who?.secondary?.value, agency_number: doc.billingProvider.payerProviderNumber, billing_taxonomy: doc.billingProvider.taxonomy, staff_taxonomy: who?.taxonomy, member_number: doc.subscriber.memberId, group_number: doc.subscriber.groupNumber, note: doc.note, fixed: r.fixed, nothing: null }[r.source];
  return String(v ?? '').trim() || null;
}
/** Puts the values of the rules on the claim. What the electronic claim can carry goes there too. A value that is missing or too long stays visible as a problem. Pure. */
export function withBoxes(doc: ClaimDoc, rules: BoxRule[]): ClaimDoc {
  if (!rules.length) return doc; const out: ClaimDoc = { ...doc, billingProvider: { ...doc.billingProvider }, lines: doc.lines.map((l) => ({ ...l })) }; const boxes: ClaimBox[] = [];
  for (const r of rules) {
    const def = BOXES[r.claim_type][r.box]; if (!def) continue; const problem = (v: string | null): ClaimBox['problem'] => (!v ? (r.needed && r.source !== 'nothing' ? 'empty' : undefined) : v.length > def.max ? 'long' : undefined); const qualifier = def.ids ? r.qualifier ?? def.ids[0]! : null;
    if (r.box === '24J') {
      const own = doc.lines.map((l) => valueOf(r, doc, l)); out.lines.forEach((l, i) => { const who = l.rendering ?? doc.rendering; if (who) l.rendering = { ...who, secondary: own[i] ? { type: qualifier!, value: own[i]! } : null, ...(r.source === 'nothing' ? { hideId: true } : {}) }; });
      const bad = own.map(problem).find(Boolean); boxes.push({ box: r.box, label: def.label, value: null, qualifier: null, onLines: true, ...(bad ? { problem: bad } : {}) }); continue;
    }
    const value = valueOf(r, doc, null); const bad = problem(value); boxes.push({ box: r.box, label: def.label, value, qualifier: value ? qualifier : null, ...(bad ? { problem: bad } : {}) }); if (!value) continue;
    if (r.box === '19' || r.box === '80') out.note = value;
    else if (r.box === '17a') { const mark = (p: RenderingProvider | null | undefined) => (p ? { ...p, secondary: { type: qualifier!, value } } : p); out.referring = mark(doc.referring); for (const l of out.lines) l.referring = mark(l.referring); }
    else if (r.box === '57' || (r.box === '33b' && qualifier !== 'ZZ')) { out.billingProvider.payerProviderNumber = value; out.billingProvider.payerNumberType = qualifier === 'LU' ? 'LU' : 'G2'; }
  }
  return { ...together(out), boxes };
}
/** One rendering provider for the whole claim where every line names the same person with the same numbers; else each line names its own. */
function together(doc: ClaimDoc): ClaimDoc {
  const first = doc.lines[0]?.rendering ?? null; const same = first && doc.lines.every((l) => JSON.stringify(l.rendering ?? null) === JSON.stringify(first)); return { ...doc, rendering: same ? first : null };
}

/** The claim with what this payer knows its staff by, and with the values this payer wants in its boxes. */
export async function withIdentity(ctx: Ctx, doc: ClaimDoc, claim: Row, provider: Row | null, lines: Row[]): Promise<ClaimDoc> {
  let out = doc; const npis = [...new Set(doc.lines.map((l) => l.rendering?.npi).filter((x) => x !== undefined))];
  if (provider?.is_person) { const [first, last] = twoNames(String(provider.legal_name ?? '')); out = { ...out, billingProvider: { ...out.billingProvider, person: { firstName: first, lastName: last } } }; }
  const people = npis.length ? await query<{ user_id: string; npi: string }>(`select user_id, npi from staff_account where agency_id = $1 and npi = any($2::text[])`, [ctx.agency.id, npis]) : []; const all = await staffNumbers(ctx, claim.payer_id, people.map((p) => p.user_id));
  if (all.length || provider?.is_person) {
    const answers: Array<string | null> = [];
    const next = out.lines.map((l) => {
      const who = l.rendering && people.find((p) => p.npi === l.rendering!.npi); const line = lines.find((x) => x.id === l.serviceLineId); const own = who ? numbersOn(all, who.user_id, (line?.site_id as string | null) ?? null, l.serviceDate) : null; answers.push(own?.assignment ?? null);
      const rendering = l.rendering && own ? { ...l.rendering, taxonomy: own.taxonomy ?? l.rendering.taxonomy ?? null, ...(own.number ? { secondary: { type: own.id_type, value: own.number } } : {}) } : l.rendering;
      // Somebody who bills under their own NPI is the billing provider, and is not named a second time.
      return { ...l, rendering: provider?.is_person && rendering?.npi === out.billingProvider.npi ? null : rendering };
    });
    out = together({ ...out, lines: next }); if (answers.length && answers[0] && answers[0] !== 'A' && answers.every((a) => a === answers[0])) out.assignment = answers[0] as 'B' | 'C';
  }
  const rules = claim.payer_id ? await query<BoxRule>(`select ${RULE} from claim_box where agency_id = $1 and payer_id = $2`, [ctx.agency.id, claim.payer_id]) : [];
  return withBoxes(out, rulesForClaim(rules, doc.facility ? 'institutional' : 'professional', doc.payer.responsibility, doc.serviceFrom || String(isoDate(claim.service_from) ?? '')));
}

registerSetupItem({ kind: 'claim_box', label: 'Claim box', permission: 'payer_coding_rule.view' });
const VIEW = ['payer_coding_rule.view', 'claim.view']; const EDIT = ['payer_coding_rule.edit'];
const all = (ctx: Ctx) => query<BoxRule>(`select ${RULE} from claim_box where agency_id = $1`, [ctx.agency.id]);
const state = (r: BoxRule | null) => r && { payer_id: r.payer_id, claim_type: r.claim_type, payer_order: ORDERS[r.payer_order], source: SOURCES[r.source], fixed: r.fixed, qualifier: r.qualifier ? ID_TYPES[r.qualifier] ?? r.qualifier : null, needed: r.needed, from: r.from, to: r.to };
const note = async (ctx: Ctx, before: BoxRule | null, after: BoxRule | null) => { const r = (after ?? before)!; const [p] = await rows(ctx, 'payer', 't.id = $2', [r.payer_id]); await recordSetupChange(ctx, { kind: 'claim_box', item: r.id, label: `Box ${r.box}: ${String(p?.name ?? 'deleted payer')}`, before: state(before), after: state(after) }); };
/** Drafts for this payer follow the rule as it is now. A claim that was approved keeps its copy. */
async function again(ctx: Ctx, payers: string[]): Promise<number> { const { scrub } = await import('./claims.js'); const drafts = await query<{ id: string }>(`select id from o_claim where agency_id = $1 and deleted_at is null and status = 'draft' and coalesce(frequency, '1') <> '8' and payer_id = any($2::uuid[]) order by created_at desc limit 500`, [ctx.agency.id, payers]); for (const d of drafts) await scrub(ctx, d.id); return drafts.length; }

defineAction({
  name: 'list_claim_boxes', title: 'Claim boxes by payer', effect: 'read', permission: VIEW, description: 'Which value stands in a box of the claim for each payer, and the boxes, values and kinds of number to choose from. A box that is not listed holds its usual value.', input: z.object({}),
  run: async (ctx) => {
    const list = await all(ctx); const payers = await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(list.map((r) => r.payer_id))]]);
    return { can_change: EDIT.some((p) => ctx.can(p)), boxes: Object.entries(BOXES).flatMap(([type, of]) => Object.entries(of).map(([box, b]) => ({ type, box, label: b.label, max: b.max, ids: (b.ids ?? []).map((value) => ({ value, label: ID_TYPES[value]! })), file: Boolean(b.file) }))), sources: Object.entries(SOURCES).map(([value, label]) => ({ value, label })), orders: Object.entries(ORDERS).map(([value, label]) => ({ value, label })),
      rules: list.map((r) => ({ ...r, payer: payers.find((p) => p.id === r.payer_id)?.name ?? 'Deleted payer', label: BOXES[r.claim_type][r.box]?.label ?? 'Box of an older version', source_label: SOURCES[r.source] })).sort((a, b) => a.payer.localeCompare(b.payer) || a.claim_type.localeCompare(b.claim_type) || a.box.localeCompare(b.box, undefined, { numeric: true }) || b.from.localeCompare(a.from)) };
  },
});
defineAction({
  name: 'save_claim_box', title: 'Save a claim box', effect: 'change', permission: EDIT, description: 'Sets which value stands in one box of a payer’s claims from a first day of service. Draft claims for this payer are checked again; approved ones stay as they are.',
  input: z.object({ rule_id: z.uuid().nullish().describe('The rule to change; empty for a new one.'), payer_id: z.uuid().describe('The payer.'), claim_type: z.enum(['professional', 'institutional']).describe('professional is the CMS-1500 and 837P, institutional the UB-04 and 837I.'), payer_order: z.enum(['any', 'P', 'S', 'T']).default('any').describe('any for every claim, P when the payer is primary, S secondary, T third.'), box: z.string().max(4).describe('The box, such as 17a.'), source: z.enum(Object.keys(SOURCES) as [Source, ...Source[]]).describe('What stands in it.'), fixed: z.string().trim().max(80).nullish().describe('The text, when the value is fixed text.'), qualifier: z.enum(Object.keys(ID_TYPES) as [string, ...string[]]).nullish().describe('The kind of number, for a box that asks for one.'), needed: z.boolean().default(false).describe('True: a claim without this value has an error and cannot be sent.'), valid_from: z.iso.date().describe('First day of service.'), valid_to: z.iso.date().nullish().describe('Last day of service; empty for no end.') }),
  run: async (ctx, i) => {
    const def = BOXES[i.claim_type][i.box]; if (!def) throw fieldError('box', 'Choose a box of this kind of claim.'); if (!(await rows(ctx, 'payer', 't.id = $2', [i.payer_id])).length) throw fieldError('payer_id', 'Choose a payer of this agency.');
    if (i.source === 'fixed' && !i.fixed) throw fieldError('fixed', 'Text is required.'); if (i.source === 'fixed' && i.fixed!.length > def.max) throw fieldError('fixed', `Box ${i.box} holds ${def.max} characters.`); if (i.valid_to && i.valid_to < i.valid_from) throw fieldError('valid_to', 'The last day is before the first.');
    const qualifier = def.ids && i.source !== 'nothing' ? i.qualifier ?? null : null; if (def.ids && i.source !== 'nothing' && (!qualifier || !def.ids.includes(qualifier))) throw fieldError('qualifier', 'Kind of number is required.'); if (['billing_taxonomy', 'staff_taxonomy'].includes(i.source) !== (qualifier === 'ZZ') && def.ids?.includes('ZZ') && i.source !== 'nothing') throw fieldError('qualifier', qualifier === 'ZZ' ? 'This value is not a taxonomy code. Choose another kind of number.' : 'A taxonomy code has the kind Taxonomy code.');
    const list = await all(ctx); const was = i.rule_id ? list.find((r) => r.id === i.rule_id) ?? null : null; if (i.rule_id && !was) throw notFound('Claim box');
    if (list.some((r) => r.id !== was?.id && r.payer_id === i.payer_id && r.claim_type === i.claim_type && r.box === i.box && r.payer_order === i.payer_order && r.from <= (i.valid_to ?? '9999-12-31') && (r.to ?? '9999-12-31') >= i.valid_from)) throw conflict('This box already has a rule for these days. End that one first.');
    const values = [i.payer_id, i.claim_type, i.payer_order, i.box, i.source, i.source === 'fixed' ? i.fixed : null, qualifier, i.needed && i.source !== 'nothing', i.valid_from, i.valid_to ?? null, now()];
    const [saved] = was ? await query<BoxRule>(`update claim_box set payer_id = $3, claim_type = $4, payer_order = $5, box = $6, source = $7, fixed = $8, qualifier = $9, needed = $10, valid_from = $11, valid_to = $12, updated_at = $13 where agency_id = $1 and id = $2 returning ${RULE}`, [ctx.agency.id, was.id, ...values])
      : await query<BoxRule>(`insert into claim_box (agency_id, payer_id, claim_type, payer_order, box, source, fixed, qualifier, needed, valid_from, valid_to, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning ${RULE}`, [ctx.agency.id, ...values]);
    await note(ctx, was, saved!); return { id: saved!.id, checked: await again(ctx, [...new Set([i.payer_id, ...(was ? [was.payer_id] : [])])]) };
  },
});
defineAction({
  name: 'remove_claim_box', title: 'Remove a claim box', effect: 'change', permission: EDIT, description: 'The box holds its usual value again. Draft claims for this payer are checked again. To end a rule on a day, save it with a last day.', input: z.object({ rule_id: z.uuid().describe('The rule.') }),
  run: async (ctx, i) => { const [was] = await query<BoxRule>(`delete from claim_box where agency_id = $1 and id = $2 returning ${RULE}`, [ctx.agency.id, i.rule_id]); if (!was) throw notFound('Claim box'); await note(ctx, was, null); return { checked: await again(ctx, [was.payer_id]) }; },
});
