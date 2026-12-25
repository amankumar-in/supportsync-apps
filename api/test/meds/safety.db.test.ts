// The one check of allergies and medications entered twice, wherever a medication is written or given.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('allergy and duplicate warnings', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js');
  let nurse: Ctx; let agencyId: string; let member: string;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    const { buildApp } = await import('../../src/app.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-safety-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Safety Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const email = `nurse@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles.nurse!, name: 'Zztest Nurse', email, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, id]);
    const [r] = await db.query<{ id: string; key: string; name: string; record_access: 'all' | 'team' | 'own'; permissions: string[] }>(`select * from role where id = $1`, [agency.roles.nurse]); const permissions = new Set(r!.permissions);
    nurse = { user: { id, name: 'Zztest Nurse', email }, agency: row!, membership: { id: m!.id, role_id: r!.id, team_id: null, title: null, credentials: null, preferences: {} }, role: r!, permissions, can: (p: string) => permissions.has('*') || permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    member = (await engine.createRecord(nurse, 'member', { first_name: 'Zztest', last_name: 'Allergic', date_of_birth: '1980-01-01' }, { system: true })).id;
    await engine.createRecord(nurse, 'allergy', { member_id: member, allergen: 'Penicillin', reaction: 'Hives' }, { system: true });
  }, 180_000);
  afterAll(async () => { if (agencyId) await db.query(`delete from agency where id = $1`, [agencyId]).catch(() => undefined); await db?.pool.end(); });

  it('stops a medication of the same family until there is a reason, and keeps it', async () => {
    await expect(engine.createRecord(nurse, 'medication', { member_id: member, name: 'Amoxicillin', dose: '500 mg' })).rejects.toMatchObject({ statusCode: 409, code: 'medication_warning' });
    const saved = await engine.createRecord({ ...nurse, goAhead: 'Tolerated it last year' }, 'medication', { member_id: member, name: 'Amoxicillin', dose: '500 mg' });
    expect(saved).toMatchObject({ override_reason: 'Tolerated it last year', override_by: 'Zztest Nurse' });
    expect(JSON.stringify(saved.warnings)).toContain('Allergy on the chart: Penicillin (Hives)');
  });
  it('tells a medication entered twice', async () => {
    await engine.createRecord(nurse, 'medication', { member_id: member, name: 'Metformin', dose: '500 mg' });
    await expect(engine.createRecord(nurse, 'medication', { member_id: member, name: 'metformin 500 mg tablet' })).rejects.toMatchObject({ code: 'medication_warning' });
    // Saving the same line again asks nothing.
    const [line] = await db.query<{ id: string }>(`select id from o_medication where agency_id = $1 and name = 'Metformin'`, [agencyId]);
    await expect(engine.updateRecord(nurse, 'medication', line!.id, { notes: 'With food' })).resolves.toBeTruthy();
  });
});
