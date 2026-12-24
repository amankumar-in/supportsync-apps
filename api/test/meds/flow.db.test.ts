// Medications and orders end to end with fictional people: an order is signed, checked and given, stock is counted by two people,
// and a lab order is followed to a reviewed result.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { OrderInput } from '../../src/modules/meds/med-orders.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('medications and orders', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let med: typeof import('../../src/modules/meds/med-orders.js'); let doses: typeof import('../../src/modules/meds/doses.js'); let supply: typeof import('../../src/modules/meds/supply.js'); let rec: typeof import('../../src/modules/meds/record.js'); let orders: typeof import('../../src/modules/meds/clinical-orders.js'); let work: typeof import('../../src/modules/meds/work.js'); let settings: typeof import('../../src/modules/meds/settings.js');
  let admin: Ctx; let nurse: Ctx; let nurse2: Ctx; let doctor: Ctx; let boss: Ctx; let worker: Ctx; let agencyId: string; let program: string; let adult: string; let child: string; let daily: string; let prn: string; let bottle: string;
  const get = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const time = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const step = async (ctx: Ctx, id: string, key: string, v: Record<string, unknown> = {}) => (await med.runMedStep(ctx, id, key, v, await settings.medSettings(agencyId))).record;
  const task = async (key: string) => (await db.query<{ status: string; assignee_id: string }>(`select status, assignee_id from o_task where agency_id = $1 and source_key = $2 order by created_at desc limit 1`, [agencyId, key]))[0];
  const base = (over: Partial<OrderInput> = {}): OrderInput => ({ member_id: adult, program_id: program, name: 'Zztestolol', strength: '10 mg', route: 'by_mouth', dose_amount: 1, dose_unit: 'tablet', indication: 'Blood pressure', schedule: 'scheduled', times: ['08:00', '20:00'], repeat: 'daily', start_at: '2026-10-05T14:00:00Z', method: 'staff', origin: 'staff', prescriber_id: doctor.user.id, ordered_on: '2026-10-05', ...over });
  const give = (ctx: Ctx, over: Record<string, unknown>) => doses.recordDose(ctx, { order_id: daily, outcome: 'given', ...over } as Parameters<typeof doses.recordDose>[1]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    med = await import('../../src/modules/meds/med-orders.js'); doses = await import('../../src/modules/meds/doses.js'); supply = await import('../../src/modules/meds/supply.js'); rec = await import('../../src/modules/meds/record.js'); orders = await import('../../src/modules/meds/clinical-orders.js'); work = await import('../../src/modules/meds/work.js'); settings = await import('../../src/modules/meds/settings.js');
    const { buildApp } = await import('../../src/app.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-meds-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Meds Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]); const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin'); nurse = await person('Nurse', 'nurse'); nurse2 = await person('Second', 'nurse'); doctor = await person('Doctor', 'prescriber'); boss = await person('Boss', 'supervisor'); worker = await person('Worker', 'care_manager');
    time('2026-10-05T14:00:00Z'); // 7:00 AM in Los Angeles
    program = (await engine.createRecord(admin, 'program', { name: 'ZZTEST Residential', code: 'ZZRES', type: 'other' }, { system: true })).id;
    adult = (await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Adult', date_of_birth: '1980-01-01', care_manager_id: worker.user.id }, { system: true })).id;
    child = (await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Child', date_of_birth: '2016-01-01', care_manager_id: worker.user.id }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('stays off until an administrator sets the times', async () => {
    await expect(med.createMedOrder(nurse, base())).rejects.toThrow(/off/); await expect(settings.saveMeds(boss, { on: true })).rejects.toThrow(/administrator/); await expect(settings.saveMeds(admin, { on: true, programs: [program] })).rejects.toThrow(/Dose on-time window \(before and after\) is required/);
    expect(await settings.saveMeds(admin, { on: true, programs: [program], before_minutes: 60, after_minutes: 60, follow_up_minutes: 60, phone_sign_days: 5 })).toMatchObject({ on: true });
    expect(admin.can('orders.sign')).toBe(false); expect(nurse.can('meds.inject')).toBe(true); expect(nurse.can('orders.sign')).toBe(false);
  });

  it('needs the prescriber’s signature and a second person before a dose', async () => {
    await expect(med.createMedOrder(worker, base())).rejects.toThrow(/role/); await expect(med.createMedOrder(nurse, base({ prescriber_id: boss.user.id }))).rejects.toThrow(/prescriber/);
    const o = await med.createMedOrder(nurse, base()); daily = o.id; expect(o).toMatchObject({ status: 'unsigned', directions: '1 tablet, by mouth, every day at 8:00 AM and 8:00 PM' }); expect(await task(`med_order:${o.id}:sign`)).toMatchObject({ assignee_id: doctor.user.id });
    await expect(step(nurse, daily, 'sign')).rejects.toThrow(/not open/); await step(doctor, daily, 'sign'); expect(await task(`med_order:${daily}:sign`)).toMatchObject({ status: 'done' }); expect((await task(`med_order:${daily}:check`))!.assignee_id).not.toBe(nurse.user.id);
    await expect(give(nurse, { due_at: '2026-10-05T15:00:00.000Z' })).rejects.toThrow(/not been confirmed/); await expect(step(nurse, daily, 'check', { matches: true })).rejects.toThrow(/not open/); await expect(step(nurse2, daily, 'check', {})).rejects.toThrow(/required/);
    expect(await step(nurse2, daily, 'check', { matches: true })).toMatchObject({ status: 'active', checked_by: nurse2.user.id });
    const active = await get('med_order', daily); expect(await get('medication', String(active.medication_id))).toMatchObject({ name: 'Zztestolol', status: 'active', frequency: 'every day at 8:00 AM and 8:00 PM' });
    await expect(engine.updateRecord(admin, 'med_order', daily, { dose_amount: 5 })).rejects.toThrow(/cannot be changed/); await expect(engine.deleteRecord(admin, 'med_order', daily)).rejects.toThrow(/can’t be deleted/);
  });

  it('records a dose once, on time or with a reason', async () => {
    time('2026-10-05T15:10:00Z'); const due_at = '2026-10-05T15:00:00.000Z';
    await expect(give(worker, { due_at })).rejects.toThrow(/role/); await expect(give(nurse, { due_at: '2026-10-05T16:00:00.000Z' })).rejects.toThrow(/no dose/);
    const both = await Promise.allSettled([give(nurse, { due_at }), give(nurse2, { due_at })]); expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1); expect(String((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message)).toMatch(/already recorded/);
    time('2026-10-06T05:00:00Z'); await expect(give(nurse, { due_at: '2026-10-06T03:00:00.000Z' })).rejects.toThrow(/early or late/); await expect(give(nurse, { due_at: '2026-10-06T03:00:00.000Z', outcome: 'refused' })).rejects.toThrow(/Reason/);
    const refused = await give(nurse, { due_at: '2026-10-06T03:00:00.000Z', outcome: 'refused', reason: 'Felt sick' }); await doses.recordObserved(nurse, refused.id, 'Resting'); await expect(doses.recordObserved(nurse, refused.id, 'Again')).rejects.toThrow(/already/);
    // Corrected, then recorded again.
    await expect(doses.correctDose(worker, refused.id, 'x')).rejects.toThrow(/role/); await doses.correctDose(nurse, refused.id, 'Wrong member'); const again = await give(nurse, { due_at: '2026-10-06T03:00:00.000Z', reason: 'Took it after all' }); expect(again.late_entry).toBe(false);
    expect(await get('med_dose', refused.id)).toMatchObject({ corrected: true, correct_reason: 'Wrong member' });
  });

  it('shows what is due, overdue and waiting', async () => {
    time('2026-10-06T15:00:00Z'); const today = async () => (await doses.pass(nurse, { day: '2026-10-06', program_id: null })).members[0]!; expect((await today()).scheduled.map((d) => d.state)).toEqual(['due', 'later']);
    time('2026-10-06T16:30:00Z'); expect(await today()).toMatchObject({ overdue: 1, later: 1 }); expect((await doses.pass(worker, { day: '2026-10-06', program_id: null })).members).toHaveLength(1);
    time('2026-10-07T15:00:00Z'); await work.runMedsDay(agencyId); expect(await task(`med_order:${daily}:unrecorded:2026-10-06`)).toMatchObject({ status: 'open' });
    const r = await rec.reports(nurse, '2026-10-05', '2026-10-06'); expect(r.members[0]).toMatchObject({ due: 4, on_time: 1, off_time: 1, not_recorded: 2 }); expect(r.not_recorded).toHaveLength(2);
  });

  it('keeps an as-needed dose inside the order’s limits and asks about its effect', async () => {
    const o = await med.createMedOrder(nurse, base({ name: 'Zztestofen', schedule: 'prn', times: null, prn_symptoms: 'headache', prn_min_hours: 6, prn_max_doses: 2, origin: 'phone', prescriber_id: null, prescriber_name: 'Dr. Zztest Outside', read_back: true, start_at: '2026-10-07T15:00:00Z', ordered_on: '2026-10-07' })); prn = o.id;
    expect(o).toMatchObject({ status: 'unchecked' }); expect(await task(`med_order:${prn}:signed_copy`)).toMatchObject({ status: 'open' }); await step(nurse2, prn, 'check', { matches: true });
    time('2026-10-07T16:00:00Z'); await expect(give(nurse, { order_id: prn })).rejects.toThrow(/Symptoms/); const dose = await give(nurse, { order_id: prn, symptoms: 'Headache 6 of 10' });
    time('2026-10-07T18:00:00Z'); await expect(give(nurse, { order_id: prn, symptoms: 'Headache' })).rejects.toThrow(/Too soon/); await work.runMedsNow(agencyId); expect(await task(`med_dose:${dose.id}:effect`)).toMatchObject({ status: 'open', assignee_id: nurse.user.id });
    await doses.recordEffect(nurse, dose.id, { effect: 'effective', note: 'Gone' }); expect(await task(`med_dose:${dose.id}:effect`)).toMatchObject({ status: 'done' });
    time('2026-10-07T22:30:00Z'); await give(nurse, { order_id: prn, symptoms: 'Headache' }); time('2026-10-08T05:00:00Z'); await expect(give(nurse, { order_id: prn, symptoms: 'Headache' })).rejects.toThrow(/no more than 2/);
    await step(nurse, prn, 'signed_copy', { on: '2026-10-07' }); expect(await task(`med_order:${prn}:signed_copy`)).toMatchObject({ status: 'done' });
  });

  it('warns about an allergy and asks for authority for a child', async () => {
    await engine.createRecord(nurse, 'allergy', { member_id: child, allergen: 'Zztestapine', reaction: 'Rash', status: 'active' }); const o = base({ member_id: child, name: 'Zztestapine 5 mg', med_class: 'psychotropic', method: 'family' });
    await expect(med.createMedOrder(nurse, o)).rejects.toThrow(/Authorization/); await expect(med.createMedOrder(nurse, { ...o, authorization: 'court_order', authorization_on: '2026-10-01' })).rejects.toThrow(/Allergy on the chart/);
    const made = await med.createMedOrder(nurse, { ...o, authorization: 'emergency', authorization_on: '2026-10-05', override_reason: 'Prescriber confirmed' }); expect(await task(`med_order:${made.id}:authorization`)).toMatchObject({ status: 'open' }); // Given at home: shown to staff, never late or due for them.
    await db.query(`update o_med_order set status = 'active' where id = $1`, [made.id]); const now_ = clock.now(); time('2026-10-09T06:00:00Z'); const home = (await doses.pass(nurse, { day: '2026-10-08', program_id: null })).members.find((m) => m.id === child); expect(home).toMatchObject({ overdue: 0, due: 0 }); expect(new Set(home!.scheduled.map((x) => x.state))).toEqual(new Set(['home'])); time(now_.toISOString()); await db.query(`update o_med_order set status = $2 where id = $1`, [made.id, made.status]);
    await step(nurse, made.id, 'cancel', { reason: 'Entered by mistake' }); expect(await get('med_order', made.id)).toMatchObject({ status: 'cancelled' });
  });

  it('counts a controlled substance with a second person who confirms it', async () => {
    time('2026-10-08T15:00:00Z'); const c = await med.createMedOrder(nurse, base({ name: 'Zztestazepam', controlled_schedule: '4', times: ['08:00'], start_at: '2026-10-08T14:00:00Z', ordered_on: '2026-10-08' })); await step(doctor, c.id, 'sign'); await step(nurse2, c.id, 'check', { matches: true });
    const received = { member_id: adult, order_id: c.id, program_id: program, name: 'Zztestazepam', strength: '10 mg', unit: 'tablet', controlled_schedule: '4', quantity: 10, received_on: '2026-10-08', expires_on: '2027-10-01' };
    await expect(supply.receive(nurse, received)).rejects.toThrow(/Second person/); await expect(supply.receive(nurse, { ...received, second_id: nurse.user.id })).rejects.toThrow(/someone else/); bottle = (await supply.receive(nurse, { ...received, second_id: nurse2.user.id })).id;
    const waiting = await doses.waitingForMe(nurse2); expect(waiting).toHaveLength(1); await expect(supply.witness(nurse, 'movement', String(waiting[0]!.id), true, null)).rejects.toThrow(/Only the second person/); await supply.witness(nurse2, 'movement', String(waiting[0]!.id), true, null); expect(await doses.waitingForMe(nurse2)).toHaveLength(0);
    const due_at = '2026-10-08T15:00:00.000Z'; await expect(give(nurse, { order_id: c.id, due_at })).rejects.toThrow(/container/); const d = await give(nurse, { order_id: c.id, due_at, supply_id: bottle }); expect(Number((await get('med_supply', bottle)).on_hand)).toBe(9);
    await doses.correctDose(nurse, d.id, 'Wrong time'); expect(Number((await get('med_supply', bottle)).on_hand)).toBe(10); await give(nurse, { order_id: c.id, due_at, supply_id: bottle, wasted: 1, second_id: nurse2.user.id }); expect(Number((await get('med_supply', bottle)).on_hand)).toBe(8);
    // One tablet is missing at the count.
    const sheet = await supply.countSheet(nurse, program, null); expect(sheet[0]).not.toHaveProperty('on_hand'); const lines = [{ supply_id: bottle, counted: 7 }];
    expect(await supply.saveCount(nurse, { program_id: program, second_id: nurse2.user.id, lines, recounted: false })).toEqual({ recount: [bottle] }); const saved = await supply.saveCount(nurse, { program_id: program, second_id: nurse2.user.id, lines, recounted: true }) as { count: { id: string } };
    await expect(supply.confirmCount(nurse, saved.count.id, true, null)).rejects.toThrow(/Only the second/); await supply.confirmCount(nurse2, saved.count.id, true, null); expect(await get('med_count', saved.count.id)).toMatchObject({ status: 'difference' }); expect(Number((await get('med_supply', bottle)).on_hand)).toBe(8);
    await expect(supply.resolveCount(nurse, saved.count.id, 'x')).rejects.toThrow(/Someone other/); await supply.resolveCount(boss, saved.count.id, 'Dropped tablet found and logged'); expect(Number((await get('med_supply', bottle)).on_hand)).toBe(7); expect(await task(`med_count:${saved.count.id}:resolve`)).toMatchObject({ status: 'done' });
    await expect(supply.moveSupply(nurse, bottle, { type: 'returned', quantity: 8, reason: 'x', second_id: nurse2.user.id })).rejects.toThrow(/not enough/); await supply.moveSupply(boss, bottle, { type: 'destroyed', quantity: 7, reason: 'Order stopped', second_id: nurse2.user.id }); expect(await get('med_supply', bottle)).toMatchObject({ status: 'destroyed' });
  });

  it('replaces a changed order, holds, stops, and notices the list changing elsewhere', async () => {
    const o = await med.createMedOrder(nurse, base({ replaces_id: daily, dose_amount: 2, start_at: '2026-10-09T14:00:00Z', ordered_on: '2026-10-08' })); await step(doctor, o.id, 'sign'); await step(nurse2, o.id, 'check', { matches: true });
    const old = await get('med_order', daily); expect(old).toMatchObject({ status: 'replaced', replaced_by_id: o.id }); const now2 = await get('med_order', o.id); expect(now2.medication_id).toBe(old.medication_id); expect(await task(`med_order:${o.id}:changed`)).toBeUndefined();
    await step(nurse, o.id, 'hold', { from: '2026-10-09T14:00:00Z', until: '2026-10-10T14:00:00Z', directed_by: 'Dr. Zztest', reason: 'Low blood pressure' }); time('2026-10-09T15:00:00Z'); await work.runMedsNow(agencyId); expect(await get('med_order', o.id)).toMatchObject({ status: 'held' }); await expect(give(nurse, { order_id: o.id, due_at: '2026-10-09T15:00:00.000Z' })).rejects.toThrow(/hold/);
    time('2026-10-10T15:00:00Z'); await work.runMedsNow(agencyId); expect(await get('med_order', o.id)).toMatchObject({ status: 'active' });
    await engine.updateRecord(nurse, 'medication', String(now2.medication_id), { dose: '3 tablets' }); await expect.poll(async () => (await task(`med_order:${o.id}:changed`))?.status).toBe('open');
    await step(nurse, o.id, 'stop', { at: '2026-10-10T15:00:00Z', directed_by: 'Dr. Zztest', reason: 'No longer needed', list: true }); expect(await get('medication', String(now2.medication_id))).toMatchObject({ status: 'stopped' });
    const month = await rec.marMonth(nurse, adult, '2026-10'); expect(month.lines.length).toBeGreaterThan(3); expect((await rec.marPdf(nurse, adult, '2026-10', false)).subarray(0, 4).toString()).toBe('%PDF'); expect((await rec.marPdf(nurse, adult, '2026-10', true)).length).toBeGreaterThan(1000);
  });

  it('follows a lab order to a reviewed result', async () => {
    const line = { test_name: 'ZZ Glucose', value: '520', unit: 'mg/dL', reference_range: '70-99', flag: 'critical' }; const input = { member_id: adult, type: 'lab', priority: 'routine', items: [{ name: 'ZZ Glucose' }], diagnosis_ids: [], fasting: true, ordered_by: doctor.user.id, ordered_on: '2026-10-10', responsible_id: worker.user.id, collect_here: true, repeat_every: 1, repeat_unit: 'month' as const, repeat_until: '2026-12-31' };
    await expect(orders.createOrder(worker, { ...input, ordered_by: nurse.user.id })).rejects.toThrow(/sign orders/); const o = await orders.createOrder(worker, input); await expect(orders.enterResults(worker, o.id, { lines: [line], status: 'final', resulted_on: '2026-10-10' })).rejects.toThrow(/cannot be entered/);
    await orders.runOrderStep(doctor, o.id, 'sign', {}); await expect(orders.specimenLabels(worker, o.id)).rejects.toThrow(/collection/); await orders.runOrderStep(worker, o.id, 'collect', { collected_at: '2026-10-10T14:30:00Z', specimen: 'Blood', fasted: true }); expect((await orders.specimenLabels(worker, o.id)).bytes.length).toBeGreaterThan(500); expect((await orders.requisition(worker, o.id)).bytes.length).toBeGreaterThan(500);
    await orders.runOrderStep(worker, o.id, 'send', { sent_on: '2026-10-10', sent_how: 'Courier' }); await orders.enterResults(worker, o.id, { lines: [line], status: 'final', resulted_on: '2026-10-10' }); expect(await task(`clinical_order:${o.id}:review`)).toMatchObject({ assignee_id: doctor.user.id });
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 order by created_at desc limit 1`, [agencyId, doctor.user.id]); expect(`${note!.title} ${note!.body}`).not.toMatch(/glucose|520|zztest/i);
    await expect(orders.reviewResults(worker, o.id, { release: true })).rejects.toThrow(/prescriber/); await expect(orders.reviewResults(doctor, o.id, { release: false })).rejects.toThrow(/not sharing/);
    await orders.reviewResults(doctor, o.id, { release: true, comment: 'Call today', follow_up: 'Call the member', follow_up_by: worker.user.id }); expect(await get('clinical_order', o.id)).toMatchObject({ status: 'completed' });
    await orders.enterResults(worker, o.id, { lines: [{ ...line, value: '120', flag: 'high' }], status: 'corrected', resulted_on: '2026-10-10' }); const rows = await db.query<{ value: string; replaced_by_id: string | null; review: string }>(`select value, replaced_by_id, review from o_lab_result where order_id = $1 order by created_at`, [o.id]); expect(rows[0]!.replaced_by_id).not.toBeNull(); expect(rows[1]).toMatchObject({ value: '120', review: 'needed' }); expect(await get('clinical_order', o.id)).toMatchObject({ status: 'corrected' });
    // The standing order makes the next one, already signed.
    time('2026-11-10T18:00:00Z'); await work.runMedsDay(agencyId); await work.runMedsDay(agencyId); const next = await db.query<{ status: string; ordered_on: string }>(`select status, ordered_on::text as ordered_on from o_clinical_order where standing_id = $1`, [o.id]); expect(next).toEqual([{ status: 'ordered', ordered_on: '2026-11-10' }]);
  });
});
