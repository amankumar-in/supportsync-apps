// Facts about an agency and its staff that several pages show: each has one source. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('one agency, one answer', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let common: typeof import('../../src/modules/clinical/common.js'); let ctx: Ctx; let kai: string;
  const one = async <T = any>(sql: string, params: unknown[] = []) => (await db.query(sql, params))[0] as T;
  const statusOf = async (user: string) => (await one(`select status from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, user]))?.status;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); common = await import('../../src/modules/clinical/common.js');
    await import('../../src/modules/workforce/staff-facts.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-agencyfacts-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Agency Facts', slug }); const a = await one<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const email = `avery@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email, password: 'violet-Harbor-lamp-1!' }); const m = await one<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    ctx = { user: { id, name: 'Avery Quill', email }, agency: a, membership: { id: m.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Administrator', record_access: 'all' }, permissions: new Set(['*']), can: () => true } as unknown as Ctx;
    kai = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Zztest Kai', email: `kai@${slug}.test`, password: 'violet-Harbor-lamp-2!' });
    const later = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Zztest Later', email: `later@${slug}.test`, password: 'violet-Harbor-lamp-3!' }); await db.query(`update membership set status = 'invited' where agency_id = $1 and user_id = $2`, [agency.id, later]);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('counts staff the same on Staff, in Admin and in the plan of the console: who can sign in, and who is invited beside them', async () => {
    const { agencyCounts } = await import('../../src/modules/setup/agency-facts.js'); expect(await agencyCounts(ctx.agency.id, ['staff', 'invited', 'administrators'])).toEqual({ staff: 2, invited: 1, administrators: 2 });
    const { workforceHome } = await import('../../src/modules/workforce/service.js'); expect((await workforceHome(ctx) as any).staff).toMatchObject({ active: 2, invited: 1 });
  });

  it('finishes a checklist when its last task is done, and the person is onboarding until then', async () => {
    const profile = await one<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, kai]) ?? await common.sysCreate(ctx, 'staff_profile', { user_id: kai, status: 'active' }); expect(profile.id).toBeTruthy();
    const tasks = [await common.sysCreate(ctx, 'task', { subject: 'Read the handbook', assignee_id: kai, status: 'open' }), await common.sysCreate(ctx, 'task', { subject: 'Set up the phone', assignee_id: kai, status: 'open' })];
    const run = await common.sysCreate(ctx, 'staff_checklist_run', { user_id: kai, kind: 'onboarding', name: 'ZZTEST First week', status: 'in_progress', anchor_date: '2026-12-01', task_ids: tasks.map((t) => t.id) });
    await expect.poll(() => statusOf(kai), { timeout: 10_000 }).toBe('onboarding');
    await engine.updateRecord(ctx, 'task', String(tasks[0]!.id), { status: 'done' }, { system: true }); await engine.updateRecord(ctx, 'task', String(tasks[1]!.id), { status: 'done' }, { system: true });
    await expect.poll(async () => (await one(`select status from o_staff_checklist_run where id = $1`, [run.id])).status, { timeout: 10_000 }).toBe('completed'); await expect.poll(() => statusOf(kai), { timeout: 10_000 }).toBe('active');
  });

  it('says that texts and emails of an agency with fictional records reach nobody, whatever is connected', async () => {
    const { channelsOf } = await import('../../src/modules/messaging/channel.js'); expect((await channelsOf(ctx.agency.id)).map((c) => c.mode)).not.toContain('live');
  });

  it('tells simulated texts of a broadcast apart from sent ones, for older broadcasts too', async () => {
    const { countBroadcasts } = await import('../../src/modules/messaging/broadcast.js'); const template = await common.sysCreate(ctx, 'message_template', { name: 'ZZTEST Flu clinic', channel: 'sms', body: 'ZZTEST' });
    const b = await common.sysCreate(ctx, 'broadcast', { name: 'ZZTEST Flu clinic', channel: 'sms', template_id: template.id, status: 'sent' });
    for (const [n, simulated] of [[1, 'true'], [2, 'true'], [3, 'false']] as const) {
      const member = await common.sysCreate(ctx, 'member', { first_name: 'Zztest', last_name: `Cast${n}`, date_of_birth: '1980-01-02', status: 'active' });
      const o = await one<{ id: string }>(`insert into outbox_message (agency_id, channel, to_address, body, status, meta) values ($1, 'sms', $2, 'ZZTEST', 'sent', jsonb_build_object('simulated', $3::text)) returning id`, [ctx.agency.id, `+1805555010${n}`, simulated]);
      await db.query(`insert into msg_broadcast_recipient (agency_id, broadcast_id, person_object, person_id, status, outbox_id) values ($1, $2, 'member', $3, 'sent', $4)`, [ctx.agency.id, b.id, member.id, o.id]);
    }
    await db.query(`update o_broadcast set simulated_count = null, sent_count = null where id = $1`, [b.id]); await countBroadcasts(); expect(await one(`select sent_count::int as sent, simulated_count::int as simulated from o_broadcast where id = $1`, [b.id])).toEqual({ sent: 3, simulated: 2 });
    // One of them still waits for its hour: it was counted as sent, and is not.
    await db.query(`update msg_broadcast_recipient set status = 'queued' where broadcast_id = $1 and outbox_id = (select id from outbox_message where agency_id = $2 and to_address = '+18055550103' limit 1)`, [b.id, ctx.agency.id]);
    await countBroadcasts(); expect(await one(`select sent_count::int as sent, simulated_count::int as simulated from o_broadcast where id = $1`, [b.id])).toEqual({ sent: 2, simulated: 2 });
  });

  it('keeps the agency’s own funds once, with everything that was coded to the second entry', async () => {
    const funding = await import('../../src/modules/time/funding.js'); const [first, second] = [randomId(), randomId()];
    await db.query(`update o_funding_source set deleted_at = now() where agency_id = $1`, [ctx.agency.id]);
    for (const [id, type] of [[first, 'agency_unfunded'], [second, 'other']]) await db.query(`insert into o_funding_source (id, agency_id, name, type) values ($1, $2, 'Agency funds', $3)`, [id, ctx.agency.id, type]);
    const program = await common.sysCreate(ctx, 'program', { name: 'ZZTEST Funds', type: 'other', status: 'active' }); await db.query(`update o_program set funding_source_id = $2 where id = $1`, [program.id, second]);
    expect(await funding.joinOwnFunds()).toBe(1); expect(await db.query(`select id, type from o_funding_source where agency_id = $1 and deleted_at is null and name = 'Agency funds'`, [ctx.agency.id])).toEqual([{ id: first, type: 'agency_unfunded' }]);
    expect((await one(`select funding_source_id as f from o_program where id = $1`, [program.id])).f).toBe(first); expect(await funding.joinOwnFunds()).toBe(0);
  });
  const randomId = () => crypto.randomUUID();
});
