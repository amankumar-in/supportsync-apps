// Bank deposit matching: credits from the agency's bank statement are matched to the remittances they pay.
// An electronic payment's trace number (835 TRN02) appears in the bank's description of the ACH credit, so that match is
// certain; otherwise a single remittance with the same amount, paid within a few days, is matched; anything else waits
// for a person. Matching records the deposit on the remittance, which then reconciles when the amounts agree.
import { count } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { recordDeposit, refreshRemittance } from './posting.js';
import { create, get, n, round2, rows, sha256, update, type Row } from './store.js';

export interface BankLine { date: string; amount: number; description: string; reference: string | null; account: string | null }

const DATE_WINDOW_DAYS = 5;

/** The cells of a CSV file, row by row. Empty rows are left out. */
export function readCsv(text: string): string[][] {
  const split = (line: string) => {
    const out: string[] = []; let cur = ''; let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
      else if (ch === ',' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((v) => v.trim());
  };
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map(split);
}

/** Reads a bank statement export (CSV). Finds the date, amount (or credit/debit), description and reference columns by their names. */
export function parseBankCsv(text: string): BankLine[] {
  const [first, ...body] = readCsv(text);
  if (!first || !body.length) throw badRequest('The file has no transactions.');
  const head = first.map((h) => h.toLowerCase());
  const find = (...names: string[]) => head.findIndex((h) => names.some((nm) => h === nm || h.includes(nm)));
  const iDate = find('posting date', 'date', 'posted');
  const iAmount = head.findIndex((h) => h === 'amount');
  const iCredit = find('credit', 'deposit');
  const iDebit = find('debit', 'withdrawal');
  const iDesc = find('description', 'memo', 'details', 'payee');
  const iRef = find('reference', 'trace', 'check', 'id');
  const iAccount = find('account');
  if (iDate < 0 || (iAmount < 0 && iCredit < 0)) throw badRequest('The file needs a date column and an amount (or credit) column.');
  const money = (v: string | undefined) => { const s = String(v ?? '').replace(/[$,\s]/g, ''); const neg = /^\(.*\)$/.test(s); const x = Number(s.replace(/[()]/g, '')); return Number.isFinite(x) ? (neg ? -x : x) : 0; };
  const date = (v: string | undefined) => {
    const s = String(v ?? '').trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (m) return `${m[3]!.length === 2 ? `20${m[3]}` : m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
    return null;
  };
  const out: BankLine[] = [];
  for (const c of body) {
    const d = date(c[iDate]);
    const amount = iAmount >= 0 ? money(c[iAmount]) : money(c[iCredit]) - (iDebit >= 0 ? Math.abs(money(c[iDebit])) : 0);
    if (!d || !(amount > 0)) continue; // only credits can be payer payments
    out.push({ date: d, amount: round2(amount), description: (iDesc >= 0 ? c[iDesc] : '') ?? '', reference: iRef >= 0 ? c[iRef] || null : null, account: iAccount >= 0 ? (c[iAccount] ?? '').replace(/\D/g, '').slice(-4) || null : null });
  }
  return out;
}

const daysApart = (a: string, b: string) => Math.abs(Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000));

/** Finds the remittance a deposit pays: by trace number first, then by a unique amount within a few days. */
export async function findRemittanceFor(ctx: Ctx, deposit: Row): Promise<{ remittance: Row | null; how: string | null }> {
  const open = await rows(ctx, 'remittance', `coalesce(t.status, 'new') <> 'reconciled' and t.deposit_amount is null`, [], 'order by t.payment_date desc limit 500');
  const text = `${deposit.description ?? ''} ${deposit.reference ?? ''}`.toUpperCase().replace(/\s+/g, '');
  const byTrace = open.filter((r) => r.payment_reference && String(r.payment_reference).length >= 5 && text.includes(String(r.payment_reference).toUpperCase().replace(/\s+/g, '')));
  if (byTrace.length === 1) return { remittance: byTrace[0]!, how: `Trace number ${byTrace[0]!.payment_reference} is in the bank description.` };
  const byAmount = open.filter((r) => Math.abs(n(r.total_paid) - n(deposit.amount)) < 0.005 && daysApart(String(r.payment_date).slice(0, 10), String(deposit.deposit_date).slice(0, 10)) <= DATE_WINDOW_DAYS);
  if (byAmount.length === 1) return { remittance: byAmount[0]!, how: `Same amount, paid within ${DATE_WINDOW_DAYS} days, and the only matching remittance.` };
  return { remittance: null, how: byAmount.length > 1 ? `${count(byAmount.length, 'remittance')} have this amount; choose the right one.` : null };
}

async function applyMatch(ctx: Ctx, deposit: Row, remittance: Row, how: string): Promise<RecordRow> {
  await recordDeposit(ctx, String(remittance.id), { date: String(deposit.deposit_date).slice(0, 10), amount: n(deposit.amount), reference: (deposit.reference as string) ?? (deposit.number as string) ?? null });
  return update(ctx, 'bank_deposit', String(deposit.id), { status: 'matched', remittance_id: remittance.id, match_note: how.slice(0, 250), matched_by: ctx.user.id });
}

/** Saves bank credits (skipping ones already imported) and matches what can be matched for certain. */
export async function importBankLines(ctx: Ctx, lines: BankLine[], source: string): Promise<{ added: number; skipped: number; matched: number; deposits: RecordRow[] }> {
  let added = 0; let skipped = 0; let matched = 0;
  const deposits: RecordRow[] = [];
  for (const l of lines) {
    const key = sha256(`${l.date}|${l.amount.toFixed(2)}|${l.description}|${l.reference ?? ''}|${l.account ?? ''}`);
    if ((await rows(ctx, 'bank_deposit', 't.import_key = $2', [key], 'limit 1')).length) { skipped++; continue; }
    let d = await create(ctx, 'bank_deposit', { deposit_date: l.date, amount: l.amount, description: l.description.slice(0, 250) || null, reference: l.reference, account: l.account, source, status: 'unmatched', import_key: key });
    added++;
    const { remittance, how } = await findRemittanceFor(ctx, d);
    if (remittance) { d = await applyMatch(ctx, d, remittance, how!); matched++; }
    else if (how) d = await update(ctx, 'bank_deposit', d.id, { match_note: how.slice(0, 250) });
    deposits.push(d);
  }
  return { added, skipped, matched, deposits };
}

/** A person matches a deposit to a remittance (or says it is not a payer payment). */
export async function matchDeposit(ctx: Ctx, depositId: string, input: { remittanceId?: string | null; notPayer?: boolean }): Promise<RecordRow> {
  const deposit = await get(ctx, 'bank_deposit', depositId);
  if (deposit.status === 'matched') throw badRequest('This deposit is already matched. Undo the match first.');
  if (input.notPayer) return update(ctx, 'bank_deposit', depositId, { status: 'not_payer', match_note: `Marked as not a payer payment by ${ctx.user.name}`, matched_by: ctx.user.id });
  if (!input.remittanceId) throw badRequest('Choose the remittance this deposit pays.');
  const remittance = await get(ctx, 'remittance', input.remittanceId);
  if (remittance.deposit_amount !== null && remittance.deposit_amount !== undefined) throw badRequest(`Remittance ${remittance.number} already has a deposit recorded.`);
  return applyMatch(ctx, deposit, remittance, `Matched by ${ctx.user.name}${Math.abs(n(remittance.total_paid) - n(deposit.amount)) >= 0.005 ? `; the amounts differ by $${Math.abs(n(remittance.total_paid) - n(deposit.amount)).toFixed(2)}` : ''}`);
}

/** Takes a match back: the remittance loses its deposit and the deposit waits again. */
export async function unmatchDeposit(ctx: Ctx, depositId: string): Promise<RecordRow> {
  const deposit = await get(ctx, 'bank_deposit', depositId);
  if (deposit.status !== 'matched' && deposit.status !== 'not_payer') throw badRequest('This deposit is not matched.');
  if (deposit.remittance_id) {
    await update(ctx, 'remittance', String(deposit.remittance_id), { deposit_date: null, deposit_amount: null, deposit_reference: null }, 'Deposit match undone');
    await refreshRemittance(ctx, String(deposit.remittance_id));
  }
  return update(ctx, 'bank_deposit', depositId, { status: 'unmatched', remittance_id: null, match_note: `Match undone by ${ctx.user.name}`, matched_by: null });
}
