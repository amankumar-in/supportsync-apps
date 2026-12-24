// The list of CRM activities shows only entries of records the person may open, and the public holiday lists keep what staff added.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('CRM activities and public holiday lists', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let intake: typeof import('../../src/modules/intake/inbox.js');
  let intakeUser: Ctx;
  let other: Ctx;
  let supervisorId = '';
  let hospital: { id: string };
  let act: (name: string, input: Record<string, unknown>) => Promise<any>;
  let program: { id: string };
  let payer: { id: string };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(os.tmpdir(), 'zztest-lists-')) });
    await import('../../src/objects/index.js');
    const { allActions } = await import('../../src/platform/actions.js');
    await import('../../src/modules/crm/activity-list.js');
    await import('../../src/modules/scheduling/front-desk.js');
    act = async (name, input) => { const a = allActions().find((x) => x.name === name)!; return a.run(intakeUser, a.input.parse(input)); };
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    intake = await import('../../src/modules/intake/inbox.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    (await import('../../src/modules/casework/engine.js')).installCasework();
    const slug = `zztest-lists-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Lists Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    intakeUser = await person('Ida Intake', 'intake_coordinator');
    other = await person('Sam Supervisor', 'supervisor');
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  const note = async (ctx: Ctx, object: string, id: string, type: string, subject: string) => db.query(`insert into activity (agency_id, object, record_id, type, subject, user_id, occurred_at) values ($1,$2,$3,$4,$5,$6,now())`, [ctx.agency.id, object, id, type, subject, ctx.user.id]);

  it('lists entries with the name of their record, by kind and by who entered them, and leaves out deleted records', async () => {
    const org = await engine.createRecord(intakeUser, 'organization', { name: 'ZZTEST Valley Clinic', type: 'hospital' });
    const gone = await engine.createRecord(intakeUser, 'organization', { name: 'ZZTEST Closed Clinic', type: 'hospital' });
    await note(intakeUser, 'organization', String(org.id), 'call', 'ZZTEST call'); await note(other, 'organization', String(org.id), 'email', 'ZZTEST email'); await note(intakeUser, 'organization', String(gone.id), 'call', 'ZZTEST lost call');
    await engine.deleteRecord(intakeUser, 'organization', String(gone.id));
    expect((await act('list_crm_activities', {})).entries.map((e: any) => [e.subject, e.record]).sort()).toEqual([['ZZTEST call', 'ZZTEST Valley Clinic'], ['ZZTEST email', 'ZZTEST Valley Clinic']]);
    expect((await act('list_crm_activities', { type: 'email' })).total).toBe(1);
    expect((await act('list_crm_activities', { mine: true })).entries.map((e: any) => e.subject)).toEqual(['ZZTEST call']);
  });

  it('swaps the public holidays for another list and keeps the ones staff added', async () => {
    await engine.createRecord(other, 'agency_holiday', { name: 'ZZTEST Staff day', date: '2027-02-02' });
    const dates = async () => (await db.query<{ name: string }>(`select name from o_agency_holiday where agency_id = $1 and deleted_at is null`, [other.agency.id])).map((r) => r.name);
    intakeUser = other;
    await act('use_holiday_list', { list: 'california_state' }); expect(await dates()).toEqual(expect.arrayContaining(['Farmworkers Day', 'Day after Thanksgiving', 'ZZTEST Staff day']));
    await act('use_holiday_list', { list: 'us_federal' }); const after = await dates(); expect(after).not.toContain('Farmworkers Day'); expect(after).toContain('ZZTEST Staff day');
  });
});
