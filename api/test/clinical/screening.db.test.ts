// Screening and assessment rules worked through a database. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('screening and assessment', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let forms: typeof import('../../src/modules/clinical/forms.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let supervisor: Ctx; let cm: Ctx; let clinician: Ctx; let ecm: string; let n = 0;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  const open = (key: string) => db.query<{ id: string; subject: string; assignee_id: string; due: string | null; priority: string; description: string | null }>(`select id, subject, assignee_id, to_char(due_date, 'YYYY-MM-DD') as due, priority, description from o_task where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'cancelled')`, [admin.agency.id, key]);
  const person = (more: Record<string, unknown> = {}): Promise<RecordRow> => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Screen${++n}`, date_of_birth: '1980-05-01', status: 'active', ...more }, { system: true });
  const enrol = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: supervisor.user.id, ...more }, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); forms = await import('../../src/modules/clinical/forms.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-screen-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Screening Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string, credentials: string | null = null): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!', ...(credentials ? { credentials } : {}) });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from staff_account where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx;
    };
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agency.id]);
    admin = await staff('Avery Quill', 'agency_admin'); supervisor = await staff('Sam Reed', 'supervisor', 'LCSW'); cm = await staff('Ana Ortiz', 'care_manager'); clinician = await staff('Kim Lane', 'clinician', 'LMFT');
    ecm = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
    await forms.seedStandardForms(admin, true);
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('starts the transition tool only from a clinician’s decision, keeps its fields, and holds a task until the member is connected', async () => {
    const member = await person({ cin: '91234567A', city: 'Santa Zztest' }); const episode = await enrol(member.id);
    await expect(forms.startResponse(cm, { formKey: 'dhcs_8765_b', memberId: member.id })).rejects.toThrow('Record the clinician’s decision');
    await expect(act(cm, 'record_transition_decision', { member_id: member.id, kind: 'transition', destination: 'county_mhp' })).rejects.toThrow('decision is a clinician’s');
    const decision = await act(clinician, 'record_transition_decision', { member_id: member.id, kind: 'transition', destination: 'county_mhp' });
    expect(await engine.getRecord(admin, 'transition_decision', decision.id)).toMatchObject({ clinician_name: 'Kim Lane, LMFT', episode_id: episode.id });
    const started = await forms.startResponse(cm, { formKey: 'dhcs_8765_b', memberId: member.id });
    const id = started.response.id;
    expect(started.response.answers).toMatchObject({ b01: 'mcp', b25: '91234567A', b41: 'transition', b18: 'Santa Zztest' }); expect((started.response.answers as any).b48).toBeUndefined();
    const fields = started.definition.pages[0]!.sections.flatMap((s) => s.fields.map((f) => f.key));
    expect(fields).toEqual(Array.from({ length: 52 }, (_, i) => `b${String(i + 1).padStart(2, '0')}`));
    expect(await open(`toc:${decision.id}:destination`)).toHaveLength(1);
    await expect(forms.saveResponse(cm, id, { extra_note: 'x' }, { merge: true })).rejects.toThrow('takes no other fields');
    await expect(forms.saveResponse(cm, id, { b25: '123-45-6789' }, { merge: true })).rejects.toThrow('Social Security');
    await expect(forms.saveResponse(cm, id, { b25: '91234568B' }, { merge: true })).rejects.toThrow('as it is on the member record');
    await expect(forms.saveResponse(cm, id, { b49: '(805) 555-0100' }, { merge: true })).rejects.toThrow('only from a verified contact');
    const contact = await engine.createRecord(admin, 'destination_contact', { name: 'ZZTEST County MHP', kind: 'county_mhp', fax: '8055550100', phone: '8055550101' });
    await expect(act(cm, 'fill_destination_contact', { response_id: id })).rejects.toThrow('No verified');
    await act(admin, 'verify_destination_contact', { contact_id: contact.id, source: 'ZZTEST letter' });
    await act(cm, 'fill_destination_contact', { response_id: id });
    expect((await forms.getResponse(cm, id)).response.answers).toMatchObject({ b48: 'ZZTEST County MHP' }); expect(await open(`toc:${decision.id}:destination`)).toHaveLength(0);
    // A changed number is verified again before it is used.
    await engine.updateRecord(admin, 'destination_contact', contact.id, { fax: '8055550199' }); expect((await engine.getRecord(admin, 'destination_contact', contact.id)).verified_on).toBeNull();
    const [task] = await open(`toc:${decision.id}:connect`); expect(task).toBeTruthy();
    await engine.updateRecord(admin, 'task', task!.id, { status: 'done' }, { system: true });
    await expect.poll(async () => (await open(`toc:${decision.id}:connect`)).length).toBe(1);
    await act(cm, 'record_transition_connection', { decision_id: decision.id, connected_on: '2026-12-01', provider: 'ZZTEST Clinic' });
    expect(await open(`toc:${decision.id}:connect`)).toHaveLength(0);
    expect((await engine.getRecord(admin, 'episode', episode.id)).stage).toBe('enrolled');
  });
});
