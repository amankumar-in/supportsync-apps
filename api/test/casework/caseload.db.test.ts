// The caseload's worked-out columns, and the backup's cover that lasts exactly as long as the absence.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('caseload', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let admin: Ctx; let backup: Ctx;
  let person: (name: string, role: string) => Promise<Ctx>;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(os.tmpdir(), 'ss-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `cl-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Caseload', slug });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    admin = await person('Ada Admin', 'agency_admin'); backup = await person('Bo Backup', 'care_manager');
    clock.setClockOffset(new Date('2027-03-10T18:00:00Z').getTime() - Date.now());
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  it('puts a sensitive program’s tag on its cases and keeps them out of every list', async () => {
    const shelter = await engine.createRecord(admin, 'program', { name: 'ZZTEST Shelter', type: 'other', record_tag: 'sensitive_service' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Quiet' }, { system: true, incomplete: true });
    await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: shelter.id, stage: 'enrolled', care_manager_id: admin.user.id }, { incomplete: true });
    expect((await engine.listRecords(admin, 'episode', { filters: [{ field: 'member_id', op: 'eq', value: member.id }] })).total).toBe(0);
  });

  it('shows a program’s unassigned referrals only to people who work in it', async () => {
    const team = await person('Tia Teamlead', 'care_manager');
    const mine = { ...team, membership: { ...team.membership, team_id: '00000000-0000-4000-8000-000000000001' }, role: { ...team.role, record_access: 'team' as const } };
    const other = await engine.createRecord(admin, 'program', { name: 'ZZTEST Other', type: 'chw', staff_ids: [admin.user.id] }, { system: true });
    const r = await engine.createRecord(admin, 'referral', { direction: 'in', status: 'new', program_id: other.id, person_last_name: 'ZZTEST' }, { system: true, incomplete: true });
    await db.query(`update o_referral set owner_id = null, backup_owner_id = null, created_by = null where id = $1`, [r.id]);
    const seen = async () => (await engine.listRecords(mine, 'referral', { filters: [{ field: 'program_id', op: 'eq', value: other.id }] })).total;
    expect(await seen()).toBe(0);
    await engine.updateRecord(admin, 'program', other.id, { staff_ids: [admin.user.id, team.user.id] });
    expect(await seen()).toBe(1);
  });

  it('shows the next open task of a case, and no worked-out field takes the name of the record itself', async () => {
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST Tasks', type: 'chw' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Tasked' }, { system: true, incomplete: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: admin.user.id }, { system: true, incomplete: true });
    await engine.createRecord(admin, 'task', { subject: 'Call ZZTEST', member_id: member.id, episode_id: episode.id, status: 'open', due_date: '2027-03-12', assignee_id: admin.user.id }, { system: true, incomplete: true });
    const [row] = (await engine.listRecords(admin, 'episode', { filters: [{ field: 'member_id', op: 'eq', value: member.id }] })).records;
    expect(row).toMatchObject({ next_task: 'Call ZZTEST' });
    expect(String(row!.next_task_due)).toContain('2027');
    // “Last contact” is one day wherever it is read: here an attempt that reached the member, with no signed note.
    await engine.createRecord(admin, 'outreach_attempt', { member_id: member.id, episode_id: episode.id, attempted_at: '2027-03-02T18:00:00Z', method: 'phone', outcome: 'reached' });
    const { lastContact } = await import('../../src/modules/casework/next-step.js');
    const listed = String((await engine.getRecord(admin, 'episode', episode.id)).last_contact).slice(0, 10);
    expect(listed).toBe('2027-03-02');
    expect(await lastContact(admin, await engine.getRecord(admin, 'episode', episode.id))).toBe(listed);
    // Every worked-out field of every record type runs against its own table, under the name the engine gives the record.
    const { allObjects, takesRecordName } = await import('../../src/platform/registry.js'); const { tableOf } = await import('../../src/platform/ddl.js');
    for (const object of allObjects()) for (const field of object.fields.filter((f) => f.sql)) {
      expect(takesRecordName(field.sql!('t')), `${object.key}.${field.key}`).toBe(false);
      await db.query(`select ${field.sql!('t')} from ${tableOf(object)} t limit 1`);
    }
  });

  it('lists the backup’s cover only while the care manager is away, and works out the overdue days', async () => {
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Cover' }, { system: true, incomplete: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: admin.user.id, backup_care_manager_id: backup.user.id, next_contact_due: '2027-03-07' }, { system: true, incomplete: true });
    const covering = async () => (await engine.listRecords(backup, 'episode', { filters: [{ field: 'covered_by', op: 'eq', value: 'me' }] })).records;
    expect(await covering()).toEqual([]);
    expect(await engine.getRecord(admin, 'episode', episode.id)).toMatchObject({ contact_overdue_days: 3 });
    expect((await engine.getRecord(admin, 'member', member.id)).contact_overdue_days).toBe(3);
    await engine.createRecord(admin, 'calendar_event', { kind: 'out_of_office', staff_id: admin.user.id, title: 'ZZTEST leave', start_at: '2027-03-09T08:00:00Z', end_at: '2027-03-12T08:00:00Z' }, { system: true, incomplete: true });
    expect((await covering()).map((r) => r.id)).toEqual([episode.id]);
    clock.setClockOffset(new Date('2027-03-13T18:00:00Z').getTime() - Date.now());
    expect(await covering()).toEqual([]);
  });
});
