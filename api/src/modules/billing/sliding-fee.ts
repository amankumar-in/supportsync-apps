// Sliding fees (BILL-040): the agency's scales by income and household size, and what each member was found to pay, with proof and an expiry date.
// Precedent: the sliding fee schedules and patient eligibility records of athenahealth and Tebra. The poverty guideline figures are typed from their
// source by the agency and kept on the scale, so a scale of last year still shows what it was worked out with. A member's share is worked out here and
// nowhere else, and is kept with the determination: changing a scale never changes what somebody was already told.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from './access.js';
import { memberBillingSettings, whyNotMemberBillable } from './member-billing.js';
import { create, find, get, isoDate, n, round2, rows, today, update, type Row } from './store.js';

export interface Band { /** Percent of the poverty guideline, up to and including. Null on the last band: everything above. */ up_to: number | null; pays: 'percent' | 'flat'; value: number }
const PER_YEAR: Record<string, number> = { year: 1, month: 12, two_weeks: 26, week: 52 };
const day = z.iso.date('Date is required.');
const canSetUp = (ctx: Ctx) => ctx.can('setup.agency') || ctx.can('payer_contract.edit');
const canSee = (ctx: Ctx) => ctx.can('billing.post') || ctx.can('service_line.view');

/** The guideline for a household, and the household's income as a percent of it, rounded up so that nobody lands in a lower band than their income. */
export function percentOfGuideline(scale: { income_one: number; income_more: number }, household: number, annual: number): number {
  return Math.ceil(((annual / (scale.income_one + scale.income_more * (household - 1))) * 100) - 1e-9);
}
export const bandFor = (bands: Band[], percent: number): Band => bands.find((b) => b.up_to === null || percent <= b.up_to) ?? bands.at(-1)!;
/** What the member pays of a charge. Never more than the charge. */
export const slidingShare = (band: Pick<Band, 'pays' | 'value'>, charge: number): number => (band.pays === 'percent' ? round2((charge * band.value) / 100) : round2(Math.min(band.value, charge)));
export const bandWords = (b: Pick<Band, 'pays' | 'value'>): string => (b.value === 0 ? 'Pays nothing' : b.pays === 'percent' ? `Pays ${b.value}% of the charge` : `Pays $${b.value.toFixed(2)} for each service`);

/** The determination that covers a date of service. The newest wins, so a change in income counts from its own first day. */
export async function slidingFeeOn(ctx: Ctx, memberId: string, date: string): Promise<{ id: string; number: string; band: Band; percent: number; expires_on: string } | null> {
  const [g] = await rows(ctx, 'sliding_fee_grant', 't.member_id = $2 and t.starts_on <= $3 and t.expires_on >= $3', [memberId, date], 'order by t.starts_on desc, t.created_at desc limit 1');
  return g ? { id: g.id, number: String(g.number), band: { up_to: null, pays: g.pays, value: n(g.pays_value) }, percent: n(g.guideline_percent), expires_on: String(isoDate(g.expires_on)) } : null;
}
export const hasScales = async (ctx: Ctx): Promise<boolean> => (await rows(ctx, 'sliding_fee_scale', 'true', [], 'limit 1')).length > 0;

const scaleView = (s: Row, used: number) => ({ id: s.id, name: String(s.name), effective_from: isoDate(s.effective_from), effective_to: isoDate(s.effective_to), income_one: n(s.income_one), income_more: n(s.income_more), source: s.source ?? null, valid_months: n(s.valid_months), bands: ((s.bands ?? []) as Band[]).map((b) => ({ ...b, words: bandWords(b) })), used });

defineAction({
  name: 'list_sliding_fee_scales', title: 'List sliding fee scales', effect: 'read', permission: [], description: 'Lists the agency’s sliding fee scales with their dates, the poverty guideline figures and what each income band pays.',
  input: z.object({}),
  run: async (ctx) => {
    if (!canSee(ctx) && !canSetUp(ctx)) throw forbidden('Your role does not include member accounts.');
    const used = await query<{ scale_id: string; n: number }>(`select scale_id, count(*)::int as n from o_sliding_fee_grant where agency_id = $1 and deleted_at is null group by scale_id`, [ctx.agency.id]);
    const list = await rows(ctx, 'sliding_fee_scale', 'true', [], 'order by t.effective_from desc, t.name');
    return { scales: list.map((s) => scaleView(s, used.find((u) => u.scale_id === s.id)?.n ?? 0)), can_edit: canSetUp(ctx), allowed: memberBillingSettings(ctx).classes.includes('sliding_fee') && memberBillingSettings(ctx).on, today: today(ctx) };
  },
});

defineAction({
  name: 'save_sliding_fee_scale', title: 'Save a sliding fee scale', effect: 'change', permission: [], description: 'Adds a sliding fee scale, or changes one that no member was measured with yet. A scale in use only gets its last day; new figures are a new scale.',
  input: z.object({
    id: z.uuid().nullish().describe('The scale to change. Empty for a new one.'), name: z.string().trim().min(2, 'Name is required.').max(80).describe('Name.'), effective_from: day.describe('First day.'), effective_to: day.nullish().describe('Last day, if it has one.'),
    income_one: z.number('Guideline for one person is required.').positive('Enter an amount above zero.').max(1_000_000).describe('Yearly poverty guideline for a household of one.'), income_more: z.number('Amount for each further person is required.').positive('Enter an amount above zero.').max(1_000_000).describe('Yearly amount added for each further person.'),
    source: z.string().trim().min(3, 'Source is required.').max(200).describe('Where the guideline figures come from, with the year.'), valid_months: z.number().int().min(1, 'Enter 1 to 24 months.').max(24, 'Enter 1 to 24 months.').describe('How many months a determination lasts.'),
    bands: z.array(z.object({ up_to: z.number().positive().max(2000).nullable().describe('Percent of the guideline, up to and including. Null for everything above.'), pays: z.enum(['percent', 'flat']).describe('A percent of the charge, or a flat fee.'), value: z.number().min(0).max(100_000).describe('The percent or the fee.') })).min(2, 'Add at least two bands.').max(12).describe('Bands from the lowest income up.'),
  }),
  run: async (ctx, i) => {
    if (!canSetUp(ctx)) throw forbidden('Your role does not allow you to change billing setup.');
    if (i.effective_to && i.effective_to < i.effective_from) throw fieldError('effective_to', 'The last day is before the first day.');
    i.bands.forEach((b, at) => {
      const last = at === i.bands.length - 1; const before = at ? i.bands[at - 1]! : null;
      if (last !== (b.up_to === null)) throw fieldError('bands', last ? 'The last band has no upper limit, so that every income has a band.' : 'Enter the upper limit of each band except the last.');
      if (before?.up_to != null && b.up_to !== null && b.up_to <= before.up_to) throw fieldError('bands', 'Each band must end above the one before it.');
      if (b.pays === 'percent' && b.value > 100) throw fieldError('bands', 'A band can’t pay more than 100% of the charge.');
      if (before && before.pays === b.pays && b.value < before.value) throw fieldError('bands', 'A higher income can’t pay less than a lower one.');
    });
    const data = { name: i.name, effective_from: i.effective_from, effective_to: i.effective_to ?? null, income_one: round2(i.income_one), income_more: round2(i.income_more), source: i.source, valid_months: i.valid_months, bands: i.bands };
    const [other] = await rows(ctx, 'sliding_fee_scale', `lower(t.name) = lower($2) and t.effective_from = $3 and ($4::uuid is null or t.id <> $4::uuid)`, [i.name, i.effective_from, i.id ?? null], 'limit 1');
    if (other) throw fieldError('name', 'A scale with this name and first day already exists.');
    if (!i.id) return { id: (await create(ctx, 'sliding_fee_scale', data)).id };
    const had = await get(ctx, 'sliding_fee_scale', i.id); const [used] = await rows(ctx, 'sliding_fee_grant', 't.scale_id = $2', [i.id], 'limit 1');
    const same = isoDate(had.effective_from) === data.effective_from && n(had.income_one) === data.income_one && n(had.income_more) === data.income_more && JSON.stringify(((had.bands ?? []) as Band[]).map((b) => [b.up_to, b.pays, b.value])) === JSON.stringify(i.bands.map((b) => [b.up_to, b.pays, b.value]));
    if (used && !same) throw badRequest('Members were measured with this scale, so its figures stay. End it, and add a new scale with the new figures.');
    await update(ctx, 'sliding_fee_scale', i.id, data, 'Sliding fee scale changed'); return { id: i.id };
  },
});

const measure = z.object({
  member_id: z.uuid().describe('The member.'), scale_id: z.uuid('Scale is required.').describe('The scale.'), household_size: z.number('Household size is required.').int().min(1, 'Enter 1 or more.').max(30).describe('People in the household.'),
  income: z.number('Income is required.').min(0).max(10_000_000).describe('Household income before taxes.'), income_period: z.enum(['year', 'month', 'two_weeks', 'week']).describe('What the income covers.'), starts_on: day.describe('First day the fee applies.'),
});
async function work(ctx: Ctx, i: z.infer<typeof measure>) {
  if (!ctx.can('billing.post')) throw forbidden('Your role does not allow you to set a member’s sliding fee.');
  const s = memberBillingSettings(ctx); if (!s.on || !s.classes.includes('sliding_fee')) throw badRequest('This agency does not bill members a sliding fee. An administrator can allow it in Billing setup, under Member billing.');
  const scale = await find(ctx, 'sliding_fee_scale', i.scale_id); if (!scale) throw fieldError('scale_id', 'Choose a scale.');
  if (String(isoDate(scale.effective_from)) > i.starts_on || (scale.effective_to && String(isoDate(scale.effective_to)) < i.starts_on)) throw fieldError('scale_id', 'This scale is not in effect on the first day.');
  const why = await whyNotMemberBillable(ctx, { memberId: i.member_id, date: i.starts_on, financialClass: 'sliding_fee' }); if (why) throw badRequest(why.message);
  if (!(scale.bands as Band[] | null)?.length) throw fieldError('scale_id', 'This scale has no income bands yet. Add them in Billing setup, under Member billing.');
  const annual = round2(i.income * PER_YEAR[i.income_period]!); const percent = percentOfGuideline({ income_one: n(scale.income_one), income_more: n(scale.income_more) }, i.household_size, annual); const band = bandFor(scale.bands as Band[], percent);
  const until = new Date(`${i.starts_on}T12:00:00Z`); const dom = until.getUTCDate(); until.setUTCDate(1); until.setUTCMonth(until.getUTCMonth() + n(scale.valid_months)); until.setUTCDate(Math.min(dom, new Date(Date.UTC(until.getUTCFullYear(), until.getUTCMonth() + 1, 0)).getUTCDate()));
  return { scale, annual, percent, band, expires_on: addDays(String(isoDate(until)), -1) };
}
defineAction({
  name: 'work_out_sliding_fee', title: 'Work out a sliding fee', effect: 'read', permission: ['billing.post'], description: 'Shows what a household pays on a scale. Saves nothing.', input: measure,
  run: async (ctx, i) => { const w = await work(ctx, i); return { annual_income: w.annual, percent: w.percent, pays: bandWords(w.band), expires_on: w.expires_on }; },
});
defineAction({
  name: 'set_member_sliding_fee', title: 'Set a member’s sliding fee', effect: 'change', permission: ['billing.post'], description: 'Records a member’s household size and income with the proof, and what they pay on the scale until the day it ends.',
  input: measure.extend({ expires_on: day.nullish().describe('Last day, when it is earlier than the scale’s own.'), proof_id: z.uuid().nullish().describe('The document that proves the income.'), no_proof_reason: z.string().trim().max(300).nullish().describe('Why there is no document, for example the member declared it.') }),
  run: async (ctx, i) => {
    const w = await work(ctx, i); const last = i.expires_on ?? w.expires_on;
    if (last < i.starts_on) throw fieldError('expires_on', 'The last day is before the first day.'); if (last > w.expires_on) throw fieldError('expires_on', `This scale allows up to ${n(w.scale.valid_months)} months.`);
    if (!i.proof_id && !i.no_proof_reason) throw fieldError('proof_id', 'Add the proof of income, or say why there is none.');
    if (i.proof_id) { const [d] = await query(`select 1 from o_document where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, i.proof_id, i.member_id]); if (!d) throw fieldError('proof_id', 'Choose a document of this member.'); }
    // A new one takes over from its first day; the one before it ends the day before.
    for (const g of await rows(ctx, 'sliding_fee_grant', 't.member_id = $2 and t.expires_on >= $3 and t.starts_on < $3', [i.member_id, i.starts_on])) await update(ctx, 'sliding_fee_grant', g.id, { expires_on: addDays(i.starts_on, -1), end_reason: 'Measured again.' }, 'A new sliding fee takes over');
    const made = await create(ctx, 'sliding_fee_grant', { member_id: i.member_id, scale_id: i.scale_id, household_size: i.household_size, income: i.income, income_period: i.income_period, annual_income: w.annual, guideline_percent: w.percent, pays: w.band.pays, pays_value: w.band.value, proof_id: i.proof_id ?? null, no_proof_reason: i.proof_id ? null : i.no_proof_reason, starts_on: i.starts_on, expires_on: last, recorded_by: ctx.user.id });
    return { id: made.id, percent: w.percent, pays: bandWords(w.band), expires_on: last };
  },
});
defineAction({
  name: 'end_member_sliding_fee', title: 'End a member’s sliding fee', effect: 'change', permission: ['billing.post'], description: 'Ends a member’s sliding fee after today, with the reason. Services up to today keep it.',
  input: z.object({ member_id: z.uuid().describe('The member.'), grant_id: z.uuid().describe('The sliding fee.'), reason: z.string().trim().min(3, 'Reason is required.').max(300).describe('Reason.') }),
  run: async (ctx, i) => {
    const g = await get(ctx, 'sliding_fee_grant', i.grant_id); if (g.member_id !== i.member_id || String(isoDate(g.expires_on)) < today(ctx)) throw badRequest('This sliding fee has already ended.');
    await update(ctx, 'sliding_fee_grant', g.id, { expires_on: today(ctx), end_reason: i.reason }, `Sliding fee ended: ${i.reason}`); return { id: g.id };
  },
});
/** A member's determinations, newest first, for the account. Income is shown only to people who take payments. */
export async function memberSlidingFees(ctx: Ctx, memberId: string) {
  const list = await rows(ctx, 'sliding_fee_grant', 't.member_id = $2', [memberId], 'order by t.starts_on desc, t.created_at desc'); const day0 = today(ctx); const seesIncome = ctx.can('billing.post');
  const scales = await rows(ctx, 'sliding_fee_scale', 't.id = any($2::uuid[])', [[...new Set(list.map((g) => g.scale_id))]]);
  return list.map((g) => ({ id: g.id, number: String(g.number), scale: String(scales.find((s) => s.id === g.scale_id)?.name ?? ''), household_size: n(g.household_size), annual_income: seesIncome ? n(g.annual_income) : null, percent: n(g.guideline_percent), pays: bandWords({ pays: g.pays, value: n(g.pays_value) }), proof_id: g.proof_id ?? null, no_proof_reason: g.no_proof_reason ?? null, starts_on: String(isoDate(g.starts_on)), expires_on: String(isoDate(g.expires_on)), end_reason: g.end_reason ?? null, state: String(isoDate(g.starts_on)) > day0 ? 'future' as const : String(isoDate(g.expires_on)) < day0 ? 'ended' as const : String(isoDate(g.expires_on)) <= addDays(day0, 30) ? 'ending' as const : 'active' as const }));
}
defineAction({
  name: 'list_member_sliding_fees', title: 'List a member’s sliding fees', effect: 'read', permission: [], description: 'Shows what a member pays on the sliding fee scale, now and before, with the household size and the proof.',
  input: z.object({ member_id: z.uuid().describe('The member.'), charge_id: z.uuid().nullish().describe('Also say what they would pay for this charge.') }),
  run: async (ctx, i) => {
    if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.'); const s = memberBillingSettings(ctx); let charge: { pays: string; amount: number } | null = null;
    if (i.charge_id) { const l = await get(ctx, 'service_line', i.charge_id); if (l.member_id !== i.member_id) throw badRequest('That charge belongs to another member.'); const fee = await slidingFeeOn(ctx, i.member_id, String(isoDate(l.service_date))); if (fee) charge = { pays: bandWords(fee.band), amount: slidingShare(fee.band, n(l.charge)) }; }
    return { fees: await memberSlidingFees(ctx, i.member_id), can_edit: ctx.can('billing.post'), scales: await hasScales(ctx), allowed: s.on && s.classes.includes('sliding_fee'), charge };
  },
});
