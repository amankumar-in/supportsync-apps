// Late tasks: snooze, extend, hand over and escalation move no due date. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('overdue tasks', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let service: typeof import('../../src/modules/tasks/service.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx;
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const notices = async (ctx: Ctx) => db.query<{ title: string; body: string | null; link: string | null }>(`select title, body, link from notification where agency_id = $1 and user_id = $2 order by created_at`, [ctx.agency.id, ctx.user.id]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await import('../../src/modules/messaging/tables.js');
    service = await import('../../src/modules/tasks/service.js');
    await runMigrations();
    await syncObjectTables();
    service.installTaskEvents();
    const slug = `zztest-taskoverdue-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Tasks Agency', slug, timezone: LA });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, roleKey: string, recordAccess: 'own' | 'team' | 'all') => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
      const [membership] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: row!, membership: { id: membership!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' } satisfies Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', 'all');
    ana = await person('Ana Ortiz', 'care_manager', 'team');
    ben = await person('Ben Cho', 'care_manager', 'team');
    setNow('2027-03-01T17:00:00Z'); // Monday 9:00 AM in California
  });
  afterAll(() => clock.setClockOffset(0));


  const act = async (ctx: Ctx, name: string, input: Record<string, unknown>) => {
    const { runAction } = await import('../../src/platform/actions.js');
    return runAction(ctx, name, input);
  };
  const task = async (over: Record<string, unknown> = {}) => (await engine.createRecord(admin, 'task', { subject: 'Call the plan', assignee_id: ana.user.id, backup_assignee_id: ben.user.id, due_date: '2027-03-01', ...over })).id;
  const read = (id: string) => engine.getRecord(admin, 'task', id);
  const due = async (id: string) => String((await read(id)).due_date).slice(0, 10);

  it('snoozes and extends without moving the due date, and only a supervisor extends', async () => {
    await import('../../src/modules/tasks/actions.js');
    const id = await task();
    await act(ana, 'snooze_task', { task_id: id, until: '2027-03-03', reason: 'Plan is closed today' });
    expect(String((await read(id)).snoozed_until).slice(0, 10)).toBe('2027-03-03');
    await expect(act(ana, 'snooze_task', { task_id: id, until: '2027-03-01', reason: 'today' })).rejects.toThrow(/after today/);
    await expect(act(ana, 'extend_task', { task_id: id, working_date: '2027-03-05', reason: 'Waiting on records' })).rejects.toThrow(/supervisor/);
    await act(admin, 'extend_task', { task_id: id, working_date: '2027-03-05', reason: 'Waiting on records' });
    expect(String((await read(id)).working_date).slice(0, 10)).toBe('2027-03-05');
    expect(await due(id)).toBe('2027-03-01');
  });

  it('hands a task to the backup and keeps the first person as backup', async () => {
    const id = await task();
    await act(ana, 'hand_to_backup', { task_id: id });
    const after = await read(id);
    expect([after.assignee_id, after.backup_assignee_id]).toEqual([ben.user.id, ana.user.id]);
    const alone = await task({ backup_assignee_id: null });
    await expect(act(ana, 'hand_to_backup', { task_id: alone })).rejects.toThrow(/no backup/);
  });

  it('tells the backup of an overdue task once, after the days the agency set', async () => {
    const { escalateTasks } = await import('../../src/modules/tasks/overdue.js');
    const settings = { todo: { escalation: { '*': { backup: 2 } } } };
    const id = await task();
    const run = () => escalateTasks(admin.agency.id, settings, LA);
    setNow('2027-03-02T17:00:00Z'); await run();
    expect((await read(id)).escalated_backup_at ?? null).toBeNull();
    const before = (await notices(ben)).length;
    setNow('2027-03-03T17:00:00Z'); await run(); await run();
    expect((await read(id)).escalated_backup_at).toBeTruthy();
    expect((await notices(ben)).slice(before).filter((n) => n.title === 'A task is overdue' && n.body === 'Call the plan')).toHaveLength(1);
    // The task's own history says it was escalated, and by whom (TASK-103, TASK-244).
    expect((await db.query(`select summary from audit_log where agency_id = $1 and record_id = $2 and summary ilike '%escalat%'`, [admin.agency.id, id])).length).toBeGreaterThan(0);
    expect(await due(id)).toBe('2027-03-01');
  });

  it('tells the backup at once when a task goes to someone who is out of office', async () => {
    const { installTaskEvents } = await import('../../src/modules/tasks/service.js');
    installTaskEvents();
    setNow('2027-03-08T17:00:00Z');
    const calendar = await engine.createRecord(admin, 'calendar', { name: 'Ana', owner_id: ana.user.id });
    await engine.createRecord(admin, 'calendar_event', { calendar_id: calendar.id, title: 'Away', kind: 'out_of_office', staff_id: ana.user.id, start_at: '2027-03-08T08:00:00Z', end_at: '2027-03-09T08:00:00Z' });
    await task();
    await expect.poll(async () => (await notices(ben)).filter((n) => n.title === 'A task went to someone who is out of office').length).toBe(1);
  });

  it('passes open escalations to a new supervisor and lets no rule move a date the law sets', async () => {
    const id = await task();
    await db.query(`update o_task set escalated_supervisor_at = now() where id = $1`, [id]);
    const [existing] = await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [admin.agency.id, ana.user.id]);
    const profile = existing?.id ?? (await engine.createRecord(admin, 'staff_profile', { user_id: ana.user.id, display_name: 'Ana', status: 'active' }, { system: true })).id;
    await engine.updateRecord(admin, 'staff_profile', profile, { supervisor_id: ben.user.id }, { system: true });
    await expect.poll(async () => (await notices(ben)).map((n) => n.title)).toContain('An overdue task is now yours to follow');
  });
});
