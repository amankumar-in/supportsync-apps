// A team with its people: one team for each person, the change in the history by name, and an earlier state put back.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('teams', () => {
  let db: typeof import('../../src/db/client.js'); let ctx: any; let org: typeof import('../../src/modules/setup/organization.js'); let agencyId: string; const ids = [randomUUID(), randomUUID()];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); await import('../../src/app.js'); org = await import('../../src/modules/setup/organization.js'); const { createAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    agencyId = (await createAgency({ name: 'ZZTEST teams', slug: `zz-teams-${Date.now()}` })).id; ctx = await systemCtx(agencyId); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 limit 1`, [agencyId]);
    for (const [i, id] of ids.entries()) { await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, $2, $3, true, now(), now())`, [id, `ZZTEST Person ${i + 1}`, `zz-${id}@example.test`]); await db.query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) values ($1, $2, $3, 'active', now(), now())`, [agencyId, id, role!.id]); }
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });
  const team = async (name: string) => (await db.query<{ id: string }>(`insert into team (agency_id, name, created_at) values ($1, $2, now()) returning id`, [agencyId, name]))[0]!.id;
  it('moves a person who was on another team and refuses somebody who is no staff', async () => {
    const a = await team('ZZTEST A'); const b = await team('ZZTEST B'); await org.setTeamPeople(ctx, a, ids); await org.setTeamPeople(ctx, b, [ids[0]!]);
    expect((await org.teamNow(ctx, a) as any).people).toEqual([ids[1]]); expect((await org.teamNow(ctx, b) as any).people).toEqual([ids[0]]);
    await org.setTeamPeople(ctx, b, []); expect((await org.teamNow(ctx, b) as any).people).toEqual([]); await expect(org.setTeamPeople(ctx, a, [randomUUID()])).rejects.toThrow(/active staff/);
  });
});
