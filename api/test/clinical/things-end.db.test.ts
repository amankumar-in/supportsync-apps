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

  it('freezes an unsigned note only after its author was told days before, in one notice', async () => {
    await q(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{clinical}', '{"noteFreezeDays": 5}') where id = $1`, [admin.agency.id]);
    const ctx = { ...admin, agency: { ...admin.agency, settings: { ...admin.agency.settings, clinical: { noteFreezeDays: 5 } } } } as Ctx;
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) ids.push((await s.engine.createRecord(admin, 'note', { member_id: member, type: 'administrative', service_date: '2026-01-05', author_id: cm.user.id, status: 'draft' }, { system: true, skipHooks: true, incomplete: true })).id);
    const rules = await import('../../src/modules/clinical/note-rules.js');
    expect(await rules.freezeOverdue(ctx)).toBe(0);
    const told = await q<{ title: string }>(`select title from notification where user_id = $1 and title like '%frozen%'`, [cm.user.id]);
    expect(told.map((t) => t.title)).toEqual(['2 unsigned notes will be frozen soon']);
    expect(await rules.freezeOverdue(ctx)).toBe(0);
    await q(`update o_note set freeze_warned_at = freeze_warned_at - interval '4 days' where id = any($1::uuid[])`, [ids]);
    expect(await rules.freezeOverdue(ctx)).toBe(2);
  });

  it('tells the author once when a note is past the time to sign, and the supervisor later', async () => {
    const note = (await s.engine.createRecord(admin, 'note', { member_id: member, type: 'administrative', service_date: '2026-02-05', author_id: cm.user.id, status: 'draft' }, { system: true, skipHooks: true, incomplete: true })).id;
    await q(`update o_note set sign_due_at = now() - interval '1 day' where id = $1`, [note]);
    const rules = await import('../../src/modules/clinical/note-rules.js');
    const heard = async () => (await q<{ title: string }>(`select title from notification where user_id = $1 and title like '%past the time to sign'`, [cm.user.id])).length;
    await rules.remindUnsigned(admin);
    expect(await heard()).toBe(1);
    await rules.remindUnsigned(admin);
    expect(await heard()).toBe(1);
    await q(`update o_note set sign_due_at = now() - interval '5 days' where id = $1`, [note]);
    await rules.remindUnsigned(admin);
    const [row] = await q<{ up: string | null }>(`select unsigned_escalated_at::text as up from o_note where id = $1`, [note]);
    expect(row!.up).toBeTruthy();
    expect(await heard()).toBe(1);
  });

  it('asks about coverage that is ending, 30 days and again 7 days before', async () => {
    const payer = (await s.engine.createRecord(admin, 'payer', { name: 'ZZTEST Ending plan', payer_id: 'ZZ009', type: 'medi_cal_mcp' }, { system: true })).id;
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const cov = (await s.engine.createRecord(admin, 'coverage', { member_id: member, payer_id: payer, status: 'active', priority: 'primary', end_date: day(20), end_reason: 'Plan change' }, { system: true, skipHooks: true, incomplete: true })).id;
    const { tellEndingCoverage } = await import('../../src/modules/eligibility/coverage-ending.js');
    const open = async () => (await q<{ source_key: string }>(`select source_key from o_task where source_key like $1 and status not in ('done','cancelled')`, [`coverage:${cov}:%`])).map((t) => t.source_key.split(':').at(-1));
    await tellEndingCoverage(admin); await tellEndingCoverage(admin);
    expect(await open()).toEqual(['30']);
    await q(`update o_coverage set end_date = $2 where id = $1`, [cov, day(5)]);
    await tellEndingCoverage(admin);
    expect(await open()).toContain('7');
  });
});
