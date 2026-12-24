// The health record: nothing on a list is a statement with a name, a medication stops with its reason, readings are compared by age. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('health record', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let supervisor: Ctx; let cm: Ctx; let clinician: Ctx; let ecm: string; let n = 0; let health: typeof import('../../src/modules/clinical/health.js');
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  const person = (more: Record<string, unknown> = {}): Promise<RecordRow> => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Screen${++n}`, date_of_birth: '1980-05-01', status: 'active', ...more }, { system: true });
  const enrol = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: supervisor.user.id, ...more }, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/clinical/transitions.js'); await import('../../src/modules/clinical/assessment-tasks.js'); 
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-health-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Screening Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string, credentials: string | null = null): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!', ...(credentials ? { credentials } : {}) });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from staff_account where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx;
    };
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agency.id]);
    admin = await staff('Avery Quill', 'agency_admin'); supervisor = await staff('Sam Reed', 'supervisor', 'LCSW'); cm = await staff('Ana Ortiz', 'care_manager'); clinician = await staff('Kim Lane', 'clinician', 'LMFT');
    ecm = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
    health = await import('../../src/modules/clinical/health.js');
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });
  const chart = (ctx: Ctx, id: string) => health.chartSummary(ctx, id);
  const refused = async (run: () => Promise<unknown>) => { try { await run(); } catch (e) { return (e as Error).message; } throw new Error('It was not refused.'); };

  it('says who found no medication and no known allergies, and when; the first real entry ends it', async () => {
    const member = await person(); expect((await chart(cm, member.id)).medications.none).toBeNull();
    await act(clinician, 'record_no_medications', { member_id: member.id, source: 'member' }); await act(clinician, 'record_no_known_allergies', { member_id: member.id, source: 'member' });
    const c = await chart(cm, member.id); expect(c.medications.none).toMatchObject({ by: 'Kim Lane, LMFT', on: expect.stringMatching(/^\d{4}-/) }); expect(c.allergies).toMatchObject({ noKnownAllergies: true, reviewed: { by: clinician.user.id } });
    await engine.createRecord(clinician, 'medication', { member_id: member.id, name: 'ZZTEST metformin', dose: '500 mg', source: 'member' }); await engine.createRecord(clinician, 'allergy', { member_id: member.id, allergen: 'ZZTEST penicillin', status: 'active' });
    expect((await chart(cm, member.id)).medications.none).toBeNull();
    await expect.poll(async () => (await chart(cm, member.id)).allergies.noKnownAllergies).toBe(false);
    expect(await refused(() => act(clinician, 'record_no_medications', { member_id: member.id, source: 'member' }))).toMatch(/medications on the list/); expect(await refused(() => act(clinician, 'record_no_known_allergies', { member_id: member.id, source: 'member' }))).toMatch(/allergies on the list/);
  });

  it('stops a medication with a reason and keeps every change of it', async () => {
    const member = await person(); const med = await engine.createRecord(clinician, 'medication', { member_id: member.id, name: 'ZZTEST lisinopril', dose: '10 mg', obtained: 'outside', source: 'member' });
    await engine.updateRecord(clinician, 'medication', med.id, { dose: '20 mg' });
    expect(await refused(() => engine.updateRecord(clinician, 'medication', med.id, { status: 'stopped' }))).toMatch(/Stop reason is required/);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
    expect(await refused(() => act(clinician, 'discontinue_medication', { medication_id: med.id, reason: 'other', stopped_on: today }))).toMatch(/what the reason was/);
    await act(clinician, 'discontinue_medication', { medication_id: med.id, reason: 'side_effect', comment: 'ZZTEST cough', stopped_on: today });
    const c = await chart(cm, member.id); expect(c.medications.active).toHaveLength(0); expect(c.medications.stopped[0]).toMatchObject({ stop_reason: 'Side effect: ZZTEST cough' });
    const h = await act(cm, 'get_health_entry_history', { object: 'medication', id: med.id }); expect(h.changes.length).toBeGreaterThanOrEqual(3); expect(JSON.stringify(h.changes)).toContain('20 mg');
  });

  it('compares a reading with the range of the age on that day, and never gives a percentile without the published table', async () => {
    const adult = await person(); await engine.createRecord(clinician, 'vital_sign', { member_id: adult.id, taken_at: '2026-12-01T18:00:00Z', systolic: 150, diastolic: 70, pulse: 72, respirations: 25 });
    const a = await chart(cm, adult.id); expect(Object.values(a.vitals.readings)[0]).toMatchObject({ flags: { systolic: 'high', respirations: 'high' }, percentiles: null }); expect(a.vitals.ranges.every((r: any) => r.source)).toBe(true);
    const child = await person({ date_of_birth: '2020-12-01', sex_at_birth: 'F' }); await engine.createRecord(clinician, 'vital_sign', { member_id: child.id, taken_at: '2026-12-02T18:00:00Z', respirations: 25, pulse: 110, weight_lb: 45 });
    const before = await chart(cm, child.id); expect(before.vitals).toMatchObject({ minor: true, growth_source: 'CDC growth charts (2000), ages 2 to 20', growth_missing: null }); const share = (Object.values(before.vitals.readings)[0] as any).percentiles.weight; expect(share).toBeGreaterThan(20); expect(share).toBeLessThan(65);
    // Made-up lines, only to check the arithmetic: at the median the share is one half.
    await db.query(`insert into growth_reference values ('weight', 'F', 72, 1, $1, 0.1, 'ZZTEST')`, [45 * 0.45359237]); expect(Object.values((await chart(cm, child.id)).vitals.readings)[0]).toMatchObject({ percentiles: { weight: 50 } });
    await db.query(`delete from growth_reference`);
    const { percentile } = await import('../../src/modules/clinical/vital-ranges.js'); expect(percentile(11, 1, 10, 0.1)).toBe(84.1); expect(percentile(9, 0, 9, 0.1)).toBe(50);
  });

  it('shows the parts of the record a program uses, and all of them without a choice', async () => {
    const member = await person(); await enrol(member.id); expect((await chart(cm, member.id)).sections).toBeNull();
    const ctx = { ...cm, agency: { ...cm.agency, settings: { ...cm.agency.settings, clinical: { healthSections: { [ecm]: ['problems', 'medications'] } } } } }; expect((await chart(ctx, member.id)).sections).toEqual(['problems', 'medications']);
  });

  it('offers only reviewed material, the member’s language first, and an address without anything about the member', async () => {
    const member = await person({ written_language: 'spanish' }); const problem = await engine.createRecord(clinician, 'diagnosis', { member_id: member.id, code: 'E11.9', description: 'ZZTEST diabetes', status: 'active' });
    const make = (title: string, more: Record<string, unknown>) => engine.createRecord(admin, 'education_material', { title, codes: ['E11'], link: 'https://example.test/x', ...more }, { system: true });
    const seen = { reviewed_by: clinician.user.id, reviewed_on: '2026-12-01' }; await make('ZZTEST English', { language: 'english', ...seen }); await make('ZZTEST Spanish', { language: 'spanish', ...seen }); await make('ZZTEST not reviewed', { language: 'spanish' });
    const r = await act(cm, 'list_education_material', { object: 'diagnosis', id: problem.id }); expect(r.own.map((x: any) => x.title)).toEqual(['ZZTEST Spanish', 'ZZTEST English']);
    expect(r.library.map((x: any) => x.language)).toEqual(['spanish', 'english']); expect(r.library[0].url).toContain('E11.9'); expect(r.library[0].url).not.toMatch(new RegExp(`${member.id}|ZZTEST|Health`));
    await act(clinician, 'record_education_given', { object: 'diagnosis', id: problem.id, title: 'ZZTEST Spanish', language: 'spanish', how: 'printed' });
    expect((await act(cm, 'get_health_entry_history', { object: 'diagnosis', id: problem.id })).changes[0].summary).toBe('Education material given on paper: ZZTEST Spanish (Spanish)');
  });
});
