// What is kept about a minor who may act for themselves, and the paper behind a helper's authority.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('facts about a minor', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let admin: Ctx;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-minor-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Minor Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles.agency_admin!]);
    admin = { user: { id, name: 'Avery Admin', email: `${id}@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency admin', permissions: role!.permissions }, can: () => true } as unknown as Ctx;
  });
  afterAll(async () => { await db?.pool.end(); });

  const born = (years: number) => `${new Date().getUTCFullYear() - years}-01-02`;
  const person = (first: string, years: number) => engine.createRecord(admin, 'member', { first_name: first, last_name: 'ZZTEST', date_of_birth: born(years) });

  it('records emancipation and living apart for a minor only, the latter from 15', async () => {
    const teen = await person('Teen', 16);
    const saved = await engine.updateRecord(admin, 'member', teen.id, { emancipated_basis: 'court', emancipated_on: '2026-01-05' });
    expect(saved).toMatchObject({ emancipated_basis: 'court' });
    await engine.updateRecord(admin, 'member', teen.id, { lives_apart_self_supporting: true, lives_apart_confirmed_on: '2026-02-01' });
    const grown = await person('Grown', 40);
    await expect(engine.updateRecord(admin, 'member', grown.id, { emancipated_basis: 'marriage', emancipated_on: '2026-01-05' })).rejects.toThrow(/18 or older/);
    const child = await person('Child', 10);
    await expect(engine.updateRecord(admin, 'member', child.id, { lives_apart_self_supporting: true, lives_apart_confirmed_on: '2026-02-01' })).rejects.toThrow(/from age 15/);
  });
});
