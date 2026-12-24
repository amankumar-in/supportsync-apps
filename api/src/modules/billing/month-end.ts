// Closing the month, in order: the checklist is worked or accepted, the figures and the packet are kept as they were, and accounting gets its totals or a journal entry.
// No member detail leaves with the accounting files. Precedent: the close of the leading accounting packages, and the month-end packet auditors ask for.
import { assertOurs } from '../../platform/ours.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count, longDay, usDay, usMonth } from '../../lib/words.js';
import './rights.js';
import { registerDdl } from '../../platform/ddl.js';
import { audit } from '../../platform/audit.js';
import { CONTENT_TYPES, listAs, packetPdf, PHI_NOTE, type ExportFormat, type PaperPart } from '../reports/export.js';
import { defineAction, seesAll } from './access.js';
import { closedWith, month, monthRecord, periodChecklist, type MonthItem } from './month-checklist.js';
import { dropMonth, keepMonth, monthFigures, nextMonth, type MonthFigures } from './month-figures.js';
import { billingSettings, create, rows, saveBillingSettings, today, twoPeopleRequired, update, type SinglePersonException } from './store.js';

// Closing the month became a right of its own: roles that could write off balances keep it. Once per agency.
registerDdl(`with todo as (insert into startup_step (key, agency_id) select 'billing_close_period', id from agency where created_at < '2026-12-24' on conflict do nothing returning agency_id)
   update role set permissions = array_append(permissions, 'billing.close_period') where agency_id in (select agency_id from todo) and 'billing.write_off' = any(permissions) and not 'billing.close_period' = any(permissions)`);

/** The packet of each time a month was closed, as it was then. A month that is closed again gets the next version; none is changed or deleted. */
registerDdl(`create table if not exists billing_month_packet (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, period text not null, version int not null, data jsonb not null, sha256 text not null,
   closed_by text not null, closed_by_name text not null, closed_at timestamptz not null, reopened_by_name text, reopened_at timestamptz, reopen_reason text, unique (agency_id, period, version))`);
interface Packet { figures: MonthFigures; items: MonthItem[]; comment: string | null; exception: SinglePersonException | null; two_people: boolean }

export const ACCOUNTS = ['receivable', 'revenue', 'cash', 'contractual', 'write_off', 'other_adjustment', 'unapplied', 'interest'] as const;
export interface AccountSettings { accounts?: Partial<Record<(typeof ACCOUNTS)[number], string>>; accountJournal?: string; accountClasses?: Record<string, string> }
const accountSettings = (ctx: Ctx) => billingSettings(ctx) as unknown as AccountSettings;

/** Months in order: once one is closed the next to close is the one after it, and only the latest closed one opens again. */
async function lastClosed(ctx: Ctx): Promise<string | null> { return ((await rows(ctx, 'billing_period', `t.status = 'closed'`, [], 'order by t.period desc limit 1'))[0]?.period as string) ?? null; }

defineAction({
  name: 'list_billing_months', title: 'List billing months', effect: 'read', permission: ['reports.view'], description: 'Lists the last 24 months with their fiscal year and period, whether each is open or closed, by whom, and which one closes next.', input: z.object({}),
  run: async (ctx) => {
    const known = await rows(ctx, 'billing_period', 'true', [], 'order by t.period desc'); const { financialYearStart: start, lateEntries } = billingSettings(ctx);
    const last = await lastClosed(ctx); const now = today(ctx).slice(0, 7);
    const [first] = await query<{ m: string | null }>(`select to_char(min(d), 'YYYY-MM') as m from (select min(service_date) as d from o_service_line where agency_id = $1 and deleted_at is null union all select min(posted_on) from o_billing_transaction where agency_id = $1 and deleted_at is null) x`, [ctx.agency.id]);
    const months: string[] = []; const floor = Number(now.slice(0, 4)) - 2 + now.slice(4);
    for (let p = [first?.m ?? now, floor].sort().pop()!; p <= now; p = nextMonth(p)) months.unshift(p);
    return { financial_year_start: start, late_entries: lateEntries, next_to_close: last ? nextMonth(last) : null, last_closed: last, months: months.map((p) => { const r = known.find((k) => k.period === p); return { period: p, ...financialPeriod(p, start), status: r?.status === 'closed' || (last && p <= last) ? 'closed' : p === now ? 'current' : 'open', closed_by: r?.closed_by ?? null, closed_at: r?.closed_at ?? null, reopen_reason: r?.status === 'open' ? r?.reopen_reason ?? null : null }; }) };
  },
});
/** The fiscal year a month belongs to, named by the years it touches, and which period of it the month is. */
export function financialPeriod(period: string, start: number): { year: string; number: number } {
  const [y, m] = [Number(period.slice(0, 4)), Number(period.slice(5))]; const first = m >= start ? y : y - 1; return { year: start === 1 ? String(y) : `${first}-${String(first + 1).slice(2)}`, number: ((m - start + 12) % 12) + 1 };
}
defineAction({
  name: 'save_financial_year', title: 'Save the fiscal year', effect: 'change', permission: ['setup.agency'], description: 'Sets the month the fiscal year starts with (its 12 periods are the months), and what happens to an entry dated in a closed month.',
  input: z.object({ first_month: z.number({ error: 'First month is required.' }).int().min(1).max(12).describe('The first month, 1 for January.'), late_entries: z.enum(['refuse', 'move'], 'Choose what happens to late entries.').describe('refuse: the entry needs a date in an open month. move: it goes to the first day of the open month, and keeps the date the money was received.') }),
  run: async (ctx, i) => { await saveBillingSettings(ctx, { financialYearStart: i.first_month, lateEntries: i.late_entries }); return i; },
});
defineAction({
  name: 'check_month_close', title: 'Check month before closing', effect: 'read', permission: ['reports.view'], description: 'Counts what is still open for a month, with what stayed open from earlier months, the notes of accepted items, and each time the month was closed.', input: z.object({ period: month }),
  run: async (ctx, i) => ({ ...(await periodChecklist(ctx, i.period)), closed_with: (await monthRecord(ctx, i.period))?.status === 'closed' ? null : await closedWith(ctx, i.period), versions: await query(`select version, closed_by_name, closed_at, reopened_by_name, reopened_at, reopen_reason, sha256 from billing_month_packet where agency_id = $1 and period = $2 order by version desc`, [ctx.agency.id, i.period]) }),
});

const packetOf = async (ctx: Ctx, period: string, version?: number) => (await query<{ data: Packet; version: number; sha256: string; closed_by_name: string; closed_at: string }>(`select data, version, sha256, closed_by_name, closed_at from billing_month_packet where agency_id = $1 and period = $2 and ($3::int is null or version = $3) order by version desc limit 1`, [ctx.agency.id, period, version ?? null]))[0] ?? null;
/** A closed month as it was closed; an open one as it stands now. */
async function figuresOf(ctx: Ctx, period: string): Promise<MonthFigures> { const closed = (await monthRecord(ctx, period))?.status === 'closed'; return (closed ? (await packetOf(ctx, period))?.data.figures : null) ?? monthFigures(ctx, period); }
/** The list names single services, so it is for people who see every record. */
const forReader = (ctx: Ctx, f: MonthFigures): MonthFigures & { lists_hidden: boolean } => (seesAll(ctx) ? { ...f, lists_hidden: false } : { ...f, unbilled: { ...f.unbilled, rows: [] }, flags: [], lists_hidden: true });
defineAction({
  name: 'get_month_figures', title: 'Get the figures of a month', effect: 'read', permission: ['reports.view', 'rate.view'], description: 'For one month: services delivered, opening balance, billed, paid, adjusted, written off and open on the last day, by payer, contract, program and funding source, with aging, the unbilled list and services two sources may both pay for. A closed month is shown as it was closed.',
  input: z.object({ period: month }), run: async (ctx, i) => forReader(ctx, await figuresOf(ctx, i.period)),
});

defineAction({
  name: 'close_billing_month', title: 'Close month', effect: 'change', permission: ['billing.close_period'], description: 'Closes a month, so nothing can be posted with a date in it, and keeps its packet. Months close in order, and every month before it closes with it. Every open item of the checklist must be worked or accepted with a note first.', input: z.object({ period: month, comment: z.string().trim().max(2000).optional().describe('A comment for the packet.') }),
  run: async (ctx, i) => {
    const last = await lastClosed(ctx);
    if (last && i.period > nextMonth(last)) throw badRequest(`Close ${usMonth(`${nextMonth(last)}-01`)} first.`);
    if (last && i.period <= last) throw badRequest(`${usMonth(`${last}-01`)} is already closed. Months close in order.`);
    return { period: await closePeriod(ctx, i.period, i.comment || null) };
  },
});
export async function closePeriod(ctx: Ctx, period: string, comment: string | null = null) {
  return atOnce(async () => {
    await query('select pg_advisory_xact_lock(hashtext($1))', [`month-close:${ctx.agency.id}`]); const checklist = await periodChecklist(ctx, period); const name = usMonth(`${period}-01`);
    if (checklist.status === 'closed') throw badRequest(`${name} is already closed.`);
    if (checklist.to >= today(ctx)) throw badRequest('A month can be closed after it has ended.');
    if (!checklist.ready) throw badRequest(`Some items are still open: ${checklist.items.filter((x) => !x.done).map((x) => `${x.label} (${x.count})`).join(', ')}. Resolve them, or accept each with a note.`);
    const at = now().toISOString(); const exception = billingSettings(ctx).singlePersonException;
    const data: Packet = { figures: await monthFigures(ctx, period), items: checklist.items, comment, exception: exception?.status === 'on' ? exception : null, two_people: twoPeopleRequired(ctx) };
    await keepMonth(ctx, period); const text = JSON.stringify(data);
    await query(`insert into billing_month_packet (agency_id, period, version, data, sha256, closed_by, closed_by_name, closed_at) select $1, $2, coalesce(max(version), 0) + 1, $3::jsonb, $4, $5, $6, $7 from billing_month_packet where agency_id = $1 and period = $2`, [ctx.agency.id, period, text, createHash('sha256').update(text).digest('hex'), ctx.user.id, ctx.user.name, at]);
    const existing = await monthRecord(ctx, period); const patch = { status: 'closed', checklist: checklist.items, accepted_exceptions: comment, closed_by: ctx.user.id, closed_at: at };
    return existing ? update(ctx, 'billing_period', existing.id, patch, 'Month closed') : create(ctx, 'billing_period', { period, ...patch });
  });
}
defineAction({
  name: 'reopen_billing_month', title: 'Reopen month', effect: 'change', permission: ['billing.close_period'], description: 'Opens the latest closed month again, with a reason. The person who closed it cannot reopen it where two people are required. The packet it was closed with is kept.', input: z.object({ period: month, reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is required.').max(500).describe('Why the month is opened again.') }),
  run: async (ctx, i) => { const last = await lastClosed(ctx); if (last && i.period !== last) throw badRequest(`Only the latest closed month (${usMonth(`${last}-01`)}) can be reopened.`); return { period: await reopenPeriod(ctx, i.period, i.reason) }; },
});
export async function reopenPeriod(ctx: Ctx, period: string, reason: string) {
  const existing = await monthRecord(ctx, period); if (existing?.status !== 'closed') throw badRequest(`${usMonth(`${period}-01`)} is not closed.`);
  if (twoPeopleRequired(ctx) && existing.closed_by === ctx.user.id) throw forbidden('You closed this month, so someone else must reopen it.');
  return atOnce(async () => {
    const at = now().toISOString(); await dropMonth(ctx, period);
    await query(`update billing_month_packet set reopened_by_name = $3, reopened_at = $4, reopen_reason = $5 where agency_id = $1 and period = $2 and version = (select max(version) from billing_month_packet where agency_id = $1 and period = $2)`, [ctx.agency.id, period, ctx.user.name, at, reason]);
    return update(ctx, 'billing_period', existing.id, { status: 'open', reopened_by: ctx.user.id, reopened_at: at, reopen_reason: reason }, reason);
  });
}

// ---------- Accounting ----------

defineAction({
  name: 'save_accounting_accounts', title: 'Save accounting accounts', effect: 'change', permission: ['setup.agency'], description: 'Saves the account names or numbers, the journal and the class of each program used in the accounting files.',
  input: z.object({ ...(Object.fromEntries(ACCOUNTS.map((a) => [a, z.string({ error: 'Account is required.' }).trim().min(1, 'Account is required.').max(60).describe(`Account for ${a.replace(/_/g, ' ')}.`)])) as Record<(typeof ACCOUNTS)[number], z.ZodString>),
    journal: z.string().trim().max(4, 'A journal has at most 4 characters.').nullish().describe('The journal in Sage Intacct; GJ when left out.'), classes: z.array(z.object({ program_id: z.uuid().describe('The program.'), class: z.string().trim().max(60).nullish().describe('Its class; the name of the program when left out.') })).max(200).optional().describe('The class of each program.') }),
  run: async (ctx, { journal, classes, ...accounts }) => {
    await assertOurs(ctx.agency.id, 'classes', 'program', classes?.map((c) => c.program_id));
    const patch: AccountSettings = { accounts, accountJournal: journal || 'GJ', ...(classes ? { accountClasses: Object.fromEntries(classes.filter((c) => c.class).map((c) => [c.program_id, c.class!])) } : {}) };
    await saveBillingSettings(ctx, patch as never); return patch;
  },
});
defineAction({
  name: 'get_accounting_accounts', title: 'Get accounting accounts', effect: 'read', permission: ['reports.view'], description: 'The accounts, the journal and the class of each program used in the accounting files.', input: z.object({}),
  run: async (ctx) => { const s = accountSettings(ctx); return { accounts: s.accounts ?? {}, journal: s.accountJournal ?? 'GJ', complete: ACCOUNTS.every((a) => s.accounts?.[a]?.trim()), programs: (await programs(ctx)).map((p) => ({ ...p, class: s.accountClasses?.[p.id] ?? null })) }; },
});
const programs = (ctx: Ctx) => query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);

const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const LOOSE_TO: Record<string, 'interest' | 'unapplied'> = { interest: 'interest' };
/** One balanced entry of a month: what was billed, the money and the adjustments, each against receivables; money on no charge against its own account. */
export async function journalLines(ctx: Ctx, f: MonthFigures): Promise<Array<{ account: string; amount: number; memo: string; class: string }>> {
  const s = accountSettings(ctx); const map = s.accounts ?? {}; if (ACCOUNTS.some((a) => !map[a]?.trim())) throw badRequest('Enter the account numbers first, under Accounts and classes.');
  const classes = new Map((await programs(ctx)).map((p) => [p.name, s.accountClasses?.[p.id] ?? p.name])); const out: Array<{ account: string; amount: number; memo: string; class: string }> = [];
  const put = (debit: string, credit: string, amount: number, memo: string, cls: string) => { if (Math.abs(amount) > 0.004) out.push({ account: debit, amount, memo, class: cls }, { account: credit, amount: -amount, memo, class: cls }); };
  for (const t of f.totals) {
    const about = [t.payer, t.contract, ...(t.source === t.payer ? [] : [t.source])].join(', '); const cls = classes.get(t.program) ?? '';
    for (const [amount, debit, credit, what] of [[t.billed - t.billed_prior, 'receivable', 'revenue', 'Billed'], [t.billed_prior, 'receivable', 'revenue', 'Billed for earlier months'], [t.paid, 'cash', 'receivable', 'Payments'], [t.contractual, 'contractual', 'receivable', 'Contractual adjustments'], [t.other, 'other_adjustment', 'receivable', 'Other adjustments'], [t.written_off, 'write_off', 'receivable', 'Write-offs']] as const) put(map[debit]!, map[credit]!, Math.round(amount * 100) / 100, `${what}: ${about}`, cls);
  }
  for (const l of f.loose) put(map.cash!, map[LOOSE_TO[l.type] ?? 'unapplied']!, l.amount, `${l.label}: ${l.payer}`, '');
  return out;
}

// ---------- Files ----------

const FILE = z.object({ kind: z.enum(['packet', 'totals', 'unbilled', 'quickbooks', 'intacct']), format: z.enum(['csv', 'xlsx', 'pdf']).default('pdf'), version: z.number().int().positive().optional() });
const TOTAL_HEAD = ['Payer', 'Contract', 'Program', 'Funding source']; const dollars = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const add = <T>(list: T[], f: (x: T) => number) => Math.round(list.reduce((s, x) => s + f(x), 0) * 100) / 100;
const UNBILLED_HEAD = ['Charge number', 'Date of service', 'Service', 'Payer', 'Program', 'Amount', 'Why']; const UNBILLED_TYPES = ['text', 'date', 'text', 'text', 'text', 'currency', 'text'];
const unbilledRows = (f: MonthFigures) => f.unbilled.rows.map((u) => [u.number ?? 'Restricted', u.date, u.code ?? '', u.payer, u.program, u.amount, u.why]);
const when = (ctx: Ctx, at: string) => new Date(at).toLocaleString('en-US', { timeZone: ctx.agency.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function packetParts(ctx: Ctx, d: Packet): PaperPart[] {
  const f = d.figures; const all = seesAll(ctx); const t = f.totals; const accepted = d.items.filter((i) => i.count > 0);
  const by = (key: 'contract' | 'program') => { const groups = new Map<string, typeof t>(); for (const r of t) groups.set(r[key], [...(groups.get(r[key]) ?? []), r]); const line = (name: string, list: typeof t) => [name, add(list, (r) => r.delivered), add(list, (r) => r.delivered_amount), add(list, (r) => r.opening), add(list, (r) => r.billed), add(list, (r) => r.paid), add(list, (r) => r.contractual + r.other), add(list, (r) => r.written_off), add(list, (r) => r.outstanding)]; return [...[...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([n, l]) => line(n, l)), ...(t.length ? [line('Total', t)] : [])]; };
  const columns = ['Services', 'Delivered', 'Opening balance', 'Billed', 'Paid', 'Adjusted', 'Written off', 'Open balance']; const types = ['text', 'number', ...Array(7).fill('currency')] as string[];
  const prior = t.filter((r) => r.billed_prior);
  return [
    { title: 'Totals', lines: [`Delivered: services dated in ${usMonth(f.from)}, billed or not. Billed: claims first sent in the month. Open balance: as of ${longDay(f.to)}.`], tables: [
      { title: 'By contract', header: ['Contract', ...columns], types, rows: by('contract'), total: true, empty: 'No charges or payments' }, { title: 'By program', header: ['Program', ...columns], types, rows: by('program'), total: true, empty: 'No charges or payments' },
      { title: 'Prior period billed in current period', header: ['Payer', 'Contract', 'Program', 'Billed for earlier months'], types: ['text', 'text', 'text', 'currency'], rows: prior.length ? [...prior.map((r) => [r.payer, r.contract, r.program, r.billed_prior]), ['Total', '', '', add(prior, (r) => r.billed_prior)]] : [], total: true, empty: 'Nothing from earlier months was billed' },
      { title: 'Money on no charge', header: ['Type', 'Payer', 'Amount'], types: ['text', 'text', 'currency'], rows: f.loose.map((l) => [l.label, l.payer, l.amount]) }] },
    { title: 'Aging', lines: [`Open balances on ${longDay(f.to)}, by days since the date of service.`], tables: [{ header: ['Payer', ...f.aging.steps, 'Total'], types: ['text', ...f.aging.steps.map(() => 'currency'), 'currency'], rows: f.aging.rows.length ? [...f.aging.rows.map((r) => [r.payer, ...r.amounts, r.total]), ['Total', ...f.aging.steps.map((_, i) => add(f.aging.rows, (r) => r.amounts[i]!)), add(f.aging.rows, (r) => r.total)]] : [], total: true, empty: 'No open balances' }] },
    { title: 'Funding sources', lines: ['A service shared by several funding sources counts once for each, and its amounts are split by share.'], tables: [{ header: ['Funding source', 'Services', 'Delivered', 'Billed', 'Paid'], types: ['text', 'number', 'currency', 'currency', 'currency'], rows: f.sources.map((s) => [s.source, s.services, s.amount, s.billed, s.paid]), empty: 'No services' }] },
    { title: 'Possible duplicate funding', lines: all ? [] : ['Some records are left out because your role can\'t open them.'], tables: all ? [{ header: ['Flag', 'Raised', 'Grant', 'Service', 'Amount', 'Outcome', 'Reason', 'Decided by'], types: ['text', 'date', 'text', 'text', 'currency', 'text', 'text', 'text'], rows: f.flags.map((x) => [x.number, x.raised_on, x.grant, x.service ?? 'Restricted', x.amount, x.outcome, x.note, x.by]) }] : [] },
    { title: 'Accepted items', lines: d.comment ? [`Comment: ${d.comment}`] : [], tables: [{ header: ['Item', 'Open', 'From earlier months', 'Note', 'Accepted by', 'Accepted'], types: ['text', 'number', 'number', 'text', 'text', 'text'], rows: accepted.map((i) => [i.parts?.length ? `${i.label} (${i.parts.map((p) => `${p.label} ${p.count}`).join(', ')})` : i.label, i.count, i.earlier, i.note?.note ?? 'Not accepted yet', i.note?.by ?? '', i.note ? usDay(dayIn(ctx.agency.timezone, new Date(i.note.at))) : '']), empty: 'Nothing was open' }] },
    { title: 'Unbilled services', lines: [`${count(f.unbilled.count, 'service')} up to ${longDay(f.to)} not billed by that day, ${dollars(f.unbilled.amount)} in charges.`, ...(all ? (f.unbilled.count > f.unbilled.rows.length ? [`The first ${f.unbilled.rows.length} are listed.`] : []) : ['The list is hidden because your role can\'t open every record.'])], tables: all ? [{ header: UNBILLED_HEAD, types: UNBILLED_TYPES, rows: unbilledRows(f) }] : [] },
  ];
}

/** A file of a month: the packet, its totals or unbilled list, or the journal entry for the accounting package. Every one is in the audit trail. */
export async function monthFile(ctx: Ctx, period: string, body: unknown): Promise<{ buffer: Buffer; fileName: string; contentType: string }> {
  const p = month.parse(period); const i = FILE.parse(body ?? {}); const name = usMonth(`${p}-01`); const status = (await monthRecord(ctx, p))?.status; const closed = status === 'closed';
  if (!ctx.can('rate.view')) throw forbidden('Your role does not show amounts.');
  const saved = i.kind === 'packet' ? await packetOf(ctx, p, i.version) : null; if (i.version && !saved) throw badRequest('This version does not exist.');
  const agency = { agencyName: ctx.agency.name, preparedBy: ctx.user.name, timezone: ctx.agency.timezone }; let buffer: Buffer; let fileName: string; let contentType: string;
  if (i.kind === 'packet') {
    const kept = i.version || closed ? saved : null; const list = kept ? null : await periodChecklist(ctx, p); const exception = billingSettings(ctx).singlePersonException;
    const d: Packet = kept?.data ?? { figures: await monthFigures(ctx, p), items: list!.items, comment: null, exception: exception?.status === 'on' ? exception : null, two_people: twoPeopleRequired(ctx) };
    const e = d.exception; const phi = seesAll(ctx);
    buffer = await packetPdf(packetParts(ctx, d), { title: 'Month-end packet', agencyName: ctx.agency.name, preparedBy: kept?.closed_by_name ?? ctx.user.name, filters: [], notes: [], asOf: kept ? new Date(kept.closed_at).toISOString() : now().toISOString(), timezone: ctx.agency.timezone, phi }, {
      title: 'Month-end packet', subtitle: name, period: kept ? `Closed ${when(ctx, kept.closed_at)}, version ${kept.version}` : 'Draft: this month is not closed',
      lines: [e ? `Single-person exception in effect: one person may do steps that otherwise need two. Reason: ${e.reason ?? 'not recorded'}. Asked for by ${e.requestedByName ?? 'unknown'}${e.requestedAt ? ` on ${when(ctx, e.requestedAt)}` : ''}, approved by ${e.approvedByName ?? 'unknown'}${e.approvedAt ? ` on ${when(ctx, e.approvedAt)}` : ''}.` : 'Single-person exception: not in effect.', ...(phi ? [PHI_NOTE] : [])] });
    fileName = `month-end-${p}${kept ? `-v${kept.version}` : '-draft'}${phi ? '-PHI' : ''}.pdf`; contentType = 'application/pdf';
  } else {
    const accounting = i.kind === 'quickbooks' || i.kind === 'intacct'; if (i.kind !== 'unbilled' && !closed) throw badRequest('Close the month before exporting it.');
    if (i.kind === 'unbilled' && !seesAll(ctx)) throw forbidden('Your role can\'t open every record.');
    const f = await figuresOf(ctx, p);
    if (accounting) {
      const list = await journalLines(ctx, f); if (!list.length) throw badRequest(`Nothing was billed, paid or adjusted in ${name}, so there is no journal entry.`); const [y, m, d] = f.to.split('-'); const date = `${m}/${d}/${y}`; const n = `SS-${p}`; const debit = (v: number) => (v > 0 ? v.toFixed(2) : ''); const credit = (v: number) => (v < 0 ? (-v).toFixed(2) : '');
      const lines: unknown[][] = i.kind === 'quickbooks' ? [['Journal No', 'Journal Date', 'Account Name', 'Debits', 'Credits', 'Description', 'Class'], ...list.map((l) => [n, date, l.account, debit(l.amount), credit(l.amount), l.memo, l.class])]
        : [['JOURNAL', 'DATE', 'DESCRIPTION', 'REFERENCE_NO', 'LINE_NO', 'ACCT_NO', 'MEMO', 'DEBIT', 'CREDIT', 'GLENTRY_CLASSID'], ...list.map((l, k) => [accountSettings(ctx).accountJournal ?? 'GJ', date, `Billing ${name}`, n, k + 1, l.account, l.memo, debit(l.amount), credit(l.amount), l.class])];
      buffer = Buffer.from(lines.map((l) => l.map(cell).join(',')).join('\r\n'), 'utf8'); fileName = `accounting-${p}-${i.kind}.csv`; contentType = CONTENT_TYPES.csv;
    } else {
      const totals = i.kind === 'totals';
      buffer = await listAs(totals ? { title: `Billing totals of ${name}`, header: [...TOTAL_HEAD, 'Services', 'Delivered', 'Opening balance', 'Billed', 'Billed for earlier months', 'Paid', 'Contractual adjustments', 'Other adjustments', 'Written off', 'Open balance'], types: ['text', 'text', 'text', 'text', 'number', ...Array(9).fill('currency')] as string[], rows: f.totals.map((r) => [r.payer, r.contract, r.program, r.source, r.delivered, r.delivered_amount, r.opening, r.billed, r.billed_prior, r.paid, r.contractual, r.other, r.written_off, r.outstanding]), phi: false, ...agency }
        : { title: `Unbilled services up to ${longDay(f.to)}`, header: UNBILLED_HEAD, types: UNBILLED_TYPES, rows: unbilledRows(f), phi: true, ...agency }, i.format as ExportFormat);
      fileName = totals ? `billing-totals-${p}.${i.format}` : `unbilled-${p}-PHI.${i.format}`; contentType = CONTENT_TYPES[i.format as ExportFormat];
    }
  }
  const WORDS = { packet: 'the month-end packet', totals: 'the billing totals', unbilled: 'the unbilled services', quickbooks: 'the QuickBooks journal entry', intacct: 'the Sage Intacct journal entry' };
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'billing_period', summary: `Exported ${WORDS[i.kind]} of ${name}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName, contentType };
}
