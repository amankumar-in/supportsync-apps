// My tasks (Asana's My Tasks sections and date moves), team queues (Salesforce queues: take it) and To Do setup
// (agency statuses mapped to fixed categories, categories that must be linked to a member). Fictional people only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('my tasks, queues and To Do setup', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let my: typeof import('../../src/modules/tasks/my.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx;
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:4310', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await import('../../src/modules/messaging/tables.js');
    my = await import('../../src/modules/tasks/my.js');
    await runMigrations();
    await syncObjectTables();
    my.installMyTasks();
    const slug = `zztest-mytasks-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST My Tasks Agency', slug, timezone: LA });
    const person = async (name: string, roleKey: string) => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [row] = await db.query<Record<string, any>>(`select m.id as m_id, r.key, r.name as r_name, r.record_access, r.permissions, row_to_json(a) as agency from membership m join role r on r.id = m.role_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2`, [agency.id, id]);
      const permissions = new Set<string>(row!.permissions);
      return { user: { id, name, email }, agency: row!.agency, membership: { id: row!.m_id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: row!.key, name: row!.r_name, record_access: row!.record_access }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' } as Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin');
    ana = await person('Ana Ortiz', 'care_manager');
    ben = await person('Ben Cho', 'care_manager');
    setNow('2027-03-01T17:00:00Z'); // Monday 9:00 AM in California
  }, 120_000);
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  const sectionOf = async (ctx: Ctx, taskId: string) => {
    const board = await my.myBoard(ctx, { show: 'incomplete' });
    const placed = board.placements.find((p) => p.taskId === taskId);
    return board.sections.find((s) => s.id === placed?.sectionId)?.name ?? null;
  };

  it('has the four built-in sections; a new assignment stands with its date, and without one in Recently assigned', async () => {
    const board = await my.myBoard(ana, { show: 'incomplete' });
    expect(board.sections.map((s) => s.name)).toEqual(['Do today', 'Next 7 days', 'Recently assigned', 'Do later']);
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest call the member', assignee_id: ana.user.id, due_date: '2027-03-20' });
    expect(await sectionOf(ana, task.id)).toBe('Do later');
    expect((await my.myBoard(ana, { show: 'incomplete' })).placements.find((p) => p.taskId === task.id)?.isNew).toBe(true);
    const open = await engine.createRecord(admin, 'task', { subject: 'Zztest without a date', assignee_id: ana.user.id });
    expect(await sectionOf(ana, open.id)).toBe('Recently assigned');
    const near = await engine.createRecord(admin, 'task', { subject: 'Zztest call the county', assignee_id: ana.user.id, due_date: '2027-03-04' });
    expect(await sectionOf(ana, near.id)).toBe('Next 7 days'); // due in three days: the section says what it holds
    // Only my own tasks: Ben sees nothing of Ana's.
    expect((await my.myBoard(ben, { show: 'incomplete' })).placements).toEqual([]);
  });

  it('dates move tasks up when their day comes: Next 7 days, then Do today on the day itself; a task just placed stays; custom sections are left alone', async () => {
    const board = await my.myBoard(ana, { show: 'incomplete' });
    const later = board.sections.find((s) => s.builtin === 'later')!;
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest due on the 12th', assignee_id: ana.user.id, due_date: '2027-03-12' });
    await my.placeTask(ana, { taskId: task.id, sectionId: later.id });
    expect(await sectionOf(ana, task.id)).toBe('Do later');
    // Placed by a person inside the window: it stays where it was put.
    const soon = await engine.createRecord(ana, 'task', { subject: 'Zztest due Friday', assignee_id: ana.user.id, due_date: '2027-03-05' });
    await my.placeTask(ana, { taskId: soon.id, sectionId: later.id });
    expect(await sectionOf(ana, soon.id)).toBe('Do later');
    const undated = await engine.createRecord(ana, 'task', { subject: 'Zztest someday', assignee_id: ana.user.id });
    await my.placeTask(ana, { taskId: undated.id, sectionId: later.id });
    const mine = await my.addSection(ana, 'Waiting on the county');
    const parked = await engine.createRecord(ana, 'task', { subject: 'Zztest parked', assignee_id: ana.user.id, due_date: '2027-03-07' });
    await my.placeTask(ana, { taskId: parked.id, sectionId: mine.id });
    setNow('2027-03-06T17:00:00Z'); // six days before the 12th
    expect(await sectionOf(ana, task.id)).toBe('Next 7 days');
    expect(await sectionOf(ana, soon.id)).toBe('Do today'); // overdue now: its day came after it was placed
    expect(await sectionOf(ana, undated.id)).toBe('Do later');
    expect(await sectionOf(ana, parked.id)).toBe('Waiting on the county');
    setNow('2027-03-11T17:00:00Z');
    expect(await sectionOf(ana, task.id)).toBe('Next 7 days'); // due tomorrow is not of today
    setNow('2027-03-12T17:00:00Z');
    expect(await sectionOf(ana, task.id)).toBe('Do today');
    await expect(my.placeTask(ben, { taskId: task.id, sectionId: mine.id })).rejects.toThrow();
    await expect(my.deleteSection(ana, later.id)).rejects.toThrow(/always there/);
    await my.deleteSection(ana, mine.id);
    expect(await sectionOf(ana, parked.id)).toBe('Do today');
    setNow('2027-03-01T17:00:00Z');
  });

  it('a queue holds tasks its members can see and take; others cannot', async () => {
    const queue = await engine.createRecord(admin, 'task_queue', { name: 'Zztest intake queue', member_ids: [ben.user.id] }, { system: true });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest new referral to screen', assignee_id: null, queue_id: queue.id }, { system: true });
    expect((await engine.getRecord(ben, 'task', task.id)).id).toBe(task.id);
    await expect(engine.getRecord(ana, 'task', task.id)).rejects.toThrow(/not found/i);
    expect((await my.queuesFor(ben)).queues).toMatchObject([{ name: 'Zztest intake queue', open: 1, member: true }]);
    expect((await my.queuesFor(ana)).queues).toEqual([]);
    const result = await my.takeTasks(ben, [task.id]);
    expect(result).toEqual({ taken: 1, skipped: [] });
    expect((await engine.getRecord(admin, 'task', task.id, { system: true })).assignee_id).toBe(ben.user.id);
    expect(await sectionOf(ben, task.id)).toBe('Recently assigned');
    expect((await my.queuesFor(ben)).queues[0]!.open).toBe(0);
    expect((await my.takeTasks(admin, [task.id])).skipped[0]!.reason).toMatch(/already/);
  });

  it('cancelling needs a reason; a task created in a queue waits there unassigned; overdue work sits in Today', async () => {
    const t = await engine.createRecord(ana, 'task', { subject: 'Zztest to cancel', assignee_id: ana.user.id });
    await expect(engine.updateRecord(ana, 'task', t.id, { status: 'cancelled' })).rejects.toThrow(/Cancellation reason is required/);
    expect(await engine.updateRecord(ana, 'task', t.id, { status: 'cancelled', cancel_reason: 'Done at the clinic' })).toMatchObject({ status: 'cancelled', cancel_reason: 'Done at the clinic' });
    const queue = await engine.createRecord(admin, 'task_queue', { name: 'Zztest second queue', member_ids: [ana.user.id] }, { system: true });
    const queued = await engine.createRecord(ana, 'task', { subject: 'Zztest for the team', assignee_id: ana.user.id, queue_id: queue.id });
    expect(queued.assignee_id).toBeNull();
    const board = await my.myBoard(ana, { show: 'incomplete' });
    const later = board.sections.find((x) => x.builtin === 'later')!;
    const late = await engine.createRecord(ana, 'task', { subject: 'Zztest overdue', assignee_id: ana.user.id, due_date: '2027-02-20' });
    await my.placeTask(ana, { taskId: late.id, sectionId: later.id });
    expect(await sectionOf(ana, late.id)).toBe('Do today');
  });

  it('To Do setup: an agency status sets its fixed status; a category can require a member', async () => {
    await my.saveTodoSettings(admin, { statuses: [{ key: 'waiting_county', label: 'Waiting for the county', category: 'waiting', active: true }], memberRequired: ['call'] });
    const fresh = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [admin.agency.id]);
    for (const c of [admin, ana]) c.agency = fresh[0]!;
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest form for the county', assignee_id: ana.user.id });
    const saved = await engine.updateRecord(ana, 'task', task.id, { status_detail: 'waiting_county' });
    expect(saved).toMatchObject({ status: 'waiting', status_detail: 'waiting_county' });
    await expect(engine.updateRecord(ana, 'task', task.id, { status_detail: 'nope' })).rejects.toThrow(/not in the agency/);
    await expect(engine.createRecord(ana, 'task', { subject: 'Zztest call', type: 'call', assignee_id: ana.user.id })).rejects.toThrow(/linked to a member/);
  });

  it('puts a picture on a task card only when a person chooses one of the task’s own pictures (TASK-042)', async () => {
    const named = await import('../../src/platform/actions.js'); await import('../../src/modules/crm/stage-facts.js');
    const run = <T = any>(name: string, input: Record<string, unknown>) => named.runAction(ana, name, input) as Promise<T>;
    const task = (await engine.createRecord(ana, 'task', { subject: 'Check the ramp', assignee_id: ana.user.id })).id as string;
    const other = (await engine.createRecord(ana, 'task', { subject: 'Something else', assignee_id: ana.user.id })).id as string;
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js');
    const file = async (name: string, mime: string, on: string) => (await createDocumentFromBuffer(ana, Buffer.from(`ZZTEST ${name}`), { name, mime, links: [{ object: 'task', recordId: on }] })).id;
    const photo = await file('ramp.png', 'image/png', task); await file('letter.pdf', 'application/pdf', task); const elsewhere = await file('other.png', 'image/png', other);
    const card = async () => (await run<{ cards: Record<string, { cover: string | null }> }>('get_board_facts', { object: 'task', record_ids: [task] })).cards[task]!.cover;
    expect(await card()).toBeNull();
    expect(await run('list_task_pictures', { task_id: task })).toEqual({ pictures: [{ id: photo, name: 'ramp.png' }], chosen: null });
    await expect(run('set_task_cover', { task_id: task, document_id: elsewhere })).rejects.toMatchObject({ fields: [{ path: 'document_id' }] });
    await run('set_task_cover', { task_id: task, document_id: photo }); expect(await card()).toBe(photo);
    await run('set_task_cover', { task_id: task, document_id: null }); expect(await card()).toBeNull();
  });

});
