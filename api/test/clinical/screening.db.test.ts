// Screening and assessment rules worked through a database. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('screening and assessment', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let forms: typeof import('../../src/modules/clinical/forms.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let supervisor: Ctx; let cm: Ctx; let clinician: Ctx; let ecm: string; let cencal: string; let n = 0;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  const open = (key: string) => db.query<{ id: string; subject: string; assignee_id: string; due: string | null; priority: string; description: string | null }>(`select id, subject, assignee_id, to_char(due_date, 'YYYY-MM-DD') as due, priority, description from o_task where agency_id = $1 and source_key like $2 and deleted_at is null and status not in ('done', 'cancelled')`, [admin.agency.id, key]);
  const person = (more: Record<string, unknown> = {}): Promise<RecordRow> => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Screen${++n}`, date_of_birth: '1980-05-01', status: 'active', ...more }, { system: true });
  const enrol = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: supervisor.user.id, ...more }, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/clinical/transitions.js'); await import('../../src/modules/clinical/assessment-tasks.js'); forms = await import('../../src/modules/clinical/forms.js');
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
    cencal = (await engine.createRecord(admin, 'payer', { name: 'CenCal Health', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true })).id;
    await forms.seedStandardForms(admin, true);
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  const tasks = (episode: string) => db.query<{ subject: string; due: string | null; description: string; source_key: string; assignee_id: string }>(`select subject, to_char(due_date, 'YYYY-MM-DD') as due, coalesce(description, '') as description, source_key, assignee_id from o_task where agency_id = $1 and episode_id = $2 and source = 'Assessment' and deleted_at is null and status not in ('done', 'cancelled') order by source_key`, [admin.agency.id, episode]);
  const planCase = async (dob: string, more: Record<string, unknown> = {}) => {
    const member = await person({ date_of_birth: dob });
    const episode = await enrol(member.id, { payer_id: cencal, enrolled_on: '2026-10-01', ...more });
    return { member, episode };
  };

  it('labels the plan’s date, shows none under 21 and asks the plan, and asks who decides when a member turns 21', async () => {
    const { syncAssessmentTasks } = await import('../../src/modules/clinical/assessment-tasks.js');
    const adult = await planCase('1975-03-03', { assessment_due: '2027-01-04' });
    await syncAssessmentTasks(admin, adult.episode.id);
    const [a] = await tasks(adult.episode.id);
    expect(a).toMatchObject({ subject: 'Complete the comprehensive assessment', due: '2027-01-04' });
    expect(a!.description).toContain('CenCal Health forms outline'); expect(a!.description).toContain('Plan source, not confirmed for this agency.');

    const child = await planCase('2012-03-03');
    await engine.createRecord(admin, 'authorization', { member_id: child.member.id, payer_id: cencal, episode_id: child.episode.id, program_id: ecm, type: 'initial', status: 'approved', decision_on: '2026-12-01', start_date: '2026-12-01', end_date: '2027-06-01' }, { system: true });
    await syncAssessmentTasks({ ...admin, agency: { ...admin.agency, settings: { clinical: { under21AssessmentReminderDays: 20 } } } }, child.episode.id);
    const [c] = await tasks(child.episode.id);
    expect(c).toMatchObject({ subject: 'Complete the comprehensive assessment (the plan has not published a due date)', due: null });
    expect(c!.description).toContain('Due date not published.');
    expect(await open(`assessment:ask_plan:${cencal}`)).toHaveLength(1);

    const turned = await planCase('2005-11-15');
    await syncAssessmentTasks(admin, turned.episode.id); await syncAssessmentTasks(admin, turned.episode.id);
    const age = await open(`assessment:${turned.episode.id}:age21`);
    expect(age).toHaveLength(1); expect(age[0]!.assignee_id).toBe(supervisor.user.id);
  });

  it('offers a reassessment after a change and makes the task only on acceptance; ECM is never scheduled', async () => {
    const member = await person(); const episode = await enrol(member.id);
    const offered = await act(cm, 'record_needs_change', { member_id: member.id, detail: 'ZZTEST lost housing' });
    expect(await db.query(`select 1 from o_task where agency_id = $1 and episode_id = $2 and source_key like 'reassess_offer:%'`, [admin.agency.id, episode.id])).toHaveLength(0);
    await act(cm, 'answer_reassessment_offer', { offer_id: offered.id, answer: 'accept' });
    expect(await open(`reassess_offer:${offered.id}`)).toHaveLength(1);
    await engine.createRecord(cm, 'transition_event', { member_id: member.id, type: 'housing_change', source: 'member', admit_date: '2026-12-20' });
    await expect.poll(async () => (await db.query(`select 1 from o_reassessment_offer where agency_id = $1 and member_id = $2 and trigger = 'transition'`, [admin.agency.id, member.id])).length).toBe(1);
    const form = await forms.getFormByKey(admin, 'ecm_comprehensive_assessment');
    await expect(engine.createRecord(admin, 'assessment_template', { program_id: ecm, form_id: form.id, reassess_months: 12, source_label: 'ZZTEST policy' })).rejects.toThrow('no scheduled reassessment');
    const other = await engine.createRecord(admin, 'program', { name: 'ZZTEST CHW', type: 'chw', status: 'active' }, { system: true });
    await expect(engine.createRecord(admin, 'assessment_template', { program_id: other.id, form_id: form.id, reassess_months: 6 })).rejects.toThrow('Schedule source is required');
    const phq = await forms.getFormByKey(admin, 'phq2');
    await engine.createRecord(admin, 'assessment_template', { program_id: other.id, form_id: phq.id, reassess_months: 6, source_label: 'ZZTEST program policy' });
    const second = await person(); const chw = await enrol(second.id, { program_id: other.id });
    const r = await forms.startResponse(cm, { formKey: 'phq2', memberId: second.id, episodeId: chw.id });
    const done = await forms.completeResponse(cm, r.response.id, { q1: 0, q2: 0 });
    expect(done.response.next_due).toBeTruthy();
    const { complianceList } = await import('../../src/modules/clinical/assessment-tasks.js');
    expect((await complianceList(admin, 400)).find((x) => x.id === r.response.id)).toMatchObject({ kind: 'reassessment', source: 'ZZTEST program policy' });
  });

  it('turns a positive social screen into needs to accept or dismiss, codes only on confirmation, and counts risk by the agency’s formula', async () => {
    const needs = await import('../../src/modules/clinical/needs.js');
    const member = await person(); const episode = await enrol(member.id);
    const r = await forms.startResponse(cm, { formKey: 'ahc_hrsn', memberId: member.id, episodeId: episode.id });
    await forms.completeResponse(cm, r.response.id, { q1: 'steady', q2: ['none'], q3: 'often', q4: 'never', q5: 'yes', q6: 'no', q7: 1, q8: 1, q9: 1, q10: 1 });
    const list = () => db.query<{ id: string; domain: string; status: string; diagnosis_id: string | null }>(`select id, domain, status, diagnosis_id from o_identified_need where agency_id = $1 and member_id = $2 order by domain`, [admin.agency.id, member.id]);
    expect((await list()).map((x) => [x.domain, x.status])).toEqual([['food', 'identified'], ['transportation', 'identified']]);
    expect(await db.query(`select 1 from o_diagnosis where agency_id = $1 and member_id = $2`, [admin.agency.id, member.id])).toHaveLength(0);
    const [food, transport] = await list();
    expect((await needs.needCodes(cm)).food!.map((c) => c.code)).toContain('Z59.41');
    await act(cm, 'dismiss_identified_need', { need_id: transport!.id, reason: 'Has a ride from family' });
    await expect(act(clinician, 'confirm_need_code', { need_id: food!.id, code: 'F32.9' })).rejects.toThrow();
    await act(clinician, 'confirm_need_code', { need_id: food!.id, code: 'Z59.41' });
    expect(await db.query(`select code, kind from o_diagnosis where agency_id = $1 and member_id = $2`, [admin.agency.id, member.id])).toEqual([{ code: 'Z59.41', kind: 'social_need' }]);

    expect(await needs.riskNow(admin, member.id)).toBeNull();
    const riskFormula = { inputs: [{ label: 'Food need', kind: 'flag' as const, match: 'need_food', points: 2 }, { label: 'Emergency visits', kind: 'ed_visits' as const, points: 3 }], levels: [{ label: 'Low', min: 0 }, { label: 'High', min: 4 }] };
    const withFormula = { ...admin, agency: { ...admin.agency, settings: { clinical: { riskFormula } } } };
    expect(await needs.recordRisk(withFormula, member.id)).toMatchObject({ level: 'Low', total: 2 });
    await engine.createRecord(admin, 'transition_event', { member_id: member.id, type: 'ed_visit', source: 'member', admit_date: '2026-12-10' });
    expect((await needs.riskView(withFormula, member.id))).toMatchObject({ current: { level: 'High', total: 5 } });
    expect((await needs.riskView(withFormula, member.id)).history).toHaveLength(2);
    expect((await engine.getRecord(admin, 'episode', episode.id)).stage).toBe('enrolled');
  });

  it('offers only complete social-need codes, the state’s priority ones first, and names what a risk formula can count', async () => {
    const needs = await import('../../src/modules/clinical/needs.js');
    const offered = await needs.needCodes(cm);
    for (const [domain, codes] of Object.entries(needs.NEED_CODES)) {
      expect(offered[domain]!.map((c) => c.code).sort()).toEqual([...codes].sort());
      expect(offered[domain]!.map((c) => c.priority)).toEqual(offered[domain]!.map((c) => c.priority).sort().reverse());
    }
    expect(offered.housing!.find((c) => c.code === 'Z59.10')).toMatchObject({ priority: true });
    expect(offered.transportation).toMatchObject([{ code: 'Z59.82', priority: false }]);
    const choices = await needs.screeningChoices(admin);
    expect(choices.forms.find((f) => f.key === 'ahc_hrsn')!.questions.find((q) => q.key === 'q5')!.options.map((o) => o.value)).toContain('yes');
    expect(choices.flags.find((f) => f.flag === 'need_food')!.forms.length).toBeGreaterThan(0);
    await expect(needs.screeningChoices(cm)).rejects.toThrow();
  });

  it('keeps the recommended level of care beside the clinician’s different one, with the reason', async () => {
    const definition = { schema: 1 as const, key: 'zz_level', title: 'ZZTEST level tool', languages: ['en' as const], settings: { whoMayFill: ['staff' as const], levelOfCare: true }, license: { status: 'agency_owned' as const },
      pages: [{ key: 'p1', sections: [{ key: 's1', fields: [{ key: 'q1', type: 'yes_no' as const, label: 'ZZTEST question', required: true }] }] }],
      scoring: [{ key: 'total', label: 'Points', method: 'sum' as const, items: ['q1'], max: 1, bands: [{ min: 0, max: 0, label: 'ZZTEST level one' }, { min: 1, max: 1, label: 'ZZTEST level two' }] }] };
    const made = await forms.createForm(admin, { key: 'zz_level', name: 'ZZTEST level tool', category: 'instrument', definition });
    await forms.publishForm(admin, made.form.id);
    const member = await person(); await enrol(member.id);
    const r = await forms.startResponse(cm, { formKey: 'zz_level', memberId: member.id });
    const done = await forms.completeResponse(cm, r.response.id, { q1: 'yes' });
    expect(done.response.level_of_care).toEqual({ recommended: 'ZZTEST level two' });
    await expect(act(clinician, 'record_level_of_care', { response_id: r.response.id, level: 'ZZTEST level one' })).rejects.toThrow('Reason is required');
    await act(clinician, 'record_level_of_care', { response_id: r.response.id, level: 'ZZTEST level one', reason: 'Recent gains seen at the visit' });
    expect((await forms.getResponse(clinician, r.response.id)).response.level_of_care).toMatchObject({ recommended: 'ZZTEST level two', chosen: 'ZZTEST level one', reason: 'Recent gains seen at the visit' });
  });

  it('assigns a measure on a schedule, reminds, and keeps what the member sends apart until staff verify it', async () => {
    const measures = await import('../../src/modules/clinical/measures.js');
    const member = await person({ portal_enabled: false }); await enrol(member.id);
    const phq = await forms.getFormByKey(admin, 'phq9');
    const { id } = await act(cm, 'assign_measure', { member_id: member.id, form_id: phq.id, every_days: 30, remind_days: 7 });
    const assignment = () => engine.getRecord(admin, 'measure_assignment', id);
    const first = String((await assignment()).response_id);
    expect((await forms.getResponse(cm, first)).response).toMatchObject({ status: 'draft', fill_source: 'member' });
    expect(await open(`measure:${id}:send:%`)).toHaveLength(1);
    await expect(act(cm, 'assign_measure', { member_id: member.id, form_id: phq.id })).rejects.toThrow('already assigned');
    const clock = await import('../../src/lib/clock.js');
    const later = (days: number) => clock.setClockOffset(days * 86_400_000);
    later(8); await measures.runMeasures(admin.agency.id); expect((await assignment()).reminded_on).toBeTruthy();
    later(31); await measures.runMeasures(admin.agency.id);
    expect(String((await assignment()).response_id)).toBe(first); // nothing is stacked on an unanswered one
    const link = await forms.createMemberLink(cm, first);
    await forms.publicSave(link.token, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`q${i + 1}`, 1])), true);
    expect((await forms.getResponse(cm, first)).response).toMatchObject({ status: 'completed', verified: false, fill_source: 'member' });
    later(62); await measures.runMeasures(admin.agency.id);
    expect(String((await assignment()).response_id)).not.toBe(first);
    const trend = await measures.measureTrends(admin, member.id);
    expect(trend.measures.find((m) => m.formKey === 'phq9')!.points).toMatchObject([{ score: 9, reported: true }]);
    clock.setClockOffset(0);
    await act(cm, 'stop_measure', { assignment_id: id }); expect((await assignment()).active).toBe(false);
  });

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
    await expect(forms.saveResponse(cm, id, { b25: '91234568B' }, { merge: true })).rejects.toThrow('exactly as it appears on the member record');
    await expect(forms.saveResponse(cm, id, { b49: '(805) 555-0100' }, { merge: true })).rejects.toThrow('only from a verified contact');
    const contact = await engine.createRecord(admin, 'destination_contact', { name: 'ZZTEST County MHP', kind: 'county_mhp', fax: '8055550100', phone: '8055550101' });
    await expect(act(cm, 'fill_destination_contact', { response_id: id })).rejects.toThrow('No verified');
    await act(admin, 'mark_destination_contact_verified', { contact_id: contact.id, source: 'ZZTEST letter' });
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
