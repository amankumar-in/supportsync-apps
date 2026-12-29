// Member statements and superbills (BILL-240 to BILL-244, BILL-252).
// A statement is built from the member's account as it stands: the charges they owe on, what they have paid, the age
// of the balance and a message chosen by that age. Only charges that may be billed to the member appear; a Medi-Cal
// service never does. Follows the patient statement runs of practice billing products (cycle, minimum balance,
// aging messages, hold, preview before sending).
import { button, mailIn } from '../messaging/mail.js';
import { billRecipient, billTo, envelopeOf } from './guarantor.js';
import { mine } from './access.js';
import { memberLink } from '../portal/links.js';
import { opensOnWebsite } from '../portal/reads-messages.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, fits } from '../../lib/errors.js';
import { phoneText } from '../../lib/words.js';
import type { RecordRow } from '../../platform/types.js';
import { faxAdapter } from '../documents/fax.js';
import { notSent, sendToPerson } from '../messaging/send.js';
import { AGING_BUCKETS, memberAccount, memberAccounts, memberBillingSettings, type AgingBucket } from './member-billing.js';
import { OPENING_FOR_MEMBER } from './opening-balances.js';
import { codeLibrary, codeRows, memberServiceNames } from './member-names.js';
import { carcText } from './reference.js';
import { create, find, get, isoDate, n, round2, rows, today, update, type Row } from './store.js';

const canSend = (ctx: Ctx) => ctx.can('billing.post');
const canSee = (ctx: Ctx) => ctx.can('billing.post') || ctx.can('service_line.view');
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const BUCKET_WORDS: Record<AgingBucket, string> = { current: '0 to 30 days', d31: '31 to 60 days', d61: '61 to 90 days', d91: '91 to 120 days', d121: 'Over 120 days' };

export interface StatementContent {
  agency: { name: string; phone: string | null; address: string | null };
  member: { id: string; number: string; name: string };
  /** Where a printed statement goes. Null when the member's address is confidential and no other mailing address is on file. */
  mail_to: { lines: string[] } | null; mail_note: string | null;
  statement_date: string; activity_from: string | null; previous_balance: number | null;
  charges: Array<{ number: string; service_date: string; description: string; description_es?: string; charge: number; plan_paid: number; adjusted: number; your_share: number; you_paid: number; you_owe: number; reasons: string[] }>;
  payments: Array<{ date: string; description: string; amount: number }>;
  aging: Record<AgingBucket, number>; aging_words: Record<AgingBucket, string>;
  owes: number; credit: number; balance: number; message: string; payment_options: string;
  /** The ledger entries this statement listed, so that the next one lists none of them again; and whether it was asked for with the plan's reasons. */
  entry_ids?: string[]; with_reasons?: boolean;
}

/** The message for a statement: the oldest age bucket that has money in it and a message of its own; otherwise the default. */
export function messageFor(settings: { messages: Record<AgingBucket, string>; defaultMessage: string }, aging: Record<AgingBucket, number>): string {
  for (const b of [...AGING_BUCKETS].reverse()) if (aging[b] > 0.005 && settings.messages[b]?.trim()) return settings.messages[b].trim();
  return settings.defaultMessage.trim();
}

/** Builds a statement for one member as of today. Nothing is saved. */
export async function buildStatement(ctx: Ctx, memberId: string, options: { message?: string | null; withReasons?: boolean } = {}): Promise<StatementContent> {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const settings = memberBillingSettings(ctx);
  const account = await memberAccount(ctx, memberId);
  const member = await get(ctx, 'member', memberId);
  const day = today(ctx);
  const sent = await rows(ctx, 'member_statement', `t.member_id = $2 and t.status = 'sent'`, [memberId], 'order by t.statement_date desc, coalesce(t.sent_at, t.created_at) desc, t.created_at desc');
  const last = sent[0];
  const from = last ? String(isoDate(last.statement_date)) : null;
  // Each entry stands on one statement only: what an earlier statement listed is left out by its ID, also on the same day. A statement from before
  // the IDs were kept listed what was on file when it was made.
  const listed = sent.flatMap((s) => (s.content as StatementContent | null)?.entry_ids ?? []);
  const old = sent.find((s) => !(s.content as StatementContent | null)?.entry_ids);
  const entries = await rows(ctx, 'billing_transaction', `t.member_id = $2 and t.status = 'posted' and t.type in ('patient_payment', 'member_credit', 'refund') and not (t.id = any($3::uuid[])) and ($4::timestamptz is null or t.created_at > $4)`, [memberId, listed, old ? old.created_at : null], 'order by t.posted_on asc, t.created_at asc');
  // The charges shown: every one the member still owes on, and any that a payment listed below went to, so the two tables agree.
  const net = new Map<string, number>();
  for (const e of entries) { const to = e.service_line_id ?? e.opening_id; if (to) net.set(String(to), round2((net.get(String(to)) ?? 0) + n(e.amount))); }
  const paidNow = new Set([...net].filter(([, total]) => Math.abs(total) > 0.005).map(([id]) => id));
  const owing = account.lines.filter((l) => l.owes > 0.005 || paidNow.has(l.id) || (from !== null && l.service_date >= from));
  const lineRows = owing.length ? await rows(ctx, 'service_line', 't.id = any($2::uuid[])', [owing.map((l) => l.id)]) : [];
  const called = await memberServiceNames(ctx, lineRows);
  const reasons = options.withReasons && owing.length ? await rows(ctx, 'billing_transaction', `t.service_line_id = any($2::uuid[]) and t.status = 'posted' and t.type in ('patient_responsibility', 'adjustment', 'other_adjustment', 'denial') and t.reason_code is not null`, [owing.map((l) => l.id)]) : [];
  // Money in from the member, one line per receipt or movement; credit moved between a charge and the account nets to nothing and is left out.
  const refunds = new Set((entries.some((e) => e.reference) ? await rows(ctx, 'member_refund', 't.member_id = $2', [memberId]) : []).map((r) => String(r.number)));
  const voided = new Set((entries.some((e) => e.reference && e.reverses_id) ? await rows(ctx, 'member_receipt', `t.member_id = $2 and t.status = 'voided'`, [memberId]) : []).map((r) => String(r.number)));
  const byRef = new Map<string, { date: string; description: string; amount: number }>();
  for (const e of entries) {
    const ref = String(e.reference ?? (e.type === 'refund' ? e.id : 'moved'));
    // A voided payment is a line of its own, so the payment and its taking back are both read, and the lines add up to the balance.
    const back = Boolean(e.reference) && Boolean(e.reverses_id) && voided.has(ref) && !refunds.has(ref);
    const key = back ? `${ref}:voided` : ref;
    const cur = byRef.get(key) ?? { date: String(isoDate(e.posted_on)), description: '', amount: 0 };
    cur.amount = round2(cur.amount + n(e.amount));
    // A refund is posted against the member's credit under the refund's number; a receipt that was voided after the last statement comes back as a minus.
    cur.description = e.type === 'refund' || refunds.has(ref) ? `Refund to you${e.reference ? `, ${e.reference}` : ''}` : !e.reference ? 'Credit moved' : back ? `Payment voided, receipt ${e.reference}` : cur.amount < 0 ? `Payment reversed, receipt ${e.reference}` : `Payment received, receipt ${e.reference}`;
    byRef.set(key, cur);
  }
  // Where the envelope goes, and to whom (guarantor.ts).
  const name = `${member.first_name} ${member.last_name}`; const envelope = await envelopeOf(ctx, member);
  const a = (ctx.agency.address ?? {}) as Record<string, string>;
  return {
    agency: { name: ctx.agency.name, phone: (ctx.agency.phone as string) ?? null, address: a.street ? [a.street, [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].join(', ') : null },
    member: { id: member.id, number: String(member.number), name },
    ...envelope,
    statement_date: day, activity_from: from, previous_balance: last ? n(last.balance) : null,
    charges: owing.map((l) => {
      const row = lineRows.find((r) => r.id === l.id);
      return { number: l.number, service_date: l.service_date, description: l.opening ? OPENING_FOR_MEMBER.en : called(l.id), description_es: l.opening ? OPENING_FOR_MEMBER.es : called(l.id, 'es'), charge: l.charge, plan_paid: l.opening ? 0 : round2(n(row?.paid) - l.paid_by_member), adjusted: n(row?.adjusted), your_share: l.share, you_paid: l.paid_by_member, you_owe: l.owes,
        reasons: [...new Set(reasons.filter((r) => r.service_line_id === l.id).map((r) => carcText(String(r.reason_code))))] };
    }),
    payments: [...byRef.values()].filter((p) => Math.abs(p.amount) > 0.005),
    aging: account.aging, aging_words: BUCKET_WORDS, owes: account.owes, credit: account.unapplied_credit, balance: account.balance,
    message: options.message?.trim() || messageFor(settings, account.aging), payment_options: settings.paymentOptions.trim(),
    entry_ids: entries.map((e) => String(e.id)), with_reasons: Boolean(options.withReasons),
  };
}

/** Whether what a statement said is on file. Always so for one that a run made; a row put in another way can be empty or hold a part. */
export const isKept = (content: unknown): content is StatementContent => Array.isArray((content as Partial<StatementContent> | null)?.charges);
const NOT_KEPT = 'This statement wasn’t saved. Create a new one.';

/** A statement that waits is no paper yet: it is made again from the account as it stands, with the message and the reasons it was asked for, also when nothing of it was kept.
 *  One that was sent never changes, so without its content nobody can say what stood on it. */
async function asItStands(ctx: Ctx, statement: Row): Promise<StatementContent> {
  if (statement.status !== 'ready') { if (!isKept(statement.content)) throw badRequest(NOT_KEPT); return statement.content; }
  const was = (statement.content ?? {}) as Partial<StatementContent>;
  const own = was.message && !(was.aging && was.message === messageFor(memberBillingSettings(ctx), was.aging)) ? was.message : null;
  return buildStatement(ctx, String(statement.member_id), { message: own, withReasons: was.with_reasons ?? was.charges?.some((c) => c.reasons.length > 0) });
}

interface Skip { member_id: string; name: string; reason: string }

/** Who would get a statement today, and who would not and why. With `make`, the statements are created, ready to send. */
export async function statementRun(ctx: Ctx, input: { message?: string | null; memberIds?: string[] | null; make?: boolean; withReasons?: boolean; ignoreCycle?: boolean } = {}) {
  if (!canSee(ctx) || (input.make && !canSend(ctx))) throw forbidden('Your role does not allow you to make statements.');
  const settings = memberBillingSettings(ctx);
  if (!settings.on) throw badRequest('Member billing is off for this agency.');
  const day = today(ctx);
  const accounts = (await memberAccounts(ctx)).accounts.filter((a) => !input.memberIds || input.memberIds.includes(a.member_id));
  const due: Array<{ member_id: string; name: string; balance: number; oldest_days: number; last_sent: string | null; mailable: boolean; statement_id?: string; number?: string }> = [];
  const skipped: Skip[] = [];
  const runId = `RUN-${day}-${now().getTime().toString(36)}`;
  for (const a of accounts) {
    const skip = (reason: string) => skipped.push({ member_id: a.member_id, name: a.name, reason });
    if (a.statement_hold) { skip('Statements are held for this member.'); continue; }
    if (a.balance < settings.minimumBalance - 0.005) { skip(a.balance <= 0.005 ? 'Nothing is owed after credit.' : `The balance of $${a.balance.toFixed(2)} is below the smallest balance for a statement ($${settings.minimumBalance.toFixed(2)}).`); continue; }
    const [last] = await rows(ctx, 'member_statement', `t.member_id = $2 and t.status in ('sent', 'ready')`, [a.member_id], 'order by t.statement_date desc, t.created_at desc limit 1');
    if (last?.status === 'ready') { skip(`${last.number} is already made and waiting to be sent.`); continue; }
    const since = last ? daysBetween(String(isoDate(last.statement_date)), day) : null;
    if (!input.ignoreCycle && since !== null && since < settings.statementCycleDays) { skip(`The last statement was ${since} day${since === 1 ? '' : 's'} ago; the next is due ${settings.statementCycleDays - since} day${settings.statementCycleDays - since === 1 ? '' : 's'} from now.`); continue; }
    const payer = await billTo(ctx, await get(ctx, 'member', a.member_id)); if (payer.kind === 'ask') { skip(payer.why); continue; }
    const content = await buildStatement(ctx, a.member_id, { message: input.message, withReasons: input.withReasons });
    const row: (typeof due)[number] = { member_id: a.member_id, name: a.name, balance: a.balance, oldest_days: a.oldest_days, last_sent: last ? String(isoDate(last.statement_date)) : null, mailable: Boolean(content.mail_to) };
    if (input.make) {
      const made = await create(ctx, 'member_statement', { member_id: a.member_id, statement_date: day, period_from: content.activity_from, status: 'ready', balance: content.balance, previous_balance: content.previous_balance, content, message: content.message.slice(0, 600), run_id: runId, deliveries: [], made_by: ctx.user.id });
      row.statement_id = made.id; row.number = String(made.number);
    }
    due.push(row);
  }
  return { run_id: input.make ? runId : null, made: Boolean(input.make), due, skipped, cycle_days: settings.statementCycleDays, minimum_balance: settings.minimumBalance, total: round2(due.reduce((s, d) => s + d.balance, 0)) };
}

export type DeliveryHow = 'print' | 'mail_vendor' | 'fax' | 'email' | 'portal';

/** A statement keeps the address it was made with. When the guarantor, the address or a safety hold changed since, the paper would go to the wrong place. */
async function movedSince(ctx: Ctx, member: RecordRow, content: StatementContent): Promise<string | null> {
  const is = await envelopeOf(ctx, member); if (!is.mail_to) return is.mail_note;
  return is.mail_to.lines.join('\n') === content.mail_to?.lines.join('\n') ? null : 'Who gets this statement, or their address, changed after it was made. Cancel it and make a new one.';
}

/** Records one way a statement went out, and sends it where SupportSync can. A statement can go out more than one way. */
export async function deliverStatement(ctx: Ctx, id: string, how: DeliveryHow, input: { fax?: string | null } = {}): Promise<RecordRow> {
  if (!canSend(ctx)) throw forbidden('Your role does not allow you to send statements.');
  const statement = await get(ctx, 'member_statement', id);
  if (statement.status === 'cancelled') throw badRequest('A canceled statement cannot be sent.');
  const member = await get(ctx, 'member', String(statement.member_id));
  if (member.statement_hold) throw badRequest(`Statements are held for this member${member.statement_hold_reason ? ` (${member.statement_hold_reason})` : ''}. Remove the hold on the member’s record first.`);
  const content = await asItStands(ctx, statement);
  if (statement.status === 'ready' && content.balance <= 0.005) throw badRequest('Nothing is owed on this account anymore, so there is nothing to send. Cancel this statement.');
  const was = n(statement.balance);
  const remade = statement.status === 'ready' ? { content, balance: content.balance, previous_balance: content.previous_balance, statement_date: content.statement_date, period_from: content.activity_from, message: content.message.slice(0, 600) } : {};
  const changed = statement.status === 'ready' && Math.abs(was - content.balance) > 0.005 ? `Made again before sending: the balance was $${was.toFixed(2)} when it was made and is $${content.balance.toFixed(2)} now.` : null;
  let reference: string | null = null; let note: string | null = null;
  if (how === 'print' || how === 'mail_vendor') {
    if (!content.mail_to) throw badRequest(content.mail_note ?? 'No mailing address is on file.');
    const moved = await movedSince(ctx, member, content); if (moved) throw badRequest(moved);
    if (how === 'mail_vendor') note = 'Placed in the file for the print-and-mail service.';
  }
  if (how === 'fax') {
    const to = input.fax?.replace(/\D/g, '') ?? '';
    if (to.length < 10) throw badRequest('Enter the fax number with its area code.');
    const fax = faxAdapter();
    // Sent only through a connected service; without one, staff fax the printed statement themselves and this is the record of it.
    if (fax.connected) { await (await import('../integrations/fax-numbers.js')).recordedFax(ctx, to, 'fax'); const { statementPdf } = await import('./member-papers.js'); const paper = await statementPdf(ctx, content, String(statement.number)); reference = (await fax.send({ agencyId: ctx.agency.id, to, fileName: paper.name, data: paper.bytes })).reference; note = `Faxed to ${to}`; }
    else { note = `Recorded as faxed to ${to} from the office fax. No fax service is connected, so SupportSync did not send it.`; reference = to; }
  }
  if (how === 'email') {
    if (member.no_email_statements) throw badRequest('This member is never emailed a statement. Print it or put it on the member website.');
    // The email says a statement is ready and nothing else: no amount, no service, no date of service.
    const who = await billRecipient(ctx, member); if ('helperId' in who.to && !(await opensOnWebsite(ctx.agency.id, { object: 'member_contact', id: who.to.helperId }, 'billing'))) throw badRequest(`${who.name} cannot open bills on the member website. Print the statement, or give them access to bills first.`);
    const link = memberLink(ctx.agency, '/bills'); const phone = ctx.agency.phone ? phoneText(String(ctx.agency.phone)) : null;
    const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: who.to, channel: 'email', use: 'member_statement', about: { object: 'member_statement', id: String(statement.id) }, subject: { en: `A statement from ${ctx.agency.name}`, es: `Un estado de cuenta de ${ctx.agency.name}` },
      words: { en: `You have a new statement. Sign in to read it: ${link}\n\nOr call us${phone ? ` at ${phone}` : ''} and we will go through it with you.`, es: `Tiene un nuevo estado de cuenta. Inicie sesión para leerlo: ${link}\n\nO llámenos${phone ? ` al ${phone}` : ''} y lo revisaremos con usted.` },
      mail: { en: mailIn('en', 'Your statement is ready', `You have a new statement from ${ctx.agency.name}.`, button('View statement', link, true), `Questions about it? Please call us${phone ? ` at ${phone}` : ''}, and we’ll go through it with you.`), es: mailIn('es', 'Su estado de cuenta está listo', `Tiene un nuevo estado de cuenta de ${ctx.agency.name}.`, button('Ver estado de cuenta', link, true), `¿Tiene preguntas? Llámenos${phone ? ` al ${phone}` : ''} y lo revisaremos con usted.`) } });
    if (!answer.sent) throw badRequest(`${notSent(answer)} Print it or put it on the member website.`);
    reference = answer.messageId; note = answer.waits;
  }
  if (how === 'portal') note = 'Shown on the member website.';
  const deliveries = [...((statement.deliveries as Row[] | null) ?? []), { how, at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, reference, note: [note, changed].filter(Boolean).join(' ') || null }];
  return update(ctx, 'member_statement', id, { ...remade, status: 'sent', sent_at: statement.sent_at ?? now().toISOString(), deliveries }, `Statement sent (${how.replace('_', ' ')})`);
}

export async function cancelStatement(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  if (!canSend(ctx)) throw forbidden('Your role does not allow you to change statements.');
  const statement = await get(ctx, 'member_statement', id);
  if (statement.status !== 'ready') throw badRequest(statement.status === 'sent' ? 'This statement was sent and stays in the member’s history. If it was wrong, make a new one.' : 'This statement is already canceled.');
  if (!reason.trim()) throw badRequest('Enter a reason.');
  return update(ctx, 'member_statement', id, { status: 'cancelled', cancel_reason: reason.trim().slice(0, 300) }, `Statement canceled: ${reason.trim()}`);
}

export async function listStatements(ctx: Ctx, filter: { memberId?: string | null; from?: string | null; to?: string | null; status?: string | null; minBalance?: number | null; maxBalance?: number | null; q?: string | null; runId?: string | null } = {}) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const where = ['true']; const params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace(/\?/g, `$${params.length + 1}`)); };
  if (filter.memberId) add('t.member_id = ?', filter.memberId);
  if (filter.from) add('t.statement_date >= ?', filter.from);
  if (filter.to) add('t.statement_date <= ?', filter.to);
  if (filter.status) add('t.status = ?', filter.status);
  if (filter.runId) add('t.run_id = ?', filter.runId);
  if (filter.minBalance !== null && filter.minBalance !== undefined) add('t.balance >= ?', filter.minBalance);
  if (filter.maxBalance !== null && filter.maxBalance !== undefined) add('t.balance <= ?', filter.maxBalance);
  if (filter.q?.trim()) add(`(t.number ilike ? or exists (select 1 from o_member m where m.id = t.member_id and ((m.first_name || ' ' || m.last_name) ilike ? or m.number ilike ?)))`, `%${filter.q.trim()}%`);
  where.push(mine(ctx, 'member_statement', 't.id', params, 1));
  const list = await rows(ctx, 'member_statement', where.join(' and '), params, 'order by t.statement_date desc, t.number desc limit 500');
  const ids = [...new Set(list.map((s) => String(s.member_id)))];
  const members = ids.length ? await query<{ id: string; name: string; number: string; statement_hold: boolean | null }>(`select id, concat_ws(', ', last_name, first_name) as name, number, statement_hold from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids]) : [];
  const history = ids.length ? await query<{ member_id: string; sent: number; last_sent: string | null }>(`select member_id, count(*)::int as sent, to_char(max(statement_date), 'YYYY-MM-DD') as last_sent from o_member_statement where agency_id = $1 and deleted_at is null and status = 'sent' and member_id = any($2::uuid[]) group by member_id`, [ctx.agency.id, ids]) : [];
  // A waiting statement shows what it would say today.
  const standing = new Map<string, number>();
  for (const id of new Set(list.filter((s) => s.status === 'ready').map((s) => String(s.member_id)))) standing.set(id, (await memberAccount(ctx, id)).balance);
  return {
    can_send: canSend(ctx),
    statements: list.map((s) => {
      const m = members.find((x) => x.id === s.member_id); const h = history.find((x) => x.member_id === s.member_id);
      return { id: s.id, number: s.number, member_id: s.member_id, member_name: m?.name ?? '', member_number: m?.number ?? '', statement_date: isoDate(s.statement_date), balance: s.status === 'ready' ? (standing.get(String(s.member_id)) ?? n(s.balance)) : n(s.balance), status: s.status, sent_at: s.sent_at ?? null, deliveries: s.deliveries ?? [], message: s.message ?? '', run_id: s.run_id ?? null, cancel_reason: s.cancel_reason ?? null, statement_hold: Boolean(m?.statement_hold), total_sent: h?.sent ?? 0, last_sent: h?.last_sent ?? null };
    }),
  };
}

export async function getStatement(ctx: Ctx, id: string) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const s = await get(ctx, 'member_statement', id);
  return { id: s.id, member_id: s.member_id, fax_connected: faxAdapter().connected, number: s.number, status: s.status, statement_date: s.status === 'ready' ? today(ctx) : isoDate(s.statement_date), deliveries: s.deliveries ?? [], content: await asItStands(ctx, s), can_send: canSend(ctx) };
}

/** Holds or releases statements for one member, and the "never email" choice. */
export async function setStatementChoices(ctx: Ctx, memberId: string, input: { hold?: boolean; reason?: string | null; noEmail?: boolean }): Promise<{ statement_hold: boolean; statement_hold_reason: string | null; no_email_statements: boolean }> {
  if (!canSend(ctx) && !ctx.can('member.edit')) throw forbidden('Your role does not allow you to change this.');
  const patch: Row = {};
  if (input.hold !== undefined) { if (input.hold && !input.reason?.trim()) throw badRequest('Enter why statements are held (for example: safety, or the member asked for no mail).'); patch.statement_hold = input.hold; patch.statement_hold_reason = input.hold ? fits(input.reason!.trim(), 300, 'reason') : null; }
  if (input.noEmail !== undefined) patch.no_email_statements = input.noEmail;
  const saved = Object.keys(patch).length ? await update(ctx, 'member', memberId, patch, input.hold === undefined ? 'Statement email choice changed' : input.hold ? `Statements held: ${input.reason!.trim()}` : 'Statement hold removed') : await get(ctx, 'member', memberId);
  return { statement_hold: Boolean(saved.statement_hold), statement_hold_reason: (saved.statement_hold_reason as string) ?? null, no_email_statements: Boolean(saved.no_email_statements) };
}

/** The file a print-and-mail service takes: one row per statement that can be mailed, with the address and the balance. No service detail. */
export async function mailFile(ctx: Ctx, statementIds: string[]): Promise<{ file_name: string; csv: string; included: number; left_out: Array<{ number: string; reason: string }> }> {
  if (!canSend(ctx)) throw forbidden('Your role does not allow you to send statements.');
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const out = [['Statement', 'Name', 'Address line 1', 'Address line 2', 'Address line 3', 'Statement date', 'Balance due'].map(cell).join(',')];
  const leftOut: Array<{ number: string; reason: string }> = [];
  for (const id of statementIds) {
    const s = await find(ctx, 'member_statement', id);
    if (!s || s.status === 'cancelled') continue;
    if (s.status !== 'ready' && !isKept(s.content)) { leftOut.push({ number: String(s.number), reason: NOT_KEPT }); continue; }
    const c = await asItStands(ctx, s);
    const member = await get(ctx, 'member', String(s.member_id));
    if (s.status === 'ready' && c.balance <= 0.005) { leftOut.push({ number: String(s.number), reason: 'Nothing is owed on this account anymore.' }); continue; }
    if (member.statement_hold) { leftOut.push({ number: String(s.number), reason: 'Statements are held for this member.' }); continue; }
    const why = c.mail_to ? await movedSince(ctx, member, c) : c.mail_note ?? 'No mailing address.'; if (!c.mail_to || why) { leftOut.push({ number: String(s.number), reason: why ?? 'No mailing address.' }); continue; }
    out.push([s.number, ...[0, 1, 2, 3].map((k) => c.mail_to!.lines[k] ?? ''), c.statement_date, c.balance.toFixed(2)].map(cell).join(','));
    await deliverStatement(ctx, id, 'mail_vendor');
  }
  return { file_name: `statements-for-mailing-${today(ctx)}.csv`, csv: out.join('\r\n'), included: out.length - 1, left_out: leftOut };
}

// ---------- Superbill ----------

/** An itemized statement of services a member can send to their own plan for out-of-network repayment (BILL-252). Never for a Medi-Cal service. */
export async function superbill(ctx: Ctx, memberId: string, input: { from: string; to: string }) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency.');
  if (input.from > input.to) throw badRequest('The first date is after the last.');
  const account = await memberAccount(ctx, memberId);
  const member = await get(ctx, 'member', memberId);
  const lines = await rows(ctx, 'service_line', `t.member_id = $2 and t.service_date between $3 and $4 and t.status <> 'non_billable' and t.service_code is not null`, [memberId, input.from, input.to], 'order by t.service_date asc, t.number asc');
  const blocked = new Set(account.not_billable.map((x) => x.id));
  const paid = await query<{ service_line_id: string; total: number }>(`select service_line_id, coalesce(sum(amount), 0)::float as total from o_billing_transaction where agency_id = $1 and deleted_at is null and member_id = $2 and status = 'posted' and type in ('patient_payment', 'refund') and service_line_id is not null group by service_line_id`, [ctx.agency.id, memberId]);
  const usable = lines.filter((l) => l.self_pay && !blocked.has(l.id));
  const providers = await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...new Set(usable.map((l) => String(l.rendering_user_id ?? '')).filter(Boolean))]]);
  const [bp] = await rows(ctx, 'billing_provider', 'true', [], 'order by t.is_default desc nulls last, t.created_at asc limit 1');
  const library = await codeLibrary(ctx, usable.map((l) => l.service_code));
  const services = usable.map((l) => ({
    description: String(codeRows(library, l).exact?.name ?? ''),
    line_id: String(l.id), number: String(l.number), service_date: String(isoDate(l.service_date)), code: String(l.service_code), modifiers: [l.modifier_1, l.modifier_2, l.modifier_3, l.modifier_4].filter(Boolean) as string[], units: n(l.units), place_of_service: (l.place_of_service as string) ?? null,
    diagnoses: [l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4].filter(Boolean) as string[], provider: providers.find((p) => p.id === l.rendering_user_id)?.name ?? null, provider_npi: (l.rendering_npi as string) ?? null,
    charge: n(l.charge), paid: round2(paid.find((p) => p.service_line_id === l.id)?.total ?? 0),
  }));
  const a = (ctx.agency.address ?? {}) as Record<string, string>;
  return {
    agency: { name: (bp?.legal_name as string) ?? ctx.agency.name, npi: (bp?.npi as string) ?? (ctx.agency.npi as string) ?? null, tax_id: (bp?.tax_id as string) ?? (ctx.agency.tax_id as string) ?? null, phone: (ctx.agency.phone as string) ?? null, address: a.street ? [a.street, [a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].join(', ') : null },
    member: { id: String(member.id), name: `${member.first_name} ${member.last_name}`, date_of_birth: isoDate(member.date_of_birth), number: member.number },
    from: input.from, to: input.to, made_on: today(ctx), services,
    total_charges: round2(services.reduce((s, x) => s + x.charge, 0)), total_paid: round2(services.reduce((s, x) => s + x.paid, 0)),
    left_out: lines.length - usable.length,
    note: lines.length - usable.length ? 'A superbill doesn’t include services billed to a plan or any service for a Medi-Cal member.' : null,
  };
}
