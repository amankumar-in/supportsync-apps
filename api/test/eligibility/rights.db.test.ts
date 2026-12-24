// Who may do what is separate: running a check, recording one by hand, reading the messages and releasing a held charge (ELIG-245). Every name here is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('eligibility rights', () => {
  let db: typeof import('../../src/db/client.js');
  let roles: typeof import('../../src/platform/default-roles.js');
  let sync: typeof import('../../src/modules/compliance/role-sync.js');
  let engine: typeof import('../../src/platform/engine.js');

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'ss-rights-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); roles = await import('../../src/platform/default-roles.js'); sync = await import('../../src/modules/compliance/role-sync.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { if (db) await db.pool.end(); });

  it('gives each standard role only its part', () => {
    const of = (key: string) => roles.permissionsFor(roles.roleTemplates.find((r) => r.key === key)!);
    expect(of('clinician')).not.toContain('eligibility.messages');
    expect(of('clinician')).toContain('authorization.link');
    expect(of('care_manager')).not.toContain('billing.release_held');
    expect(of('billing_specialist')).toEqual(expect.arrayContaining(['eligibility.evidence', 'eligibility.messages', 'billing.release_held']));
    expect(of('billing_specialist')).not.toContain('coverage.confirm_change');
    expect(of('supervisor')).toContain('coverage.confirm_change');
  });

  it('hides the messages from whoever may not read them', () => {
    const field = engine.seesField; const messages = { key: 'request_x12', seenWith: 'eligibility.messages' } as never;
    expect(field({ can: () => false }, messages)).toBe(false);
    expect(field({ can: (p: string) => p === 'eligibility.messages' }, messages)).toBe(true);
  });

  it('keeps what an agency’s own role could do', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-rights-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Rights Agency', slug, npi: '1234567893' });
    const [role] = await db.query<{ id: string }>(`insert into role (id, agency_id, key, name, record_access, permissions, system) values (gen_random_uuid(), $1, 'zztest_checker', 'ZZTEST checker', 'all', array['eligibility.run', 'billing.submit']::text[], false) returning id`, [agency.id]);
    await db.query(`update agency set settings = settings - 'eligibilityRightsKept' where id = $1`, [agency.id]);
    await sync.keepEligibilityRights();
    const [kept] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [role!.id]);
    expect(kept!.permissions).toEqual(expect.arrayContaining(['eligibility.evidence', 'eligibility.messages', 'billing.release_held']));
    expect(kept!.permissions).not.toContain('authorization.link');
  }, 60_000);
});
