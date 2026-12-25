// Staff time end to end with fictional people: clock in, a meal, a missing clock-out, a correction someone else decides, approval,
// the payroll file, staff time by funding source, and mileage.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('staff time', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let entries: typeof import('../../src/modules/time/entries.js'); let cards: typeof import('../../src/modules/time/cards.js'); let set: typeof import('../../src/modules/time/settings.js'); let reports: typeof import('../../src/modules/time/reports.js');
  let staffTime: typeof import('../../src/modules/time/staff-time.js'); let money: typeof import('../../src/modules/time/expenses.js'); let work: typeof import('../../src/modules/time/work.js');
  let admin: Ctx; let boss: Ctx; let worker: Ctx; let other: Ctx; let trainee: Ctx; let agencyId: string; let plan: string; let program: string;
  /** A December day and time in Los Angeles. */
  const iso = (day: string, hm: string) => new Date(`${day}T${hm}:00-08:00`).toISOString();
  const time = (day: string, hm: string) => clock.setClockOffset(Date.parse(iso(day, hm)) - Date.now());
  const tasks = (key: string) => db.query<{ status: string; assignee_id: string; subject: string }>(`select status, assignee_id, subject from o_task where agency_id = $1 and starts_with(source_key, $2) order by created_at`, [agencyId, key]);
  const dayOf = async (day: string) => (await cards.openCard(worker, worker.user.id, day)).card.days.find((d) => d.day === day)!;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    entries = await import('../../src/modules/time/entries.js'); cards = await import('../../src/modules/time/cards.js'); set = await import('../../src/modules/time/settings.js'); reports = await import('../../src/modules/time/reports.js');
    staffTime = await import('../../src/modules/time/staff-time.js'); money = await import('../../src/modules/time/expenses.js'); work = await import('../../src/modules/time/work.js');
    const { buildApp } = await import('../../src/app.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); await buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-time-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Time Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = async (name: string, role: string): Promise<Ctx> => {
      const email = `${name.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `Zztest ${name}`, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
      const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles[role]]); const permissions = new Set(r!.permissions);
      return { user: { id, name: `Zztest ${name}`, email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await person('Admin', 'agency_admin'); boss = await person('Boss', 'supervisor'); worker = await person('Worker', 'care_manager'); other = await person('Other', 'care_manager'); trainee = await person('Trainee', 'trainee');
    await (await import('../../src/modules/workforce/identity.js')).ensureProfiles(agencyId); await db.query(`update o_staff_profile set supervisor_id = $2 where agency_id = $1 and user_id = $3`, [agencyId, boss.user.id, worker.user.id]);
    program = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', code: 'ZZECM', type: 'ecm' }, { system: true })).id; plan = (await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('is off until a time card manager turns it on, for the people chosen', async () => {
    time('2026-12-07', '08:00'); expect(await entries.clockState(worker)).toEqual({ on: false }); await expect(entries.punch(worker, 'in', {})).rejects.toThrow(/off/);
    await expect(set.saveTimeSettings(boss, { on: true })).rejects.toThrow(/role/); await expect(set.saveTimeSettings(admin, { on: true })).rejects.toThrow(/start date/);
    await set.saveTimeSettings(admin, { on: true, period: 'weekly', period_start: '2026-12-06' }); await expect(entries.punch(worker, 'in', {})).rejects.toThrow(/turn it on for you/);
    await set.savePeople(admin, [worker.user.id, other.user.id, admin.user.id], { clock: true }); await set.savePeople(admin, [worker.user.id], { payroll_id: 'ZZ-7' }); await expect(set.savePeople(admin, [other.user.id], { payroll_id: 'zz-7' })).rejects.toThrow(/Another/);
    await set.saveTimeSettings(admin, { confirm: { key: 'overtime', source: 'ZZTEST counsel' } }); expect((await set.timeSettings(agencyId)).confirmed.overtime!.source).toBe('ZZTEST counsel');
    await set.saveTimeSettings(admin, { overtime: 'federal' }); expect((await set.saveTimeSettings(admin, { overtime: 'california' })).confirmed.overtime).toBeUndefined();
  });

  it('clocks in, out for a meal, and in and out again at the server’s time', async () => {
    time('2026-12-07', '08:00'); const started = await entries.punch(worker, 'in', { comment: 'Opened the office' }); expect(started).toMatchObject({ state: 'work', stale: false });
    expect(Math.abs(Date.parse(started.on ? started.meal_due!.by : '') - Date.parse(iso('2026-12-07', '13:00')))).toBeLessThan(5000);
    await expect(entries.punch(worker, 'in', {})).rejects.toThrow(/already/); time('2026-12-07', '12:45'); await work.runTimeNow(agencyId); await work.runTimeNow(agencyId);
    expect(await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and title = 'Your meal period is due'`, [agencyId, worker.user.id])).toHaveLength(1);
    await entries.punch(worker, 'out'); time('2026-12-07', '13:20'); await entries.punch(worker, 'in'); time('2026-12-07', '18:34'); expect(await entries.punch(worker, 'out', {})).toMatchObject({ state: 'out' });
    const monday = await dayOf('2026-12-07'); expect(monday.entries.map((e) => e.kind)).toEqual(['work', 'work']); expect(monday).toMatchObject({ minutes: 599, hours: { regular: 480, overtime: 119, double: 0 }, meals: [] });
    expect((await cards.openCard(worker, worker.user.id)).history.comments[0]).toMatchObject({ text: 'Opened the office', by_name: 'Zztest Worker' });
    await expect(engine.updateRecord(admin, 'time_entry', monday.entries[0]!.id, { start_at: iso('2026-12-07', '07:00') })).rejects.toThrow(/time card/);
  });

  it('keeps each person to their own card, and supervisors to their team', async () => {
    await expect(cards.openCard(other, worker.user.id)).rejects.toThrow(/own time card/); expect((await cards.openCard(boss, worker.user.id)).can).toMatchObject({ edit: true, approve: false }); expect((await cards.teamCards(boss)).cards.map((c) => c.user_id)).toEqual([worker.user.id]);
    expect((await engine.listRecords(other, 'time_entry', {})).total).toBe(0); expect((await engine.listRecords(boss, 'time_entry', {})).total).toBe(2); expect((await engine.listRecords(worker, 'time_entry', {})).total).toBe(2);
  });

  it('asks for the end of a shift nobody clocked out of', async () => {
    time('2026-12-08', '08:00'); await entries.punch(worker, 'in', {}); time('2026-12-09', '08:00'); expect(await entries.clockState(worker)).toMatchObject({ stale: true, day: '2026-12-08' }); await expect(entries.punch(worker, 'out', {})).rejects.toThrow(/earlier shift/);
    await work.runTimeNow(agencyId); expect(await tasks('time_entry:')).toHaveLength(0); await expect(entries.finishShift(worker, { end_at: iso('2026-12-09', '09:00'), reason: 'Forgot' })).rejects.toThrow(/future/);
    await expect(entries.finishShift(worker, { end_at: iso('2026-12-09', '07:00'), reason: 'Forgot' })).rejects.toMatchObject({ code: 'long_shift' });
    await entries.finishShift(worker, { end_at: iso('2026-12-08', '14:00'), reason: 'Forgot to clock out' });
    const tuesday = await dayOf('2026-12-08'); expect(tuesday).toMatchObject({ minutes: 360, meals: [{ meal: 1, problem: 'missing' }] }); expect(tuesday.entries[0]!.source).toBe('staff');
  });

  it('sends a correction to the supervisor and keeps the old values', async () => {
    const day = '2026-12-09'; time(day, '18:00'); const add = { action: 'add' as const, user_id: worker.user.id, day, start_at: iso(day, '09:00'), end_at: iso(day, '13:00'), reason: 'Site had no internet' };
    expect(await entries.changeTime(worker, add)).toEqual({ applied: false }); await expect(entries.changeTime(worker, add)).rejects.toThrow(/already waiting/); const [r] = (await cards.teamCards(boss)).requests as Array<{ id: string }>; expect((await tasks(`time_request:${r!.id}`))[0]).toMatchObject({ assignee_id: boss.user.id });
    await expect(cards.submitCard(worker, day, true)).rejects.toThrow(/waiting/); await expect(entries.decideRequest(worker, r!.id, { approve: true })).rejects.toThrow(/supervisor/); await entries.decideRequest(boss, r!.id, { approve: true }); expect((await tasks(`time_request:${r!.id}`))[0]).toMatchObject({ status: 'done' });
    const entry = (await dayOf(day)).entries[0]!; await expect(entries.changeTime(boss, { ...add, start_at: iso(day, '10:00'), end_at: iso(day, '12:00'), reason: 'Overlap' })).rejects.toThrow(/overlaps/);
    expect(await entries.changeTime(boss, { action: 'change', entry_id: entry.id, user_id: worker.user.id, day, end_at: iso(day, '14:00'), reason: 'Worked another hour' })).toEqual({ applied: true });
    const h = (await cards.openCard(worker, worker.user.id)).history.changes.filter((c) => c.entry_id === entry.id); expect(h.map((c) => c.action)).toEqual(['add', 'change']); expect((h[1]!.before as { end_at: string }).end_at).toBe(iso(day, '13:00')); expect(h[1]!.by_name).toBe('Zztest Boss');
    await expect(entries.changeTime(other, { ...add, reason: 'x' })).rejects.toThrow(/own time/);
  });

  it('is submitted by the person and approved by someone else, with every meal finding decided', async () => {
    time('2026-12-12', '17:00'); await expect(cards.approveCard(boss, worker.user.id, '2026-12-12')).rejects.toThrow(/meal period/); await expect(cards.submitCard(worker, '2026-12-12', false)).rejects.toThrow(/complete and correct/); await cards.submitCard(worker, '2026-12-12', true);
    expect((await tasks('time_cards:2026-12-06'))[0]).toMatchObject({ assignee_id: boss.user.id, subject: 'Approve time cards' }); await expect(cards.approveCard(worker, worker.user.id, '2026-12-12')).rejects.toThrow(/You can’t approve your own time card/);
    await expect(cards.decideMeal(boss, { user_id: worker.user.id, day: '2026-12-08', premium: false })).rejects.toThrow(/Reason/); await cards.decideMeal(boss, { user_id: worker.user.id, day: '2026-12-08', premium: true }); await cards.approveCard(boss, worker.user.id, '2026-12-12');
    expect((await tasks('time_cards:2026-12-06'))[0]).toMatchObject({ status: 'done' }); const { card, can } = await cards.openCard(worker, worker.user.id, '2026-12-06');
    expect(card).toMatchObject({ status: 'approved', approved_by: 'Zztest Boss', totals: { regular: 1140, overtime: 119, double: 0, premiums: 1 } }); expect(can).toMatchObject({ edit: false, request: false, submit: false });
  });

  it('asks for the card when the period ends, and makes the payroll file from approved cards', async () => {
    time('2026-12-12', '09:00'); await entries.punch(other, 'in', {}); time('2026-12-12', '12:00'); await entries.punch(other, 'out', {}); time('2026-12-13', '08:00'); await work.runTimeDay(agencyId); await work.runTimeDay(agencyId);
    expect(await tasks(`time_card:2026-12-06:${other.user.id}`)).toHaveLength(1); expect(await tasks(`time_card:2026-12-06:${worker.user.id}`)).toHaveLength(0);
    await expect(reports.makePayrollFile(boss, '2026-12-12')).rejects.toThrow(/role/); await set.saveTimeSettings(admin, { codes: { regular: 'REG1', overtime: 'OT1' } }); expect(await reports.payrollPreview(admin, '2026-12-12')).toMatchObject({ waiting: [{ user_id: other.user.id, status: 'open' }], no_id: [] });
    const file = await reports.makePayrollFile(admin, '2026-12-12'); const { csv } = await reports.fileOf(admin, file.id); const start = 'ZZ-7,Zztest Worker,2026-12-06,2026-12-12';
    expect(csv.trim().split('\r\n')).toEqual(['Payroll ID,Employee,Period start,Period end,Code,Hours', `${start},REG1,19.00`, `${start},OT1,1.98`, `${start},Meal period premium,1.00`]);
    await cards.returnCard(boss, worker.user.id, '2026-12-12', 'One entry is wrong'); expect((await cards.openCard(worker, worker.user.id, '2026-12-12')).card).toMatchObject({ status: 'returned', reopened: true, return_note: 'One entry is wrong' });
    await expect(cards.approveCard(boss, worker.user.id, '2026-12-12')).rejects.toThrow(/did not submit/); await cards.approveCard(boss, worker.user.id, '2026-12-12', 'Checked by phone'); expect((await reports.payrollPreview(admin, '2026-12-12')).changed).toEqual(['Zztest Worker']);
    const a = await reports.attendance(boss, { from: '2026-12-06', to: '2026-12-12' }); expect(a.rows).toHaveLength(1); expect(a.rows[0]).toMatchObject({ days: 3, worked: 1259, changes: 3 });
  });

  it('puts approved hours nobody split into staff time under the agency’s own funds, and takes them out when the card opens again', async () => {
    const auto = () => db.query<{ date: string; minutes: number; type: string }>(`select t.date::text as date, t.minutes::int as minutes, f.type from o_staff_time t join o_funding_source f on f.id = t.funding_source_id where t.agency_id = $1 and t.user_id = $2 and t.activity = 'unassigned' and t.from_card and t.deleted_at is null order by t.date`, [agencyId, worker.user.id]);
    const rows = await auto(); expect(rows.reduce((n, r) => n + r.minutes, 0)).toBe(1259); expect(new Set(rows.map((r) => r.type))).toEqual(new Set(['agency_unfunded']));
    await cards.returnCard(boss, worker.user.id, '2026-12-12', 'Split by plan first'); expect(await auto()).toHaveLength(0); expect((await cards.openCard(boss, worker.user.id, '2026-12-12')).not_split).toBe(1259);
    await cards.approveCard(boss, worker.user.id, '2026-12-12', 'Checked again'); expect((await auto()).reduce((n, r) => n + r.minutes, 0)).toBe(1259);
  });

  it('offers a day with a visit and no hours on the card, and says nothing about days without visits', async () => {
    time('2026-12-16', '18:00'); const m = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Visited', date_of_birth: '1970-01-01', status: 'active' }, { system: true });
    const calendar = await (await import('../../src/modules/scheduling/access.js')).ensurePersonalCalendar(worker, worker.user.id);
    const visit = (from: string, to: string, status: string) => engine.createRecord(admin, 'calendar_event', { calendar_id: calendar.id, kind: 'appointment', title: 'ZZTEST visit', staff_id: worker.user.id, member_id: m.id, start_at: iso('2026-12-15', from), end_at: iso('2026-12-15', to), status }, { system: true });
    await visit('09:00', '10:00', 'completed'); await visit('13:00', '14:30', 'confirmed'); await visit('16:00', '17:00', 'cancelled_by_member'); const { visits } = await cards.openCard(worker, worker.user.id, '2026-12-15');
    expect(visits).toEqual({ '2026-12-15': { count: 2, start: iso('2026-12-15', '09:00'), end: iso('2026-12-15', '14:30') } });
  });

  it('puts approved time off on the card', async () => {
    const off = await engine.createRecord(admin, 'time_off_request', { user_id: worker.user.id, type: 'vacation', start_date: '2026-12-17', end_date: '2026-12-21' }, { system: true }); await db.query(`update o_time_off_request set status = 'approved' where id = $1`, [off.id]);
    const { card } = await cards.openCard(worker, worker.user.id, '2026-12-14'); expect(card.days.filter((d) => d.off.length).map((d) => d.day)).toEqual(['2026-12-17', '2026-12-18']); expect(card.totals.off).toBe(960);
    const { balances, saveAllowance } = await import('../../src/modules/time/balances.js'); time('2026-12-18', '12:00'); const set24 = { user_ids: [worker.user.id], type: 'vacation', year: 2026, hours: 40 }; await expect(saveAllowance(worker, set24)).rejects.toThrow(/role/); await saveAllowance(admin, set24);
    expect((await balances(worker)).mine).toEqual([{ type: 'vacation', allowed: 40, used: 16, scheduled: 8, left: 16 }]); expect((await balances(worker)).team).toEqual([]); expect((await balances(boss)).team.map((t) => t.user_id)).toEqual([worker.user.id]);
  });

  it('puts a card back when someone works after sending it', async () => {
    time('2026-12-14', '08:00'); await entries.punch(other, 'in', {}); time('2026-12-14', '09:00'); await entries.punch(other, 'out', {}); await cards.submitCard(other, '2026-12-14', true); time('2026-12-14', '10:00'); await entries.punch(other, 'in', {});
    expect((await cards.openCard(other, other.user.id)).card.status).toBe('open'); time('2026-12-14', '11:00'); await entries.punch(other, 'out', {});
  });

  it('records staff time by funding source beside the clock, and locks it with the card', async () => {
    time('2026-12-14', '17:00'); const w = await staffTime.week(worker, worker.user.id, '2026-12-14'); const source = w.sources.find((s) => s.payer_id === plan)!; expect(source.type).toBe('medi_cal_plan'); expect((await staffTime.week(worker, worker.user.id)).sources.filter((s) => s.payer_id === plan)).toHaveLength(1);
    const row = { activity: 'training', funding_source_id: source.id, program_id: program, cost_code: null, note: null }; await expect(staffTime.saveWeek(worker, '2026-12-14', [{ ...row, funding_source_id: agencyId, minutes: { '2026-12-14': 60 } }])).rejects.toThrow(/Funding source/);
    await expect(staffTime.saveWeek(worker, '2026-12-14', [{ ...row, minutes: { '2026-12-15': 60 } }])).rejects.toThrow(/future/); await staffTime.saveWeek(worker, '2026-12-14', [{ ...row, minutes: { '2026-12-14': 90 } }]);
    const again = await staffTime.saveWeek(worker, '2026-12-14', [{ ...row, minutes: { '2026-12-14': 120 } }]); expect(again.rows).toMatchObject([{ activity: 'training', minutes: { '2026-12-14': 120 } }]);
    await expect(staffTime.saveWeek(worker, '2026-12-07', [{ ...row, minutes: { '2026-12-07': 60 } }])).rejects.toThrow(/approved/); const r = await reports.staffTimeReport(boss, { from: '2026-12-01', to: '2026-12-31' }); expect(r.people.find((p) => p.user_id === worker.user.id)).toMatchObject({ entered: 1379, clocked: 1259 });
    const [g] = await db.query<{ id: string }>(`insert into o_funding_source (agency_id, name, type, active) values ($1, 'ZZTEST Grant money', 'grant', true) returning id`, [agencyId]); expect((await staffTime.week(trainee, trainee.user.id)).sources.some((s) => s.id === g!.id)).toBe(false); expect((await staffTime.week(worker, worker.user.id)).sources.some((s) => s.id === g!.id)).toBe(true);
  });

  it('pays mileage at the agency’s rate after someone else approves', async () => {
    const source = (await money.expenses(worker)).sources.find((s) => s.payer_id === plan)!.id; const trip = { type: 'mileage', date: '2026-12-14', description: 'Home visit', from_place: 'Office', to_place: 'Member’s home', miles: 12.5, funding_source_id: source };
    await expect(money.saveExpense(worker, null, trip)).rejects.toThrow(/No mileage rate/); await set.saveTimeSettings(admin, { mileage: [{ from: '2026-01-01', rate: 0.6 }] }); const e = await money.saveExpense(worker, null, trip); expect(e).toMatchObject({ amount: 7.5, rate: 0.6, status: 'draft' });
    const p = await money.saveExpense(worker, null, { type: 'parking', date: '2026-12-14', description: 'Garage', amount: 9, funding_source_id: source }); await expect(money.submitExpenses(worker, [p.id])).rejects.toThrow(/receipt/); await expect(money.saveReceipt(worker, p.id, { name: 'x.txt', data: Buffer.from('hello') })).rejects.toThrow(/PDF or a picture/);
    await money.saveReceipt(worker, p.id, { name: 'garage.pdf', data: Buffer.from('%PDF-1.4 zztest') }); await money.submitExpenses(worker, [e.id, p.id]); await expect(money.receiptOf(other, p.id)).rejects.toThrow(/not found/); expect((await money.receiptOf(boss, p.id)).mime).toBe('application/pdf');
    await expect(money.decideExpense(worker, e.id, { approve: true })).rejects.toThrow(/You can’t approve your own expenses/); await money.decideExpense(boss, e.id, { approve: true }); await money.decideExpense(boss, p.id, { approve: false, note: 'Wrong garage' }); expect((await tasks(`staff_expense:${e.id}`))[0]).toMatchObject({ status: 'done', assignee_id: boss.user.id });
    const f = await reports.fileOf(admin, (await reports.makeExpenseFile(admin, '2026-12-01', '2026-12-31')).id); expect(f.csv).toContain('12.5'); expect(f.csv).not.toContain('Garage'); await expect(reports.makeExpenseFile(admin, '2026-12-01', '2026-12-31')).rejects.toThrow(/No approved/);
    expect(await money.trips(worker)).toEqual([]); await expect(set.saveTimeSettings(admin, { mileage: [{ from: '2026-01-01', rate: 0.6 }, { from: '2026-01-01', rate: 0.7 }] })).rejects.toThrow(/same date/);
  });
});
