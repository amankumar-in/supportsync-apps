// A payment box in a document to sign: paid through the ordinary member payment, and never by a member who owes nothing. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { billingAgency } from '../billing/agency.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a payment while signing', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let esign: typeof import('../../src/modules/documents/esign.js'); let marks: typeof import('../../src/modules/documents/sign-marks.js'); let pay: typeof import('../../src/modules/billing/processor.js'); let mb: typeof import('../../src/modules/billing/member-billing.js');
  let serial = 0;
  beforeAll(async () => {
    t = await billingAgency(url!); esign = await import('../../src/modules/documents/esign.js'); marks = await import('../../src/modules/documents/sign-marks.js'); pay = await import('../../src/modules/billing/processor.js'); mb = await import('../../src/modules/billing/member-billing.js');
    await t.make('service_code', { code: 'H0004', name: 'ZZTEST counseling', member_name: 'Counseling visit', member_name_es: 'Visita de consejería', program_type: 'other', unit_rule: 'per_15_any', status: 'active' });
  }, 180_000);
  afterAll(async () => { await t?.end(); });
  const turnOn = () => mb.saveMemberBillingSettings(t.ctx, { on: true, classes: ['self_pay'], processor: 'test', payLinks: true, payLinkName: 'ZZTEST Services' } as never);
  const person = async () => {
    serial += 1; const m = await t.make('member', { first_name: 'Bruno', last_name: `Zztest Pay${serial}`, date_of_birth: '1970-05-02', status: 'active', phone: `80555504${serial}0`, email: `pay${serial}@example.test`, ok_email: true });
    await t.make('coverage', { member_id: m.id, payer_id: t.payer2.id, member_number_text: `ZP${serial}`, effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' }); return m;
  };
  const owing = async (amount: number) => {
    const m = await person(); const program = await t.make('program', { name: `ZZTEST Counseling P${serial}`, code: `CP${serial}`, type: 'other', status: 'active' });
    const line = (await t.signedNote(m.id, { program_id: program.id, service_date: '2026-11-16', service_code: 'H0004', modifiers: null, author_id: t.chwId, signed_by: t.chwId })).line!; const bill = { financialClass: 'self_pay', amount, reason: 'ZZTEST not covered' } as const;
    // The member has a plan on the day and no claim went to it, so a person has to say that the member is billed all the same.
    await expect(mb.markSelfPay(t.ctx, line.id, bill)).rejects.toThrow('Bill the member anyway'); await mb.markSelfPay(t.ctx, line.id, { ...bill, anyway: true }); return m;
  };
  const request = async (m: any, amount: number, signer: Record<string, unknown> = {}) => {
    const template = await t.make('document_template', { name: `ZZTEST Payment agreement ${++serial}`, kind: 'letter', status: 'active', body: 'I agree to pay.' });
    const signers = [{ kind: 'member', name: `${m.first_name} ${m.last_name}`, email: m.email, member_id: m.id, ...signer }] as any; const r = await esign.createRequest(t.ctx, { templateId: template.id, memberId: m.id, signers });
    const at = { signer: 0, page: 1, x: 0.1, w: 0.3, h: 0.05 }; await esign.saveSetup(t.ctx, r.id, { signers, fields: [{ ...at, type: 'signature', y: 0.3 }, { ...at, type: 'payment', y: 0.4, label: 'First payment', required: true, props: { amount } }] as any }); return r.id as string;
  };

  it('refuses the box while payments are off, for somebody who is not the member, and for money that is not owed under Medi-Cal', async () => {
    const m = await person(); await expect(esign.sendRequest(t.ctx, await request(m, 20))).rejects.toThrow(); await turnOn();
    await expect(esign.sendRequest(t.ctx, await request(m, 20, { kind: 'outside', name: 'Otto Outside', member_id: null, email: 'otto@example.test' }))).rejects.toThrow('works only for a member');
    const covered = await person(); await t.make('coverage', { member_id: covered.id, payer_id: t.payer.id, member_number_text: 'ZMC1', effective_date: '2026-01-01', rank: 1, status: 'active', last_verified_on: '2026-11-01', last_verified_result: 'Active' });
    await expect(esign.sendRequest(t.ctx, await request(covered, 20))).rejects.toThrow('Medi-Cal');
  });

  it('is done only when the processor says it was paid, and prints the amount', async () => {
    const m = await owing(70); const id = await request(m, 70); await esign.sendRequest(t.ctx, id, { quiet: true });
    const [signer] = await t.sql(`select id from sig_signer where request_id = $1`, [id]) as any[]; const [field] = await t.sql(`select id from sig_field where request_id = $1 and type = 'payment'`, [id]) as any[]; const token = (await esign.startInPerson(t.ctx, id, signer.id)).token;
    await expect(marks.publicPay(token, field.id, '')).rejects.toThrow('not open'); await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 't'); await esign.publicDocument(token, '', 't');
    const sign = () => esign.publicSign(token, { method: 'tap', values: { [field.id]: 'Paid $70.00' } } as any, '', 't'); await expect(sign()).rejects.toThrow('First payment');
    const first = await marks.publicPay(token, field.id, ''); expect(first.url).toContain('http'); expect(await marks.publicPay(token, field.id, '')).toEqual(first); expect(await marks.publicPaid(token, field.id)).toEqual({ paid: false }); await expect(sign()).rejects.toThrow('First payment');
    const [row] = await t.sql(`select p.link_token, p.amount from sig_field f join o_processor_transaction p on p.id = f.payment_id where f.id = $1`, [field.id]) as any[]; expect(Number(row.amount)).toBe(70); await pay.completeLinkPayment(row.link_token, { ok: true, label: 'Visa' });
    expect(await marks.publicPaid(token, field.id)).toEqual({ paid: true }); expect(await marks.publicPay(token, field.id, '')).toEqual({ url: null, paid: true });
    expect((await sign()).completed).toBe(true); expect((await t.sql(`select value from sig_field where id = $1`, [field.id]) as any[])[0].value).toBe('Paid $70.00'); expect((await mb.memberAccount(t.ctx, m.id)).owes).toBe(0);
  });
});
