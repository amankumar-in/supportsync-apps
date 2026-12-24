// What My Work adds from the chart and the member website: only for the cases a person leads or backs up (MEMB-176, MEMB-220). Every name is fictional.
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('missed appointments and ending access on My Work', () => {
  let db: typeof import('../../src/db/client.js');

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'ss-mywork-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { if (db) await db.pool.end(); });

  it('lists them for the person’s own cases and nobody else’s', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const engine = await import('../../src/platform/engine.js'); const { inAgency } = await import('../../src/db/scope.js');
    const { myWork } = await import('../../src/modules/casework/my-work.js');
    const agency = await createAgency({ name: 'ZZTEST Worklist Agency', slug: `zztest-mywork-${Date.now()}`, npi: '1234567893' });
    await inAgency(agency.id, async () => {
      const ctx = await systemCtx(agency.id); const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true, skipHooks: true });
      const me = randomUUID(); await db.queryAs('test', `insert into \"user\" (id, name, email) values ($1, 'ZZTEST Worker', $2)`, [me, `${me}@zztest.example`]);
      await db.query(`insert into membership (id, agency_id, user_id, role_id, status, created_at) select gen_random_uuid(), $1, $2, id, 'active', now() from role where agency_id = $1 and key = 'agency_admin'`, [agency.id, me]);
      const program = await make('program', { name: 'ZZTEST Program', type: 'ecm' });
      const calendar = await make('calendar', { name: 'ZZTEST calendar', type: 'personal', owner_id: me }); const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10); const before = new Date(Date.now() - 2 * 86_400_000).toISOString();
      const person = async (first: string, manager: string | null) => {
        const m = await make('member', { first_name: first, last_name: 'Zztest', date_of_birth: '1980-01-15', status: 'active' });
        await make('episode', { member_id: m.id, program_id: program.id, stage: 'enrolled', care_manager_id: manager });
        await make('calendar_event', { calendar_id: calendar.id, kind: 'appointment', title: `ZZTEST visit ${first}`, member_id: m.id, start_at: before, end_at: before, status: 'no_show' });
        const contact = await make('member_contact', { member_id: m.id, first_name: 'Kin', last_name: 'Zztest', relationship: 'parent' });
        await db.query(`insert into portal_grant (agency_id, member_id, contact_id, basis, approved_at, expires_on, created_by, created_by_name, created_at, updated_at) values ($1, $2, $3, 'member_choice', now(), $4, 'x', 'x', now(), now())`, [agency.id, m.id, contact.id, soon]);
        return m.id;
      };
      const mine = await person('Alex', me); await person('Sam', null);
      const work = await myWork({ ...ctx, user: { ...ctx.user, id: me } });
      expect(work.sections.missed.map((r) => r.member_id)).toEqual([mine]);
      expect(work.sections.proxies.map((r) => r.member_id)).toEqual([mine]);
      // The supervisor's table counts the same cases per person.
      const { supervisorDashboard } = await import('../../src/modules/casework/supervisor.js');
      const row = (await supervisorDashboard({ ...ctx, user: { ...ctx.user, id: me } }, 'all')).workload.find((w) => w.user_id === me);
      if (row) expect([row.holds, row.clocks_at_risk]).toEqual([0, 0]);
    });
  }, 60_000);
});
