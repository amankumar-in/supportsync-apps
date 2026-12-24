// A safety check-in that nobody ends alerts the named people once, with no member named.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('safety check-in', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let admin: Ctx; let backup: Ctx;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(os.tmpdir(), 'ss-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `cl-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Caseload', slug });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    admin = await person('Ada Admin', 'agency_admin'); backup = await person('Bo Backup', 'care_manager');
    clock.setClockOffset(new Date('2027-03-10T18:00:00Z').getTime() - Date.now());
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  it('alerts the backup once when the worker has not checked out in time', async () => {
    const { allActions } = await import('../../src/platform/actions.js');
    const safety = await import('../../src/modules/scheduling/safety.js');
    const act = (name: string, input: Record<string, unknown>) => { const a = allActions().find((x) => x.name === name)!; return a.run(admin, a.input.parse(input)); };
    const calendar = await (await import('../../src/modules/scheduling/access.js')).ensurePersonalCalendar(admin, admin.user.id);
    const visit = await engine.createRecord(admin, 'calendar_event', { calendar_id: calendar.id, kind: 'appointment', title: 'ZZTEST visit', start_at: '2027-03-10T18:00:00Z', end_at: '2027-03-10T19:00:00Z', organizer_id: admin.user.id, address: '1 Test Street' }, { system: true, incomplete: true });
    await safety.alertOverdueCheckins(); // the count is over all agencies: check-ins that another test file left open are told first
    await act('start_safety_checkin', { event_id: visit.id, minutes: 30, backup_id: backup.user.id });
    expect(await safety.alertOverdueCheckins()).toBe(0);
    clock.setClockOffset(new Date('2027-03-10T19:00:00Z').getTime() - Date.now());
    expect(await safety.alertOverdueCheckins()).toBe(1);
    expect(await safety.alertOverdueCheckins()).toBe(0);
    await act('end_safety_checkin', { event_id: visit.id });
    expect((await engine.getRecord(admin, 'calendar_event', visit.id)).safety_ended_at).toBeTruthy();
  });
});
