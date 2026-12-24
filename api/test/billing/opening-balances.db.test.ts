// Balances taken over from a prior system (MIGR-060): they are owed once, paid, written off by a second person and reversed as entries of the ledger, never billed to a
// Medi-Cal member, and taken back with the change of system only while no money moved on them. Everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('opening balances', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let boss: Ctx; let today: string; let serial = 0; let project: string;
  let mb: typeof import('../../src/modules/billing/member-billing.js'); let posting: typeof import('../../src/modules/billing/posting.js'); let openings: typeof import('../../src/modules/billing/opening-balances.js'); let db: typeof import('../../src/db/client.js');
  beforeAll(async () => {
    t = await billingAgency(url!); mb = await import('../../src/modules/billing/member-billing.js'); posting = await import('../../src/modules/billing/posting.js'); openings = await import('../../src/modules/billing/opening-balances.js'); db = await import('../../src/db/client.js');
    boss = { ...t.approver, can: () => true } as Ctx; today = (await import('../../src/lib/agency-date.js')).agencyToday(t.ctx); await mb.saveMemberBillingSettings(t.ctx, { on: true, classes: ['self_pay'] }); project = await newProject();
  }, 180_000);
  afterAll(async () => { await t?.end(); });

  const newProject = async () => (await t.sql(`insert into mig_project (agency_id, name, source_system, source_zone, lead_id, created_by_name, created_at, updated_at) values ($1,'ZZTEST','ZZTEST OldEHR','America/Los_Angeles','x','x',now(),now()) returning id`, [t.ctx.agency.id]))[0]!.id as string;
  const person = async () => { serial += 1; return t.make('member', { first_name: 'Bruno', last_name: `Zztest Opening${serial}`, date_of_birth: '1970-05-02', status: 'active' }); };
  const item = async (member: string, amount: number, on: string | null, more: Record<string, unknown> = {}) => {
    const i = await t.make('legacy_open_item', { type: 'balance', status: 'open', member_id: member, amount, service_date: on, reference: `OLD-${++serial}`, ...more });
    await t.sql(`insert into mig_record (agency_id, project_id, object, external_id, record_id, run_id, file_id, n, mapping_version, row_hash, action, imported_at) values ($1,$2,'legacy_open_item',$3,$4,gen_random_uuid(),gen_random_uuid(),1,1,'x','created',now())`, [t.ctx.agency.id, project, `X-${serial}`, i.id]); return i;
  };
  const take = () => db.atOnce(() => openings.postOpenings(t.ctx, project, 'ZZTEST OldEHR')); const back = () => db.atOnce(() => openings.takeBackOpenings(t.ctx, project)); const account = (id: string) => mb.memberAccount(t.ctx, id);

  it('is owed once, and takes a payment, a write-off by a second person and their reversals', async () => {
    const m = await person(); const i = await item(m.id, 100, '2026-05-04'); await item(m.id, 40, '2026-05-05', { payer_id: t.payer2.id }); expect(await account(m.id)).toMatchObject({ owes: 0, prior_total: 100 });
    expect(await take()).toBe(1); expect(await take()).toBe(0); expect(await t.read('legacy_open_item', i.id)).toMatchObject({ status: 'resolved', outcome: 'opening_balance' });
    const a = await account(m.id); expect(a).toMatchObject({ owes: 100, prior_total: 0, balance: 100 }); const o = a.lines[0]!; expect(o).toMatchObject({ share: 100, service_date: '2026-05-04', opening: { reference: i.reference, system: 'ZZTEST OldEHR' } });
    const r = await mb.createReceipt(t.ctx, { memberId: m.id, amount: 30, method: 'check', reference: '1001', receivedOn: today }); expect(await account(m.id)).toMatchObject({ owes: 70, unapplied_credit: 0 });
    // No one decides their own request, and what waits is not asked for twice.
    const [w] = await posting.requestWriteOff(t.ctx, { openingId: o.id, amount: 50, reason: 'other', notes: 'ZZTEST small balance' }); await expect(posting.requestWriteOff(t.ctx, { openingId: o.id, amount: 21, reason: 'other', notes: 'ZZTEST again' })).rejects.toThrow('no more than the balance (20.00)');
    expect((await account(m.id)).owes).toBe(70); await expect(posting.decideWriteOff(t.ctx, w!.id, true)).rejects.toThrow('someone else'); await posting.decideWriteOff(boss, w!.id, true); expect((await account(m.id)).owes).toBe(20);
    await posting.reverseWriteOff(boss, w!.id, 'ZZTEST wrong balance'); expect((await account(m.id)).owes).toBe(70); await mb.voidReceipt(t.ctx, r.id, 'ZZTEST returned check'); expect((await account(m.id)).owes).toBe(100);
    // Paid meanwhile: an older request cannot take it below zero.
    const [late] = await posting.requestWriteOff(t.ctx, { openingId: o.id, reason: 'other', notes: 'ZZTEST whole balance' }); await mb.createReceipt(t.ctx, { memberId: m.id, amount: 100, method: 'cash', receivedOn: today }); await expect(posting.decideWriteOff(boss, late!.id, true)).rejects.toThrow('paid part'); expect((await account(m.id)).owes).toBe(0);
    await mb.detachPayment(t.ctx, o.id, 25, 'ZZTEST moved'); expect(await account(m.id)).toMatchObject({ owes: 25, unapplied_credit: 25 }); await mb.applyCredit(t.ctx, m.id, o.id, 25); expect(await account(m.id)).toMatchObject({ owes: 0, unapplied_credit: 0 });
  });

  it('is never billed to a Medi-Cal member, nor when the date is unknown and Medi-Cal is on file', async () => {
    const { member } = await t.member({ auth: false }); await item(member.id, 60, '2026-05-04'); await item(member.id, 15, null); await take(); const a = await account(member.id); expect(a.owes).toBe(0); expect(a.not_billable).toHaveLength(2);
    await expect(mb.createReceipt(t.ctx, { memberId: member.id, amount: 60, method: 'cash', receivedOn: today, applied: [{ lineId: a.not_billable[0]!.id, amount: 60 }] } as never)).rejects.toThrow('Medi-Cal');
  });

  it('stands on the statement and on the member website in the member’s words, and in no revenue of the month', async () => {
    const m = await person(); await item(m.id, 80, '2026-05-04'); await take(); const { buildStatement } = await import('../../src/modules/billing/statements.js'); const s = await buildStatement(t.ctx, m.id); expect(JSON.stringify(s)).toContain('Balance from our previous billing system');
    const { portalBilling } = await import('../../src/modules/billing/portal-billing.js'); const view = (lang: string) => ({ agency: t.ctx.agency, member: m, viewer: { kind: 'member', memberId: m.id }, self: true, scopes: ['billing'], today, ip: '', actorName: 'ZZTEST', lang, preview: false }) as never;
    expect(await portalBilling(view('es'))).toMatchObject({ owes: 80, charges: [{ you_owe: 80, what: 'Saldo de nuestro sistema de facturación anterior' }] });
    const [types] = await t.sql(`select count(*)::int as n from o_service_line where member_id = $1`, [m.id]); expect(types!.n).toBe(0);
  });

  it('becomes credit when the member had money left, and is taken back only while nothing moved', async () => {
    project = await newProject(); const m = await person(); const other = await person(); const credit = await item(m.id, -45, '2026-05-04'); const owed = await item(other.id, 70, '2026-05-04'); expect(await take()).toBe(2); expect(await account(m.id)).toMatchObject({ unapplied_credit: 45, owes: 0 });
    const receipt = await mb.createReceipt(t.ctx, { memberId: other.id, amount: 10, method: 'cash', receivedOn: today }); await expect(back()).rejects.toThrow('can no longer be rolled back'); expect((await account(m.id)).unapplied_credit).toBe(45); await mb.voidReceipt(t.ctx, receipt.id, 'ZZTEST mistake'); await expect(back()).rejects.toThrow('can no longer be rolled back');
    project = await newProject(); const third = await person(); const fresh = await item(third.id, 33, '2026-05-04'); const left = await item(third.id, -5, null); await take(); await back(); expect(await account(third.id)).toMatchObject({ owes: 0, unapplied_credit: 0, prior_total: 28 });
    for (const x of [fresh, left]) expect(await t.read('legacy_open_item', x.id)).toMatchObject({ status: 'open', outcome: null }); expect(await take()).toBe(2); expect(await account(third.id)).toMatchObject({ owes: 33, unapplied_credit: 5 }); await back(); expect(await account(third.id)).toMatchObject({ owes: 0, unapplied_credit: 0 }); expect([credit.id, owed.id]).toHaveLength(2);
  });
});
