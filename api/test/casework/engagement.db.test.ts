// The five state engagement values, and putting back what "referral loop closed" wrote over. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('engagement status', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js');
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('puts back what the episode still proves, and keeps the dates', async () => {
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-engagement-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Engagement Agency', slug });
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [role] = await db.query<{ permissions: string[] }>('select permissions from role where id = $1', [agency.roles.agency_admin]);
    const [membership] = await db.query<{ id: string }>('select id from membership where user_id = $1', [id]);
    const ctx = { user: { id, name: 'Avery Quill', email: `avery@${slug}.test` }, agency: { id: agency.id, name: 'ZZTEST Engagement Agency', slug, timezone: 'America/Los_Angeles', settings: {} }, role: { id: agency.roles.agency_admin, key: 'agency_admin', record_access: 'all', permissions: role!.permissions }, membershipId: membership!.id, settings: {}, permissions: new Set(role!.permissions), can: (p: string) => role!.permissions.includes(p) } as unknown as import('../../src/lib/context.js').Ctx;
    const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ctx, o, d, { system: true });
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'Closed', date_of_birth: '1980-01-02' });
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' });
    const enrolled = await make('episode', { program_id: program.id, member_id: member.id, stage: 'closed', closure_reason: '1', enrolled_on: '2026-01-10', closed_on: '2026-06-30' });
    const refused = await make('episode', { program_id: program.id, member_id: member.id, stage: 'closed', closure_reason: '1', not_enrolled_reason: 'declined', closed_on: '2026-06-30' });
    await db.query("update o_episode set engagement_status = 'loop_closed', engagement_status_date = '2026-06-30' where id = any($1)", [[enrolled.id, refused.id]]);
    await (await import('../../src/modules/casework/engagement.js')).restoreEngagement();
    const [a, b] = await Promise.all([enrolled, refused].map(async (e) => (await db.query<Record<string, string>>('select engagement_status, engagement_status_date::text, closed_on::text from o_episode where id = $1', [e.id]))[0]!));
    expect(a).toEqual({ engagement_status: 'accepted', engagement_status_date: '2026-01-10', closed_on: '2026-06-30' });
    expect(b).toEqual({ engagement_status: 'declined', engagement_status_date: '2026-06-30', closed_on: '2026-06-30' });
  });
});
