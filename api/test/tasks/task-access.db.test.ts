// Who may be on a task, what they are told, and what completing and reopening it leads to. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('task access and links', () => {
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
    const slug = `zztest-taskaccess-${Date.now()}`;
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

  const member = async (over: Record<string, unknown>) => engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: `Person${Math.random().toString(36).slice(2, 7)}`, date_of_birth: '1980-01-01', ...over });
  const inbox = async (ctx: Ctx) => (await notices(ctx)).map((n) => `${n.title} | ${n.body ?? ''}`);

  it('gives a task about a member an owner, a backup who can open the member and a due date, and lets none be taken away', async () => {
    const m = await member({ care_manager_id: ana.user.id });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest quick call', member_id: m.id });
    expect(task).toMatchObject({ assignee_id: admin.user.id, backup_assignee_id: ana.user.id });
    expect(task.due_date).toBeTruthy();
    expect(String(task.due_date_basis)).toMatch(/^Agency target/);
    // Without a holiday list only weekends are skipped, and the task says so (SCHD-024).
    await db.query(`update o_agency_holiday set deleted_at = now() where agency_id = $1`, [admin.agency.id]);
    await db.query(`update wf_agency_settings set holidays = '[]' where agency_id = $1`, [admin.agency.id]);
    (await import('../../src/modules/workflow/store.js')).invalidateWorkflowSetup(admin.agency.id);
    expect(String((await engine.createRecord(admin, 'task', { subject: 'Zztest no list', member_id: m.id })).due_date_basis)).toMatch(/Only weekends were skipped: no holiday list$/);
    await expect(engine.updateRecord(admin, 'task', task.id, { due_date: null })).rejects.toThrow('needs a due date');
    await expect(engine.updateRecord(admin, 'task', task.id, { backup_assignee_id: null })).rejects.toThrow('needs a backup');
    // The backup taking the task over leaves somebody else standing in.
    const taken = await engine.updateRecord(admin, 'task', task.id, { assignee_id: ana.user.id });
    expect(taken.backup_assignee_id).not.toBe(ana.user.id);
    expect(taken.backup_assignee_id).toBeTruthy();
    // A task about no member is left as written.
    const own = await engine.createRecord(admin, 'task', { subject: 'Zztest order paper' });
    expect([own.due_date ?? null, own.backup_assignee_id ?? null]).toEqual([null, null]);
  });

  it('gives one type of task its own field, asked for only on that type (TASK-007)', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    await import('../../src/modules/setup/fields.js');
    await runAction(admin, 'add_record_field', { object: 'task', label: 'ZZTEST document wanted', type: 'text', settings: { required: true, visibleWhen: { field: 'type', in: ['follow_up'] } } });
    const key = (await engine.agencyObjects(admin.agency.id)).find((o) => o.key === 'task')!.fields.find((f) => f.label === 'ZZTEST document wanted')!.key;
    await expect(engine.createRecord(admin, 'task', { subject: 'Zztest office', type: 'call' })).resolves.toMatchObject({ type: 'call' });
    await expect(engine.createRecord(admin, 'task', { subject: 'Zztest office', type: 'follow_up' })).rejects.toThrow('ZZTEST document wanted is required');
    await expect(engine.createRecord(admin, 'task', { subject: 'Zztest office', type: 'follow_up', [key]: 'ZZTEST pay stub' })).resolves.toMatchObject({ [key]: 'ZZTEST pay stub' });
  });

  it('gives a task about a member only to people who can open the member', async () => {
    const m = await member({ care_manager_id: ana.user.id });
    await expect(engine.createRecord(admin, 'task', { subject: 'Zztest call', member_id: m.id, assignee_id: ben.user.id })).rejects.toThrow(/Ben Cho cannot open this member/);
    await expect(engine.createRecord(admin, 'task', { subject: 'Zztest call', member_id: m.id, assignee_id: ana.user.id, backup_assignee_id: ben.user.id })).rejects.toThrow(/Ben Cho cannot open this member/);
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest call', member_id: m.id, assignee_id: ana.user.id });
    await expect(engine.updateRecord(admin, 'task', task.id, { assignee_id: ben.user.id })).rejects.toThrow(/cannot open/);
    // A task about no member goes to anybody, and linking a member to it afterwards is checked too.
    const free = await engine.createRecord(admin, 'task', { subject: 'Zztest office', assignee_id: ben.user.id });
    await expect(engine.updateRecord(admin, 'task', free.id, { member_id: m.id })).rejects.toThrow(/cannot open/);
  });

  it('tells a follower who cannot open the member nothing, and says who was not told', async () => {
    const m = await member({ care_manager_id: ana.user.id });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest private words', member_id: m.id, assignee_id: ana.user.id, watcher_ids: [ben.user.id] });
    const said = await service.addComment(admin, task.id, `See this @[Ben Cho](${ben.user.id})`);
    expect(said.not_told).toEqual(['Ben Cho']);
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    expect((await inbox(ben)).join('\n')).not.toContain('private words');
    await expect(engine.getRecord(ben, 'task', task.id)).rejects.toThrow(/not found/i);
  });

  it('lets a follower open a task about no member, and a backup open the task they back up', async () => {
    const followed = await engine.createRecord(admin, 'task', { subject: 'Zztest followed', assignee_id: ana.user.id, watcher_ids: [ben.user.id] });
    expect((await engine.getRecord(ben, 'task', followed.id)).subject).toBe('Zztest followed');
    // A task about anything closed to some staff follows that record, though it names no member.
    for (const field of ['episode_id', 'referral_id', 'lead_id', 'contact_id', 'opportunity_id']) {
      await db.query(`update o_task set ${field} = gen_random_uuid() where id = $1`, [followed.id]);
      await expect(engine.getRecord(ben, 'task', followed.id), field).rejects.toThrow();
      await db.query(`update o_task set ${field} = null where id = $1`, [followed.id]);
    }
    const backed = await engine.createRecord(admin, 'task', { subject: 'Zztest backed up', assignee_id: ana.user.id, backup_assignee_id: ben.user.id });
    expect((await engine.getRecord(ben, 'task', backed.id)).subject).toBe('Zztest backed up');
  });

  it('refuses a task that waits on itself, a start after the due date, and followers from outside', async () => {
    const a = await engine.createRecord(admin, 'task', { subject: 'Zztest a' });
    const b = await engine.createRecord(admin, 'task', { subject: 'Zztest b', blocked_by_id: a.id, parent_task_id: a.id });
    await expect(engine.updateRecord(admin, 'task', a.id, { blocked_by_id: b.id })).rejects.toThrow(/wait on each other/);
    await expect(engine.updateRecord(admin, 'task', a.id, { parent_task_id: b.id })).rejects.toThrow(/part of itself/);
    await expect(engine.updateRecord(admin, 'task', a.id, { start_date: '2027-03-09', due_date: '2027-03-02' })).rejects.toThrow(/start date is after/);
    await expect(engine.updateRecord(admin, 'task', a.id, { watcher_ids: ['nobody-here-000000'] })).rejects.toThrow(/people in the agency/);
  });

  it('tells the person whose task was waiting, once the other one is done', async () => {
    const first = await engine.createRecord(admin, 'task', { subject: 'Zztest first', assignee_id: admin.user.id });
    await engine.createRecord(admin, 'task', { subject: 'Zztest second', assignee_id: ana.user.id, blocked_by_id: first.id });
    await engine.updateRecord(admin, 'task', first.id, { status: 'done' });
    await expect.poll(async () => inbox(ana)).toContain('A task you were waiting on is completed | Zztest second');
  });

  it('makes one next task however often the repeating one is completed, and takes it back on reopening', async () => {
    const task = await engine.createRecord(ana, 'task', { subject: 'Zztest repeat', assignee_id: ana.user.id, due_date: '2027-03-05', start_date: '2027-03-03', recurrence: 'FREQ=WEEKLY;INTERVAL=1' });
    const copies = () => db.query<{ due: string; start: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due, to_char(start_date, 'YYYY-MM-DD') as start from o_task where agency_id = $1 and repeat_of = $2 and deleted_at is null`, [ana.agency.id, task.id]);
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    await expect.poll(copies).toEqual([{ due: '2027-03-12', start: '2027-03-10' }]);
    await engine.updateRecord(ana, 'task', task.id, { status: 'open' });
    await expect.poll(copies).toEqual([]);
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    await expect.poll(async () => (await copies()).length).toBe(1);
  });

  it('numbers each task, and copies one to several people with its checklist unticked', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    await import('../../src/modules/tasks/actions.js');
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest copy me', assignee_id: ana.user.id, due_date: '2027-03-09', description: 'Zztest words', checklist: [{ id: 'one', text: 'Zztest step', done: true }] });
    expect(task.number).toMatch(/^T-\d{6}$/);
    await engine.createRecord(admin, 'task', { subject: 'Zztest part', parent_task_id: task.id });
    const { ids } = await runAction(admin, 'copy_task', { task_id: task.id, assignee_ids: [ana.user.id, ben.user.id], subtasks: true }) as { ids: string[] };
    expect(ids).toHaveLength(2);
    const copy = await engine.getRecord(admin, 'task', ids[1]!);
    expect(copy).toMatchObject({ subject: 'Zztest copy me', assignee_id: ben.user.id, status: 'open', description: 'Zztest words' });
    expect(copy.checklist).toMatchObject([{ text: 'Zztest step', done: false }]);
    expect(copy.number).not.toBe(task.number);
    const parts = await engine.listRecords(admin, 'task', { filters: [{ field: 'parent_task_id', op: 'eq', value: copy.id }] });
    expect(parts.records.map((r) => r.assignee_id)).toEqual([ben.user.id]);
  });

  it('copies a task about a member to nobody when one of the people cannot open the member', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    const m = await member({ care_manager_id: ana.user.id });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest closed copy', member_id: m.id, assignee_id: ana.user.id });
    await expect(runAction(admin, 'copy_task', { task_id: task.id, assignee_ids: [ana.user.id, ben.user.id] })).rejects.toThrow(/no copy was made/);
    const [n] = await db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and subject = 'Zztest closed copy'`, [admin.agency.id]);
    expect(n!.n).toBe(1);
  });

  it('numbers the tasks that had no number, once', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest old' });
    await db.query(`update o_task set number = null where id = $1`, [task.id]);
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    await syncObjectTables();
    const after = await engine.getRecord(admin, 'task', task.id);
    expect(after.number).toMatch(/^T-\d{6}$/);
    const next = await engine.createRecord(admin, 'task', { subject: 'Zztest next' });
    expect(next.number).not.toBe(after.number);
  });

  it('attaches the same files to a copy, and names the tasks still waiting on another', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    const { createDocument } = await import('../../src/modules/documents/files.js');
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest with a file', assignee_id: admin.user.id });
    const file = await createDocument(admin, { name: 'zztest.txt', sha256: 'c'.repeat(64), size: 5, mime: 'text/plain', links: [{ object: 'task', recordId: task.id }] });
    const { ids } = await runAction(admin, 'copy_task', { task_id: task.id, files: true }) as { ids: string[] };
    const linked = await db.query<{ record_id: string }>(`select record_id from doc_link where agency_id = $1 and document_id = $2`, [admin.agency.id, file.id]);
    expect(linked.map((r) => r.record_id).sort()).toEqual([task.id, ids[0]!].sort());
    const next = await engine.createRecord(admin, 'task', { subject: 'Zztest waits', blocked_by_id: task.id });
    const waiting = async () => (await runAction(admin, 'list_waiting_tasks', {}) as { ids: string[] }).ids;
    expect(await waiting()).toContain(next.id);
    await engine.updateRecord(admin, 'task', task.id, { status: 'done' });
    expect(await waiting()).not.toContain(next.id);
  });

  it('completes a call task when the note written from it is signed, not before, and finds the note of a next step', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    const m = await member({ care_manager_id: ana.user.id });
    const call = await engine.createRecord(admin, 'task', { subject: 'Zztest call back', type: 'call', member_id: m.id, assignee_id: ana.user.id });
    const step = '6f0d2c1e-2b3a-4a53-9f0e-0d6b6f2f7a11';
    const note = await engine.createRecord(ana, 'note', { member_id: m.id, type: 'phone_contact', service_date: '2027-03-01', from_task_id: call.id, next_steps: [{ id: step, text: 'Zztest next', kind: 'staff' }] });
    const status = async () => (await engine.getRecord(admin, 'task', call.id)).status;
    expect(await status()).toBe('open');
    await engine.updateRecord(ana, 'note', note.id, { status: 'signed' }, { system: true });
    await expect.poll(status).toBe('done');
    const next = await engine.createRecord(admin, 'task', { subject: 'Zztest next', member_id: m.id, assignee_id: ana.user.id, source: 'Note', source_key: `note_step:${step}` }, { system: true });
    expect(await runAction(ana, 'get_step_note', { task_id: next.id })).toEqual({ note_id: note.id });
  });
  it('counts an estimate as its share of the day, and shows who is off', async () => {
    const { workloadByDay } = service; const { offOn } = await import('../../src/modules/tasks/away.js');
    const lee = ben.user.id;
    await db.query(`update o_task set deleted_at = now() where agency_id = $1 and assignee_id = $2`, [admin.agency.id, lee]);
    await engine.createRecord(admin, 'task', { subject: 'Zztest long visit write-up', assignee_id: lee, due_date: '2027-03-09', estimate_minutes: 360 });
    await engine.createRecord(admin, 'task', { subject: 'Zztest quick call', assignee_id: lee, due_date: '2027-03-09' });
    const calendar = await engine.createRecord(admin, 'calendar', { name: 'ZZTEST Ben', owner_id: lee }, { system: true, skipHooks: true });
    await engine.createRecord(admin, 'calendar_event', { kind: 'out_of_office', calendar_id: calendar.id, staff_id: lee, title: 'ZZTEST leave', all_day: true, start_at: '2027-03-10T08:00:00Z', end_at: '2027-03-11T08:00:00Z', approval_status: 'approved' }, { system: true, skipHooks: true });
    const [mine] = await workloadByDay(admin.agency.id, '2027-03-09', '2027-03-11', '2027-03-01', [lee], { capacity: 6, timezone: LA });
    // Six of eight hours, and one task of the six a day.
    expect(mine!.days['2027-03-09']).toMatchObject({ tasks: 2, minutes: 360, load: 0.92, off: null });
    expect(mine!.days['2027-03-10']).toMatchObject({ tasks: 0, off: 'day' });
    expect(mine!.days['2027-03-11']).toBeUndefined();
    expect(await offOn(admin.agency.id, LA, '2027-03-10', [lee, ana.user.id])).toEqual([lee]);
    expect(await offOn(admin.agency.id, LA, '2027-03-09', [lee])).toEqual([]);
  });
  it('says only the number in notices about a task that is about somebody', async () => {
    const m = await member({ care_manager_id: ana.user.id, backup_care_manager_id: ben.user.id });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest lab result of this person', member_id: m.id, assignee_id: ana.user.id });
    await service.addComment(admin, task.id, `Zztest comment words @[Ben Cho](${ben.user.id})`);
    for (const who of [ana, ben]) { const said = (await inbox(who)).join('\n'); expect(said).not.toContain('lab result of this person'); expect(said).not.toContain('comment words'); expect(said).toContain('Task T-'); }
  });

  it('completes a type of task that asks for evidence only with a file or a note on it, and keeps others’ tasks unless the agency allows deleting them', async () => {
    const tasks = await import('../../src/modules/tasks/my.js');
    await tasks.saveTodoSettings(admin, { statuses: [], memberRequired: [], evidenceTypes: ['call'], deleteOthers: false });
    const fresh = async (ctx: Ctx): Promise<Ctx> => ({ ...ctx, agency: (await db.query<Ctx['agency']>(`select * from agency where id = $1`, [ctx.agency.id]))[0]! });
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest proof', type: 'call', assignee_id: ana.user.id });
    await expect(engine.updateRecord(ana, 'task', task.id, { status: 'done' })).rejects.toThrow(/needs evidence/);
    await db.query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1, gen_random_uuid(), 'task', $2, now())`, [admin.agency.id, task.id]);
    await engine.updateRecord(ana, 'task', task.id, { status: 'done' });
    // Ana did not make this task.
    await expect(engine.deleteRecord(ana, 'task', task.id)).rejects.toThrow(/Only the person who made this task/);
    await tasks.saveTodoSettings(await fresh(admin), { statuses: [], memberRequired: [], deleteOthers: true });
    await engine.deleteRecord(ana, 'task', task.id);
    await tasks.saveTodoSettings(await fresh(admin), { statuses: [], memberRequired: [], evidenceTypes: [], deleteOthers: false });
  });

  it('keeps formatting beside the plain words of a description, and drops it when the words are written another way', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest words', assignee_id: ana.user.id, description_rich: '<ul><li><b>Zztest</b> one</li></ul><script>x()</script>' });
    expect(task.description).toBe('- Zztest one');
    expect(String(task.description_rich)).not.toContain('script');
    const plain = await engine.updateRecord(admin, 'task', task.id, { description: 'Zztest plain' });
    expect(plain.description_rich ?? null).toBeNull();
  });

  it('takes formatted comments and reactions, orders subtasks and counts them', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest parent', assignee_id: ana.user.id });
    const comment = await service.addComment(admin, task.id, '', { rich: '<div><b>Zztest</b> done</div>', mentions: [ana.user.id] });
    const [row] = await db.query<{ body: string; meta: { rich: string; mentions: string[] } }>(`select body, meta from activity where id = $1`, [comment.id]);
    expect(row).toMatchObject({ body: 'Zztest done', meta: { mentions: [ana.user.id] } });
    expect((await service.reactToComment(ana, comment.id, '👍')).on).toBe(true);
    expect((await service.reactToComment(ana, comment.id, '👍')).on).toBe(false);
    await expect(service.reactToComment(ben, comment.id, '👍')).rejects.toThrow();
    const a = await engine.createRecord(admin, 'task', { subject: 'Zztest sub a', parent_task_id: task.id, assignee_id: ana.user.id });
    const b = await engine.createRecord(admin, 'task', { subject: 'Zztest sub b', parent_task_id: task.id, assignee_id: ana.user.id });
    await service.orderSubtasks(admin, task.id, [b.id, a.id]);
    const order = await db.query<{ id: string }>(`select id from o_task where parent_task_id = $1 order by position`, [task.id]);
    expect(order.map((r) => r.id)).toEqual([b.id, a.id]);
    await engine.updateRecord(admin, 'task', b.id, { status: 'done' });
    expect((await service.subtaskCounts(admin))[task.id]).toEqual([1, 2]);
  });

  it('finds tasks by whether they carry a file (TASK-114)', async () => {
    const withFile = await engine.createRecord(admin, 'task', { subject: 'Zztest carries a file', assignee_id: ana.user.id });
    const without = await engine.createRecord(admin, 'task', { subject: 'Zztest carries nothing', assignee_id: ana.user.id });
    const file = await engine.createRecord(admin, 'document', { name: 'ZZTEST note.txt' }, { system: true, skipHooks: true });
    await db.query(`insert into doc_link (agency_id, document_id, object, record_id, created_by, created_at) values ($1,$2,'task',$3,$4,$5)`, [admin.agency.id, file.id, withFile.id, admin.user.id, clock.now()]);
    const found = async (value: boolean) => (await engine.listRecords(admin, 'task', { filters: [{ field: 'has_files', op: 'eq', value }, { field: 'subject', op: 'contains', value: 'carries' }] })).records.map((r) => r.id);
    expect(await found(true)).toEqual([withFile.id]); expect(await found(false)).toEqual([without.id]);
  });

  it('lets an agency take assigning, completing and canceling away from a role (TASK-241)', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest whose job', assignee_id: ana.user.id });
    const held: Ctx = { ...ana, can: (p: string) => !['task.assign', 'task.complete', 'task.cancel'].includes(p) && ana.can(p) };
    await expect(engine.updateRecord(held, 'task', task.id, { assignee_id: ben.user.id })).rejects.toThrow('does not assign');
    await expect(engine.createRecord(held, 'task', { subject: 'Zztest for another', assignee_id: ben.user.id })).rejects.toThrow('does not assign');
    await expect(engine.updateRecord(held, 'task', task.id, { status: 'done' })).rejects.toThrow('does not complete');
    await expect(engine.updateRecord(held, 'task', task.id, { status: 'cancelled', cancel_reason: 'ZZTEST not needed' })).rejects.toThrow('does not cancel');
    // The rest of the work stays, and what the product does by itself is not asked.
    expect((await engine.updateRecord(held, 'task', task.id, { priority: 'high' })).priority).toBe('high');
    expect((await engine.updateRecord(held, 'task', task.id, { status: 'done' }, { system: true })).status).toBe('done');
    expect(ana.can('task.assign') && ana.can('task.complete') && ana.can('task.cancel')).toBe(true);
  });

  it('keeps a description’s headings, checklist, table and pictures, and never a mentioned record’s name (TASK-009)', async () => {
    const m = await member({ care_manager_id: ana.user.id }); const file = '11111111-2222-3333-4444-555555555555';
    const task = await engine.createRecord(admin, 'task', { subject: 'Zztest formatted', description_rich: `<h3>Plan</h3><ul data-check="list"><li data-done="yes">Bring the form</li></ul><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><pre>code</pre><img src="https://example.org/x.png" onerror="alert(1)"><img data-doc="${file}" src="blob:x"><a data-ref="member:${m.id}">@Person Zztest</a> <span data-ref="user:${ben.user.id}">@Ben Cho</span><span>plain</span><a href="javascript:alert(1)">bad</a>` });
    const rich = String(task.description_rich);
    for (const kept of ['<h3>Plan</h3>', '<ul data-check="list"><li data-done="yes">', '<td>a</td>', '<pre>code</pre>', `<img data-doc="${file}" alt="Image">`, `<a data-ref="member:${m.id}">@member</a>`, `<span data-ref="user:${ben.user.id}">@Ben Cho</span>`]) expect(rich).toContain(kept);
    expect(rich).not.toMatch(/Zztest Person|Person Zztest|onerror|example\.org|javascript|blob:/);
    expect(String(task.description)).toContain('- (done) Bring the form');
    expect(String(task.description)).not.toContain('Person');
    // The colleague named in it is told once.
    await expect.poll(async () => (await inbox(ben)).filter((n) => n === 'Avery Admin mentioned you on a task | Zztest formatted').length).toBe(1);
    await engine.updateRecord(admin, 'task', task.id, { description_rich: `${rich}<div>more</div>` });
    await new Promise((done) => setTimeout(done, 300));
    expect((await inbox(ben)).filter((n) => n === 'Avery Admin mentioned you on a task | Zztest formatted')).toHaveLength(1);
  });

  it('hears on the task what became of a signature asked for from it (TASK-205)', async () => {
    const { completedListeners, declinedListeners } = await import('../../src/modules/documents/sign-events.js');
    const m = await member({ care_manager_id: ana.user.id }); const task = await engine.createRecord(admin, 'task', { subject: 'Zztest get it signed', member_id: m.id });
    const asked = { object: 'task', record_id: task.id, title: 'ZZTEST release', signed_document_id: null } as never;
    for (const listener of completedListeners) await listener(admin, asked).catch(() => undefined);
    for (const listener of declinedListeners) await listener(admin, asked, {} as never, 'ZZTEST no').catch(() => undefined);
    const words = (await db.query<{ subject: string }>(`select subject from activity where object = 'task' and record_id = $1 and type = 'note' order by subject`, [task.id])).map((r) => r.subject);
    expect(words).toEqual(['Declined to sign: “ZZTEST release”', 'Signed: “ZZTEST release”']);
  });
});
