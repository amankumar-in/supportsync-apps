// Family records: adding a member as family, adding a household member with chosen details, and what staff may tell each helper.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('relationships', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let actions: typeof import('../../src/platform/actions.js');
  let ctx: Ctx;
  let first = ''; let second = '';
  type Around = { people: Array<{ name: string; memberId: string | null; household: boolean; told: { basis: string } | null }>; helperFor: Array<{ memberId: string }> };
  const around = (id: string) => actions.runAction(ctx, 'list_member_relationships', { member_id: id }) as Promise<Around>;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    await import('../../src/modules/members/relationships.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    actions = await import('../../src/platform/actions.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-family-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Family Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    ctx = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    first = (await engine.createRecord(ctx, 'member', { first_name: 'Zztest', last_name: 'Home', date_of_birth: '1980-02-02', phone: '8055550111', street: '1 Test Street', city: 'Santa Maria', state: 'CA', zip: '93454' }, { system: true })).id;
    second = (await engine.createRecord(ctx, 'member', { first_name: 'Zztest', last_name: 'Cousin', date_of_birth: '1990-03-03' }, { system: true })).id;
  });
  afterAll(async () => { await db?.pool.end(); });

  it('adds a member as family once, and shows the link on both records', async () => {
    await actions.runAction(ctx, 'add_member_as_helper', { member_id: first, other_id: second, relationship: 'sibling' });
    await expect(actions.runAction(ctx, 'add_member_as_helper', { member_id: first, other_id: second, relationship: 'sibling' })).rejects.toThrow(/already listed/);
    await expect(actions.runAction(ctx, 'add_member_as_helper', { member_id: first, other_id: first, relationship: 'sibling' })).rejects.toThrow(/own family/);
    expect((await around(first)).people).toMatchObject([{ name: 'Zztest Cousin', memberId: second, told: { basis: 'none' } }]);
    expect((await around(second)).helperFor).toMatchObject([{ memberId: first }]);
  });

  it('creates a household member with only the chosen details', async () => {
    const out = await actions.runAction(ctx, 'add_household_member', { member_id: first, first_name: 'Zztest', last_name: 'Child', date_of_birth: '2015-05-05', relationship: 'parent', copy: ['address'] }) as { id: string };
    const child = await engine.getRecord(ctx, 'member', out.id);
    expect(child.street).toBe('1 Test Street');
    expect(child.phone ?? null).toBeNull();
    await expect(actions.runAction(ctx, 'add_household_member', { member_id: first, first_name: 'zztest', last_name: 'child', date_of_birth: '2015-05-05', relationship: 'parent', copy: [] })).rejects.toThrow(/already on file/);
    expect((await around(out.id)).people).toMatchObject([{ name: 'Zztest Home', household: true, memberId: first }]);
  });

  it('copies no protected address or phone', async () => {
    await engine.updateRecord(ctx, 'member', first, { confidential_address: true }, { system: true });
    const out = await actions.runAction(ctx, 'add_household_member', { member_id: first, first_name: 'Zztest', last_name: 'Other', date_of_birth: '2016-05-05', relationship: 'parent', copy: ['address', 'phone'] }) as { id: string; left: string[] };
    expect((await engine.getRecord(ctx, 'member', out.id)).street ?? null).toBeNull();
    expect(out.left.join(' ')).toMatch(/address was not copied/);
  });
});
