// A trainee does not reach a member with a safety hold unless a named person let them in, and a review shows what changed since it was returned. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('trainees and reviews', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let trainee: Ctx; let supervisor: Ctx; let member: string;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/clinical/trainees.js'); await import('../../src/modules/clinical/review-work.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-trainee-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Trainee Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email }, agency: a, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: role!.name, record_access: 'all' }, permissions: new Set(role!.permissions), can(p: string) { return this.permissions.has(p) || this.permissions.has('*'); } } as any;
    };
    admin = await staff('Avery Quill', 'agency_admin'); supervisor = await staff('Sam Reed', 'supervisor'); trainee = await staff('Tess Moss', 'trainee');
    member = (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Hold', date_of_birth: '1980-05-01', status: 'active', care_manager_id: trainee.user.id }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('closes a member with a safety hold to the trainee on the case, and opens it to the one who was let in', async () => {
    const sees = async () => (await engine.listRecords(trainee, 'member', {})).records.map((r: any) => r.id);
    expect(await sees()).toEqual([member]); await expect(engine.getRecord(trainee, 'member', member)).resolves.toBeTruthy();
    await engine.updateRecord(admin, 'member', member, { safety_hold: true, safety_hold_reason: 'ZZTEST reason' });
    expect(await sees()).toEqual([]); await expect(engine.getRecord(trainee, 'member', member)).rejects.toMatchObject({ statusCode: 404 });
    // The lead the member came from follows the member; another lead stays open, with either reach.
    trainee.permissions.add('lead.view'); const lead = async (last_name: string, more = {}) => (await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST', last_name, source: 'phone_call', owner_id: trainee.user.id, ...more }, { system: true, skipHooks: true })).id; await lead('Became', { converted_member_id: member }); const free = await lead('Free');
    for (const reach of ['own', 'all'] as const) { trainee.role.record_access = reach; expect((await engine.listRecords(trainee, 'lead', {})).records.map((r: any) => r.id), reach).toEqual([free]); }
    await expect(act(trainee, 'set_trainee_hold_access', { member_id: member, user_id: trainee.user.id, allowed: true, reason: 'me' })).rejects.toMatchObject({ statusCode: expect.any(Number) });
    await expect(act(supervisor, 'set_trainee_hold_access', { member_id: member, user_id: trainee.user.id, allowed: true })).rejects.toMatchObject({ statusCode: 400 });
    await act(supervisor, 'set_trainee_hold_access', { member_id: member, user_id: trainee.user.id, allowed: true, reason: 'Works with this member' }); expect(await sees()).toEqual([member]);
    await act(supervisor, 'set_trainee_hold_access', { member_id: member, user_id: trainee.user.id, allowed: false }); expect(await sees()).toEqual([]);
    trainee.role.record_access = 'own'; expect(await sees()).toEqual([]); await expect(engine.getRecord(trainee, 'member', member)).rejects.toMatchObject({ statusCode: 404 }); trainee.role.record_access = 'all';
    await engine.updateRecord(supervisor, 'member', member, { safety_hold: false, safety_hold_reason: 'ZZTEST over' }); expect(await sees()).toEqual([member]);
  });

  it('keeps an approval until the checklist is ticked, and shows what changed after a return', async () => {
    const { openReview } = await import('../../src/modules/clinical/common.js'); const { decideReview } = await import('../../src/modules/clinical/supervision.js');
    const set = async (clinical: unknown) => { await db.query(`update agency set settings = jsonb_set(settings, '{clinical}', $2::jsonb) where id = $1`, [admin.agency.id, JSON.stringify(clinical)]); for (const c of [admin, supervisor]) c.agency.settings = { ...c.agency.settings, clinical }; };
    await set({ reviewChecklists: { closure_request: ['Member was told'] } });
    const task = await engine.createRecord(admin, 'task', { subject: 'ZZTEST first words' }, { system: true });
    const item = await openReview(admin, { type: 'closure_request', object: 'task', record_id: task.id, summary: 'ZZTEST item', reviewer_id: supervisor.user.id });
    await expect(decideReview(supervisor, item.id, 'approved')).rejects.toMatchObject({ statusCode: 400 });
    await decideReview(supervisor, item.id, 'returned', 'Say more'); expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [admin.agency.id, `review_return:task:${task.id}`])).toHaveLength(1);
    await engine.updateRecord(admin, 'task', task.id, { subject: 'ZZTEST more words' }, { system: true }); await openReview(admin, { type: 'closure_request', object: 'task', record_id: task.id, summary: 'ZZTEST item', reviewer_id: supervisor.user.id });
    const shown = await act(supervisor, 'show_review', { id: item.id }); expect(shown.changes).toMatchObject({ decision: 'returned', comment: 'Say more' }); expect(shown.changes.lines).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'ZZTEST first words', to: 'ZZTEST more words' })]));
    await expect(act(admin, 'tick_review_item', { id: item.id, line: 0, done: true })).rejects.toMatchObject({ statusCode: 403 });
    await act(supervisor, 'tick_review_item', { id: item.id, line: 0, done: true }); await decideReview(supervisor, item.id, 'approved');
    expect((await engine.getRecord(admin, 'review_item', item.id, { system: true })).status).toBe('approved');
  });
});
