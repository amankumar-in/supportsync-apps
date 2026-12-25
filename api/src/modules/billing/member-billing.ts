// Member billing (BILL-237 to BILL-249): self-pay charges, copays, receipts, unapplied credit and the day-end till.
//
// Two rules come before everything else here. First, a Medi-Cal member is never billed: no balance, copay, fee or
// receipt against a charge is made while the member has Medi-Cal on the date of service, or for a Medi-Cal program
// (W&I Code 14019.4; DHCS). There is no override. Second, member billing is off for an agency until an administrator
// switches it on, and then only for the financial classes they chose.
import { mailIn } from '../messaging/mail.js';
import { programNameSql } from '../../platform/program-name.js';
import { ECM_TYPES } from '../casework/program-rules.js';
import { priorBalances } from '../migration/project.js';
import { mine, mineOf } from './access.js';
import { agencyToday } from '../../lib/agency-date.js';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, needs } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import type { RecordRow } from '../../platform/types.js';
import { notSent, sendToPerson } from '../messaging/send.js';
import { recomputeClaim } from './claims.js';
import { codeLibrary, codeRows } from './member-names.js';
import { dhcsServiceCodes } from './reference.js';
import { openingsOf } from './opening-balances.js';
import { assertPeriodOpen, recomputeLine } from './posting.js';
import { billingSettings, create, find, get, isoDate, n, round2, rows, saveBillingSettings, today, twoPeopleRequired, update, type Row } from './store.js';

export const FINANCIAL_CLASSES = ['medicare_cost_sharing', 'commercial_cost_sharing', 'self_pay', 'sliding_fee'] as const;
export type FinancialClass = (typeof FINANCIAL_CLASSES)[number];
export const AGING_BUCKETS = ['current', 'd31', 'd61', 'd91', 'd121'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export interface MemberBillingSettings {
  on: boolean;
  /** The kinds of member balance this agency allows. Empty while on means nothing can be billed yet. */
  classes: FinancialClass[];
  /** Days between statements for one member (1 to 120). */
  statementCycleDays: number;
  /** No statement is produced for a balance below this. */
  minimumBalance: number;
  /** The message printed on a statement, by the age of its oldest unpaid charge. The oldest bucket with a message wins. */
  messages: Record<AgingBucket, string>;
  defaultMessage: string;
  /** How the member can pay, printed on statements and receipts. */
  paymentOptions: string;
  /** 'test' switches on the test card processor, which moves no money. A real processor is connected by the platform, not here. */
  processor: 'none' | 'test';
  /** Members can be sent a link to pay. The page says `payLinkName` and nothing else until the person has given the member's date of birth. */
  payLinks: boolean; payLinkName: string;
  /** Payment plans: whether members may start one themselves, and the limits for everybody. 0: no smallest total. */
  memberPlans: boolean; planMinPayment: number; planMaxMonths: number; planMinTotal: number;
}
export const defaultMemberBilling: MemberBillingSettings = {
  on: false, classes: [], statementCycleDays: 30, minimumBalance: 5,
  messages: { current: '', d31: '', d61: '', d91: '', d121: '' }, defaultMessage: 'Thank you. Please call us if you have a question about this statement.', paymentOptions: '', processor: 'none', payLinks: false, payLinkName: '', memberPlans: false, planMinPayment: 5, planMaxMonths: 12, planMinTotal: 0,
};
export const memberBillingSettings = (ctx: Ctx): MemberBillingSettings => {
  const saved = ((billingSettings(ctx) as unknown as { memberBilling?: Partial<MemberBillingSettings> }).memberBilling ?? {});
  return { ...defaultMemberBilling, ...saved, messages: { ...defaultMemberBilling.messages, ...(saved.messages ?? {}) } };
};

const canSetUp = (ctx: Ctx) => ctx.can('setup.agency') || ctx.can('payer_contract.edit');
const canTake = (ctx: Ctx) => ctx.can('billing.post');
const canSee = (ctx: Ctx) => ctx.can('billing.post') || ctx.can('service_line.view');

export async function saveMemberBillingSettings(ctx: Ctx, patch: Partial<MemberBillingSettings>): Promise<MemberBillingSettings> {
  if (!canSetUp(ctx)) throw forbidden('Your role does not allow you to change billing setup.');
  const current = memberBillingSettings(ctx);
  const next: MemberBillingSettings = { ...current, ...patch, messages: { ...current.messages, ...(patch.messages ?? {}) } };
  next.classes = [...new Set(next.classes)].filter((c): c is FinancialClass => (FINANCIAL_CLASSES as readonly string[]).includes(c));
  if (!Number.isInteger(next.statementCycleDays) || next.statementCycleDays < 1 || next.statementCycleDays > 120) throw badRequest('Days between statements must be from 1 to 120.');
  if (!(next.minimumBalance >= 0)) throw badRequest('The smallest balance for a statement cannot be below zero.');
  if (!['none', 'test'].includes(next.processor)) throw badRequest('Choose no processor or the test processor.');
  if (next.on && !next.classes.length) throw badRequest('Choose at least one kind of balance the agency bills to members, or leave member billing off.');
  next.payLinkName = next.payLinkName.trim(); if (next.payLinks && next.payLinkName.length < 2) throw fieldError('payLinkName', 'Enter the name that members see on the payment page.');
  if (!(next.planMinPayment > 0)) throw fieldError('planMinPayment', 'Enter an amount above zero.'); if (!(next.planMinTotal >= 0)) throw fieldError('planMinTotal', 'Enter zero or more.');
  if (!Number.isInteger(next.planMaxMonths) || next.planMaxMonths < 1 || next.planMaxMonths > 60) throw fieldError('planMaxMonths', 'Enter 1 to 60 months.');
  await saveBillingSettings(ctx, { memberBilling: next } as never);
  return next;
}

/** One change of a member's money at a time: two people, or a card answer and a person, never post or use the same money twice. All of it is saved, or nothing. */
export const moneyAtOnce = <T>(ctx: Ctx, memberIds: string[], run: () => Promise<T>): Promise<T> => atOnce(async () => {
  for (const id of [...new Set(memberIds)].sort()) await query('select pg_advisory_xact_lock(hashtext($1))', [`member-money:${ctx.agency.id}:${id}`]);
  return run();
});
const memberOf = async (ctx: Ctx, object: string, id: string): Promise<string[]> => [String((await get(ctx, object, id)).member_id)];
const dollars = (v: number) => `$${v.toFixed(2)}`;

// ---------- The Medi-Cal rule ----------

const MEDI_CAL_PAYERS = ['medi_cal_mcp', 'medi_cal_ffs'];
/** Programs that are a Medi-Cal benefit whatever the coverage on file says: ECM (also after a release from custody), Community Supports, the preventive services, care before a release, and the plan's own transitional and complex care management. */
const MEDI_CAL_PROGRAMS = [...ECM_TYPES, 'prerelease', 'cs', 'chw', 'doula', 'asthma', 'tcs', 'ccm'];

/** A Medi-Cal benefit by what the charge itself says, whatever program or payer somebody chose for it: the program of its case or note, or its code. A code
 *  counts with the modifiers the state gave it (G9012 U2), and an ECM code without them as well, unless the agency's library also has it for something else. */
async function mediCalService(ctx: Ctx, line: Row): Promise<string | null> {
  const [through] = await query<{ name: string }>(
    `select ${programNameSql('p', '$5::uuid')} as name from o_program p where p.agency_id = $1 and p.type = any($4::text[]) and p.id in (select e.program_id from o_episode e where e.agency_id = $1 and e.id = $2::uuid union select x.program_id from o_note x where x.agency_id = $1 and x.id = $3::uuid) limit 1`, [ctx.agency.id, line.episode_id ?? null, line.note_id ?? null, MEDI_CAL_PROGRAMS, line.member_id ?? null]);
  if (through) return through.name; if (!line.service_code) return null;
  const own = await codeLibrary(ctx, [line.service_code]); const { exact, all } = codeRows(own.length ? own : (dhcsServiceCodes as unknown as Row[]), line); const code = [line.service_code, line.modifier_1, line.modifier_2].filter(Boolean).join(' ');
  if (exact?.modifier_1 && MEDI_CAL_PROGRAMS.includes(String(exact.program_type))) return code;
  return all.length && all.every((r) => ECM_TYPES.includes(String(r.program_type) as never)) ? code : null;
}

/** Why this service cannot be billed to the member, or null when it can. Medi-Cal comes first and cannot be overridden. */
export async function whyNotMemberBillable(ctx: Ctx, input: { memberId: string; date: string; payerId?: string | null; programId?: string | null; financialClass?: FinancialClass | null; /** The charge itself, or what is planned: its code, case and note may say more than its program. */ line?: Row | null }): Promise<{ code: 'medi_cal' | 'off' | 'class_off'; message: string } | null> {
  const payer = await find(ctx, 'payer', input.payerId);
  const program = await find(ctx, 'program', input.programId);
  const benefit = input.line ? await mediCalService(ctx, input.line) : null;
  const coverage = await query<{ name: string }>(
    `select p.name from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and p.type = any($4::text[])
       and coalesce(c.status, 'active') <> 'inactive' and (c.effective_date is null or c.effective_date <= $3) and (c.end_date is null or c.end_date >= $3) limit 1`, [ctx.agency.id, input.memberId, input.date, MEDI_CAL_PAYERS]);
  if (payer && MEDI_CAL_PAYERS.includes(String(payer.type))) return { code: 'medi_cal', message: `${payer.name} is a Medi-Cal payer. A Medi-Cal member cannot be billed for a covered service: no balance, copay, fee or collection.` };
  if (program && MEDI_CAL_PROGRAMS.includes(String(program.type))) return { code: 'medi_cal', message: `${program.name} is a Medi-Cal benefit. A member cannot be billed for it: no balance, copay, fee or collection.` };
  if (benefit) return { code: 'medi_cal', message: `${benefit} is a Medi-Cal benefit. A member cannot be billed for it: no balance, copay, fee or collection.` };
  if (coverage[0]) return { code: 'medi_cal', message: `The member had Medi-Cal (${coverage[0].name}) on ${onDay(input.date, 'en-US')}. A Medi-Cal member cannot be billed for a covered service, and a member who also has Medicare cannot be billed Medicare cost sharing.` };
  // A Qualified Medicare Beneficiary is not billed Medicare cost sharing, with or without Medi-Cal on file (ELIG-144).
  const [qmb] = await query<{ from: string }>(`select to_char(qmb_from, 'YYYY-MM-DD') as from from o_coverage where agency_id = $1 and deleted_at is null and member_id = $2 and qmb_from <= $3 and (qmb_to is null or qmb_to >= $3) order by qmb_from limit 1`, [ctx.agency.id, input.memberId, input.date]);
  if (qmb && (input.financialClass ?? classOfPayer(payer)) === 'medicare_cost_sharing') return { code: 'medi_cal', message: `The member was a Qualified Medicare Beneficiary on ${onDay(input.date, 'en-US')}. Medicare deductibles, coinsurance and copays cannot be billed to them.` };
  const settings = memberBillingSettings(ctx);
  if (!settings.on) return { code: 'off', message: 'Member billing is off for this agency. An administrator switches it on in Billing setup, under Member billing.' };
  const cls = input.financialClass ?? classOfPayer(payer);
  if (cls && !settings.classes.includes(cls)) return { code: 'class_off', message: `This agency does not bill members for ${CLASS_LABEL[cls].toLowerCase()}. An administrator can allow it in Billing setup, under Member billing.` };
  return null;
}
const CLASS_LABEL: Record<FinancialClass, string> = { medicare_cost_sharing: 'Medicare cost sharing', commercial_cost_sharing: 'Commercial plan cost sharing', self_pay: 'Self-pay', sliding_fee: 'Sliding fee' };
const classOfPayer = (payer: Row | null): FinancialClass | null => (!payer ? 'self_pay' : ['medicare_b', 'medicare_advantage'].includes(String(payer.type)) ? 'medicare_cost_sharing' : payer.type === 'self_pay' ? 'self_pay' : 'commercial_cost_sharing');

async function assertLineBillable(ctx: Ctx, line: Row, financialClass?: FinancialClass | null): Promise<void> {
  const why = await whyNotMemberBillable(ctx, { memberId: String(line.member_id), date: String(isoDate(line.service_date)), payerId: line.self_pay && !financialClass ? null : (line.payer_id as string) ?? null, programId: (line.program_id as string) ?? null, financialClass: financialClass ?? (line.self_pay ? (line.financial_class as FinancialClass) ?? 'self_pay' : null), line });
  // A self-pay charge keeps its payer link for history, so the Medi-Cal payer test is made on the real payer as well.
  if (!why && line.self_pay && line.payer_id) { const real = await find(ctx, 'payer', line.payer_id); if (real && MEDI_CAL_PAYERS.includes(String(real.type))) throw badRequest(`${real.name} is a Medi-Cal payer. A Medi-Cal member cannot be billed for a covered service.`); }
  if (why) throw badRequest(why.message);
}

/** Where a member's money goes: a charge, or an opening balance from the prior system. */
async function placeOf(ctx: Ctx, id: string): Promise<{ row: RecordRow; keys: Row }> {
  const line = await find(ctx, 'service_line', id); if (line) return { row: line as RecordRow, keys: { service_line_id: line.id, claim_id: line.claim_id ?? null } };
  const o = await get(ctx, 'billing_transaction', id); if (o.type !== 'opening_balance' || o.opening_id) throw badRequest('Choose a charge or an opening balance of this member.'); return { row: o, keys: { opening_id: o.id } };
}
/** The Medi-Cal rule for a balance of the prior system. Nothing here says which service it was for, so without its date any Medi-Cal coverage on file keeps it from the member. */
async function whyOpeningBlocked(ctx: Ctx, memberId: string, o: { origin_on: string | null; posted_on: string }): Promise<string | null> {
  const why = await whyNotMemberBillable(ctx, { memberId, date: o.origin_on ?? o.posted_on }); if (why && why.code !== 'class_off') return why.message; if (o.origin_on) return null;
  const had = await query(`select 1 from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and p.type = any($3::text[]) limit 1`, [ctx.agency.id, memberId, MEDI_CAL_PAYERS]);
  return had.length ? 'The date of service is not known and the member has had Medi-Cal. A Medi-Cal member cannot be billed for a covered service.' : null;
}
async function assertPlaceBillable(ctx: Ctx, memberId: string, id: string): Promise<void> {
  const { row, keys } = await placeOf(ctx, id); if (row.member_id !== memberId) throw badRequest('One of the charges chosen has nothing owed by this member.'); if (!keys.opening_id) return assertLineBillable(ctx, row);
  const why = await whyOpeningBlocked(ctx, memberId, { origin_on: (isoDate(row.origin_on) as string | null) ?? null, posted_on: String(isoDate(row.posted_on)) }); if (why) throw badRequest(why);
}

// ---------- What a member owes ----------

/** The member's share of one charge before their own payments: all of a self-pay charge, otherwise what the payer left to them, or the copay recorded while the payer has not decided. */
const shareOf = (line: Row): number => (line.self_pay ? round2(n(line.charge) - n(line.adjusted) - n(line.written_off)) : n(line.patient_responsibility) !== 0 ? n(line.patient_responsibility) : n(line.copay_due));
const bucketOf = (days: number): AgingBucket => (days <= 30 ? 'current' : days <= 60 ? 'd31' : days <= 90 ? 'd61' : days <= 120 ? 'd91' : 'd121');
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export interface OwedLine { /** The charge, or the ledger entry of an opening balance. */ id: string; opening?: { reference: string | null; system: string | null; written_off: number; write_off_id: string | null }; number: string; service_date: string; code: string | null; charge: number; share: number; paid_by_member: number; owes: number; self_pay: boolean; financial_class: string | null; age_days: number; bucket: AgingBucket; blocked: string | null }

/** One member's account: what they owe by charge, their unapplied credit, and what cannot be billed to them and why. */
export async function memberAccount(ctx: Ctx, memberId: string) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const member = await get(ctx, 'member', memberId);
  const day = today(ctx);
  const lines = await rows(ctx, 'service_line', `t.member_id = $2 and t.status <> 'non_billable' and (t.self_pay = true or coalesce(t.patient_responsibility, 0) <> 0 or coalesce(t.copay_due, 0) <> 0)`, [memberId], 'order by t.service_date asc, t.number asc');
  const paid = await query<{ service_line_id: string; total: number }>(`select service_line_id, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and member_id = $2 and status = 'posted' and type in ('patient_payment', 'refund') and service_line_id is not null group by service_line_id`, [ctx.agency.id, memberId]);
  const openings = await openingsOf(ctx.agency.id, memberId);
  const [credit] = await query<{ total: number }>(`select coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and member_id = $2 and status = 'posted' and type = 'member_credit'`, [ctx.agency.id, memberId]);
  const owed: OwedLine[] = [];
  for (const l of lines) {
    const share = shareOf(l);
    const paidByMember = round2(paid.find((p) => p.service_line_id === l.id)?.total ?? 0);
    const why = await whyNotMemberBillable(ctx, { memberId, date: String(isoDate(l.service_date)), payerId: (l.payer_id as string) ?? null, programId: (l.program_id as string) ?? null, financialClass: l.self_pay ? ((l.financial_class as FinancialClass) ?? 'self_pay') : null, line: l });
    const age = Math.max(0, daysBetween(String(isoDate(l.service_date)), day));
    owed.push({ id: l.id, number: String(l.number), service_date: String(isoDate(l.service_date)), code: (l.service_code as string) ?? (l.charge_label as string) ?? null, charge: n(l.charge), share, paid_by_member: paidByMember, owes: why ? 0 : round2(share - paidByMember), self_pay: Boolean(l.self_pay), financial_class: (l.financial_class as string) ?? null, age_days: age, bucket: bucketOf(age), blocked: why?.message ?? null });
  }
  for (const o of openings) {
    const from = o.origin_on ?? o.posted_on; const why = await whyOpeningBlocked(ctx, memberId, o); const age = Math.max(0, daysBetween(from, day));
    owed.push({ id: o.id, opening: { reference: o.reference, system: o.system, written_off: o.written_off, write_off_id: o.write_off_id }, number: o.number, service_date: from, code: null, charge: o.share, share: o.share, paid_by_member: o.paid, owes: why ? 0 : round2(o.share - o.paid), self_pay: false, financial_class: null, age_days: age, bucket: bucketOf(age), blocked: why });
  }
  if (openings.length) owed.sort((x, y) => x.service_date.localeCompare(y.service_date));
  const open = owed.filter((l) => l.owes > 0.005);
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, round2(open.filter((l) => l.bucket === b).reduce((s, l) => s + l.owes, 0))])) as Record<AgingBucket, number>;
  const owes = round2(open.reduce((s, l) => s + l.owes, 0));
  // Credit that a refund was asked for is set aside: nobody can use it twice.
  const [aside] = await query<{ total: number }>(`select coalesce(sum(amount), 0)::float as total from o_member_refund where agency_id = $1 and deleted_at is null and member_id = $2 and status in ('requested', 'approved')`, [ctx.agency.id, memberId]);
  const unapplied = round2((credit?.total ?? 0) - (aside?.total ?? 0)); const prior = await priorBalances(ctx.agency.id, memberId);
  return {
    prior_balances: prior, prior_total: round2(prior.reduce((s, p) => s + p.amount, 0)),
    member: { id: member.id, number: member.number, name: `${member.first_name} ${member.last_name}`, list_name: `${member.last_name}, ${member.first_name}`, statement_hold: Boolean(member.statement_hold), statement_hold_reason: (member.statement_hold_reason as string) ?? null },
    settings: { on: memberBillingSettings(ctx).on }, owes, unapplied_credit: unapplied, refund_pending: round2(aside?.total ?? 0), balance: round2(owes - unapplied), aging,
    lines: owed.filter((l) => l.owes > 0.005 || l.paid_by_member !== 0 || l.opening?.write_off_id), not_billable: owed.filter((l) => l.blocked && l.share !== 0).map((l) => ({ id: l.id, number: l.number, service_date: l.service_date, amount: l.share, why: l.blocked })),
    can_take: canTake(ctx),
    // Asked the way a payment asks it: money beyond what is owed would be credit, which a Medi-Cal member cannot have. The screen says so when the member is chosen.
    no_credit: await whyNotMemberBillable(ctx, { memberId, date: agencyToday(ctx), financialClass: 'self_pay' }).then((why) => (why?.code === 'medi_cal' ? `${why.message} Payments can be applied only to charges the member can be billed for.` : null)),
  };
}

/** Every member with a balance or an unapplied credit. */
export async function memberAccounts(ctx: Ctx) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const settings = memberBillingSettings(ctx);
  if (!settings.on) return { on: false, can_take: canTake(ctx), can_set_up: canSetUp(ctx), accounts: [], totals: { owes: 0, unapplied: 0 } };
  const ids = await query<{ member_id: string }>(
    `select distinct member_id from o_service_line where agency_id = $1 and deleted_at is null and status <> 'non_billable' and (self_pay = true or coalesce(patient_responsibility, 0) <> 0 or coalesce(copay_due, 0) <> 0)
     union select distinct member_id from o_billing_transaction where agency_id = $1 and deleted_at is null and type in ('member_credit', 'opening_balance') and member_id is not null
     union select distinct member_id from o_legacy_open_item where agency_id = $1 and deleted_at is null and type = 'balance' and status <> 'resolved' and payer_id is null and legacy_claim_id is null and member_id is not null`, [ctx.agency.id]);
  const accounts = []; const open = await mineOf(ctx, 'member', ids.map((i) => i.member_id));
  for (const { member_id } of ids) {
    if (!open.has(member_id)) continue;
    const a = await memberAccount(ctx, member_id);
    if (Math.abs(a.owes) < 0.005 && Math.abs(a.unapplied_credit) < 0.005 && !a.prior_balances.length) continue;
    const oldest = a.lines.filter((l) => l.owes > 0.005).reduce((m, l) => Math.max(m, l.age_days), 0);
    accounts.push({ member_id, number: a.member.number, name: a.member.list_name, owes: a.owes, unapplied_credit: a.unapplied_credit, balance: a.balance, prior_total: a.prior_total, oldest_days: oldest, bucket: bucketOf(oldest), charges: a.lines.filter((l) => l.owes > 0.005).length, statement_hold: a.member.statement_hold });
  }
  accounts.sort((x, y) => y.balance - x.balance);
  return { on: true, can_take: canTake(ctx), can_set_up: canSetUp(ctx), accounts, totals: { owes: round2(accounts.reduce((s, a) => s + a.owes, 0)), unapplied: round2(accounts.reduce((s, a) => s + a.unapplied_credit, 0)) } };
}

// ---------- Charge actions ----------

/** Bills a charge to the member instead of a payer: no claim is made and the whole charge is the member's. */
export async function markSelfPay(ctx: Ctx, lineId: string, input: { financialClass: 'self_pay' | 'sliding_fee'; amount?: number | null; reason: string; /** The person saw that a plan covers the date and bills the member all the same. */ anyway?: boolean }): Promise<RecordRow> {
  if (!canTake(ctx) && !ctx.can('service_line.edit')) throw forbidden('Your role does not allow you to change charges.');
  const line = await get(ctx, 'service_line', lineId);
  if (line.claim_id) throw badRequest('This charge is on a claim. Take it off the claim first.');
  if (!['ready', 'held', 'encounter_only'].includes(String(line.status))) throw badRequest('Only a charge that has not been billed can be billed to the member.');
  if (!input.reason.trim()) throw badRequest('Enter why this service is billed to the member (for example, no coverage on the date, or the member chose to pay).');
  await assertLineBillable(ctx, { ...line, self_pay: true }, input.financialClass);
  // A Medicare member is billed for a service only with a signed Advance Beneficiary Notice on file for it.
  const { abnOnFile, medicareCoverageOn } = await import('./medicare.js');
  const day = String(isoDate(line.service_date));
  if ((await medicareCoverageOn(ctx, line.member_id, day)) && !(await abnOnFile(ctx, line.member_id, (line.service_code as string) ?? null, day))) throw needs('The member has Medicare Part B on the date of service. Billing the member needs a signed Advance Beneficiary Notice (ABN) on file for this service. Add the ABN on the member’s billing tab.', { to: `/o/member/${line.member_id}?tab=billing`, label: 'Open the member’s billing' });
  // A plan that covers the date was never asked: the member is billed past it only by a person who saw that, and the reason is kept.
  if (!input.anyway) {
    const { resolveCoverage } = await import('./lines.js'); const cover = await resolveCoverage(ctx, String(line.member_id), day);
    const [plan] = cover?.payer_id ? await query<{ name: string; type: string | null }>(`select name, type from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, cover.payer_id]) : [];
    if (plan && plan.type !== 'self_pay') throw badRequest(`This member has ${plan.name} on the date of service, and no claim went to it. To bill the member all the same, tick “Bill the member anyway”.`);
  }
  // Where the agency has scales, a sliding fee is what the member was measured at for the date of service, and never a typed amount.
  const { hasScales, slidingFeeOn, slidingShare } = await import('./sliding-fee.js'); const found = input.financialClass === 'sliding_fee' ? await slidingFeeOn(ctx, String(line.member_id), day) : null;
  if (input.financialClass === 'sliding_fee' && !found && (await hasScales(ctx))) throw needs(`The member has no sliding fee for ${onDay(day, 'en-US')}. Set it on their account first.`, { to: `/o/member/${line.member_id}?tab=billing`, label: 'Open the member’s billing' });
  if (found && !(n(line.charge) > 0)) throw badRequest('The charge has no amount, so the sliding fee can\'t be calculated. Enter the price first.');
  const worked = found ? slidingShare(found.band, n(line.charge)) : null;
  if (worked !== null && input.amount !== null && input.amount !== undefined && Math.abs(input.amount - worked) > 0.005) throw fieldError('amount', `The member’s sliding fee for this charge is ${dollars(worked)} (${found!.number}).`);
  const amount = worked ?? input.amount ?? n(line.charge);
  if (worked === null && !(amount > 0)) throw badRequest(input.financialClass === 'sliding_fee' ? 'Enter the sliding-fee amount the member is charged.' : 'The charge has no amount. Enter what the member is charged.');
  if (input.financialClass === 'sliding_fee' && line.charge !== null && amount > n(line.charge) + 0.005) throw badRequest('A sliding fee cannot be more than the full charge.');
  const overrides = [...(Array.isArray(line.overrides) ? (line.overrides as Row[]) : []).filter((o) => o.code !== 'manual_price'), { code: 'manual_price', by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString(), reason: `Billed to the member: ${input.reason.trim()}${found ? ` (${found.number}, full charge ${dollars(n(line.charge))})` : ''}` }];
  // What stood in the way of a claim to the payer says nothing about a charge the member pays.
  return update(ctx, 'service_line', lineId, { self_pay: true, financial_class: input.financialClass, status: amount > 0.005 ? 'member_bill' : 'paid', charge: amount, balance: round2(amount - n(line.paid) - n(line.adjusted)), expected: amount, hold_reason: null, hold_detail: null, overrides, ...(line.check_results ? { check_results: { ...(line.check_results as Row), findings: [] } } : {}) }, `Billed to the member (${CLASS_LABEL[input.financialClass]}): ${input.reason.trim()}`);
}

/** Puts a self-pay charge back with the payer's charges, when nothing has been paid on it. */
export async function undoSelfPay(ctx: Ctx, lineId: string, reason: string): Promise<RecordRow> {
  if (!canTake(ctx) && !ctx.can('service_line.edit')) throw forbidden('Your role does not allow you to change charges.');
  const line = await get(ctx, 'service_line', lineId);
  if (!line.self_pay) throw badRequest('This charge is not billed to the member.');
  const paid = await rows(ctx, 'billing_transaction', `t.service_line_id = $2 and t.status = 'posted'`, [lineId]);
  if (Math.abs(paid.reduce((s, t) => s + n(t.amount), 0)) > 0.005) throw badRequest('Money has been posted to this charge. Void the receipt or move the payment to the member’s credit first.');
  if (!reason.trim()) throw badRequest('Enter a reason.');
  const overrides = (Array.isArray(line.overrides) ? (line.overrides as Row[]) : []).filter((o) => o.code !== 'manual_price');
  await update(ctx, 'service_line', lineId, { self_pay: false, financial_class: null, status: 'held', hold_detail: 'Being checked.', overrides }, `No longer billed to the member: ${reason.trim()}`);
  const { recheckLine } = await import('./lines.js');
  return recheckLine(ctx, lineId);
}

/** Records the copay due on a charge. It is the member's share until the payer's decision says otherwise. */
export async function setCopay(ctx: Ctx, lineId: string, amount: number): Promise<RecordRow> {
  if (!canTake(ctx) && !ctx.can('service_line.edit')) throw forbidden('Your role does not allow you to change charges.');
  const line = await get(ctx, 'service_line', lineId);
  if (line.self_pay) throw badRequest('This charge is billed to the member in full, so it has no copay.');
  if (amount < 0) throw badRequest('A copay cannot be below zero.');
  if (amount > 0) await assertLineBillable(ctx, line);
  if (line.charge !== null && amount > n(line.charge) + 0.005) throw badRequest('A copay cannot be more than the charge.');
  return update(ctx, 'service_line', lineId, { copay_due: amount || null }, amount ? `Copay of ${amount.toFixed(2)} recorded` : 'Copay removed');
}

// ---------- Receipts ----------

interface Applied { line_id: string; number: string; amount: number }
export interface ReceiptInput {
  memberId: string; amount: number; method: string; receivedOn?: string | null; reference?: string | null; paymentFor?: string | null; siteId?: string | null; providerId?: string | null; eventId?: string | null; comment?: string | null;
  /** Which charges the money goes to. Left out: the oldest charge the member owes on first. What is left over becomes credit. */
  apply?: Array<{ lineId: string; amount: number }> | null;
  processorReference?: string | null;
}

const entry = (ctx: Ctx, data: Row) => create(ctx, 'billing_transaction', { status: 'posted', ...data });

/** What a receipt's ledger entries still add up to, by charge ('' is the unapplied credit). */
async function standing(ctx: Ctx, receipt: Row): Promise<Map<string, { sample: Row; total: number }>> {
  const entries = await rows(ctx, 'billing_transaction', `t.reference = $2 and t.member_id = $3 and t.status = 'posted' and t.type in ('patient_payment', 'member_credit')`, [receipt.number, receipt.member_id], 'order by t.created_at asc');
  const net = new Map<string, { sample: Row; total: number }>();
  for (const e of entries) { const key = e.type === 'member_credit' ? '' : String(e.service_line_id ?? e.opening_id); const cur = net.get(key) ?? { sample: e, total: 0 }; cur.total = round2(cur.total + n(e.amount)); net.set(key, cur); }
  return net;
}

/** `returned` is money this same receipt already put on charges, which a change of the receipt gives back first. */
async function allocate(ctx: Ctx, memberId: string, amount: number, asked: ReceiptInput['apply'], returned: Map<string, { total: number }> = new Map()): Promise<{ applied: Applied[]; unapplied: number }> {
  const real = await memberAccount(ctx, memberId);
  const account = { lines: real.lines.map((l) => ({ ...l, owes: round2(l.owes + (returned.get(l.id)?.total ?? 0)) })) };
  const applied: Applied[] = [];
  let left = round2(amount);
  if (asked) {
    for (const a of asked.filter((x) => x.amount > 0)) {
      const line = account.lines.find((l) => l.id === a.lineId);
      if (!line) { const kept = real.not_billable.find((x) => x.id === a.lineId); if (kept) throw badRequest(String(kept.why)); const charge = await find(ctx, 'service_line', a.lineId); if (charge && charge.member_id === memberId) await assertLineBillable(ctx, charge); throw badRequest('One of the charges chosen has nothing owed by this member.'); }
      if (a.amount > line.owes + 0.005) throw badRequest(`${line.number} has a member balance of ${dollars(line.owes)}, less than ${dollars(a.amount)}. Apply the rest to another charge or leave it as credit.`);
      if (a.amount > left + 0.005) throw badRequest('The amounts put toward charges add up to more than the payment.');
      applied.push({ line_id: line.id, number: line.number, amount: round2(a.amount) }); left = round2(left - a.amount);
    }
  } else {
    for (const line of account.lines.filter((l) => l.owes > 0.005)) { if (left <= 0.005) break; const take = round2(Math.min(left, line.owes)); applied.push({ line_id: line.id, number: line.number, amount: take }); left = round2(left - take); }
  }
  return { applied, unapplied: Math.max(0, left) };
}

async function post(ctx: Ctx, receipt: Row, applied: Applied[], unapplied: number): Promise<void> {
  const base = { posted_on: await assertPeriodOpen(ctx, String(isoDate(receipt.received_on))), member_id: receipt.member_id, reference: receipt.number };
  for (const a of applied) {
    const to = await placeOf(ctx, a.line_id);
    await entry(ctx, { ...base, type: 'patient_payment', amount: a.amount, ...to.keys, reason_text: `Receipt ${receipt.number}` });
    await settle(ctx, a.line_id);
  }
  if (unapplied > 0.005) await entry(ctx, { ...base, type: 'member_credit', amount: unapplied, reason_text: `Receipt ${receipt.number}: not yet applied to a charge` });
}

/** Brings a charge up to date after member money moved. A self-pay charge is "billed to the member" until it is paid. */
async function settle(ctx: Ctx, lineId: string): Promise<void> {
  if (!(await find(ctx, 'service_line', lineId))) return; // An opening balance is counted from its entries.
  const after = await recomputeLine(ctx, lineId);
  if (after.self_pay && !after.claim_id) { const want = n(after.balance) <= 0.005 ? 'paid' : 'member_bill'; if (after.status !== want) await update(ctx, 'service_line', lineId, { status: want }); }
  if (after.claim_id) await recomputeClaim(ctx, String(after.claim_id));
}

/** Reverses every ledger entry a receipt made that is still standing. */
async function unpost(ctx: Ctx, receipt: Row, why: string): Promise<void> {
  const day = today(ctx);
  await assertPeriodOpen(ctx, day);
  for (const { sample, total } of (await standing(ctx, receipt)).values()) {
    if (Math.abs(total) < 0.005) continue;
    await entry(ctx, { type: sample.type, amount: round2(-total), posted_on: day, member_id: sample.member_id, service_line_id: sample.service_line_id ?? null, claim_id: sample.claim_id ?? null, opening_id: sample.opening_id ?? null, reference: receipt.number, reason_text: `Reversal: ${why}`.slice(0, 250), reverses_id: sample.id });
    if (sample.service_line_id) await settle(ctx, String(sample.service_line_id));
  }
}

export const createReceipt = (ctx: Ctx, input: ReceiptInput): Promise<RecordRow> => moneyAtOnce(ctx, [input.memberId], () => makeReceipt(ctx, input));
async function makeReceipt(ctx: Ctx, input: ReceiptInput): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency. An administrator switches it on in Billing setup, under Member billing.');
  if (!(input.amount > 0)) throw badRequest('Enter the amount received.');
  const receivedOn = input.receivedOn ?? today(ctx);
  if (receivedOn > today(ctx)) throw badRequest('The date received cannot be in the future.');
  await assertPeriodOpen(ctx, receivedOn);
  if (['check', 'money_order'].includes(input.method) && !input.reference?.trim()) throw badRequest(`Enter the ${input.method === 'check' ? 'check' : 'money order'} number.`);
  await get(ctx, 'member', input.memberId);
  await assertTillOpen(ctx, input.method, receivedOn);
  // Money with no charge to go to is held as credit, which is only allowed when the member could be billed at all on that day.
  const { applied, unapplied } = await allocate(ctx, input.memberId, input.amount, input.apply ?? null);
  for (const a of applied) await assertPlaceBillable(ctx, input.memberId, a.line_id);
  if (unapplied > 0.005) { const why = await whyNotMemberBillable(ctx, { memberId: input.memberId, date: receivedOn, financialClass: 'self_pay' }); if (why?.code === 'medi_cal') throw badRequest(`${why.message} Payments can be applied only to charges the member can be billed for.`); }
  const receipt = await create(ctx, 'member_receipt', {
    member_id: input.memberId, received_on: receivedOn, amount: round2(input.amount), method: input.method, reference: input.reference?.trim() || null, payment_for: input.paymentFor ?? (applied.length ? 'balance' : 'prepayment'),
    site_id: input.siteId ?? null, provider_id: input.providerId ?? null, event_id: input.eventId ?? null, comment: input.comment?.trim() || null, received_by: ctx.user.id, status: 'open', applied, unapplied: round2(unapplied), processor_reference: input.processorReference ?? null, deliveries: [],
  });
  await post(ctx, receipt, applied, unapplied);
  return receipt;
}

/** Changes a receipt that has not been given to the member. A change of amount or charges re-posts its ledger entries. */
type ReceiptPatch = Partial<Omit<ReceiptInput, 'memberId' | 'processorReference'>>;
export const updateReceipt = async (ctx: Ctx, id: string, patch: ReceiptPatch): Promise<RecordRow> => moneyAtOnce(ctx, await memberOf(ctx, 'member_receipt', id), () => changeReceipt(ctx, id, patch));
async function changeReceipt(ctx: Ctx, id: string, patch: ReceiptPatch): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const receipt = await get(ctx, 'member_receipt', id);
  if (receipt.status !== 'open') throw badRequest(receipt.status === 'voided' ? 'A voided receipt cannot be changed.' : 'This receipt was issued to the member, so it can\'t be changed. Void it and create a new one.');
  const data: Row = {};
  if (patch.method !== undefined) data.method = patch.method;
  if (patch.reference !== undefined) data.reference = patch.reference?.trim() || null;
  if (patch.paymentFor !== undefined) data.payment_for = patch.paymentFor;
  if (patch.siteId !== undefined) data.site_id = patch.siteId;
  if (patch.providerId !== undefined) data.provider_id = patch.providerId;
  if (patch.comment !== undefined) data.comment = patch.comment?.trim() || null;
  const amount = patch.amount ?? n(receipt.amount);
  const receivedOn = patch.receivedOn ?? String(isoDate(receipt.received_on));
  const money = patch.amount !== undefined && Math.abs(patch.amount - n(receipt.amount)) > 0.005 || patch.apply !== undefined || receivedOn !== String(isoDate(receipt.received_on));
  if (money) {
    if (!(amount > 0)) throw badRequest('Enter the amount received.');
    if (receivedOn > today(ctx)) throw badRequest('The date received cannot be in the future.');
    await assertPeriodOpen(ctx, receivedOn);
    await assertPeriodOpen(ctx, today(ctx));
    await assertTillOpen(ctx, String(patch.method ?? receipt.method), receivedOn, String(receipt.received_by ?? ctx.user.id));
    await assertTillOpen(ctx, String(receipt.method), String(isoDate(receipt.received_on)), String(receipt.received_by ?? ctx.user.id));
    // Everything is checked against the account as it will stand once this receipt's own entries are taken back; only then is anything reversed.
    const { applied, unapplied } = await allocate(ctx, String(receipt.member_id), amount, patch.apply ?? null, await standing(ctx, receipt));
    for (const a of applied) await assertPlaceBillable(ctx, String(receipt.member_id), a.line_id);
    await unpost(ctx, receipt, 'receipt changed before it was given to the member');
    Object.assign(data, { amount: round2(amount), received_on: receivedOn, applied, unapplied: round2(unapplied) });
    const saved = await update(ctx, 'member_receipt', id, data, 'Receipt changed');
    await post(ctx, saved, applied, unapplied);
    // Thrown inside the transaction, so nothing of the change stays.
    if ((await memberAccount(ctx, String(receipt.member_id))).unapplied_credit < -0.005 && unapplied < n(receipt.unapplied)) throw badRequest('Credit from this receipt has been used or has a refund request. Reverse that first.');
    return saved;
  }
  const method = String(data.method ?? receipt.method); const reference = data.reference === undefined ? receipt.reference : data.reference;
  if (['check', 'money_order'].includes(method) && !reference) throw badRequest(`Enter the ${method === 'check' ? 'check' : 'money order'} number.`);
  return Object.keys(data).length ? update(ctx, 'member_receipt', id, data, 'Receipt changed') : receipt;
}

export const onDay = (value: unknown, locale: string) => new Date(`${isoDate(value)}T12:00:00Z`).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
/** The same by text or email: an amount, a date and a number, and nothing about health. The agency's name is added when it is sent. */
const receiptWords = (receipt: Row) => ({
  en: `We received $${n(receipt.amount).toFixed(2)} on ${onDay(receipt.received_on, 'en-US')}. Receipt ${receipt.number}. Thank you.`,
  es: `Recibimos $${n(receipt.amount).toFixed(2)} el ${onDay(receipt.received_on, 'es-US')}. Recibo ${receipt.number}. Gracias.`,
});

/** What a payment was for, in words that say nothing about the care. */
export const PAID_FOR: Record<'en' | 'es', Record<string, string>> = { en: { copay: 'Copay', balance: 'Account balance', self_pay: 'Self-pay services', prepayment: 'Payment in advance' }, es: { copay: 'Copago', balance: 'Saldo de la cuenta', self_pay: 'Servicios que usted paga', prepayment: 'Pago por adelantado' } };
/** `left`: what is still to be paid with this payment on the account; null where the agency does not bill members. */
const receiptMail = (receipt: Row, left: number | null) => {
  const money = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const one = (lang: 'en' | 'es', title: string, thanks: string, w: { paid: string; on: string; what: string; no: string; left: string }) => {
    const lines: Array<[string, string | null | undefined]> = [[w.on, onDay(receipt.received_on, lang === 'es' ? 'es-US' : 'en-US')], [w.what, PAID_FOR[lang][String(receipt.payment_for)]], [w.no, String(receipt.number)], [w.left, left === null ? null : money(left)]];
    return mailIn(lang, title, thanks, { kind: 'amount', label: w.paid, amount: money(n(receipt.amount)) }, { kind: 'facts', facts: lines.flatMap(([label, value]) => (value ? [{ label, value }] : [])) });
  };
  return { en: one('en', 'Your receipt', 'Thank you for your payment.', { paid: 'Amount paid', on: 'Date', what: 'Payment for', no: 'Receipt', left: 'Remaining balance' }), es: one('es', 'Su recibo', 'Gracias por su pago.', { paid: 'Cantidad pagada', on: 'Fecha', what: 'Concepto', no: 'Recibo', left: 'Saldo por pagar' }) };
};

/** Gives the receipt to the member (print, email or text) and locks it. Each delivery is recorded. */
export async function issueReceipt(ctx: Ctx, id: string, how: 'print' | 'email' | 'text'): Promise<RecordRow & { not_sent?: string }> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const receipt = await get(ctx, 'member_receipt', id);
  if (receipt.status === 'voided') throw badRequest('A voided receipt can\'t be issued.');
  let messageId: string | null = null; let waits: string | null = null;
  if (how !== 'print') {
    const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: String(receipt.member_id) }, channel: how === 'text' ? 'sms' : 'email', use: 'payment_receipt', words: receiptWords(receipt), mail: receiptMail(receipt, memberBillingSettings(ctx).on ? Math.max(0, (await memberAccount(ctx, String(receipt.member_id))).balance) : null), subject: { en: `Your receipt ${receipt.number}`, es: `Su recibo ${receipt.number}` }, about: { object: 'member_receipt', id: String(receipt.id) } });
    if (!answer.sent) throw badRequest(`${notSent(answer)} Print the receipt instead.`);
    messageId = answer.messageId; waits = answer.waits;
  }
  const deliveries = [...((receipt.deliveries as Row[] | null) ?? []), { how, at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, message_id: messageId, ...(waits ? { waits } : {}) }];
  return update(ctx, 'member_receipt', id, { status: 'issued', issued_at: receipt.issued_at ?? now().toISOString(), deliveries }, `Receipt issued to the member (${how})`);
}

/** Voids a receipt: it keeps its number and every ledger entry it made is reversed. */
export const voidReceipt = async (ctx: Ctx, id: string, comment: string): Promise<RecordRow> => moneyAtOnce(ctx, await memberOf(ctx, 'member_receipt', id), () => voidIt(ctx, id, comment));
async function voidIt(ctx: Ctx, id: string, comment: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const receipt = await get(ctx, 'member_receipt', id);
  if (receipt.status === 'voided') throw badRequest('This receipt is already voided.');
  if (!comment.trim()) throw badRequest('Reason is required.');
  // Money that was really handed over and is now given back is a refund, which needs a second person; a void is for a receipt made in error.
  if (receipt.status === 'issued' && twoPeopleRequired(ctx) && receipt.received_by === ctx.user.id) throw forbidden('You took this payment and the receipt was given to the member, so someone else must void it.');
  await assertTillOpen(ctx, String(receipt.method), String(isoDate(receipt.received_on)), String(receipt.received_by ?? ctx.user.id));
  const back = (await standing(ctx, receipt)).get('')?.total ?? 0; if (back > (await memberAccount(ctx, String(receipt.member_id))).unapplied_credit + 0.005) throw badRequest('Credit from this receipt has been used or has a refund request. Reverse that first.');
  await unpost(ctx, receipt, `receipt voided: ${comment.trim()}`);
  return update(ctx, 'member_receipt', id, { status: 'voided', voided_at: now().toISOString(), voided_by: ctx.user.id, void_reason: comment.trim().slice(0, 300), unapplied: 0 }, `Receipt voided: ${comment.trim()}`);
}

/** Moves money a member paid on a charge (for example a copay the payer later covered) into their unapplied credit. */
export const detachPayment = async (ctx: Ctx, lineId: string, amount: number, reason: string): Promise<{ credit: number }> => moneyAtOnce(ctx, [String((await placeOf(ctx, lineId)).row.member_id)], () => takeOff(ctx, lineId, amount, reason));
async function takeOff(ctx: Ctx, lineId: string, amount: number, reason: string): Promise<{ credit: number }> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to post payments.');
  const { row: line, keys } = await placeOf(ctx, lineId);
  const [paid] = await query<{ total: number }>(`select coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and (service_line_id = $2 or opening_id = $2) and status = 'posted' and type in ('patient_payment', 'refund')`, [ctx.agency.id, lineId]);
  if (!(amount > 0) || amount > round2(paid?.total ?? 0) + 0.005) throw badRequest(`The member has paid ${dollars(round2(paid?.total ?? 0))} on this charge. Enter an amount up to that.`);
  if (!reason.trim()) throw badRequest('Reason is required.');
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  await entry(ctx, { type: 'patient_payment', amount: round2(-amount), posted_on: day, member_id: line.member_id, ...keys, reason_text: `Moved to the member’s credit: ${reason.trim()}`.slice(0, 250) });
  await entry(ctx, { type: 'member_credit', amount: round2(amount), posted_on: day, member_id: line.member_id, reason_text: `From ${line.number}: ${reason.trim()}`.slice(0, 250) });
  await settle(ctx, line.id);
  return { credit: (await memberAccount(ctx, String(line.member_id))).unapplied_credit };
}

/** Moves unapplied credit to another member's account. Neither account names the other member: the entries carry a shared reference. */
interface Transfer { from_member_id: string; to_member_id: string; amount: number; reason: string }
export const transferCredit = (ctx: Ctx, i: Transfer) => moneyAtOnce(ctx, [i.from_member_id, i.to_member_id], () => moveCredit(ctx, i));
async function moveCredit(ctx: Ctx, i: Transfer) {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to post payments.');
  if (i.from_member_id === i.to_member_id) throw fieldError('to_member_id', 'Choose a different member.');
  const from = await memberAccount(ctx, i.from_member_id); const to = await memberAccount(ctx, i.to_member_id); const amount = round2(i.amount);
  if (amount > from.unapplied_credit + 0.005) throw fieldError('amount', `The member has ${dollars(from.unapplied_credit)} of credit. Enter an amount up to that.`);
  const day = today(ctx); await assertPeriodOpen(ctx, day); const reference = `TR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`; const base = { type: 'member_credit', posted_on: day, reference };
  await entry(ctx, { ...base, amount: round2(-amount), member_id: i.from_member_id, reason_text: `Transferred to another account: ${i.reason}`.slice(0, 250) });
  await entry(ctx, { ...base, amount, member_id: i.to_member_id, reason_text: `Transferred from another account: ${i.reason}`.slice(0, 250) });
  return { reference, from_credit: (await memberAccount(ctx, i.from_member_id)).unapplied_credit, to_credit: round2(to.unapplied_credit + amount) };
}

/** Puts unapplied credit toward a charge the member owes on. */
export const applyCredit = (ctx: Ctx, memberId: string, lineId: string, amount: number): Promise<{ credit: number }> => moneyAtOnce(ctx, [memberId], () => useCredit(ctx, memberId, lineId, amount));
async function useCredit(ctx: Ctx, memberId: string, lineId: string, amount: number): Promise<{ credit: number }> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to post payments.');
  const account = await memberAccount(ctx, memberId);
  const line = account.lines.find((l) => l.id === lineId);
  if (!line || line.owes <= 0.005) throw badRequest('The member owes nothing on that charge.');
  if (!(amount > 0) || amount > account.unapplied_credit + 0.005) throw badRequest(`The member has ${dollars(account.unapplied_credit)} of credit. Enter an amount up to that.`);
  if (amount > line.owes + 0.005) throw badRequest(`${line.number} has ${dollars(line.owes)} owed by the member. Enter an amount up to that.`);
  const { keys } = await placeOf(ctx, lineId);
  await assertPlaceBillable(ctx, memberId, lineId);
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  await entry(ctx, { type: 'member_credit', amount: round2(-amount), posted_on: day, member_id: memberId, reason_text: `Applied to ${line.number}` });
  await entry(ctx, { type: 'patient_payment', amount: round2(amount), posted_on: day, member_id: memberId, ...keys, reason_text: 'From the member’s credit' });
  await settle(ctx, lineId);
  return { credit: (await memberAccount(ctx, memberId)).unapplied_credit };
}

export async function listReceipts(ctx: Ctx, filter: { memberId?: string | null; from?: string | null; to?: string | null; status?: string | null; method?: string | null; q?: string | null; mine?: boolean } = {}) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const where = ['true']; const params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length + 1}`)); };
  if (filter.memberId) add('t.member_id = ?', filter.memberId);
  if (filter.from) add('t.received_on >= ?', filter.from);
  if (filter.to) add('t.received_on <= ?', filter.to);
  if (filter.status) add('t.status = ?', filter.status);
  if (filter.method) add('t.method = ?', filter.method);
  if (filter.mine) add('t.received_by = ?', ctx.user.id);
  if (filter.q?.trim()) add(`(t.number ilike ? or t.reference ilike $${params.length + 2} or exists (select 1 from o_member m where m.id = t.member_id and (m.first_name || ' ' || m.last_name) ilike $${params.length + 2}))`, `%${filter.q.trim()}%`);
  where.push(mine(ctx, 'member_receipt', 't.id', params, 1));
  const list = await rows(ctx, 'member_receipt', where.join(' and '), params, 'order by t.received_on desc, t.number desc limit 500');
  const members = list.length ? await query<{ id: string; name: string; number: string }>(`select id, concat_ws(', ', last_name, first_name) as name, number from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(list.map((r) => r.member_id))]]) : [];
  const standing = list.filter((r) => r.status !== 'voided');
  return {
    receipts: list.map((r) => ({ ...r, received_on: isoDate(r.received_on), amount: n(r.amount), unapplied: n(r.unapplied), member_name: members.find((m) => m.id === r.member_id)?.name ?? '', member_number: members.find((m) => m.id === r.member_id)?.number ?? '' })),
    total: round2(standing.reduce((s, r) => s + n(r.amount), 0)), count: standing.length,
  };
}

// ---------- The till ----------

const TILL_METHODS = ['cash', 'check', 'money_order'] as const;

/** Once a person's till for a day is counted and closed, no cash, check or money order is added to that day or changed in it. */
export async function assertTillOpen(ctx: Ctx, method: string, day: string, userId: string = ctx.user.id): Promise<void> {
  if (!(TILL_METHODS as readonly string[]).includes(method)) return;
  const [count] = await rows(ctx, 'till_count', 't.user_id = $2 and t.day = $3', [userId, day], 'order by t.created_at desc limit 1');
  if (count?.status === 'closed') throw badRequest(`The till for ${onDay(day, 'en-US')} is closed (${count.number}). A supervisor can reopen it, or date the receipt on the next open day.`);
}

/** A second person reopens a closed till so a receipt can be added or corrected; it is then counted and closed again. */
export async function reopenTill(ctx: Ctx, countId: string, reason: string): Promise<RecordRow> {
  if (!ctx.can('billing.write_off') && !ctx.can('setup.agency')) throw forbidden('Your role does not include reopening a till. Somebody who may approve write-offs and refunds, or an administrator, can.');
  const count = await get(ctx, 'till_count', countId);
  if (count.status !== 'closed') throw badRequest('This till is not closed.');
  if (twoPeopleRequired(ctx) && count.user_id === ctx.user.id) throw forbidden('You counted this till, so someone else must reopen it.');
  if (!reason.trim()) throw badRequest('Reason is required.');
  return update(ctx, 'till_count', countId, { status: 'open', explanation: [count.explanation, `Reopened by ${ctx.user.name}: ${reason.trim()}`].filter(Boolean).join('\n').slice(0, 2000) }, `Till reopened: ${reason.trim()}`);
}

/** What one person's receipts for a day say should be in the till, and the count if it has been made. */
export async function tillFor(ctx: Ctx, input: { userId?: string | null; day?: string | null }) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const userId = input.userId ?? ctx.user.id; const day = input.day ?? today(ctx);
  if (userId !== ctx.user.id && !ctx.can('billing.write_off') && !ctx.can('setup.agency')) throw forbidden('You can see your own till. Somebody who may approve write-offs and refunds, or an administrator, can see someone else’s.');
  const receipts = await rows(ctx, 'member_receipt', `t.received_by = $2 and t.received_on = $3 and t.status <> 'voided' and t.method = any($4::text[])`, [userId, day, TILL_METHODS], 'order by t.number asc');
  const expected = Object.fromEntries(TILL_METHODS.map((m) => [m, round2(receipts.filter((r) => r.method === m).reduce((s, r) => s + n(r.amount), 0))])) as Record<(typeof TILL_METHODS)[number], number>;
  // Cash given back to a member that day left the same drawer.
  const given = await rows(ctx, 'member_refund', `t.status = 'sent' and t.method = 'cash' and t.sent_by = $2 and t.sent_on = $3`, [userId, day], 'order by t.number');
  expected.cash = round2(expected.cash - given.reduce((s, r) => s + n(r.amount), 0));
  // The person who took the money knows whose it was; a name outside their members stays out.
  const open = await mineOf(ctx, 'member', receipts.map((r) => String(r.member_id))); const names = receipts.length ? await query<{ id: string; name: string }>(`select id, concat_ws(', ', last_name, first_name) as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, receipts.map((r) => r.member_id).filter((id) => open.has(String(id)))]) : [];
  const [last] = await rows(ctx, 'till_count', 't.user_id = $2 and t.day = $3', [userId, day], 'order by t.created_at desc limit 1');
  const count = last?.status === 'closed' ? last : null;
  const counts = await rows(ctx, 'till_count', 't.user_id = $2 and t.day = $3', [userId, day], 'order by t.created_at asc');
  return { user_id: userId, can_choose: ctx.can('billing.write_off') || ctx.can('setup.agency'), day, expected, expected_total: round2(expected.cash + expected.check + expected.money_order), reopened: counts.filter((c) => c.status === 'open').map((c) => ({ number: c.number, explanation: c.explanation ?? null })), can_reopen: Boolean(count) && (ctx.can('billing.write_off') || ctx.can('setup.agency')), receipts: receipts.map((r) => ({ id: r.id, number: r.number, method: r.method, amount: n(r.amount), reference: r.reference ?? null, member: names.find((m) => m.id === r.member_id) ?? null })), refunds: given.map((r) => ({ id: String(r.id), number: String(r.number), amount: n(r.amount) })), count: count ?? null };
}

/** Closes the day: the counted money against what the receipts say. A difference must be explained. */
export async function closeTill(ctx: Ctx, input: { day?: string | null; counted: { cash: number; check: number; money_order: number }; explanation?: string | null; siteId?: string | null }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const till = await tillFor(ctx, { day: input.day });
  if (till.count?.status === 'closed') throw badRequest('This day’s till is already closed.');
  if (till.day > today(ctx)) throw badRequest('You can\'t close a till for a future date.');
  for (const m of TILL_METHODS) if (!(input.counted[m] >= 0)) throw badRequest('Enter the counted cash, checks, and money orders. Enter 0 if there were none.');
  const counted = round2(input.counted.cash + input.counted.check + input.counted.money_order);
  const difference = round2(counted - till.expected_total);
  if (Math.abs(difference) > 0.005 && !input.explanation?.trim()) throw badRequest(`The count is ${dollars(Math.abs(difference))} ${difference > 0 ? 'over' : 'short of'} the receipt total. Explain the difference before closing.`);
  return create(ctx, 'till_count', {
    user_id: ctx.user.id, day: till.day, site_id: input.siteId ?? null, status: 'closed', expected_cash: till.expected.cash, expected_check: till.expected.check, expected_money_order: till.expected.money_order,
    counted_cash: round2(input.counted.cash), counted_check: round2(input.counted.check), counted_money_order: round2(input.counted.money_order), difference, explanation: input.explanation?.trim() || null, receipt_count: till.receipts.length, closed_by: ctx.user.id, closed_at: now().toISOString(),
  });
}
