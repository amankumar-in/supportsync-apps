// The papers of a member's account as PDF files on the agency's own paper: a receipt, a statement and a superbill. Staff print the same file that the
// member downloads (PORT-210), so there is one version of each. A receipt says nothing about the service; a superbill is for the member's own insurer.
import type { Ctx } from '../../lib/context.js';
import { documentToPdf, plainBlocks, type Block } from '../documents/doc-pdf.js';
import { letterheadOf } from '../setup/brand.js';
import { AGING_BUCKETS, PAID_FOR } from './member-billing.js';
import { get, isoDate, n, type Row } from './store.js';
import type { StatementContent, superbill } from './statements.js';
import type { costEstimate } from './estimate.js';

/** A tax ID as payers print it: 12-3456789. */
const einText = (v: string) => { const d = v.replace(/\D/g, ''); return d.length === 9 ? `${d.slice(0, 2)}-${d.slice(2)}` : v; };
export interface Paper { bytes: Buffer; name: string }
type Lang = 'en' | 'es';
const dollars = (v: number) => (v < 0 ? '-' : '') + '$' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const onDay = (v: unknown, lang: Lang = 'en') => (v ? new Date(`${String(isoDate(v))}T12:00:00Z`).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const HOW: Record<Lang, Record<string, string>> = { en: { cash: 'Cash', check: 'Check', money_order: 'Money order', card: 'Card', bank: 'Bank transfer', other: 'Other' }, es: { cash: 'Efectivo', check: 'Cheque', money_order: 'Giro postal', card: 'Tarjeta', bank: 'Transferencia bancaria', other: 'Otro' } };
const make = async (ctx: Ctx, d: { title: string; about?: string; facts: Array<[string, string | null | undefined]>; blocks: Block[]; footer: string; member?: string | null }): Promise<Buffer> => Buffer.from(await documentToPdf({ ...d, agency: ctx.agency.name, letterhead: await letterheadOf(ctx.agency, { paper: 'statement', memberId: d.member }) }));

export async function receiptPdf(ctx: Ctx, receipt: Row, lang: Lang = 'en'): Promise<Paper> {
  const m = await get(ctx, 'member', String(receipt.member_id)); const es = lang === 'es'; const number = String(receipt.number); const gone = receipt.status === 'voided';
  const words = gone ? (es ? 'Este recibo fue anulado y no es prueba de pago.' : 'This receipt was voided and is not proof of payment.') : es ? 'Gracias. Si tiene una pregunta sobre este pago, llámenos.' : 'Thank you. If you have a question about this payment, call us.';
  const bytes = await make(ctx, {
    title: es ? 'Recibo de pago' : 'Payment receipt', about: number, member: String(m.id), footer: `${es ? 'Recibo' : 'Receipt'} ${number}`, blocks: [{ kind: 'words', blocks: plainBlocks(words) }],
    facts: [
      [es ? 'Recibido de' : 'Received from', `${m.first_name} ${m.last_name}`], [es ? 'Fecha' : 'Date received', onDay(receipt.received_on, lang)], [es ? 'Cantidad' : 'Amount', dollars(n(receipt.amount))], [es ? 'Concepto' : 'Payment for', PAID_FOR[lang][String(receipt.payment_for)]],
      [es ? 'Forma de pago' : 'Payment method', [HOW[lang][String(receipt.method)], receipt.reference].filter(Boolean).join(' ')], [es ? 'Recibo' : 'Receipt', number], [es ? 'Estado' : 'Status', gone ? (es ? 'Anulado' : 'Voided') : null],
    ],
  });
  return { bytes, name: `${es ? 'Recibo' : 'Receipt'} ${number}.pdf` };
}

export async function statementPdf(ctx: Ctx, c: StatementContent, number: string | null): Promise<Paper> {
  const due = dollars(Math.max(0, c.balance)); const blocks: Block[] = [];  if (c.message) blocks.push({ kind: 'words', blocks: plainBlocks(c.message) });
  blocks.push({ kind: 'heading', text: 'Services' });
  if (c.charges.length) blocks.push({ kind: 'table', head: ['Date', 'Service', 'Charge', 'Plan paid or adjusted', 'You paid', 'You owe'], share: [1.3, 2.8, 1, 1.3, 1, 1], rows: c.charges.map((l) => [onDay(l.service_date), [l.description, ...l.reasons].join('\n'), dollars(l.charge), dollars(l.plan_paid + l.adjusted), dollars(l.you_paid), dollars(l.you_owe)]) });
  else blocks.push({ kind: 'about', text: 'No charges.' });
  if (c.payments.length) {
    blocks.push({ kind: 'heading', text: c.activity_from ? `Payments since ${onDay(c.activity_from)}` : 'Payments' });
    blocks.push({ kind: 'table', head: ['Date', 'Payment', 'Amount'], share: [1.3, 5, 1], rows: c.payments.map((p) => [onDay(p.date), p.description, dollars(p.amount)]) });
  }
  blocks.push({ kind: 'heading', text: 'Balance by age' });
  blocks.push({ kind: 'table', head: AGING_BUCKETS.map((b) => c.aging_words[b]), share: AGING_BUCKETS.map(() => 1), rows: [AGING_BUCKETS.map((b) => dollars(c.aging[b]))] });
  const sums: string[][] = [];
  if (c.previous_balance !== null) sums.push(['Balance on your last statement', dollars(c.previous_balance)]);
  if (c.previous_balance !== null || c.credit > 0) sums.push(['You owe on these services', dollars(c.owes)]);
  if (c.credit > 0) sums.push(['Credit on your account', dollars(-c.credit)]);
  sums.push(['Amount due', due]);
  if (sums.length > 1) blocks.push({ kind: 'heading', text: 'Amount due' }, { kind: 'table', head: ['', 'Amount'], share: [5, 1], rows: sums });
  if (c.payment_options) blocks.push({ kind: 'heading', text: 'How to pay' }, { kind: 'words', blocks: plainBlocks(c.payment_options) });
  const to = (c.mail_to?.lines ?? [c.member.name]).filter(Boolean).join('\n');
  const bytes = await make(ctx, { title: 'Statement', about: number ?? 'Preview', member: c.member.id, footer: number ? `Statement ${number}` : 'Statement preview', blocks, facts: [['To', to], ['Statement date', onDay(c.statement_date)], ['Amount due', due], ['Account', c.member.number]] });
  return { bytes, name: `Statement ${number ?? 'preview'}.pdf` };
}

/** The statement as the member website shows it: what the member paid and owes. What a plan paid is not on it. */
export async function websiteStatementPdf(ctx: Ctx, s: { number: unknown; date: string; message: string; payment_options: string; amount_due: number; credit: number; charges: Array<{ date: string; what: string; you_paid: number; you_owe: number }>; payments: Array<{ date: string; description: string; amount: number }> }, name: string, memberId: string): Promise<Paper> {
  const number = String(s.number); const blocks: Block[] = [];
  if (s.message) blocks.push({ kind: 'words', blocks: plainBlocks(s.message) });
  if (s.charges.length) blocks.push({ kind: 'heading', text: 'Services' }, { kind: 'table', head: ['Date', 'Service', 'You paid', 'You owe'], share: [1.3, 4, 1, 1], rows: s.charges.map((l) => [onDay(l.date), l.what, dollars(l.you_paid), dollars(l.you_owe)]) });
  if (s.payments.length) blocks.push({ kind: 'heading', text: 'Payments' }, { kind: 'table', head: ['Date', 'Payment', 'Amount'], share: [1.3, 5, 1], rows: s.payments.map((p) => [onDay(p.date), p.description, dollars(p.amount)]) });
  if (s.payment_options) blocks.push({ kind: 'heading', text: 'How to pay' }, { kind: 'words', blocks: plainBlocks(s.payment_options) });
  const bytes = await make(ctx, { title: 'Statement', about: number, member: memberId, footer: `Statement ${number}`, blocks, facts: [['Member', name], ['Statement date', onDay(s.date)], ['Amount due', dollars(s.amount_due)], ['Credit on your account', s.credit > 0 ? dollars(s.credit) : null]] });
  return { bytes, name: `Statement ${number}.pdf` };
}

export async function estimatePdf(ctx: Ctx, e: Awaited<ReturnType<typeof costEstimate>>): Promise<Paper> {
  const blocks: Block[] = [{ kind: 'words', blocks: plainBlocks('This is an estimate of the charges for the appointments booked as of today. It is not a bill. The amount can change if appointments or services change. You may ask us about any line.') }];
  if (e.services.length) blocks.push({ kind: 'table', head: ['Date', 'Service', 'Code', 'Charge'], share: [1.3, 4, 1, 1], rows: e.services.map((s) => [onDay(s.date), s.service, s.code ?? '', s.amount === null ? 'Ask us' : dollars(s.amount)]) });
  else blocks.push({ kind: 'about', text: 'No appointments are booked in these dates.' });
  if (e.unpriced) blocks.push({ kind: 'about', text: `${e.unpriced} ${e.unpriced === 1 ? 'service has' : 'services have'} no price here and ${e.unpriced === 1 ? 'is' : 'are'} not in the total.` });
  const span = `${onDay(e.from)} to ${onDay(e.to)}`;
  const bytes = await make(ctx, { title: 'Cost estimate', about: span, footer: `Cost estimate made ${onDay(e.made_on)}`, blocks, facts: [['Member', e.member.name], ['Date of birth', onDay(e.member.date_of_birth)], ['Made on', onDay(e.made_on)], ...(e.services.length ? [['Expected charges', dollars(e.total)] as [string, string]] : []), ...(e.after_sliding_fee === null ? [] : [['After the sliding fee', dollars(e.after_sliding_fee)] as [string, string]])] });
  return { bytes, name: `Cost estimate ${onDay(e.made_on)}.pdf` };
}

export async function superbillPdf(ctx: Ctx, b: Awaited<ReturnType<typeof superbill>>): Promise<Paper> {
  const blocks: Block[] = [{ kind: 'words', blocks: plainBlocks('This is an itemized record of services you paid for yourself. You can send it to your health plan to ask for repayment. The plan decides whether to repay you.') }];
  if (b.services.length) blocks.push({ kind: 'table', head: ['Date', 'Service', 'Diagnosis', 'Place', 'Units', 'Provider', 'Charge', 'You paid'], share: [1.35, 2.3, 1.2, 0.75, 0.7, 1.5, 1, 1.05], rows: b.services.map((s) => [onDay(s.service_date), [[s.code, ...s.modifiers].join(' '), s.description].filter(Boolean).join('\n'), s.diagnoses.join(', '), s.place_of_service ?? '', String(s.units), [s.provider, s.provider_npi ? `NPI ${s.provider_npi}` : null].filter(Boolean).join('\n'), dollars(s.charge), dollars(s.paid)]) });
  else blocks.push({ kind: 'about', text: 'No self-pay services in these dates.' });
  const span = `${onDay(b.from)} to ${onDay(b.to)}`;
  const bytes = await make(ctx, { title: 'Superbill', about: span, member: b.member.id, footer: `Superbill ${span}`, blocks, facts: [['Member', b.member.name], ['Date of birth', onDay(b.member.date_of_birth)], ['Made on', onDay(b.made_on)], ['Provider', b.agency.name], ['NPI', b.agency.npi ?? 'Not on file'], ['Tax ID', b.agency.tax_id ? einText(b.agency.tax_id) : 'Not on file'], ['Total charges', dollars(b.total_charges)], ['Total you paid', dollars(b.total_paid)]] });
  return { bytes, name: `Superbill ${span}.pdf` };
}
