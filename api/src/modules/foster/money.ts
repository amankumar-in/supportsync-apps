// Placement payments. Each month's placement days, at a confirmed rate, become one statement per placement agency and one
// payment per home. A second person approves. Nothing is guessed: a day whose pay is undecided, a placement with no rate, or two
// rates that fit equally well stops the approval. A later correction to a past month appears as its own line in the next one.
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count, usDay as us } from '../../lib/words.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { date, money as moneyField, text, area } from '../../objects/helpers.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { addMonths } from '../workflow/calendar.js';
import { day, type FosterStep } from './homes.js';
import { amountFor, daysIn, monthOf, pickRate, placementDays, type RateRow } from './rules.js';
import { letterheadOf } from '../setup/brand.js';
import { openTags } from '../../db/scope.js';

export const STATEMENT = 'foster_statement';
export type Kind = 'county' | 'family';
export interface Line { placement_id: string; placement: string; member_id: string; member: string; case_number: string | null; home_id: string; home: string; month: string; from: string; to: string; days: number; unpaid: number; undecided: number; rate_id: string | null; rate: string | null; unit: string | null; rate_amount: number | null; amount: number; problem: string | null; /** Where the problem is put right. */ fix?: { to: string; label: string } | null; adjustment: boolean; note?: string | null }
const pays = (ctx: Ctx) => { if (!ctx.can('foster.pay')) throw forbidden('Your role cannot manage placement payments.'); };
const cents = (n: number) => Math.round(n * 100) / 100;

interface Placed { id: string; number: string; member_id: string; member: string; home_id: string; home: string; home_type: string; start_on: string; end_on: string | null; placing_agency_id: string | null; organization: string | null; external_id: string | null; level_of_care: string | null; rate_id: string | null; approved_on: string | null }
interface Rate extends RateRow { name: string; unit: string; county_amount: number; family_amount: number }

async function facts(ctx: Ctx, from: string, to: string) {
  const placements = await openTags('billing', () => query<Placed>(`select p.id, p.number, p.member_id, m.number as member, p.home_id, h.name as home, h.home_type, p.start_on::text as start_on, p.end_on::text as end_on, p.placing_agency_id, o.name as organization, p.external_id, p.level_of_care, p.rate_id, h.approved_on::text as approved_on
      from o_foster_placement p join o_foster_home h on h.id = p.home_id join o_member m on m.id = p.member_id left join o_organization o on o.id = p.placing_agency_id
     where p.agency_id = $1 and p.deleted_at is null and p.status in ('placed','ended') and p.start_on <= $3::date and (p.end_on is null or p.end_on > $2::date) order by p.start_on, p.number`, [ctx.agency.id, from, to]));
  const absences = await query<{ placement_id: string; from_on: string; to_on: string | null; paid: string }>(`select placement_id, from_on::text as from_on, to_on::text as to_on, paid from o_foster_absence where agency_id = $1 and deleted_at is null and from_on <= $3::date and (to_on is null or to_on >= $2::date)`, [ctx.agency.id, from, to]);
  const rates = await query<Rate>(`select id, name, unit, county_amount::float8 as county_amount, family_amount::float8 as family_amount, home_type, placing_agency_id, level_of_care, effective_from::text as effective_from, effective_to::text as effective_to, confirmed_on::text as confirmed_on from o_foster_rate where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
  return { placements, absences, rates };
}
/** The lines of one placement in one month. A rate that changes during the month makes a second line. */
function linesOf(p: Placed, f: Awaited<ReturnType<typeof facts>>, from: string, to: string, kind: Kind): Line[] {
  const base = { placement_id: p.id, placement: p.number, member_id: p.member_id, member: p.member, case_number: p.external_id, home_id: p.home_id, home: p.home, month: from.slice(0, 7), adjustment: false };
  // No day before the home was approved is paid, whatever date the placement carries.
  const since = p.approved_on && p.approved_on > p.start_on ? p.approved_on : p.start_on; const early = since > from ? placementDays({ start_on: p.start_on, end_on: p.end_on && p.end_on < since ? p.end_on : since }, [], from, to).days : 0;
  const note = early && since !== p.start_on ? `${count(early, 'day')} before the home was approved on ${us(since)} ${early === 1 ? 'is' : 'are'} not paid.` : null;
  const first = since > from ? since : from; const last = p.end_on && addDays(p.end_on, -1) < to ? addDays(p.end_on, -1) : to;
  const parts: Array<{ from: string; to: string; rate: Rate | 'several' | 'outside' | null }> = [];
  for (let d = first; d <= last; d = addDays(d, 1)) { const rate = pickRate(f.rates, p, d); const open = parts.at(-1); if (open && open.rate === rate) open.to = d; else parts.push({ from: d, to: d, rate }); }
  const away = f.absences.filter((a) => a.placement_id === p.id);
  if (!parts.length && note) return [{ ...base, from: first > to ? from : first, to, days: 0, unpaid: early, undecided: 0, rate_id: null, rate: null, unit: null, rate_amount: null, amount: 0, problem: null, note }];
  return parts.map((part, i) => {
    const n = placementDays(p, away, part.from, part.to); const rate = typeof part.rate === 'string' ? null : part.rate; const amount = rate ? (kind === 'county' ? rate.county_amount : rate.family_amount) : null;
    const problem = part.rate === 'several' ? 'More than one rate fits. Choose the rate on the placement.' : part.rate === 'outside' ? `The rate “${f.rates.find((r) => r.id === p.rate_id)?.name}” chosen on the placement is not in effect from ${us(part.from)} to ${us(part.to)}. Change the rate on the placement or its dates.` : !rate ? 'No rate is in effect.' : !rate.confirmed_on ? `The rate “${rate.name}” is not confirmed.` : n.undecided ? `Decide whether ${count(n.undecided, 'absence day is', 'absence days are')} paid.` : null;
    const fix = !problem ? null : part.rate === 'several' || part.rate === 'outside' ? { to: `/foster-care/placements/${p.id}`, label: 'Open placement' } : !rate ? { to: '/foster-care?tab=payments&view=rates', label: 'Open rates' } : !rate.confirmed_on ? { to: `/o/foster_rate/${rate.id}`, label: 'Open rate' } : { to: `/foster-care/placements/${p.id}?tab=absences`, label: 'Open absences' };
    return { ...base, from: part.from, to: part.to, ...n, rate_id: rate?.id ?? null, rate: rate?.name ?? null, unit: rate?.unit ?? null, rate_amount: amount, amount: amount === null ? 0 : amountFor({ unit: rate!.unit, amount }, n.days, daysIn(from, to)), problem, fix, note: i === 0 ? note : null };
  });
}

export async function linesFor(ctx: Ctx, kind: Kind, payer: string, month: string, statementId: string | null): Promise<Line[]> {
  const { from, to } = monthOf(month); const mine = (p: Placed) => (kind === 'county' ? p.placing_agency_id : p.home_id) === payer;
  const f = await facts(ctx, from, to); const lines = f.placements.filter(mine).flatMap((p) => linesOf(p, f, from, to, kind));
  // Past months already billed: what they should be now, less every line billed for them.
  const past = await query<{ id: string; status: string; period_from: string; lines: Line[] }>(`select id, status, period_from::text as period_from, lines from o_foster_statement where agency_id = $1 and deleted_at is null and kind = $2 and "${kind === 'county' ? 'organization_id' : 'home_id'}" = $3 and status in ('approved','sent','part_paid','paid') and id is distinct from $4 and period_from < $5::date`, [ctx.agency.id, kind, payer, statementId, from]);
  const billed = past.flatMap((s) => s.lines ?? []);
  for (const s of past) {
    if (s.period_from < addMonths(from, -12)) continue;
    const period = monthOf(s.period_from); const then = await facts(ctx, period.from, period.to); const key = s.period_from.slice(0, 7);
    const due = then.placements.filter(mine).flatMap((p) => linesOf(p, then, period.from, period.to, kind)); const old = billed.filter((l) => l.month === key);
    for (const id of new Set([...due, ...old].map((l) => l.placement_id))) {
      const should = due.filter((l) => l.placement_id === id); const was = old.filter((l) => l.placement_id === id);
      const difference = cents(should.reduce((n, l) => n + l.amount, 0) - was.reduce((n, l) => n + l.amount, 0)); const wrong = should.find((l) => l.problem); const problem = wrong?.problem ?? null;
      if (difference || problem) { const model = should[0] ?? was[0]!; lines.push({ ...model, from: period.from, to: period.to, days: should.reduce((n, l) => n + l.days, 0) - was.reduce((n, l) => n + l.days, 0), unpaid: 0, undecided: 0, amount: problem ? 0 : difference, problem, fix: wrong?.fix ?? null, adjustment: true }); }
    }
  }
  return lines;
}
const totals = (lines: Line[]) => ({ lines, days: lines.filter((l) => !l.adjustment).reduce((n, l) => n + l.days, 0), total: cents(lines.reduce((n, l) => n + l.amount, 0)) });

/** Makes or refreshes the drafts of a month. A statement already approved is left as it is. */
export async function prepare(ctx: Ctx, month: string): Promise<{ made: number; refreshed: number; kept: number; without_agency: string[] }> {
  pays(ctx); const { from, to } = monthOf(`${month}-01`); if (from > agencyToday(ctx)) throw badRequest('Choose a month that has started.'); if (to >= agencyToday(ctx)) throw badRequest('This month is not over. Prepare its statements next month.');
  const { placements } = await facts(ctx, from, to); const result = { made: 0, refreshed: 0, kept: 0, without_agency: placements.filter((p) => !p.placing_agency_id).map((p) => p.number) };
  for (const kind of ['county', 'family'] as const) for (const payer of new Set(placements.map((p) => (kind === 'county' ? p.placing_agency_id : p.home_id)).filter((x): x is string => Boolean(x)))) {
    const field = kind === 'county' ? 'organization_id' : 'home_id';
    const [old] = await query<{ id: string; status: string }>(`select id, status from o_foster_statement where agency_id = $1 and deleted_at is null and kind = $2 and "${field}" = $3 and period_from = $4::date and status <> 'void'`, [ctx.agency.id, kind, payer, from]);
    if (old && old.status !== 'draft') { result.kept += 1; continue; }
    const values = totals(await linesFor(ctx, kind, payer, from, old?.id ?? null));
    if (old) { await sysUpdate(ctx, STATEMENT, old.id, { ...values, prepared_by: ctx.user.id }, 'Recalculated'); result.refreshed += 1; }
    else { await sysCreate(ctx, STATEMENT, { kind, [field]: payer, period_from: from, period_to: to, status: 'draft', prepared_by: ctx.user.id, ...values }); result.made += 1; }
  }
  return result;
}

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** The paper names the case and placement numbers, never the child. */
async function file(ctx: Ctx, r: RecordRow): Promise<void> {
  const lines = (r.lines as Line[]) ?? []; const payer = await getRecord(ctx, r.kind === 'county' ? 'organization' : 'foster_home', String(r.kind === 'county' ? r.organization_id : r.home_id), { system: true });
  const title = r.kind === 'county' ? 'Placement statement' : 'Resource family payment statement';
  const body = [`# ${title}`, '', `Number: ${r.number}`, `${r.kind === 'county' ? 'To' : 'Payee'}: ${r.kind === 'county' ? payer.name : payer.payee_name || payer.name}`, `Period: ${us(day(r.period_from)!)} to ${us(day(r.period_to)!)}`, '',
    ...lines.map((l) => `- ${l.adjustment ? `Adjustment for ${l.month}: ` : ''}${l.placement}${r.kind === 'county' && l.case_number ? `, case ${l.case_number}` : ''}, ${us(l.from)} to ${us(l.to)}, ${count(l.days, 'day')}${l.rate_amount === null ? '' : ` at ${usd(l.rate_amount)} per ${l.unit}`}: ${usd(l.amount)}${l.note ? `. ${l.note}` : ''}`), '', `Total: ${usd(Number(r.total))}`].join('\n');
  await createDocumentFromBuffer(ctx, await textToPdf({ title, body, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), footer: String(r.number) }), { name: `${title} ${r.number}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'template', documentDate: agencyToday(ctx), links: [{ object: STATEMENT, recordId: r.id }], text: body });
}

interface Payment { paid_on: string; amount: number; reference: string; note: string | null; /** A payment recorded wrongly stays in the list, with who took it back and why. */ taken_back?: { on: string; by: string; reason: string } | null }
const paymentsOf = (r: RecordRow): Payment[] => (r.payments as Payment[] | null) ?? (r.paid_on ? [{ paid_on: day(r.paid_on)!, amount: Number(r.paid_amount), reference: String(r.reference ?? ''), note: null }] : []);
const left = (r: RecordRow) => cents(Number(r.total) - Number(r.paid_amount ?? 0));
const past = { max: 0 } as const; const can = (_r: RecordRow, ctx: Ctx) => ctx.can('foster.pay');
export const statementSteps: FosterStep[] = [
  {
    key: 'approve', label: 'Approve', primary: true, open: (r, ctx) => r.status === 'draft' && r.prepared_by !== ctx.user.id && (ctx.can('foster.pay') || ctx.can('foster.manage')), warning: 'An approved statement cannot be changed. Later corrections appear on the next statement.',
    run: async (ctx, r) => {
      // Worked out again now, so what is approved is what the records say today.
      const values = totals(await linesFor(ctx, r.kind as Kind, String(r.kind === 'county' ? r.organization_id : r.home_id), day(r.period_from)!, r.id));
      if (values.total !== Number(r.total) || values.days !== Number(r.days)) throw badRequest('The records changed after this was prepared. Recalculate it first.');
      const problems = [...new Set(values.lines.filter((l) => l.problem).map((l) => `${l.placement}: ${l.problem}`))]; if (problems.length) throw badRequest(problems.join(' '));
      if (!values.lines.length) throw badRequest('This statement has no lines.');
      await file(ctx, { ...r, ...values }); return { patch: { status: 'approved', approved_by: ctx.user.id, approved_on: agencyToday(ctx), ...values, balance: values.total }, note: usd(values.total) };
    },
  },
  { key: 'recalculate', label: 'Recalculate', open: (r, ctx) => r.status === 'draft' && can(r, ctx), run: async (ctx, r) => { const values = totals(await linesFor(ctx, r.kind as Kind, String(r.kind === 'county' ? r.organization_id : r.home_id), day(r.period_from)!, r.id)); return { patch: { ...values, prepared_by: ctx.user.id }, note: usd(values.total) }; } },
  { key: 'sent', label: 'Record as sent', primary: true, open: (r, ctx) => r.status === 'approved' && r.kind === 'county' && can(r, ctx), asks: (_r, ctx) => [{ ...date('sent_on', 'Sent date', { required: true, ...past }), initial: agencyToday(ctx) }, text('how', 'Sent by', { required: true, help: 'For example, the county portal or email.' })], run: async (_ctx, _r, v) => ({ patch: { status: 'sent', sent_on: v.sent_on }, note: v.how as string }) },
  {
    // Payments add up. The statement is paid only when they reach the total; until then what is left stays open on it.
    key: 'paid', label: 'Record payment', primary: true, open: (r, ctx) => can(r, ctx) && (r.status === 'sent' || r.status === 'part_paid' || (r.status === 'approved' && r.kind === 'family') || (r.status === 'paid' && left(r) > 0 && Number(r.total) > 0)),
    asks: (r, ctx) => [{ ...date('paid_on', 'Paid date', { required: true, ...past }), initial: agencyToday(ctx) }, { ...moneyField('paid_amount', 'Amount paid', { required: true }), initial: left(r) }, text('reference', 'Payment reference', { required: true, help: 'The check or transfer number.' }), area('note', 'Note')],
    run: async (_ctx, r, v) => {
      const amount = cents(Number(v.paid_amount)); const total = Number(r.total); const open = left(r); const paid = cents(Number(r.paid_amount ?? 0) + amount); const on = String(v.paid_on);
      if (total > 0 && amount <= 0) throw badRequest('Amount paid must be more than $0.00.');
      if (total > 0 && amount > open && !v.note) throw badRequest(`Note is required when the payment is more than the ${usd(open)} still to pay.`);
      if (total <= 0 && amount !== total && !v.note) throw badRequest('Note is required when the amount paid differs from the total.');
      if (on < day(r.period_from)! && !v.note) throw badRequest(`The paid date is before ${us(day(r.period_from)!)}, the start of the month on this statement. Correct the date, or say in Note why it was paid early.`);
      const balance = total > 0 ? Math.max(0, cents(total - paid)) : 0; const last = day(r.paid_on);
      return { patch: { status: balance > 0 ? 'part_paid' : 'paid', paid_on: last && last > on ? last : on, paid_amount: paid, balance, reference: v.reference, payments: [...paymentsOf(r), { paid_on: on, amount, reference: v.reference as string, note: (v.note as string) || null }] }, note: [`${usd(amount)} paid`, balance > 0 ? `${usd(balance)} still to pay` : total > 0 && paid > total ? `${usd(cents(paid - total))} over the total` : null, v.note].filter(Boolean).join('. ') };
    },
  },
  {
    // A payment typed wrongly is taken back with its reason and recorded again. The line stays, marked, and counts for nothing.
    key: 'take_back', label: 'Take back payment', danger: true, open: (r, ctx) => can(r, ctx) && r.status !== 'void' && paymentsOf(r).some((p) => !p.taken_back), warning: 'The payment stays in the list, marked as taken back. Record the correct one afterwards.',
    asks: (r) => { const options = paymentsOf(r).flatMap((p, i) => (p.taken_back ? [] : [{ value: String(i), label: `${usd(p.amount)}, ${us(p.paid_on)}${p.reference ? `, ${p.reference}` : ''}` }])); return [{ key: 'payment', label: 'Payment', type: 'picklist', required: true, options, initial: options.length === 1 ? options[0]!.value : undefined }, text('reason', 'Reason', { required: true })]; },
    run: async (ctx, r, v) => {
      const all = paymentsOf(r); const back = all[Number(v.payment)]!; const payments = all.map((p) => (p === back ? { ...p, taken_back: { on: agencyToday(ctx), by: ctx.user.name, reason: String(v.reason) } } : p));
      const kept = payments.filter((p) => !p.taken_back); const total = Number(r.total); const paid = cents(kept.reduce((n, p) => n + p.amount, 0)); const balance = total > 0 ? Math.max(0, cents(total - paid)) : kept.length ? 0 : total;
      return { patch: { payments, paid_amount: kept.length ? paid : null, balance, paid_on: kept.map((p) => p.paid_on).sort().at(-1) ?? null, reference: kept.at(-1)?.reference ?? null, status: !kept.length ? (r.kind === 'county' ? 'sent' : 'approved') : balance > 0 ? 'part_paid' : 'paid' }, note: `${usd(back.amount)} of ${us(back.paid_on)} taken back: ${v.reason}` };
    },
  },
  { key: 'void', label: 'Void', danger: true, open: (r, ctx) => ['draft', 'approved', 'sent'].includes(String(r.status)) && can(r, ctx), warning: 'A void statement cannot be restored. Prepare the month again to replace it.', asks: () => [text('void_reason', 'Reason', { required: true })], run: async (_ctx, _r, v) => ({ patch: { status: 'void', void_reason: v.void_reason }, note: v.void_reason as string }) },
];

export async function confirmRate(ctx: Ctx, id: string): Promise<void> {
  pays(ctx); const r = await getRecord(ctx, 'foster_rate', id); if (r.confirmed_on) return; if (!r.source) throw badRequest('Source is required.');
  if ((r.amounts_by ?? r.created_by) === ctx.user.id) throw forbidden('You entered these amounts. Another person who manages payments confirms them.');
  await sysUpdate(ctx, 'foster_rate', id, { confirmed_on: agencyToday(ctx), confirmed_by: ctx.user.id }, 'Checked against its source');
}
