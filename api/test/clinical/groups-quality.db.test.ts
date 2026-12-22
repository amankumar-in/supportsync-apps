// Member groups and quality measures. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('member groups and quality measures', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let admin: Ctx; let cm: Ctx; let other: Ctx; let n = 0;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const make = (object: string, v: Record<string, unknown>) => engine.createRecord(admin, object, v, { system: true });
  const member = async (more: Record<string, unknown> = {}) => (await make('member', { first_name: 'ZZTEST', last_name: `Q${++n}`, date_of_birth: '1970-02-03', ...more })).id;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); await import('../../src/modules/members/groups.js'); await import('../../src/modules/quality/actions.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-quality-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Quality Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, recordAccess: 'own' | 'all'): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: recordAccess }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Quill', 'agency_admin', 'all'); cm = await person('Ana Ortiz', 'care_manager', 'own'); other = await person('Ben Cho', 'care_manager', 'own');
  }, 120_000);
  beforeEach(() => clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now()));
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('keeps picked and rule groups, and never shows a member the person may not see', async () => {
    const mine = await member({ care_manager_id: cm.user.id, spoken_language: 'spanish' }); const theirs = await member({ care_manager_id: other.user.id, spoken_language: 'spanish' });
    const g = (await act(admin, 'save_member_group', { name: 'Spanish outreach', kind: 'picked', shared: true, member_ids: [mine, theirs] })).group; const list = (ctx: Ctx, id: string, object = 'member') => engine.listRecords(ctx, object, { filters: [{ field: 'member_group', op: 'in', value: [id] }] });
    expect((await list(admin, g.id)).total).toBe(2); expect((await list(cm, g.id)).records.map((r) => r.id)).toEqual([mine]);
    await expect(act(cm, 'change_group_members', { group_id: g.id, add: [mine] })).rejects.toThrow('Only the person who made this group'); await expect(act(cm, 'save_member_group', { name: 'x', kind: 'picked', member_ids: [theirs] })).rejects.toThrow('not open to you');
    const rules = (await act(admin, 'save_member_group', { name: 'Spanish', kind: 'rules', filters: [{ field: 'spoken_language', op: 'in', value: ['spanish'] }] })).group; expect((await list(admin, rules.id)).total).toBe(2); const late = await member({ spoken_language: 'spanish' }); expect((await list(admin, rules.id)).total).toBe(3);
    await expect(list(cm, rules.id)).rejects.toThrow('not shared with you'); await expect(act(admin, 'save_member_group', { name: 'y', kind: 'rules', filters: [] })).rejects.toMatchObject({ fields: [{ path: 'filters' }] });
    await make('task', { subject: 'ZZTEST a', member_id: mine }); await make('task', { subject: 'ZZTEST b', member_id: await member() }); expect((await list(admin, rules.id, 'task')).total).toBe(1);
    const { runReport } = await import('../../src/modules/reports/run.js'); const { normalizeDefinition } = await import('../../src/modules/reports/library.js'); const report = (object: string, field: string, op: string) => runReport(admin, normalizeDefinition({ object, filters: [{ field, op, value: [rules.id] }] }), { details: false });
    const total = (r: any) => r.rows.find((x: any) => x.total)?.cells.total?.v[0] ?? null; expect(total(await report('member', 'member_group', 'in'))).toBe(3); expect(total(await report('task', 'member_group', 'in'))).toBe(1); expect(total(await report('task', 'member_id.member_group', 'not_in'))).toBe(1);
    const made = await act(admin, 'create_group_tasks', { group_id: rules.id, subject: 'Call about the class', assign_to: 'care_manager' }); expect(made).toEqual({ tasks: 3, assigned_to_you: 1 }); await act(admin, 'create_group_tasks', { group_id: rules.id, subject: 'Call about the class', assign_to: 'care_manager' });
    expect((await db.query(`select assignee_id from o_task where agency_id = $1 and subject = 'Call about the class'`, [admin.agency.id])).map((r: any) => r.assignee_id).sort()).toEqual([admin.user.id, cm.user.id, other.user.id].sort());
    const copy = (await act(cm, 'copy_member_group', { group_id: g.id, name: 'Mine' })).group; expect((await list(cm, copy.id)).total).toBe(1); await act(admin, 'delete_member_group', { group_id: g.id }); await expect(list(admin, g.id)).rejects.toThrow('deleted'); expect((await engine.getRecord(admin, 'member', late)).id).toBe(late);
  });

  const visit = async (m: string, day: string, more: Record<string, unknown> = {}) => { const note = await make('note', { member_id: m, type: 'home_visit', service_date: day, contact_method: 'in_person', narrative: 'ZZTEST' }); await db.query(`update o_note set status = 'signed', member_present = true, service_date = $2, contact_method = $3 where id = $1`, [note.id, day, more.contact_method ?? 'in_person']); return note.id; };
  const line = async (key: string, m: string) => (await act(admin, 'get_quality_measure', { measure: key, year: 2026 })).lines.find((l: any) => l.member_id === m);
  const screen = async (m: string, day: string, positive: boolean) => db.query(`insert into o_form_response (id, agency_id, member_id, form_key, form_name, status, administered_on, flags, created_at, updated_at) values (gen_random_uuid(), $1, $2, 'phq9', 'PHQ-9', 'completed', $3, $4, now(), now())`, [admin.agency.id, m, day, positive ? ['depression_screen_positive'] : []]);

  it('judges depression screening by the visit, the 14 days before it and the 2 days after', async () => {
    const [none, neg, early, pos, kept, bipolar] = [await member(), await member(), await member(), await member(), await member(), await member()] as string[]; for (const m of [none, neg, early, pos, kept, bipolar]) await visit(m!, '2026-06-15');
    await screen(neg!, '2026-06-01', false); await screen(early!, '2026-05-31', false); await screen(pos!, '2026-06-15', true); await screen(kept!, '2026-06-15', true); await make('diagnosis', { member_id: bipolar, code: 'F31.9', description: 'Bipolar', status: 'resolved', resolved_date: '2019-01-01' });
    expect([(await line('depression_screening', none!)).standing, (await line('depression_screening', neg!)).standing, (await line('depression_screening', early!)).standing, (await line('depression_screening', pos!)).standing, (await line('depression_screening', bipolar!)).standing]).toEqual(['gap', 'met', 'gap', 'gap', 'excluded']);
    const record = (day: string) => act(admin, 'record_quality_entry', { measure: 'depression_screening', member_id: kept, kind: 'follow_up', day, reason: 'Therapy or other treatment' }); await record('2026-06-18'); expect((await line('depression_screening', kept!)).standing).toBe('gap'); await record('2026-06-17'); expect((await line('depression_screening', kept!)).standing).toBe('met');
    await expect(act(admin, 'record_quality_entry', { measure: 'depression_screening', member_id: none, kind: 'exception', day: '2026-06-15', reason: 'Busy' })).rejects.toMatchObject({ fields: [{ path: 'reason' }] }); await act(admin, 'record_quality_entry', { measure: 'depression_screening', member_id: none, kind: 'exception', day: '2026-06-15', reason: 'Member refused' }); expect((await line('depression_screening', none!)).standing).toBe('exception');
    const all = await act(admin, 'get_quality_measure', { measure: 'depression_screening', year: 2026 }); expect(all.rate).toBe(Math.round((all.met / (all.met + all.gap)) * 1000) / 10); expect((await act(admin, 'list_care_gaps', { member_id: pos })).gaps.map((g: any) => g.key)).toContain('depression_screening');
  });

  it('judges blood pressure, weight, A1c, tobacco and medication review as published', async () => {
    const m = await member(); const first = await visit(m, '2026-03-02'); await visit(m, '2026-09-01', { contact_method: 'video' }); for (const [code, description] of [['I10', 'Hypertension'], ['E11.9', 'Diabetes']]) await make('diagnosis', { member_id: m, code, description, status: 'active', onset_date: '2020-01-01' });
    const vital = (taken_at: string, v: Record<string, unknown>) => make('vital_sign', { member_id: m, taken_at, ...v }); await vital('2026-03-02T18:00:00Z', { systolic: 150, diastolic: 95, height_in: 65, weight_lb: 130 }); expect((await line('blood_pressure_control', m)).standing).toBe('gap'); expect((await line('bmi_screening', m))).toMatchObject({ standing: 'met', detail: 'BMI 21.6' });
    await vital('2026-09-01T18:00:00Z', { systolic: 142, diastolic: 84, height_in: 65, weight_lb: 190, source: 'member' }); await vital('2026-09-01T19:00:00Z', { systolic: 138, diastolic: 92 }); expect((await line('blood_pressure_control', m))).toMatchObject({ standing: 'met', detail: '138/84' }); expect((await line('bmi_screening', m)).detail).toBe('BMI 21.6');
    expect((await line('diabetes_control', m))).toMatchObject({ standing: 'gap', detail: 'No A1c' }); await make('lab_result', { member_id: m, test_name: 'Hemoglobin A1c', loinc_code: '4548-4', value: '9.4', unit: '%', collected_on: '2026-04-01' }); expect((await line('diabetes_control', m)).standing).toBe('gap'); await make('lab_result', { member_id: m, test_name: 'Hemoglobin A1c', loinc_code: '4548-4', value: '9.0', unit: '%', collected_on: '2026-10-01' }); expect((await line('diabetes_control', m)).standing).toBe('met');
    expect((await line('tobacco_screening', m)).detail).toBe('Not asked'); const topic = (await engine.picklistOptions(admin.agency.id, 'social_history_topic')).find((o) => o.label === 'Tobacco use')!.value; await make('health_history', { member_id: m, kind: 'social', name: 'Tobacco use', topic, status: 'current', happened_on: '2026-03-02' }); expect((await line('tobacco_screening', m)).detail).toBe('User, no help to quit recorded');
    await act(admin, 'record_quality_entry', { measure: 'tobacco_screening', member_id: m, kind: 'follow_up', day: '2026-03-02', reason: 'Brief counseling' }); expect((await line('tobacco_screening', m)).standing).toBe('met');
    await make('medication_reconciliation', { member_id: m, performed_on: '2026-03-02' }); const visits = (await act(admin, 'get_quality_measure', { measure: 'medication_list', year: 2026 })).lines.filter((l: any) => l.member_id === m); expect(visits.map((l: any) => [l.note_id === first, l.standing])).toEqual([[true, 'met'], [false, 'gap']]);
    const board = await act(admin, 'list_quality_measures', { year: 2026 }); const sugar = board.measures.find((x: any) => x.key === 'diabetes_control'); expect(sugar.higher).toBe(false); expect(sugar.rate).toBe(0);
    await act(admin, 'save_quality_settings', { measures: [{ key: 'diabetes_control', on: false, target: null }, { key: 'blood_pressure_control', on: true, target: 70 }] }); const next = await act(admin, 'list_quality_measures', { year: 2026 }); expect(next.measures.some((x: any) => x.key === 'diabetes_control')).toBe(false); expect(next.measures.find((x: any) => x.key === 'blood_pressure_control').target).toBe(70);
  });
});
