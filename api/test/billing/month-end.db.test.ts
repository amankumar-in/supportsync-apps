// Closing billing months (BILL-272, 276, 280, 282, 283): the checklist with its notes, the figures that roll from month to month, the packet, the accounting files
// and what is never deleted. Every person and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('month end', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let ends: typeof import('../../src/modules/billing/month-end.js'); let figures: typeof import('../../src/modules/billing/month-figures.js'); let clock: typeof import('../../src/lib/clock.js');
  const at = (iso: string) => clock.setClockOffset(Date.parse(iso) - Date.now());
  const act = (name: string, input: object, who: Ctx = b.ctx) => b.act<any>(who, name, input as Record<string, unknown>);
  const without = (...deny: string[]): Ctx => ({ ...b.ctx, can: (p: string) => !deny.includes(p) && b.ctx.can(p) }) as Ctx;
  const check = (period: string) => act('check_month_close', { period }); const item = async (period: string, key: string) => (await check(period)).items.find((i: any) => i.key === key);
  const acceptAll = async (period: string) => { for (const i of (await check(period)).items.filter((x: any) => !x.done)) await act('accept_month_item', { period, item: i.key, note: `ZZTEST note for ${i.key}` }); };
  const sum = (f: any, k: string) => Math.round(f.totals.reduce((n: number, r: any) => n + r[k], 0) * 100) / 100;
  const send = async (claimId: string) => { const batch = await b.claims.createBatch(b.approver, { claimIds: [claimId] }); await b.claims.transmitBatch(b.approver, batch.id); };
  const pay = (claimId: string, paid: number, on: string, ref: string) => b.posting.createManualRemittance(b.ctx, { payerId: b.payer.id, paymentDate: on, paymentReference: ref, totalPaid: paid, lines: [{ claimId, paid, payerClaimNumber: `P${ref}`, difference: 'underpayment' }], post: true } as never);
  let november: any; let late: any;
  beforeAll(async () => { b = await billingAgency(url!); ends = await import('../../src/modules/billing/month-end.js'); figures = await import('../../src/modules/billing/month-figures.js'); clock = await import('../../src/lib/clock.js'); }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await b?.end(); });

  it('counts a charge in the month its claim went out, and rolls the balance to the next month', async () => {
    at('2026-11-20T18:00:00Z'); expect(clock.now().toISOString().slice(0, 10)).toBe('2026-11-20');
    // Closing covers the months before it, so nothing is dated behind the books.
    november = await b.approvedClaim({ service_date: '2026-11-05' }); late = await b.approvedClaim({ service_date: '2026-11-06' }); await send(november.claim.id); await pay(november.claim.id, 40, '2026-11-20', 'ZZ-1');
    at('2026-12-02T18:00:00Z'); const f = await act('get_month_figures', { period: '2026-11' }); const charge = Number(november.line.charge);
    expect({ delivered: sum(f, 'delivered'), opening: sum(f, 'opening'), billed: sum(f, 'billed'), paid: sum(f, 'paid'), open: sum(f, 'outstanding') }).toEqual({ delivered: 2, opening: 0, billed: charge, paid: 40, open: charge - 40 });
    expect(f.totals[0]).toMatchObject({ payer: 'ZZTEST Health Plan', contract: 'ZZTEST ECM contract', program: 'Enhanced Care Management' }); expect(f.unbilled).toMatchObject({ count: 1 }); expect(f.unbilled.rows[0]).toMatchObject({ number: late.line.number, why: 'Claim approved, not sent' });
    // A charge from a tagged case counts like the others, and the list names neither its number nor its code.
    const { keepOrigin } = await import('../../src/modules/billing/restricted.js'); await keepOrigin(b.ctx.agency.id, late.line.id, ['mental_health']); expect((await act('get_month_figures', { period: '2026-11' })).unbilled).toMatchObject({ count: 1, rows: [{ id: null, number: null, code: null, program: 'Restricted', amount: Number(late.line.charge) }] }); await keepOrigin(b.ctx.agency.id, late.line.id, []);
    expect(f.aging.rows.reduce((n: number, r: any) => n + r.total, 0)).toBeCloseTo(charge - 40, 2);
  });
  it('closes only when each open item was worked or accepted with a note, and keeps the packet', async () => {
    await expect(act('close_billing_month', { period: '2026-11' })).rejects.toThrow(/Some items are still open: .*Approved claims not submitted \(1\)/); await expect(act('accept_month_item', { period: '2026-11', item: 'approved_not_sent', note: '' })).rejects.toThrow('Note is required.');
    await expect(act('accept_month_item', { period: '2026-11', item: 'held_charges', note: 'ZZTEST' })).rejects.toThrow('Nothing is open'); await expect(act('accept_month_item', { period: '2026-11', item: 'approved_not_sent', note: 'ZZTEST' }, without('billing.close_period'))).rejects.toThrow();
    await act('accept_month_item', { period: '2026-11', item: 'approved_not_sent', note: 'ZZTEST: goes out next week' }); expect(await item('2026-11', 'approved_not_sent')).toMatchObject({ state: 'accepted', count: 1, earlier: 0, note: { by: 'Avery Admin' } });
    await act('reopen_month_item', { period: '2026-11', item: 'approved_not_sent' }); expect((await item('2026-11', 'approved_not_sent')).state).toBe('open'); await act('accept_month_item', { period: '2026-11', item: 'approved_not_sent', note: 'ZZTEST: goes out next week' });
    await acceptAll('2026-11'); await act('close_billing_month', { period: '2026-11', comment: 'ZZTEST comment' }); const c = await check('2026-11'); expect(c).toMatchObject({ status: 'closed', acceptedExceptions: 'ZZTEST comment' }); await expect(b.posting.assertPeriodOpen(b.ctx, '2026-08-15')).rejects.toThrow('is closed'); expect(await check('2026-08')).toMatchObject({ status: 'open', closed_with: '2026-11', versions: [] }); await expect(act('accept_month_item', { period: '2026-08', item: 'draft_claims', note: 'ZZTEST' })).rejects.toThrow('is closed'); expect(c.versions).toMatchObject([{ version: 1, closed_by_name: 'Avery Admin', reopened_at: null }]);
  });
  it('shows an accepted item again the month after, with its note while nothing was added', async () => {
    expect(await item('2026-12', 'approved_not_sent')).toMatchObject({ state: 'carried', done: true, count: 1, earlier: 1, note: { period: '2026-11', note: 'ZZTEST: goes out next week' } });
    const more = await b.approvedClaim({ service_date: '2026-11-09' }); expect(await item('2026-12', 'approved_not_sent')).toMatchObject({ state: 'open', done: false, count: 2, earlier: 2 }); await send(more.claim.id);
  });
  it('bills a service of a closed month in the month it goes out, and never changes the closed one', async () => {
    const before = await act('get_month_figures', { period: '2026-11' }); await send(late.claim.id); expect(await act('get_month_figures', { period: '2026-11' })).toEqual(before);
    at('2027-01-04T18:00:00Z'); const f = await act('get_month_figures', { period: '2026-12' }); expect(sum(f, 'opening')).toBe(sum(before, 'outstanding')); expect(sum(f, 'billed_prior')).toBe(2 * Number(late.line.charge)); expect(sum(f, 'billed')).toBe(sum(f, 'billed_prior'));
    for (const r of f.totals) expect(r.opening + r.billed - r.paid - r.contractual - r.other - r.written_off).toBeCloseTo(r.outstanding, 2);
    // Voided after the close: the balance leaves in the open month.
    await b.claims.voidClaim(b.ctx, late.claim.id, 'ZZTEST: entered twice'); const dec = await act('get_month_figures', { period: '2027-01' }); expect(sum(dec, 'opening')).toBe(sum(f, 'outstanding')); expect(sum(dec, 'billed')).toBe(-Number(late.line.charge));
  });
  it('closes months in order, opens only the latest one again and makes the next version', async () => {
    await expect(act('close_billing_month', { period: '2027-01' })).rejects.toThrow('Close December 2026 first'); await acceptAll('2026-12'); await act('close_billing_month', { period: '2026-12' });
    await expect(act('reopen_billing_month', { period: '2026-11', reason: 'Late payment' }, b.approver)).rejects.toThrow('Only the latest closed'); await expect(act('reopen_billing_month', { period: '2026-12', reason: 'Late payment' })).rejects.toThrow('someone else');
    const first = await act('get_month_figures', { period: '2026-12' }); await act('reopen_billing_month', { period: '2026-12', reason: 'ZZTEST late payment' }, b.approver); await pay(november.claim.id, 5, '2026-12-20', 'ZZ-2').catch(() => null); await acceptAll('2026-12'); await act('close_billing_month', { period: '2026-12' });
    const again = await act('get_month_figures', { period: '2026-12' }); expect(sum(again, 'opening')).toBe(sum(first, 'opening')); expect((await check('2026-12')).versions).toMatchObject([{ version: 2 }, { version: 1, reopen_reason: 'ZZTEST late payment', reopened_by_name: 'Blake Biller' }]);
  });
  it('makes the packet with the single-person exception, and keeps member names out of the accounting files', async () => {
    const pdf = await ends.monthFile(b.ctx, '2026-11', { kind: 'packet' }); expect(pdf.fileName).toBe('month-end-2026-11-v1-PHI.pdf'); expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-'); expect((await ends.monthFile(b.ctx, '2027-01', { kind: 'packet' })).fileName).toBe('month-end-2027-01-draft-PHI.pdf');
    expect((await ends.monthFile(b.ctx, '2026-12', { kind: 'packet', version: 1 })).fileName).toContain('-v1-'); await expect(ends.monthFile(b.ctx, '2026-12', { kind: 'packet', version: 9 })).rejects.toThrow('does not exist'); await expect(ends.monthFile(b.ctx, '2027-01', { kind: 'totals', format: 'csv' })).rejects.toThrow('Close the month');
    const totals = (await ends.monthFile(b.ctx, '2026-11', { kind: 'totals', format: 'csv' })).buffer.toString('utf8'); expect(totals).toContain('Funding source'); expect(totals).toContain('ZZTEST ECM contract'); expect(totals).not.toMatch(/Zztest\d|Alma/);
    await expect(ends.monthFile(b.ctx, '2026-11', { kind: 'quickbooks' })).rejects.toThrow('account numbers first');
    await act('save_accounting_accounts', { receivable: '1200', revenue: '4000', cash: '1000', contractual: '4100', write_off: '6100', other_adjustment: '4200', unapplied: '2300', interest: '7000', classes: [{ program_id: b.program.id, class: '=ECM' }] });
    for (const [kind, debit, credit] of [['quickbooks', 'Debits', 'Credits'], ['intacct', 'DEBIT', 'CREDIT']] as const) {
      const [head, ...lines] = (await ends.monthFile(b.ctx, '2026-11', { kind })).buffer.toString('utf8').split('\r\n').map((l) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, ''))); const total = (k: string) => lines.reduce((n, l) => n + Number(l[head!.indexOf(k)] || 0), 0);
      expect(lines.length).toBe(4); expect(total(debit)).toBeCloseTo(total(credit), 2); expect(total(debit)).toBeGreaterThan(0); expect(lines[0]!.join()).toContain('11/30/2026'); expect(lines[0]!.join()).toContain('"=ECM"');
    }
    await expect(ends.monthFile(without('rate.view'), '2026-11', { kind: 'packet' })).rejects.toThrow('does not show amounts');
    const own = { ...b.ctx, role: { ...b.ctx.role, record_access: 'own' } } as Ctx; expect(await act('get_month_figures', { period: '2026-11' }, own)).toMatchObject({ lists_hidden: true, unbilled: { count: 1, rows: [] } }); await expect(ends.monthFile(own, '2026-11', { kind: 'unbilled' })).rejects.toThrow('open every record');
    expect((await b.sql(`select 1 from audit_log where agency_id = $1 and action = 'export' and object = 'billing_period'`, [b.ctx.agency.id])).length).toBe(6);
  });
  it('never deletes billing evidence, whoever asks', async () => {
    const { KEPT_BILLING } = await import('../../src/objects/billing.js'); const { classOf } = await import('../../src/modules/compliance/keeping.js'); expect(KEPT_BILLING.length).toBeGreaterThan(25); for (const key of KEPT_BILLING) expect([key, classOf(key)]).toEqual([key, 'billing']);
    await expect(b.engine.deleteRecord(b.ctx, 'claim', november.claim.id)).rejects.toThrow('Claims can’t be deleted.'); await expect(b.engine.deleteRecord(b.ctx, 'service_line', november.line.id)).rejects.toThrow('Charges can’t be deleted.');
    expect(figures.nextMonth('2026-12')).toBe('2027-01');
  });
});
