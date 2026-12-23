// A member's money: sliding fees by income and household, refunds in cash or by check with a second person, two people working on one account at the same
// moment, payment links that ask who is there, payment plans within limits, and the papers of an account. Only a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a member’s money', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let serial = 0; let boss: Ctx; let today: string;
  let mb: typeof import('../../src/modules/billing/member-billing.js'); let pay: typeof import('../../src/modules/billing/processor.js'); let portal: typeof import('../../src/modules/billing/portal-billing.js');
  beforeAll(async () => {
    t = await billingAgency(url!); mb = await import('../../src/modules/billing/member-billing.js'); pay = await import('../../src/modules/billing/processor.js'); portal = await import('../../src/modules/billing/portal-billing.js');
    await import('../../src/modules/billing/member-refunds.js'); await import('../../src/modules/billing/sliding-fee.js');
    boss = { ...t.approver, can: () => true } as Ctx; today = (await import('../../src/lib/agency-date.js')).agencyToday(t.ctx);
    await mb.saveMemberBillingSettings(t.ctx, { on: true, classes: ['self_pay', 'sliding_fee', 'commercial_cost_sharing'], processor: 'test', payLinks: true, payLinkName: 'ZZTEST Services' });
  }, 180_000);
  afterAll(async () => { await t?.end(); });

  /** A member with a commercial plan and no Medi-Cal, and a program that is not a Medi-Cal benefit. */
  const person = async () => {
    serial += 1; const m = await t.make('member', { first_name: 'Bruno', last_name: `Zztest Money${serial}`, date_of_birth: '1970-05-02', sex_at_birth: 'M', status: 'active', street: '5 Sample Rd', city: 'Santa Maria', state: 'CA', zip: '93454', phone: `80555502${String(serial).padStart(2, '0')}`, ok_text: true });
    await t.make('coverage', { member_id: m.id, payer_id: t.payer2.id, member_number_text: `ZM${serial}`, effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    const program = await t.make('program', { name: `ZZTEST Counseling M${serial}`, code: `CM${serial}`, type: 'other', status: 'active' });
    const visit = async (date: string) => (await t.signedNote(m.id, { program_id: program.id, service_date: date, service_code: 'G9012', modifiers: 'U2', author_id: t.chwId, signed_by: t.chwId })).line!;
    return { m, visit };
  };
  const owing = async (amount: number, date = '2026-11-16') => { const p = await person(); const line = await p.visit(date); await mb.markSelfPay(t.ctx, line.id, { financialClass: 'self_pay', amount, reason: 'ZZTEST not covered' }); return { ...p, line }; };
  const account = (id: string) => mb.memberAccount(t.ctx, id);

  it('works out a sliding fee from income and household, keeps the proof, and ends it on its day', async () => {
    const { percentOfGuideline, slidingShare } = await import('../../src/modules/billing/sliding-fee.js');
    expect(percentOfGuideline({ income_one: 10_000, income_more: 5000 }, 3, 20_000)).toBe(100); expect(percentOfGuideline({ income_one: 10_000, income_more: 5000 }, 3, 20_001)).toBe(101);
    expect(slidingShare({ pays: 'flat', value: 20 }, 15)).toBe(15); expect(slidingShare({ pays: 'percent', value: 25 }, 75.5)).toBe(18.88);
    const { m, visit } = await person(); const priced = async (date: string) => { const l = await visit(date); await t.sql(`update o_service_line set charge = 75.5 where id = $1`, [l.id]); return l; }; const line = await priced('2026-11-16'); const price = 75.5;
    const scale = { name: 'ZZTEST scale', effective_from: '2026-01-01', income_one: 10_000, income_more: 5000, source: 'ZZTEST guideline, 2026', valid_months: 12, bands: [{ up_to: 100, pays: 'flat', value: 0 }, { up_to: 200, pays: 'percent', value: 40 }, { up_to: null, pays: 'percent', value: 100 }] };
    await expect(t.act(t.ctx, 'save_sliding_fee_scale', { ...scale, bands: scale.bands.slice(0, 2) })).rejects.toThrow('no upper limit'); await expect(t.act(t.ctx, 'save_sliding_fee_scale', { ...scale, bands: [scale.bands[0], { ...scale.bands[1], up_to: 90 }, scale.bands[2]] })).rejects.toThrow('end above');
    const made = await t.act(t.ctx, 'save_sliding_fee_scale', scale); await expect(t.act(t.ctx, 'save_sliding_fee_scale', scale)).rejects.toThrow('already exists');
    // With a scale in place nobody types an amount.
    await expect(mb.markSelfPay(t.ctx, line.id, { financialClass: 'sliding_fee', amount: 5, reason: 'ZZTEST' })).rejects.toThrow('Set it on their account first');
    const ask = { member_id: m.id, scale_id: made.id, household_size: 2, income: 1500, income_period: 'month', starts_on: '2026-11-01' };
    expect(await t.act(t.ctx, 'work_out_sliding_fee', ask)).toEqual({ annual_income: 18_000, percent: 120, pays: 'Pays 40% of the charge', expires_on: '2027-10-31' });
    await expect(t.act(t.ctx, 'set_member_sliding_fee', ask)).rejects.toThrow('proof of income'); await expect(t.act(t.ctx, 'set_member_sliding_fee', { ...ask, no_proof_reason: 'ZZTEST declared', expires_on: '2027-12-01' })).rejects.toThrow('up to 12 months');
    const grant = await t.act(t.ctx, 'set_member_sliding_fee', { ...ask, no_proof_reason: 'ZZTEST declared by the member' });
    await expect(mb.markSelfPay(t.ctx, line.id, { financialClass: 'sliding_fee', amount: 5, reason: 'ZZTEST' })).rejects.toThrow('sliding fee for this charge is'); const share = Math.round(price * 40) / 100;
    expect(await mb.markSelfPay(t.ctx, line.id, { financialClass: 'sliding_fee', reason: 'ZZTEST' })).toMatchObject({ charge: share, status: 'member_bill' }); expect(await account(m.id)).toMatchObject({ owes: share });
    // A scale somebody was measured with keeps its figures; a new measurement takes over from its first day; a service before it keeps the old one.
    await expect(t.act(t.ctx, 'save_sliding_fee_scale', { ...scale, id: made.id, income_one: 12_000 })).rejects.toThrow('add a new scale'); await t.act(t.ctx, 'save_sliding_fee_scale', { ...scale, id: made.id, effective_to: '2027-12-31' });
    await t.act(t.ctx, 'set_member_sliding_fee', { ...ask, income: 0, starts_on: '2026-11-18', no_proof_reason: 'ZZTEST lost the job' }); expect((await t.read('sliding_fee_grant', grant.id)).expires_on).toBe('2026-11-17');
    const free = await priced('2026-11-19'); expect(await mb.markSelfPay(t.ctx, free.id, { financialClass: 'sliding_fee', reason: 'ZZTEST' })).toMatchObject({ charge: 0, status: 'paid' });
    const { slidingFeeOn } = await import('../../src/modules/billing/sliding-fee.js'); expect((await slidingFeeOn(t.ctx, m.id, '2026-11-16'))!.id).toBe(grant.id); expect(await slidingFeeOn(t.ctx, m.id, '2028-01-01')).toBeNull();
    // Never for a Medi-Cal member.
    const medi = await t.member({ auth: false }); await expect(t.act(t.ctx, 'set_member_sliding_fee', { ...ask, member_id: medi.member.id, no_proof_reason: 'ZZTEST' })).rejects.toThrow('Medi-Cal');
    const fees = await t.act(t.ctx, 'list_member_sliding_fees', { member_id: m.id }); expect(fees.fees.map((f: any) => f.percent)).toEqual([0, 120]);
  });

  it('gives credit back in cash or by check only after a second person agreed, and takes the cash out of the till', async () => {
    const { m, line } = await owing(50); await mb.createReceipt(t.ctx, { memberId: m.id, amount: 80, method: 'cash', receivedOn: today }); expect((await account(m.id)).unapplied_credit).toBe(30);
    await expect(t.act(t.ctx, 'request_member_refund', { member_id: m.id, amount: 31, method: 'cash', reason: 'ZZTEST paid too much' })).rejects.toThrow('has $30.00 of credit'); const r = await t.act(t.ctx, 'request_member_refund', { member_id: m.id, amount: 20, method: 'cash', reason: 'ZZTEST paid too much' });
    // Set aside at once: what is asked back cannot be spent as well.
    expect(await account(m.id)).toMatchObject({ unapplied_credit: 10, refund_pending: 20 }); await expect(t.act(t.ctx, 'request_member_refund', { member_id: m.id, amount: 11, method: 'cash', reason: 'ZZTEST again' })).rejects.toThrow('$10.00');
    const [task] = await t.sql(`select status from o_task where source_key = $1`, [`member_refund:${r.id}:decide`]); expect(task).toBeTruthy();
    await expect(t.act(t.ctx, 'decide_member_refund', { member_refund_id: r.id, approve: true })).rejects.toThrow('someone else must approve'); await expect(t.act(t.ctx, 'record_member_refund', { member_refund_id: r.id, method: 'cash', sent_on: today, proof: 'ZZTEST signed' })).rejects.toThrow('not approved');
    await t.act(boss, 'decide_member_refund', { member_refund_id: r.id, approve: true }); await t.act(t.ctx, 'record_member_refund', { member_refund_id: r.id, method: 'cash', sent_on: today, proof: 'ZZTEST signed by the member' });
    expect(await account(m.id)).toMatchObject({ unapplied_credit: 10, refund_pending: 0 }); const till = await mb.tillFor(t.ctx, {}); expect(till.expected.cash).toBe(60); expect(till.refunds.map((x) => x.number)).toEqual([r.number]);
    await expect(t.act(t.ctx, 'record_member_refund', { member_refund_id: r.id, method: 'cash', sent_on: today, proof: 'ZZTEST twice' })).rejects.toThrow('already recorded');
    // Returned and withdrawn refunds are credit again. A receipt whose credit went back cannot be voided as if it were still there.
    const back = await t.act(t.ctx, 'request_member_refund', { member_id: m.id, amount: 10, method: 'check', reason: 'ZZTEST the rest' }); await expect(t.act(boss, 'decide_member_refund', { member_refund_id: back.id, approve: false })).rejects.toThrow('Reason is required'); await t.act(boss, 'decide_member_refund', { member_refund_id: back.id, approve: false, note: 'ZZTEST keep it' }); expect((await account(m.id)).unapplied_credit).toBe(10);
    const [receipt] = (await mb.listReceipts(t.ctx, { memberId: m.id })).receipts; await expect(mb.voidReceipt(t.ctx, (receipt as unknown as { id: string }).id, 'ZZTEST')).rejects.toThrow('already used'); expect((await account(m.id)).unapplied_credit).toBe(10);
    // A copay that the plan paid after all: off the charge and into credit, no more than was paid.
    await expect(mb.detachPayment(t.ctx, line.id, 51, 'ZZTEST')).rejects.toThrow('$50.00'); expect((await mb.detachPayment(t.ctx, line.id, 15, 'ZZTEST the plan paid')).credit).toBe(25);
    expect((await t.act(t.ctx, 'list_member_refunds', { member_id: m.id })).refunds.map((x: any) => x.status).sort()).toEqual(['returned', 'sent']);
  });

  it('never uses the same money twice when two people act at the same moment', async () => {
    const { m, line } = await owing(100); await mb.createReceipt(t.ctx, { memberId: m.id, amount: 100, method: 'other' }); await mb.detachPayment(t.ctx, line.id, 40, 'ZZTEST');
    const both = await Promise.allSettled([mb.applyCredit(t.ctx, m.id, line.id, 40), t.act(t.ctx, 'request_member_refund', { member_id: m.id, amount: 40, method: 'check', reason: 'ZZTEST' }), mb.applyCredit(t.ctx, m.id, line.id, 40)]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1); expect((await account(m.id)).unapplied_credit).toBe(0);
    const { m: b } = await owing(60); const card = await pay.startPayment(t.ctx, { memberId: b.id, amount: 60, source: 'staff' }); const token = String(card.transaction.link_token);
    await Promise.all([1, 2, 3].map(() => pay.completeLinkPayment(token, { ok: true }))); expect(await account(b.id)).toMatchObject({ owes: 0, unapplied_credit: 0 }); expect((await mb.listReceipts(t.ctx, { memberId: b.id })).receipts).toHaveLength(1);
    // Two servers taking the same automatic payment.
    const { m: c } = await owing(90); const kept = await pay.addMethod(t.ctx, { memberId: c.id, consented: true, consentHow: 'ZZTEST in person' }); await pay.createPlan(t.ctx, { memberId: c.id, methodId: kept.id, total: 90, installment: 30, frequency: 'monthly', startDate: today, consented: true });
    await Promise.all([pay.runDuePlans(t.ctx), pay.runDuePlans(t.ctx)]); expect((await account(c.id)).owes).toBe(60);
  });

  it('a payment link says only who is paid until the date of birth is right, works once, and closes after five wrong answers', async () => {
    const { m } = await owing(70);
    const start = async () => { const s = await pay.startPayment(t.ctx, { memberId: m.id, amount: 30, source: 'text_link' }); return String(s.transaction.link_token); };
    const token = await start(); const shown = await pay.publicPayment(token); expect({ ...shown, row: null }).toEqual({ agency: 'ZZTEST Services', amount: null, needs_check: true, status: 'pending', test: true, row: null });
    expect(await pay.provePayer(token, '1970-05-03')).toEqual({ left: 4 }); const ok = await pay.provePayer(token, '1970-05-02') as { key: string }; expect((await pay.publicPayment(token, ok.key)).amount).toBe(30); expect((await pay.publicPayment(token, 'wrong')).amount).toBeNull();
    // Declined: nothing is taken, and one fresh page for the same person.
    await pay.completeLinkPayment(token, { ok: false }); expect((await pay.publicPayment(token)).status).toBe('pending'); expect((await pay.publicPayment(token, ok.key)).status).toBe('failed'); await expect(pay.tryAgain(token, 'wrong')).rejects.toThrow('date of birth');
    const again = await pay.tryAgain(token, ok.key); expect(again.url).not.toContain(token); expect((await pay.tryAgain(token, ok.key)).url).toBe(again.url); const second = again.url.split('/pay/')[1]!; await pay.completeLinkPayment(second, { ok: true }); await pay.completeLinkPayment(second, { ok: true }); expect((await account(m.id)).owes).toBe(40);
    const shut = await start(); for (const left of [4, 3, 2, 1]) expect(await pay.provePayer(shut, '1999-01-01')).toEqual({ left }); expect(await pay.provePayer(shut, '1999-01-01')).toEqual({ closed: true }); expect(await pay.provePayer(shut, '1970-05-02')).toEqual({ closed: true }); expect(await pay.completeLinkPayment(shut, { ok: true })).toEqual({ status: 'locked' });
    const nobody = await owing(20); await t.sql(`update o_member set date_of_birth = null where id = $1`, [nobody.m.id]); await expect(pay.textPayLink(t.ctx, nobody.m.id)).rejects.toThrow('date of birth is not on file');
  });

  it('keeps plans within the limits, and lets the member start and stop one on the website', async () => {
    await mb.saveMemberBillingSettings(t.ctx, { planMinPayment: 20, planMaxMonths: 6, planMinTotal: 50, memberPlans: true }); await expect(mb.saveMemberBillingSettings(t.ctx, { planMaxMonths: 0 })).rejects.toThrow('1 to 60');
    const { m } = await owing(240); const card = await pay.addMethod(t.ctx, { memberId: m.id, consented: true, consentHow: 'ZZTEST' }); const plan = (over: Record<string, unknown>) => pay.createPlan(t.ctx, { memberId: m.id, methodId: card.id, total: 240, installment: 40, frequency: 'monthly', startDate: today, consented: true, ...over } as never);
    await expect(plan({ total: 40 })).rejects.toThrow('starts at $50.00'); await expect(plan({ installment: 10 })).rejects.toThrow('at least $20.00'); await expect(plan({ installment: 30 })).rejects.toThrow('at most 6 months'); expect(pay.planCourse({ total: 240, installment: 40, frequency: 'weekly', startDate: '2026-12-01' })).toEqual({ payments: 6, last: '2027-01-05' });
    const view = { agency: t.ctx.agency, member: m, viewer: { kind: 'member', memberId: m.id }, self: true, scopes: ['billing'], today, ip: '', actorName: 'ZZTEST member', lang: 'en', preview: false } as never;
    expect(await portal.portalPlan(view)).toMatchObject({ can_start: true, balance: 240, plan: null, limits: { min_payment: 20, max_months: 6, min_total: 50 } }); const ask = { installment: 60, frequency: 'monthly' as const, start_date: today };
    expect(await portal.portalPlanCheck(view, ask)).toMatchObject({ total: 240, payments: 4, consent_text: expect.stringContaining('$60.00 every month') }); const own = await portal.portalAddCard(view, true); await expect(portal.portalStartPlan(view, { ...ask, method_id: own.id, consented: false })).rejects.toThrow('must agree');
    const made = await portal.portalStartPlan(view, { ...ask, method_id: own.id, consented: true }); expect(await t.read('payment_plan', made.id)).toMatchObject({ status: 'active', consent_how: 'By the member on the member website' }); expect((await portal.portalPlan(view)).plan).toMatchObject({ number: made.number, installment: 60 });
    await portal.portalStopPlan(view, made.id); expect(await t.read('payment_plan', made.id)).toMatchObject({ status: 'cancelled', end_reason: 'Stopped. By the member on the member website.' }); const other = await owing(100); await expect(portal.portalStopPlan({ ...(view as object), member: other.m } as never, made.id)).rejects.toThrow();
  });

  it('keeps a member’s own money out of the payers’ figures, and money moved to credit and back out of the statement', async () => {
    const { m, line } = await owing(80); const receipt = await mb.createReceipt(t.ctx, { memberId: m.id, amount: 80, method: 'cash' }); const { payerFigures } = await import('../../src/modules/billing/open-balance.js');
    expect(await payerFigures(t.ctx, m.id)).toEqual({ billed: 0, paid: 0, owes: 0 }); expect((await mb.tillFor(t.ctx, {})).receipts.find((r) => r.id === receipt.id)?.member).toMatchObject({ id: m.id });
    await mb.detachPayment(t.ctx, line.id, 30, 'ZZTEST wrong charge'); const { buildStatement } = await import('../../src/modules/billing/statements.js'); expect((await buildStatement(t.ctx, m.id)).payments).toEqual([expect.objectContaining({ amount: 80 })]);
  });

  it('makes a receipt, a statement and a superbill as files, and shows the member only their own', async () => {
    const { m } = await owing(100); const receipt = await mb.createReceipt(t.ctx, { memberId: m.id, amount: 60, method: 'check', reference: 'ZZ77' }); const papers = await import('../../src/modules/billing/member-papers.js'); const stm = await import('../../src/modules/billing/statements.js');
    const isPdf = (p: { bytes: Buffer; name: string }) => { expect(p.bytes.subarray(0, 5).toString()).toBe('%PDF-'); return p.name; };
    expect(isPdf(await papers.receiptPdf(t.ctx, receipt, 'es'))).toBe(`Recibo ${receipt.number}.pdf`); expect(isPdf(await papers.statementPdf(t.ctx, await stm.buildStatement(t.ctx, m.id), null))).toBe('Statement preview.pdf'); expect(isPdf(await papers.superbillPdf(t.ctx, await stm.superbill(t.ctx, m.id, { from: '2026-11-01', to: '2026-11-30' })))).toBe('Superbill 2026-11-01 to 2026-11-30.pdf');
    const see = (member: { id: string }) => ({ agency: t.ctx.agency, member, viewer: { kind: 'member', memberId: member.id }, self: true, scopes: ['billing'], today, ip: '', actorName: 'ZZTEST', lang: 'en', preview: false }) as never; const view = see(m);
    expect(await portal.portalBilling(view)).toMatchObject({ superbill: true, receipts: [{ id: receipt.id, amount: 60 }] }); isPdf(await portal.portalReceiptPdf(view, receipt.id)); isPdf(await portal.portalSuperbill(view, { from: '2026-11-01', to: '2026-11-30' }));
    await expect(portal.portalSuperbill(view, { from: '2020-01-01', to: '2026-11-30' })).rejects.toThrow('two years'); const other = await owing(10); await expect(portal.portalReceiptPdf(see(other.m), receipt.id)).rejects.toThrow();
    const run = await stm.statementRun(t.ctx, { memberIds: [m.id], make: true }); await stm.deliverStatement(t.ctx, run.due[0]!.statement_id!, 'portal'); isPdf(await portal.portalStatementPdf(view, run.due[0]!.statement_id!));
  });
});
