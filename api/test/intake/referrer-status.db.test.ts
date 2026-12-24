// What a referrer may see of a referral: nothing until the agency turns it on, only the status through an expiring link,
// "unable to reach" apart from "declined", and nothing at all for a restricted referral.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('referral status for the referrer', () => {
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
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(os.tmpdir(), 'zztest-referrer-')) });
    await import('../../src/objects/index.js');
    const { allActions } = await import('../../src/platform/actions.js');
    await import('../../src/modules/intake/criteria.js');
    await import('../../src/modules/intake/program-criteria.js');
    await import('../../src/modules/intake/referrer-status.js');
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
    const slug = `zztest-referrer-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Referrer Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    intakeUser = await person('Ida Intake', 'intake_coordinator');
    other = await person('Casey Caremanager', 'care_manager');
    supervisorId = (await person('Sam Supervisor', 'supervisor')).user.id;
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    program = await engine.createRecord(intakeUser, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    hospital = await engine.createRecord(intakeUser, 'organization', { name: 'ZZTEST General Hospital' }, { system: true });
    payer = await engine.createRecord(intakeUser, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  const referral = (extra: Record<string, unknown> = {}) => engine.createRecord(intakeUser, 'referral', { direction: 'in', program_id: program.id, person_first_name: 'ZZTEST', person_last_name: 'Personlast', referrer_name: 'ZZTEST Referrer', referrer_email: 'referrer@example.test', received_at: '2027-03-01T18:00:00Z', ...extra }, { system: true });
  const turnOn = async () => { const settings = { ...intakeUser.agency.settings, crm: { referrer_updates: true } }; await db.query(`update agency set settings = $2 where id = $1`, [intakeUser.agency.id, JSON.stringify(settings)]); intakeUser.agency.settings = settings; };

  it('keeps "unable to reach" apart from "declined"', async () => {
    const { referrerStatusWords } = await import('../../src/modules/intake/referrer-status.js');
    expect(referrerStatusWords({ status: 'declined', decline_reason: 'Not in the service area' })).toBe('Declined');
    expect(referrerStatusWords({ status: 'declined', decline_reason: 'We could not reach the person' })).toBe('Unable to reach');
    expect(referrerStatusWords({ status: 'declined', loop_closure_reason: '3' })).toBe('Unable to reach');
    expect(referrerStatusWords({ status: 'converted' })).toBe('Accepted');
  });

  it('sends nothing while the agency has it turned off, then a link that shows the status without a name and records the opening', async () => {
    const r = await referral();
    await expect(act('send_referrer_status', { referral_id: r.id })).rejects.toThrow('turned off');
    await turnOn();
    await expect(act('send_referrer_status', { referral_id: r.id })).resolves.toEqual({ sent_to: 'referrer@example.test' });
    const [mail] = await db.query<{ body: string; subject: string }>(`select body, subject from outbox_message where agency_id = $1 and kind = 'referrer_status' order by created_at desc limit 1`, [intakeUser.agency.id]);
    expect(`${mail!.subject} ${mail!.body}`).not.toContain('Personlast');
    const token = /referral-status\/([A-Za-z0-9_-]{32})/.exec(mail!.body)![1]!;
    const { referrerStatusPage } = await import('../../src/modules/intake/referrer-status.js');
    const page = await referrerStatusPage(token);
    expect(page.status).toBe('Received');
    expect(JSON.stringify(page)).not.toContain('Personlast');
    expect((await db.query<{ opened_at: Date | null }>(`select opened_at from referrer_status_send where referral_id = $1`, [r.id]))[0]!.opened_at).not.toBeNull();
    clock.setClockOffset(new Date('2027-06-01T18:00:00Z').getTime() - Date.now());
    await expect(referrerStatusPage(token)).rejects.toThrow();
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });
});
