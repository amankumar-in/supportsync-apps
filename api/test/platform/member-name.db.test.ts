// One name for one member: the name they go by beside a task or an appointment, family name first for a list, the legal name in their own record. Every person here is fictional.
import { beforeAll, describe, expect, it } from 'vitest';
import { calledName, listedName } from '../../src/platform/member-name.js';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
it('uses the preferred name where there is one, and leaves out what is missing', () => {
  const m = { first_name: 'Robert', preferred_name: ' Bobby ', last_name: 'Zztest' }; expect([calledName(m), listedName(m)]).toEqual(['Bobby Zztest', 'Zztest, Bobby']);
  expect([calledName({ ...m, preferred_name: '' }), listedName({ first_name: 'Robert' })]).toEqual(['Robert Zztest', 'Robert']);
});
describe.skipIf(!url)('names of members on the daily screens', () => {
  let engine: typeof import('../../src/platform/engine.js'); let db: typeof import('../../src/db/client.js'); let ctx: Ctx; let member: string;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await import('../../src/modules/tasks/name-keeping.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await runMigrations(); await syncObjectTables();
    const { createAgency } = await import('../../src/lib/agencies.js'); const { enterAgency } = await import('../../src/db/scope.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const agency = await createAgency({ name: 'ZZTEST Names Agency', slug: `zztest-names-${Date.now()}`, timezone: 'America/Los_Angeles' }); enterAgency(agency.id); ctx = await systemCtx(agency.id);
    member = String((await engine.createRecord(ctx, 'member', { first_name: 'Robert', preferred_name: 'Bobby', last_name: 'Zztest', date_of_birth: '1970-01-02' }, { system: true })).id);
  });
  it('says the same on a task, in its sentence and on a referral, and the legal name in the member’s own record', async () => {
    const task = await engine.createRecord(ctx, 'task', { subject: 'Call the member about the letter', member_id: member, status: 'open', source: 'Billing', source_key: 'zztest:names' }, { system: true });
    expect(task).toMatchObject({ subject: 'Call Bobby Zztest about the letter', _labels: { member_id: 'Bobby Zztest' }, _listed: { member_id: 'Zztest, Bobby' } });
    expect((await engine.listRecords(ctx, 'member', {})).records[0]).toMatchObject({ _name: 'Zztest, Robert', first_name: 'Robert' });
    const [row] = await db.query<{ member_name: string; member_listed: string }>(`select ${(await import('../../src/platform/member-name.js')).memberNamesSql('m')} from o_member m where m.id = $1`, [member]); expect(row).toEqual({ member_name: 'Bobby Zztest', member_listed: 'Zztest, Bobby' });
  });
  it('changes the sentences of open tasks when the member’s name changes, and nothing a person typed', async () => {
    const { namesOnFile } = await import('../../src/modules/tasks/name-keeping.js'); const say = async (id: unknown) => (await db.query<{ subject: string }>(`select subject from o_task where id = $1`, [id]))[0]!.subject;
    const ours = await engine.createRecord(ctx, 'task', { subject: 'Ask the member about the ride', member_id: member, status: 'open', source: 'Billing', source_key: 'zztest:ride' }, { system: true });
    const typed = await engine.createRecord(ctx, 'task', { subject: 'Ask Bobby Zztest about Bobby Zztester', member_id: member, status: 'open' }, { system: true });
    await engine.updateRecord(ctx, 'member', member, { preferred_name: 'Bea' }, { system: true });
    await expect.poll(() => say(ours.id)).toBe('Ask Bea Zztest about the ride'); expect(await say(typed.id)).toBe('Ask Bobby Zztest about Bobby Zztester');
    await db.query(`update o_task set subject = 'Ask Robert Zztest about the ride' where id = $1`, [ours.id]); await namesOnFile(); expect(await say(ours.id)).toBe('Ask Bea Zztest about the ride');
    await engine.updateRecord(ctx, 'member', member, { preferred_name: null }, { system: true }); await expect.poll(() => say(ours.id)).toBe('Ask Robert Zztest about the ride');
  });
  it('finds its own sentence again under either name', async () => {
    const { unnamedSubject } = await import('../../src/modules/tasks/subject.js'); const names = ['Bobby Zztest', 'Robert Zztest'];
    expect(names.map((n) => unnamedSubject(`Write the care plan with ${n} and send it for review`, names))).toEqual(Array(2).fill('Write the care plan with the member and send it for review'));
  });
});
