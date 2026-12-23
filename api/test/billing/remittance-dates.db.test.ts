// A payment date can lie in the future: it is not the day a remittance came in, and no last day counts from it when an earlier date is known. Items stored under the
// old rule are recalculated once; a last day that a person set stays. Every person, payer and amount is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('remittance dates', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let dates: typeof import('../../src/modules/billing/remittance-dates.js'); let cal: typeof import('../../src/modules/workflow/calendar.js');
  let ctx: import('../../src/lib/context.js').Ctx; let base: Record<string, string> = {};
  const make = async (object: string, data: Record<string, unknown>) => String((await engine.createRecord(ctx, object, data, { system: true, skipHooks: true, incomplete: true })).id);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    dates = await import('../../src/modules/billing/remittance-dates.js'); cal = await import('../../src/modules/workflow/calendar.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const agency = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Remit Dates', slug: `zztest-remit-${Date.now()}`, timezone: 'America/Los_Angeles' }); ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agency.id);
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'Remit', date_of_birth: '1980-01-01' }); const payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }); const contract = await make('payer_contract', { payer_id: payer, name: 'ZZTEST Contract', dispute_days: 180, appeal_days: 90 });
    base = { member, payer, contract };
  }, 120_000);
  afterAll(async () => { await db?.pool.end(); });

  it('takes the earliest known date', () => {
    expect(dates.remittanceDay({ issued_on: null, received_on: '2026-12-20', payment_date: '2026-12-30' })).toBe('2026-12-20'); expect(dates.remittanceDay({ issued_on: '2026-12-17', received_on: '2026-12-22', payment_date: '2026-12-18' })).toBe('2026-12-17'); expect(dates.remittanceDay({ payment_date: '2026-12-18' })).toBe('2026-12-18'); expect(dates.remittanceDay({})).toBeNull();
  });

  it('recalculates stored items once, and leaves a last day a person set', async () => {
    // As it was stored: received on Dec 20, paid on Dec 30, and the last days counted from Dec 30.
    const remit = await make('remittance', { payer_id: base.payer, payment_date: '2026-12-30', total_paid: 0 }); await db.query(`update o_remittance set created_at = '2026-12-21T04:00:00Z', received_on = null where id = $1`, [remit]);
    const item = async (deadline: string, status = 'open', charge = true) => { const claim = await make('claim', { member_id: base.member, payer_id: base.payer, contract_id: base.contract }); if (charge) await make('service_line', { member_id: base.member, payer_id: base.payer, claim_id: claim, contract_id: base.contract, service_date: '2026-11-03' }); const line = await make('remittance_line', { remittance_id: remit, claim_id: claim }); return make('work_item', { type: 'underpayment', status, claim_id: claim, member_id: base.member, payer_id: base.payer, remittance_line_id: line, received_on: '2026-12-30', deadline }); };
    const wrong = cal.addCalendarDays('2026-12-30', 90); const counted = await item(wrong); const byHand = await item('2027-01-15'); const done = await item(wrong, 'resolved'); const noCharge = await item(cal.addCalendarDays('2026-12-30', 180), 'open', false);
    await dates.repairRemittanceDates(); const read = async (id: string) => { const [r] = await db.query<any>(`select to_char(received_on, 'YYYY-MM-DD') as received, to_char(notice_on, 'YYYY-MM-DD') as notice, to_char(deadline, 'YYYY-MM-DD') as deadline, deadline_basis as basis from o_work_item where id = $1`, [id]); return r; };
    // 8 PM in California on Dec 20.
    expect(await read(counted)).toMatchObject({ received: '2026-12-20', notice: '2026-12-20', deadline: cal.addCalendarDays('2026-12-20', 90) }); expect((await read(counted)).basis).toContain('90 days from'); expect((await read(byHand)).deadline).toBe('2027-01-15'); expect((await read(done)).deadline).toBe(wrong); expect((await read(noCharge)).deadline).toBe(cal.addCalendarDays('2026-12-20', 180));
    await db.query(`update o_work_item set deadline = '2027-02-01' where id = $1`, [counted]); await dates.repairRemittanceDates(); expect((await read(counted)).deadline).toBe('2027-02-01');
  });
});
