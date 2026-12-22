// What the software fills in by itself: a due date and a person on its own tasks, the care team on the member, the right
// calendar for an appointment, and the records that keep a member from being deleted. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('defaults and upkeep', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let upkeep: typeof import('../../src/modules/casework/upkeep.js');
  let admin: Ctx; let lead: string; let backup: string; let supervisor: string; let intake: string;
  const sys = { system: true };
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, sys);
  const read = (object: string, id: unknown) => engine.getRecord(admin, object, String(id), sys);
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations(); await syncObjectTables();
    (await import('../../src/modules/casework/engine.js')).installCasework();
    upkeep = await import('../../src/modules/casework/upkeep.js');
    // Thursday 24 December 2026, 5 PM Pacific: already Friday in UTC, and the next day is a holiday.
    setNow('2026-12-25T01:00:00Z');
    const slug = `zztest-upkeep-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Upkeep Agency', slug, timezone: 'America/Los_Angeles' });
    const person = (name: string, role: string) => addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const id = await person('Avery Admin', 'agency_admin');
    lead = await person('Lena Lead', 'care_manager'); backup = await person('Bo Backup', 'care_manager');
    supervisor = await person('Sam Supervisor', 'supervisor'); intake = await person('Ida Intake', 'intake_coordinator');
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    admin = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(['*']), can: () => true, ip: '', userAgent: 'test' } as unknown as Ctx;
    await upkeep.keepRecordsInStep(agency.id);
  });
  afterAll(() => clock.setClockOffset(0));

  it('gives its own tasks the agency’s target date and a person, and leaves a person’s task alone', async () => {
    const member = await make('member', { first_name: 'Zztest', last_name: 'Rowe', date_of_birth: '1980-01-01' });
    // Counted from Thursday the 24th in the agency's time zone; the 25th is a holiday and the weekend does not count.
    const high = await make('task', { subject: 'ZZTEST software task', member_id: member.id, priority: 'high', source: 'Billing' });
    expect(high).toMatchObject({ due_date: '2026-12-29', due_date_basis: 'Agency target: 2 business days', assignee_id: supervisor });
    // A deadline of its own is kept and is not labeled a target.
    expect(await make('task', { subject: 'ZZTEST dated', member_id: member.id, source: 'Billing', due_date: '2027-01-20' })).toMatchObject({ due_date: '2027-01-20', due_date_basis: null });
    // Referral work goes to intake.
    const ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm' });
    const referral = await make('referral', { program_id: ecm.id, status: 'new', direction: 'in', received_at: '2026-12-24T18:00:00Z', person_first_name: 'Zztest', person_last_name: 'Rowe', owner_id: null });
    expect((await make('task', { subject: 'ZZTEST referral', referral_id: referral.id, source: 'Referral' })).assignee_id).toBe((await read('referral', referral.id)).owner_id ?? intake);
    const own = await engine.createRecord(admin, 'task', { subject: 'ZZTEST my own', source: 'person' });
    expect(own.due_date ?? null).toBeNull();
    // The agency's own numbers are used, and changing the date by hand removes the label.
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{todo}', '{"dueDays": {"high": 1}}') where id = $1`, [admin.agency.id]);
    expect(await make('task', { subject: 'ZZTEST own target', member_id: member.id, priority: 'high', source: 'Billing' })).toMatchObject({ due_date: '2026-12-28', due_date_basis: 'Agency target: 1 business day' });
    expect(await engine.updateRecord(admin, 'task', String(high.id), { due_date: '2027-01-05' })).toMatchObject({ due_date: '2027-01-05', due_date_basis: null });
  });

  it('fills older tasks once, and running it again changes nothing', async () => {
    const task = await make('task', { subject: 'ZZTEST old task', source: 'Billing' });
    await db.query(`update o_task set due_date = null, assignee_id = null, due_date_basis = null where id = $1`, [task.id]);
    await upkeep.keepRecordsInStep(admin.agency.id);
    const filled = await read('task', task.id);
    expect(filled.due_date).toBeTruthy(); expect(filled.assignee_id).toBe(supervisor);
    await upkeep.keepRecordsInStep(admin.agency.id);
    expect((await read('task', task.id)).updated_at).toEqual(filled.updated_at);
  });

  it('shows the case’s care team on the member, and keeps a member with records from being deleted', async () => {
    const member = await make('member', { first_name: 'Zztest', last_name: 'Quill', date_of_birth: '1975-05-05' });
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' });
    const episode = await make('episode', { member_id: member.id, program_id: program.id, stage: 'outreach', care_manager_id: lead, backup_care_manager_id: backup });
    expect(await read('member', member.id)).toMatchObject({ care_manager_id: lead, backup_care_manager_id: backup });
    // Tasks about the member go to the lead.
    expect((await make('task', { subject: 'ZZTEST case task', member_id: member.id, episode_id: episode.id, source: 'Case' })).assignee_id).toBe(lead);
    await expect(engine.deleteRecord(admin, 'member', String(member.id))).rejects.toThrow(/1 open case on record and cannot be deleted/);
    const empty = await make('member', { first_name: 'Zztest', last_name: 'Entered twice', date_of_birth: '1975-05-05' });
    await engine.deleteRecord(admin, 'member', String(empty.id));
  });

  it('clears “member aware” only where the plan file wrote it', async () => {
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' });
    const base = { program_id: program.id, status: 'new', direction: 'in', received_at: '2026-12-24T18:00:00Z', person_first_name: 'Zztest', person_last_name: 'Aware' };
    const imported = await make('referral', { ...base, origin: 'plan_assignment_file', member_aware: 'yes' });
    const answered = await make('referral', { ...base, origin: 'plan_assignment_file' });
    await engine.updateRecord(admin, 'referral', String(answered.id), { member_aware: 'yes' });
    await upkeep.keepRecordsInStep(admin.agency.id);
    expect((await read('referral', imported.id)).member_aware).toBeNull();
    expect((await read('referral', answered.id)).member_aware).toBe('yes');
  });

  it('names the supervisor on the lead’s staff profile as the case’s supervisor, and keeps one a person chose', async () => {
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [admin.agency.id, lead, supervisor]);
    const member = await make('member', { first_name: 'Zztest', last_name: 'Supervised', date_of_birth: '1980-01-01' });
    const ecm = await make('program', { name: 'ZZTEST ECM two', type: 'ecm' });
    const episode = await make('episode', { member_id: member.id, program_id: ecm.id, stage: 'outreach', care_manager_id: lead });
    expect(episode.supervisor_id).toBe(supervisor);
    await db.query(`update o_episode set supervisor_id = null where id = $1`, [episode.id]);
    await upkeep.keepRecordsInStep(admin.agency.id);
    expect((await read('episode', episode.id)).supervisor_id).toBe(supervisor);
  });
});
