// What ends does so whether or not anybody opens a page: the server's own daily upkeep, and notices that are given again for a new last day.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('what ends', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let admin: Ctx; let cm: Ctx; let member: string; let payer: string;
  beforeAll(async () => {
    s = await setupAgency('Things end'); admin = await s.person('Ada Admin', 'agency_admin'); cm = await s.person('Cam Manager', 'care_manager');
    await import('../../src/app.js');
    member = (await s.engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Ends', date_of_birth: '1990-01-01' }, { incomplete: true })).id;
    payer = (await s.engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ001', type: 'medi_cal_mcp' }, { system: true })).id;
  }, 180_000);
  afterAll(() => s?.db.pool.end());
  const q = <T>(sql: string, p: unknown[] = []) => s.db.query<T & Record<string, unknown>>(sql, p);

  it('turns a consent to expired and asks for a new one once, without anybody opening a page', async () => {
    const soon = await s.engine.createRecord(admin, 'consent', { member_id: member, type: 'services', signed_on: '2026-01-05', collected_by: cm.user.id }, { system: true, skipHooks: true, incomplete: true });
    await q(`update o_consent set expires_on = current_date + 10, status = 'active' where id = $1`, [soon.id]);
    const over = await s.engine.createRecord(admin, 'consent', { member_id: member, type: 'release_of_information', signed_on: '2025-01-05' }, { system: true, skipHooks: true, incomplete: true });
    await q(`update o_consent set expires_on = current_date - 3, status = 'active' where id = $1`, [over.id]);
    const { upkeepAllAgencies } = await import('../../src/modules/clinical/supervision.js');
    await upkeepAllAgencies();
    // Once a day of the agency: a restart, another look or an opened list does nothing again.
    const { dailyUpkeep } = await import('../../src/modules/clinical/supervision.js'); expect((await dailyUpkeep(admin)).ran).toBe(false);
    const state = async (id: string) => (await q<{ status: string }>(`select status from o_consent where id = $1`, [id]))[0]!.status;
    expect(await state(over.id)).toBe('expired'); expect(await state(soon.id)).toBe('expiring');
    const tasks = () => q<{ id: string; assignee_id: string | null; status: string }>(`select id, assignee_id, status from o_task where source_key = $1`, [`consent_expiry:${soon.id}`]);
    expect((await tasks()).map((t) => t.assignee_id)).toEqual([cm.user.id]);
    // Finished, and it stays finished.
    await q(`update o_task set status = 'done' where source_key = $1`, [`consent_expiry:${soon.id}`]);
    const { consentUpkeep } = await import('../../src/modules/clinical/consents.js'); await consentUpkeep(admin);
    expect(await tasks()).toHaveLength(1);
  });

  it('tells again about an authorization whose last day or units were changed', async () => {
    const a = await s.engine.createRecord(admin, 'authorization', { member_id: member, payer_id: payer, status: 'approved', start_date: '2026-01-01', end_date: '2027-01-31', units_authorized: 10 }, { system: true });
    await q(`update o_authorization set expiry_alert_days = 7, units_alerted_on = current_date where id = $1`, [a.id]);
    await s.engine.updateRecord(admin, 'authorization', a.id, { end_date: '2027-06-30', units_authorized: 40 }, { system: true });
    expect((await q(`select expiry_alert_days, units_alerted_on from o_authorization where id = $1`, [a.id]))[0]).toMatchObject({ expiry_alert_days: null, units_alerted_on: null });
  });

  it('tells who bills a payer that its contract ends, once', async () => {
    const c = await s.engine.createRecord(admin, 'payer_contract', { name: 'ZZTEST Contract', payer_id: payer, effective_from: '2026-01-01', billing_owner_id: admin.user.id }, { system: true, incomplete: true });
    await q(`update o_payer_contract set effective_to = current_date + 20 where id = $1`, [c.id]);
    const { tellEndingContracts } = await import('../../src/modules/billing/contract-ending.js');
    expect(await tellEndingContracts(admin)).toBe(1); expect(await tellEndingContracts(admin)).toBe(0);
  });
});
