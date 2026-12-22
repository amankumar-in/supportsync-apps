// Marketing left the product on 2026-12-22: no route, permission or link leads to it, and its rows stay.
import { beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('areas taken out of the product', () => {
  let db: typeof import('../../src/db/client.js'); let agencyId = ''; let userId = '';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-removed-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Removed Areas', slug });
    agencyId = agency.id;
    userId = await addUserToAgency({ agencyId, roleId: agency.roles.outreach_marketing!, name: 'ZZTEST Reese', email: `reese@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
  });
  it('archives notifications that linked to a post and takes the permissions off roles', async () => {
    const { closeRemovedAreas } = await import('../../src/modules/workforce/removed-areas.js');
    await db.query(`insert into notification (agency_id, user_id, kind, title, link, created_at) values ($1, $2, 'action', 'Post pending approval', '/marketing/posts/1', '2026-12-01'), ($1, $2, 'action', 'Note to sign', '/clinical', '2026-12-01')`, [agencyId, userId]);
    await db.query(`update role set permissions = permissions || array['marketing.manage','marketing_post.view'] where agency_id = $1 and key = 'outreach_marketing'`, [agencyId]);
    await closeRemovedAreas(); await closeRemovedAreas();
    const rows = await db.query<{ title: string; link: string | null; archived_at: Date | null }>(`select title, link, archived_at from notification where agency_id = $1 order by title`, [agencyId]);
    expect(rows).toMatchObject([{ title: 'Note to sign', link: '/clinical', archived_at: null }, { title: 'Post pending approval', link: null }]);
    expect(rows[1]!.archived_at).not.toBeNull();
    const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where agency_id = $1 and key = 'outreach_marketing'`, [agencyId]);
    expect(role!.permissions.filter((p) => p.startsWith('marketing'))).toEqual([]);
    expect(role!.permissions).toContain('campaign.view');
  });
  it('has no permission, record type or screen for it', async () => {
    const { permissionCatalog } = await import('../../src/platform/permissions.js');
    const { allObjects } = await import('../../src/platform/registry.js');
    expect(permissionCatalog().special.map((p) => p.key).filter((k) => k.startsWith('marketing'))).toEqual([]);
    expect(allObjects().map((o) => o.key).filter((k) => k.startsWith('marketing'))).toEqual([]);
  });
});
