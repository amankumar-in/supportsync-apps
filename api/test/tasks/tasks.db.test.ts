// Tasks against a real database: assignment and mention notifications, reminders, repeating tasks,
// undo delete and the workload counts. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('tasks with a database', () => {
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
    const slug = `zztest-tasks-${Date.now()}`;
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

  it('tells a person when a task is given to them, and followers when it is done', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest call the housing office', assignee_id: ana.user.id, watcher_ids: [ben.user.id] });
    expect((await notices(ana)).map((n) => n.title)).toContain('Avery Admin assigned you a task');
    // Taking a task yourself tells nobody.
    await engine.createRecord(ana, 'task', { subject: 'Zztest my own task', assignee_id: ana.user.id });
    expect((await notices(ana)).filter((n) => n.title.includes('assigned'))).toHaveLength(1);
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    expect((await notices(ben)).map((n) => n.title)).toContain('Ana Ortiz completed a task');
    expect((await notices(admin)).map((n) => n.title)).toContain('Ana Ortiz completed a task');
  });

  it('notifies people mentioned in a comment, and the owner of every comment', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest review packet', assignee_id: ana.user.id });
    await service.addComment(admin, task.id, `Please check page 2 @[Ben Cho](${ben.user.id}) and @[Nobody](not-a-member-0000)`);
    expect((await notices(ben)).at(-1)).toMatchObject({ title: 'Avery Admin mentioned you on a task', body: 'Zztest review packet: Please check page 2 @Ben Cho and @Nobody' });
    expect((await notices(ana)).at(-1)!.title).toBe('Avery Admin commented on a task');
    const [comment] = await db.query<{ meta: { mentions: string[] } }>(`select meta from activity where record_id = $1 and type = 'comment'`, [task.id]);
    expect(comment!.meta.mentions).toEqual([ben.user.id]);
  });

  it('sends a reminder once at the chosen time', async () => {
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest reminder', assignee_id: ana.user.id, remind_at: '2027-03-01T17:30:00Z' });
    expect((await service.runTaskJobs(ana.agency.id)).reminders).toBe(0);
    setNow('2027-03-01T17:31:00Z');
    expect((await service.runTaskJobs(ana.agency.id)).reminders).toBe(1);
    expect((await service.runTaskJobs(ana.agency.id)).reminders).toBe(0);
    expect((await notices(ana)).at(-1)).toMatchObject({ title: 'Task reminder', body: 'Zztest reminder' });
    // Moving the reminder sends it again.
    await engine.updateRecord(ana, 'task', task.id, { remind_at: '2027-03-01T17:45:00Z' });
    setNow('2027-03-01T17:46:00Z');
    expect((await service.runTaskJobs(ana.agency.id)).reminders).toBe(1);
    setNow('2027-03-01T17:00:00Z');
  });

  it('makes the next one when a repeating task is completed', async () => {
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest weekly check-in', assignee_id: ana.user.id, due_date: '2027-03-01', recurrence: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO', checklist: [{ id: 'a', text: 'Call', done: true }] });
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    const next = await db.query<{ due_date: string; status: string; checklist: Array<{ done: boolean }>; occurrence: number }>(`select to_char(due_date, 'YYYY-MM-DD') as due_date, status, checklist, occurrence from o_task where agency_id = $1 and subject = 'Zztest weekly check-in' and id <> $2`, [ana.agency.id, task.id]);
    expect(next).toEqual([{ due_date: '2027-03-08', status: 'open', checklist: [{ id: 'a', text: 'Call', done: false }], occurrence: 2 }]);
    await expect(engine.createRecord(ana, 'task', { subject: 'Zztest bad rule', recurrence: 'sometimes' })).rejects.toThrow(/how often/);
  });

  it('lets the person who deleted a task restore it, and counts workload per person', async () => {
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest oops', assignee_id: ana.user.id, due_date: '2027-02-20' });
    await engine.deleteRecord(ana, 'task', task.id);
    expect((await service.deletedTasks(ana)).map((t) => t.subject)).toContain('Zztest oops');
    await expect(service.restoreTask(ben, task.id)).rejects.toThrow(/Only the person who deleted/);
    await service.restoreTask(ana, task.id);
    const counts = await service.taskCounts(ana.agency.id, '2027-03-01', [ana.user.id]);
    expect(counts[0]).toMatchObject({ user_id: ana.user.id, overdue: 1 });
  });
});
