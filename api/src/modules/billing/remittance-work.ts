// Work on payments beyond one remittance: corrections on a line, payment rosters by member and month (BILL-169), the search of what was posted and its
// printed history (BILL-184, BILL-190), and the first payer's decision that goes with a paper claim to the next payer (BILL-195).
// Precedent: posting by claim, the payment ledger and capitation rosters in athenaCollector and Tebra.
import { matchKey } from '../../db/tags.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, usMonth } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { defineAction, fieldError, mine, wholeFile } from './access.js';
import { codeMeaning, primeCodeSets } from './code-sets.js';
import { readCsv } from './deposits.js';
import type { Adjustment } from './edi837.js';
import { createManualRemittance, editRemittanceLine, postsByItself, type ManualRemittance } from './posting.js';
import { carcText, rarcText } from './reference.js';
import { find, get, isoDate, n, ofCategory, round2, rows, today, type Row } from './store.js';

const adjustment = z.object({ group: z.string().regex(/^(CO|OA|PI|PR|CR)$/i, 'Choose a group code.').describe('Group code.'), reason: z.string().trim().min(1, 'Reason code is required.').max(5).describe('Reason code.'), amount: z.number('Amount is required.').describe('Amount.') });
defineAction({
  name: 'edit_remittance_line', title: 'Correct a remittance line', effect: 'change', permission: ['billing.post'], description: 'Says what a difference on a remittance line is, adds a comment, or corrects the figures of a line entered by hand while it is not posted.',
  input: z.object({ remittance_line_id: z.uuid().describe('The remittance line.'), difference: z.enum(['pending', 'underpayment', 'posting_error']).nullish().describe('What the difference is. Pending stays on the balance, an underpayment goes to follow-up, a posting error holds the line until it is corrected.'), comment: z.string().trim().max(500).nullish().describe('Comment.'),
    paid: z.number().optional().describe('Paid.'), allowed: z.number().nullish().describe('Allowed.'), adjustments: z.array(adjustment).max(20).optional().describe('Every adjustment of the line.'), remark_codes: z.array(z.string().trim().max(6)).max(10).optional().describe('Remark codes.') }),
  run: async (ctx, i) => { const l = await editRemittanceLine(ctx, i.remittance_line_id, { paid: i.paid, allowed: i.allowed, adjustments: i.adjustments, remarkCodes: i.remark_codes, difference: i.difference, comment: i.comment }); return { id: l.id, difference: n(l.difference), difference_kind: (l.difference_kind as string) ?? null }; },
});

// ---------- Payment rosters ----------

interface RosterRow { row: number; id: string; name: string | null; month: string; amount: number }
/** A roster lists members, months and amounts. Its columns are found by their names. */
export function readRoster(text: string): { rows: RosterRow[]; problems: string[] } {
  const [head, ...body] = readCsv(text); if (!head || !body.length) throw fieldError('content', 'The file has no members.');
  const names = head.map((h) => h.toLowerCase().replace(/[^a-z]+/g, ' ').trim()); const at = (...words: string[]) => { for (const w of words) { const k = names.findIndex((h) => h === w); if (k >= 0) return k; } for (const w of words) { const k = names.findIndex((h) => h.includes(w)); if (k >= 0) return k; } return -1; };
  const iId = at('member id', 'cin', 'client index number', 'subscriber id', 'medi cal id', 'id'); const iMonth = at('month', 'service month', 'coverage month', 'period', 'service date'); const iAmount = at('amount', 'paid', 'payment', 'capitation', 'rate'); const iName = at('member name', 'name', 'last name');
  const missing = [iId < 0 && 'member ID', iMonth < 0 && 'month', iAmount < 0 && 'amount'].filter(Boolean); if (missing.length) throw fieldError('content', `The first row needs a column for ${missing.join(', ')}.`);
  const out: RosterRow[] = []; const problems: string[] = [];
  body.forEach((c, k) => {
    const row = k + 2; const id = String(c[iId] ?? '').replace(/[\s-]/g, '').toUpperCase(); const m = monthOf(String(c[iMonth] ?? '')); const text$ = String(c[iAmount] ?? '').replace(/[$,\s]/g, ''); const amount = Number(text$.replace(/[()]/g, '')) * (/^\(.*\)$/.test(text$) ? -1 : 1);
    const wrong = [!id && 'no member ID', !m && 'no month', (!text$ || !Number.isFinite(amount)) && 'no amount'].filter(Boolean); if (wrong.length) { problems.push(`Row ${row}: ${wrong.join(', ')}.`); return; }
    out.push({ row, id, name: iName >= 0 ? c[iName] || null : null, month: m!, amount: round2(amount) });
  });
  return { rows: out, problems };
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function monthOf(v: string): string | null {
  const s = v.trim().toLowerCase(); let m = s.match(/^(\d{4})-?(\d{2})(?:-?\d{2})?$/); let year = m?.[1]; let month = m?.[2];
  if (!m && (m = s.match(/^(\d{1,2})\/(?:\d{1,2}\/)?(\d{4})$/))) { month = m[1]!.padStart(2, '0'); year = m[2]; }
  if (!m && (m = s.match(/^([a-z]{3})[a-z]*\.? (\d{4})$/))) { const k = MONTHS.indexOf(m[1]!); month = k < 0 ? undefined : String(k + 1).padStart(2, '0'); year = m[2]; }
  return year && month && Number(month) >= 1 && Number(month) <= 12 ? `${year}-${month}` : null;
}

/** The programs a payer pays by the month. */
const MONTHLY = `select distinct l.program_id from o_service_line l join o_rate r on r.id = l.rate_id where l.agency_id = $1 and l.payer_id = $2 and l.deleted_at is null and l.program_id is not null and r.payment_basis = 'case_rate_month'
  union select k.program_id from o_payer_contract k join o_rate r on r.contract_id = k.id and r.deleted_at is null where k.agency_id = $1 and k.payer_id = $2 and k.deleted_at is null and k.program_id is not null and r.payment_basis = 'case_rate_month'`;
/** The charges that carry a month's payment: one per member and month, already on a claim. */
const CARRIES = `l.agency_id = $1 and l.payer_id = $2 and l.deleted_at is null and l.voided_at is null and l.status <> 'non_billable' and coalesce(l.expected, 0) > 0 and not coalesce(l.encounter_only, false) and exists (select 1 from o_rate r where r.id = l.rate_id and r.payment_basis = 'case_rate_month')`;

/** Members on the caseload in these months whose month is not paid: with the charge that waits, or without one. */
export async function caseloadNotPaid(ctx: Ctx, payerId: string, months: string[], paid: Set<string> = new Set()): Promise<Array<{ member_id: string; member: string; month: string; charge_id: string | null; charge: string | null; expected: number | null; why: string }>> {
  if (!months.length) return []; const params: unknown[] = [ctx.agency.id, payerId, months]; const seen = mine(ctx, 'member', 'm.id', params);
  const list = await openTags('billing', () => query<Row>(`with monthly as (${MONTHLY}), wanted as (select unnest($3::text[]) as month),
      on_load as (select distinct e.member_id, w.month from o_episode e join wanted w on true where e.agency_id = $1 and e.deleted_at is null and (e.payer_id = $2 or (e.payer_id is null and exists (select 1 from o_coverage v where v.member_id = e.member_id and v.payer_id = $2 and v.deleted_at is null and v.effective_date < (w.month || '-01')::date + interval '1 month' and (v.end_date is null or v.end_date >= (w.month || '-01')::date)))) and e.program_id in (select program_id from monthly) and e.enrolled_on is not null
          and e.enrolled_on < (w.month || '-01')::date + interval '1 month' and (e.closed_on is null or e.closed_on >= (w.month || '-01')::date)
        union select distinct l.member_id, to_char(l.service_date, 'YYYY-MM') from o_service_line l where ${CARRIES} and to_char(l.service_date, 'YYYY-MM') = any($3::text[]))
    select o.member_id, concat_ws(', ', m.last_name, m.first_name) as member, o.month, c.id as charge_id, c.number as charge, c.expected::float as expected, coalesce(c.paid, 0)::float as paid, c.claim_id
      from on_load o join o_member m on m.id = o.member_id and m.deleted_at is null
      left join lateral (select l.* from o_service_line l where ${CARRIES} and l.member_id = o.member_id and to_char(l.service_date, 'YYYY-MM') = o.month order by l.service_date limit 1) c on true
     where ${seen} order by o.month, m.last_name, m.first_name`, params));
  return list.filter((r) => r.paid <= 0.004 && !paid.has(`${r.member_id}|${r.month}`)).map((r) => ({ member_id: r.member_id, member: r.member, month: r.month, charge_id: r.charge_id ?? null, charge: r.charge ?? null, expected: r.expected ?? null, why: !r.charge_id ? 'No charge for this month' : !r.claim_id ? 'The charge is not on a claim yet' : 'Not on the roster' }));
}

/** Where a member's number may stand, the coverage first. */
const IDS = ['member_number_text', 'cin'];
async function matchRoster(ctx: Ctx, payerId: string, list: RosterRow[]) {
  const ids = [...new Set(list.map((r) => r.id))]; const months = [...new Set(list.map((r) => r.month))].sort();
  const people = await query<{ key: string; member_id: string; member: string }>(`select distinct on (key) key, member_id, member from (
      select c.member_number_text__match as key, m.id as member_id, concat_ws(', ', m.last_name, m.first_name) as member, 1 as o from o_coverage c join o_member m on m.id = c.member_id and m.deleted_at is null where c.agency_id = $1 and c.payer_id = $2 and c.deleted_at is null and c.member_number_text is not null
      union all select m.cin__match, m.id, concat_ws(', ', m.last_name, m.first_name), 2 from o_member m where m.agency_id = $1 and m.deleted_at is null and m.cin is not null) x where key = any($3::text[]) order by key, o`, [ctx.agency.id, payerId, ids.flatMap((v) => IDS.map((f) => matchKey(ctx.agency.id, f, v)))]);
  const found = new Map(people.map((p) => [p.key, p])); const by = new Map(ids.flatMap((v) => { const p = IDS.map((f) => found.get(matchKey(ctx.agency.id, f, v))).find(Boolean); return p ? [[v, p] as const] : []; })); const members = [...new Set(people.map((p) => p.member_id))];
  const charges = await query<Row>(`select l.id, l.number, l.member_id, l.claim_id, k.number as claim, k.status as claim_status, to_char(l.service_date, 'YYYY-MM') as month, l.charge::float as charge, l.expected::float as expected, coalesce(l.paid, 0)::float as paid from o_service_line l left join o_claim k on k.id = l.claim_id
     where ${CARRIES} and l.member_id = any($3::uuid[]) and to_char(l.service_date, 'YYYY-MM') = any($4::text[]) order by l.service_date`, [ctx.agency.id, payerId, members, months]);
  const load = await caseloadNotPaid(ctx, payerId, months); const onLoad = new Set([...load.map((x) => `${x.member_id}|${x.month}`), ...charges.map((c) => `${c.member_id}|${c.month}`)]);
  // Enrolled, but in a program this payer does not pay by the month: that is another thing than not being on the caseload.
  const enrolled = new Set((await openTags('billing', () => query<{ key: string }>(`select distinct e.member_id || '|' || w.month as key from o_episode e join unnest($3::text[]) as w(month) on true where e.agency_id = $1 and e.deleted_at is null and e.member_id = any($2::uuid[]) and e.enrolled_on is not null and e.enrolled_on < (w.month || '-01')::date + interval '1 month' and (e.closed_on is null or e.closed_on >= (w.month || '-01')::date)`, [ctx.agency.id, members, months]))).map((x) => x.key));
  const used = new Set<string>(); const matched: Array<{ row: RosterRow; member: string; member_id: string; charge: Row }> = []; const open: Array<{ row: RosterRow; member: string | null; member_id: string | null; why: string; on_caseload: boolean }> = [];
  for (const r of list) {
    const who = by.get(r.id); if (!who) { open.push({ row: r, member: null, member_id: null, why: 'No member has this ID.', on_caseload: false }); continue; }
    const key = `${who.member_id}|${r.month}`; const c = charges.find((x) => x.member_id === who.member_id && x.month === r.month && (r.amount < 0 || !used.has(String(x.id))));
    if (!c) { open.push({ row: r, member: who.member, member_id: who.member_id, on_caseload: onLoad.has(key), why: onLoad.has(key) ? `On the caseload in ${usMonth(r.month)}, but no charge carries that month.` : enrolled.has(key) ? `Enrolled in ${usMonth(r.month)}, but this payer pays no month for the program.` : `Not on the caseload in ${usMonth(r.month)}.` }); continue; }
    if (!c.claim_id || !['submitted', 'accepted', 'approved', 'adjudicated', 'closed', 'rejected'].includes(String(c.claim_status))) { open.push({ row: r, member: who.member, member_id: who.member_id, on_caseload: true, why: `Charge ${c.number} is not on a claim that was sent.` }); continue; }
    if (r.amount > 0 && c.paid > 0.004) { open.push({ row: r, member: who.member, member_id: who.member_id, on_caseload: true, why: `Charge ${c.number} already has a payment for ${usMonth(r.month)}.` }); continue; }
    used.add(String(c.id)); matched.push({ row: r, member: who.member, member_id: who.member_id, charge: c });
  }
  return { months, matched, open, not_paid: load.filter((x) => !matched.some((m) => m.member_id === x.member_id && m.row.month === x.month) && !open.some((m) => m.member_id === x.member_id && m.row.month === x.month)) };
}

const ROSTER = {
  payer_id: z.uuid('Payer is required.').describe('The payer.'), content: z.string('Choose a file.').min(1, 'Choose a file.').max(4_000_000).describe('CSV text with a member ID, a month and an amount in each row.'),
};
defineAction({
  name: 'check_payment_roster', title: 'Check a payment roster', effect: 'read', permission: ['billing.post'], description: 'Reads a payer’s list of members and months and compares it with the caseload and the charges. Nothing is saved.',
  input: z.object(ROSTER),
  run: async (ctx, i) => {
    wholeFile(ctx); const file = readRoster(i.content); const m = await matchRoster(ctx, i.payer_id, file.rows);
    const off = m.matched.filter((x) => x.row.amount > 0 && Math.abs(x.row.amount - n(x.charge.expected)) > 0.004);
    return { rows: file.rows.length, total: round2(file.rows.reduce((s, r) => s + r.amount, 0)), months: m.months, problems: file.problems.slice(0, 50), matched: m.matched.length, matched_total: round2(m.matched.reduce((s, x) => s + x.row.amount, 0)),
      other_amount: off.map((x) => ({ member_id: x.member_id, member: x.member, month: x.row.month, paid: x.row.amount, expected: n(x.charge.expected) })), open: m.open.map((x) => ({ row: x.row.row, id: x.row.id, name: x.member ?? x.row.name, member_id: x.member_id, month: x.row.month, paid: x.row.amount, why: x.why, on_caseload: x.on_caseload })), not_paid: m.not_paid };
  },
});
defineAction({
  name: 'add_payment_roster', title: 'Add a payment roster', effect: 'change', permission: ['billing.post'], description: 'Adds a payer’s roster payment as a remittance: each member and month goes to the charge that carries it, and the rest waits on the remittance.',
  input: z.object({ ...ROSTER, payment_date: z.iso.date('Payment date is required.').describe('Payment date.'), reference: z.string().trim().max(80).nullish().describe('Check or EFT number.'), method: z.string().max(40).nullish().describe('Payment method.'), total: z.number('Total paid is required.').describe('The amount the payer paid.'), notes: z.string().trim().max(2000).nullish().describe('Comments.') }),
  run: async (ctx, i) => {
    wholeFile(ctx); if (i.payment_date > today(ctx)) throw fieldError('payment_date', 'The payment date can’t be in the future.'); await get(ctx, 'payer', i.payer_id);
    if (i.reference && (await rows(ctx, 'remittance', `t.payer_id = $2 and t.payment_reference = $3 and t.source = 'roster'`, [i.payer_id, i.reference], 'limit 1')).length) throw fieldError('reference', 'This payment was already added.');
    const file = readRoster(i.content); if (file.problems.length) throw fieldError('content', `${count(file.problems.length, 'row')} can’t be read. ${file.problems[0]}`);
    const m = await matchRoster(ctx, i.payer_id, file.rows); const sum = round2(file.rows.reduce((s, r) => s + r.amount, 0)); if (Math.abs(sum - i.total) > 0.004) throw fieldError('total', `The rows add up to $${sum.toFixed(2)}.`);
    const lines: ManualRemittance['lines'] = m.matched.map(({ row, charge: c }) => {
      // The month's rate pays the service in full: the rest of the price is adjusted off. A month paid short is an underpayment; one paid over follows the contract check.
      const off = row.amount < 0 ? 0 : round2(n(c.charge) - Math.max(n(c.expected), row.amount)); const short = round2(n(c.expected) - row.amount);
      return { claimId: c.claim_id, serviceLineId: c.id, paid: row.amount, reversal: row.amount < 0, adjustments: off ? [{ group: 'CO', reason: '45', amount: off }] : [], difference: short > 0.004 ? 'underpayment' as const : null, comment: `Roster row ${row.row}, ${usMonth(row.month)}` };
    });
    const unmatched: Row[] = m.open.map((x) => ({ claim_id: null, service_line_id: null, member_id: x.member_id, claim_number_on_file: x.row.id, patient_name: x.member ?? x.row.name, claim_status_code: x.row.amount < 0 ? '22' : '1', is_reversal: x.row.amount < 0, service_date: `${x.row.month}-01`, billed: x.row.amount, paid: x.row.amount, adjustments: [], posted: false, match_note: `Row ${x.row.row}. ${x.why}`.slice(0, 250) }));
    const r = await createManualRemittance(ctx, { payerId: i.payer_id, paymentDate: i.payment_date, paymentReference: i.reference, paymentMethod: i.method, totalPaid: i.total, notes: i.notes, lines, post: postsByItself(ctx, i.payer_id) }, { source: 'roster', fields: { roster_months: m.months, claims_paid: sum }, unmatched });
    return { id: r.remittance.id, number: String(r.remittance.number), matched: lines.length, open: unmatched.length, not_paid: m.not_paid.length };
  },
});
defineAction({
  name: 'list_roster_not_paid', title: 'List caseload months not paid', effect: 'read', permission: ['remittance.view'], description: 'For a roster payment: members on the caseload in its months whose month is not paid.',
  input: z.object({ remittance_id: z.uuid().describe('The remittance.') }),
  run: async (ctx, i) => {
    const r = await get(ctx, 'remittance', i.remittance_id); if (r.source !== 'roster') throw badRequest('This remittance is not a roster.');
    const on = await rows(ctx, 'remittance_line', 't.remittance_id = $2 and t.member_id is not null and t.paid > 0', [r.id]); return { members: await caseloadNotPaid(ctx, String(r.payer_id), (r.roster_months as string[]) ?? [], new Set(on.map((l) => `${l.member_id}|${String(isoDate(l.service_date)).slice(0, 7)}`))) };
  },
});

// ---------- What was posted ----------

const RANGE = (what: string) => ({ from: z.iso.date().nullish().describe(`${what} from.`), to: z.iso.date().nullish().describe(`${what} to.`) });
const FILTERS = z.object({
  q: z.string().trim().max(80).nullish().describe('Claim number, payer claim number or check number.'), member_id: z.uuid().nullish().describe('The member.'), payer_id: z.uuid().nullish().describe('The payer.'), payer_category: z.string().max(60).nullish().describe('Only payers of this category (payer_category).'), user_id: z.string().max(100).nullish().describe('Rendering staff.'), site_id: z.uuid().nullish().describe('The site.'), claim_id: z.uuid().nullish().describe('One claim.'),
  service: z.object(RANGE('Date of service')).nullish().describe('Dates of service.'), submitted: z.object(RANGE('Date sent')).nullish().describe('Dates sent.'), posted: z.object(RANGE('Posting date')).nullish().describe('Posting dates.'),
  owes: z.enum(['payer', 'next_payer', 'member']).nullish().describe('Who owes what is left.'), type: z.string().max(40).nullish().describe('Transaction type.'), write_off_reason: z.string().max(60).nullish().describe('Write-off reason.'), tag: z.string().max(60).nullish().describe('Claim tag.'),
  balance_from: z.number().nullish().describe('Balance at least.'), balance_to: z.number().nullish().describe('Balance at most.'), with_entries: z.boolean().nullish().describe('Only claims on which something was posted.'),
});
function claimsWhere(ctx: Ctx, i: z.infer<typeof FILTERS>, params: unknown[]): string {
  const p = (v: unknown) => `$${params.push(v)}`; const parts = [`c.agency_id = ${p(ctx.agency.id)}`, 'c.deleted_at is null'];
  if (i.claim_id) parts.push(`c.id = ${p(i.claim_id)}`); if (i.member_id) parts.push(`c.member_id = ${p(i.member_id)}`); if (i.payer_id) parts.push(`c.payer_id = ${p(i.payer_id)}`); if (i.payer_category) parts.push(ofCategory('c.payer_id', p(i.payer_category))); if (i.user_id) parts.push(`${p(i.user_id)} = any(c.staff_ids)`); if (i.site_id) parts.push(`${p(i.site_id)}::text = any(c.site_ids::text[])`); if (i.tag) parts.push(`${p(i.tag)} = any(c.tags)`);
  if (i.service?.from) parts.push(`coalesce(c.service_to, c.service_from) >= ${p(i.service.from)}`); if (i.service?.to) parts.push(`c.service_from <= ${p(i.service.to)}`);
  if (i.submitted?.from) parts.push(`agency_day(c.agency_id, c.submitted_at) >= ${p(i.submitted.from)}::date`); if (i.submitted?.to) parts.push(`agency_day(c.agency_id, c.submitted_at) <= ${p(i.submitted.to)}::date`);
  if (i.balance_from != null) parts.push(`coalesce(c.balance, 0) >= ${p(i.balance_from)}`); if (i.balance_to != null) parts.push(`coalesce(c.balance, 0) <= ${p(i.balance_to)}`);
  if (i.owes === 'member') parts.push('coalesce(c.balance, 0) > 0.004 and coalesce(c.patient_responsibility, 0) > 0.004'); if (i.owes === 'payer') parts.push('coalesce(c.balance, 0) - greatest(coalesce(c.patient_responsibility, 0), 0) > 0.004 and coalesce(c.payer_rank, 1) < 2'); if (i.owes === 'next_payer') parts.push('coalesce(c.balance, 0) > 0.004 and coalesce(c.payer_rank, 1) >= 2');
  const entry = [i.type ? `t.type = ${p(i.type)}` : '', i.write_off_reason ? `t.write_off_reason = ${p(i.write_off_reason)}` : '', i.posted?.from ? `t.posted_on >= ${p(i.posted.from)}` : '', i.posted?.to ? `t.posted_on <= ${p(i.posted.to)}` : ''].filter(Boolean);
  if (entry.length || i.with_entries) parts.push(`exists (select 1 from o_billing_transaction t where t.agency_id = c.agency_id and t.claim_id = c.id and t.deleted_at is null and t.status = 'posted'${entry.map((x) => ` and ${x}`).join('')})`);
  if (i.q) { const q = p(`%${i.q.replace(/[\\%_]/g, '\\$&')}%`); parts.push(`(c.number ilike ${q} or c.payer_claim_number ilike ${q} or exists (select 1 from o_billing_transaction t where t.agency_id = c.agency_id and t.claim_id = c.id and t.deleted_at is null and t.reference ilike ${q}))`); }
  parts.push(mine(ctx, 'claim', 'c.id', params)); return parts.join(' and ');
}
defineAction({
  name: 'search_posted_claims', title: 'Search claims for posting', effect: 'read', permission: ['billing_transaction.view'], description: 'Finds claims by service, sent and posting dates, member, payer, staff, site, who owes, transaction type, tag, write-off reason, number and balance, with totals for charges, payments, adjustments and balance.',
  input: FILTERS.extend({ limit: z.number().int().min(1).max(500).nullish().describe('How many claims. 50 when left out.'), offset: z.number().int().min(0).nullish().describe('Claims to skip.') }),
  run: async (ctx, i) => {
    const params: unknown[] = []; const where = claimsWhere(ctx, i, params);
    // Money is counted on the charges, each of them once: a corrected claim or one to the next payer holds the same charges again.
    const [t] = await query<Row>(`with recursive hit as (select c.id from o_claim c where ${where}), chain as (select k.id, k.primary_claim_id from o_claim k join hit on hit.id = k.id union select k.id, k.primary_claim_id from o_claim k join chain on chain.primary_claim_id = k.id)
      select (select count(*)::int from hit) as claims, count(l.id)::int as charges, coalesce(sum(l.charge), 0)::float as charged, coalesce(sum(l.paid), 0)::float as paid, coalesce(sum(l.adjusted), 0)::float as adjusted, coalesce(sum(l.written_off), 0)::float as written_off, coalesce(sum(l.balance), 0)::float as balance from o_service_line l where l.agency_id = $1 and l.deleted_at is null and l.voided_at is null and l.claim_id in (select id from chain where primary_claim_id is null)`, params);
    const list = await query<Row>(`select c.id, c.number, c.status, c.payer_decision, c.member_id, concat_ws(', ', m.last_name, m.first_name) as member, y.name as payer, c.service_from::text as service_from, c.service_to::text as service_to, agency_day(c.agency_id, c.submitted_at)::text as sent_on, c.total_charge::float as charged, c.total_paid::float as paid, c.total_adjusted::float as adjusted, coalesce(c.written_off, 0)::float as written_off, coalesce(c.patient_responsibility, 0)::float as member_owes, c.balance::float as balance,
        (select count(*)::int from o_billing_transaction t where t.agency_id = c.agency_id and t.claim_id = c.id and t.deleted_at is null and t.status = 'posted') as entries
       from o_claim c join o_member m on m.id = c.member_id left join o_payer y on y.id = c.payer_id where ${where} order by c.service_from desc, c.number desc limit ${Number(i.limit ?? 50)} offset ${Number(i.offset ?? 0)}`, params);
    return { claims: list, totals: { ...t!, charged: round2(t!.charged), paid: round2(t!.paid), adjusted: round2(t!.adjusted), written_off: round2(t!.written_off), balance: round2(t!.balance) } };
  },
});
defineAction({
  name: 'list_claim_postings', title: 'List what was posted on claims', effect: 'read', permission: ['billing_transaction.view'], description: 'Every posted entry of claims, oldest first, with who entered it.',
  input: z.object({ claim_ids: z.array(z.uuid()).min(1).max(500).describe('The claims.') }),
  run: async (ctx, i) => ({ entries: await query<Row>(`select t.id, t.number, t.claim_id, t.type, t.amount::float as amount, t.posted_on::text as posted_on, t.group_code, t.reason_code, t.reason_text, t.write_off_reason, t.reference, t.notes, t.remittance_id, r.number as remittance, l.number as charge, l.service_date::text as service_date, l.service_code, coalesce(u.name, 'SupportSync') as entered_by, a.name as approved_by
      from o_billing_transaction t left join o_service_line l on l.id = t.service_line_id left join o_remittance r on r.id = t.remittance_id left join "user" u on u.id = t.created_by left join "user" a on a.id = t.approved_by where t.agency_id = $1 and t.claim_id = any($2::uuid[]) and t.deleted_at is null and t.status = 'posted' order by t.posted_on, t.created_at, t.number`, [ctx.agency.id, i.claim_ids]) }),
});

defineAction({
  name: 'record_payment_history_print', title: 'Record a print of the payment history', effect: 'change', permission: ['billing_transaction.view'], description: 'Writes a print of the payment history to the audit log. The screen calls it when the person prints; it does not print anything.',
  input: z.object({ claims: z.number().int().min(1).max(500).describe('How many claims were printed.'), claim_id: z.uuid().nullish().describe('The claim, when one was printed.') }),
  run: async (ctx, i) => {
    const c = i.claim_id ? await get(ctx, 'claim', i.claim_id) : null;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: 'claim', recordId: i.claim_id ?? null, recordLabel: c ? String(c.number) : null, summary: `Printed the payment history of ${c ? c.number : count(i.claims, 'claim')}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { recorded: true };
  },
});

// ---------- With a paper claim to the next payer ----------

/** What the payers before decided, line by line, printed after a claim to the next payer. Null for a first claim. */
export async function primaryRemittance(ctx: Ctx, claimId: string) {
  const claim = await get(ctx, 'claim', claimId); if (!claim.primary_claim_id) return null; await primeCodeSets(ctx.agency.id);
  const member = await find(ctx, 'member', claim.member_id); const out = [];
  for (let at: Row | null = await find(ctx, 'claim', claim.primary_claim_id), k = 0; at && k < 3; at = await find(ctx, 'claim', at.primary_claim_id), k += 1) {
    const lines = await rows(ctx, 'remittance_line', 't.claim_id = $2 and t.posted and not coalesce(t.reversed, false)', [at.id], 'order by t.service_date, t.created_at'); if (!lines.length) continue;
    const remits = new Map<string, Row>(); for (const l of lines) if (!remits.has(l.remittance_id)) remits.set(l.remittance_id, await get(ctx, 'remittance', l.remittance_id));
    const paidOn = (l: Row) => String(isoDate(remits.get(l.remittance_id)?.payment_date) ?? ''); const why = (code: string, on: string) => codeMeaning(ctx.agency.id, 'carc', code, on)?.description ?? carcText(code); const codes = new Map<string, string>();
    const shown = lines.map((l) => {
      const adjustments = ((l.adjustments ?? []) as Adjustment[]).map((a) => { codes.set(`${a.group}-${a.reason}`, why(a.reason, paidOn(l))); return { code: `${a.group}-${a.reason}`, amount: Number(a.amount) }; }); const remarks = String(l.remark_codes ?? '').split(/\s+/).filter(Boolean); for (const c of remarks) codes.set(c, rarcText(c));
      return { service_date: isoDate(l.service_date), code: [l.service_code, l.modifiers].filter(Boolean).join(' '), charged: n(l.billed), allowed: l.allowed === null || l.allowed === undefined ? null : n(l.allowed), paid: n(l.paid), member: round2(((l.adjustments ?? []) as Adjustment[]).filter((a) => a.group === 'PR').reduce((s, a) => s + Number(a.amount), 0)), adjustments, remarks };
    });
    const coverage = await find(ctx, 'coverage', at.coverage_id);
    out.push({ payer: String((await find(ctx, 'payer', at.payer_id))?.name ?? ''), claim: String(at.number), payer_claim: (at.payer_claim_number as string) ?? null, member: member ? `${member.last_name}, ${member.first_name}` : '', member_id: String(coverage?.member_number_text ?? ''),
      payments: [...remits.values()].map((r) => ({ date: isoDate(r.payment_date), reference: (r.payment_reference as string) ?? null, number: String(r.number) })), lines: shown, codes: [...codes].map(([code, text]) => ({ code, text })), totals: { charged: round2(shown.reduce((s, l) => s + l.charged, 0)), paid: round2(shown.reduce((s, l) => s + l.paid, 0)), member: round2(shown.reduce((s, l) => s + l.member, 0)) } });
  }
  return out.length ? out.reverse() : null;
}
