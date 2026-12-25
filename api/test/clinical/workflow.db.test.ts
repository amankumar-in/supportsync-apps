// End-to-end checks of the clinical workflows against a real database.
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database:
//   createdb supportsync_test_clin && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_clin npm test
// Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('clinical workflows with a database', () => {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let forms: typeof import('../../src/modules/clinical/forms.js');
  let notes: typeof import('../../src/modules/clinical/notes.js');
  let careplans: typeof import('../../src/modules/clinical/careplans.js');
  let consents: typeof import('../../src/modules/clinical/consents.js');
  let referrals: typeof import('../../src/modules/clinical/referrals.js');
  let health: typeof import('../../src/modules/clinical/health.js');
  let supervision: typeof import('../../src/modules/clinical/supervision.js');
  let rules: typeof import('../../src/modules/clinical/rules.js');
  let admin: Ctx; let supervisor: Ctx; let manager: Ctx; let trainee: Ctx; let biller: Ctx;
  let member: RecordRow; let minor: RecordRow; let episode: RecordRow; let program: RecordRow;
  let today: string;
  let serial = 0;

  const ctxFor = async (agencyId: string, userId: string): Promise<Ctx> => {
    const [row] = await db.query<Record<string, unknown>>(
      `select m.id as m_id, m.role_id, m.team_id, m.title, m.credentials, m.preferences, r.key, r.name as r_name, r.record_access, r.permissions, u.name, u.email, row_to_json(a) as agency
         from staff_account m join role r on r.id = m.role_id join agency a on a.id = m.agency_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]);
    const permissions = new Set(row!.permissions as string[]);
    return {
      user: { id: userId, name: String(row!.name), email: String(row!.email) }, agency: row!.agency as Ctx['agency'],
      membership: { id: String(row!.m_id), role_id: String(row!.role_id), team_id: null, title: null, credentials: (row!.credentials as string | null) ?? null, preferences: (row!.preferences ?? {}) as Record<string, unknown> },
      role: { id: String(row!.role_id), key: String(row!.key), name: String(row!.r_name), record_access: row!.record_access as 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test',
    };
  };
  const newMember = (dob: string, extra: Record<string, unknown> = {}) => { serial += 1; return engine.createRecord(admin, 'member', { first_name: 'Alex', last_name: `Zztest${serial}`, date_of_birth: dob, status: 'active', ...extra }); };
  const error = async (run: () => Promise<unknown>): Promise<{ statusCode: number; message: string }> => { try { await run(); } catch (e) { return e as { statusCode: number; message: string }; } throw new Error('Expected the call to be refused.'); };
  const openTasks = (key: string) => db.query<{ id: string; subject: string; priority: string; assignee_id: string }>(`select id, subject, priority, assignee_id from o_task where agency_id = $1 and source_key like $2 and status = 'open'`, [admin.agency.id, key]);
  const daysAgo = (n: number) => rules.addDays(today, -n);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    rules = await import('../../src/modules/clinical/rules.js');
    forms = await import('../../src/modules/clinical/forms.js');
    notes = await import('../../src/modules/clinical/notes.js');
    careplans = await import('../../src/modules/clinical/careplans.js');
    consents = await import('../../src/modules/clinical/consents.js');
    referrals = await import('../../src/modules/clinical/referrals.js');
    health = await import('../../src/modules/clinical/health.js');
    supervision = await import('../../src/modules/clinical/supervision.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { validateRegistry } = await import('../../src/platform/registry.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    validateRegistry();
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-clin-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Clinical Agency', slug });
    const add = (role: string, name: string, credentials?: string) => addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${role}@${slug}.test`, password: 'violet-Harbor-lamp-1!', credentials });
    const [adminId, supervisorId, managerId, traineeId, billerId] = [await add('agency_admin', 'Avery Admin'), await add('supervisor', 'Sam Supervisor', 'LCSW'), await add('care_manager', 'Casey Caremanager'), await add('trainee', 'Terry Trainee'), await add('billing_specialist', 'Blair Biller')];
    await db.query(`update o_staff_profile set supervisor_id = $2 where agency_id = $1 and user_id in ($3, $4)`, [agency.id, supervisorId, managerId, traineeId]);
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agency.id]); // record access rules are the platform's; these tests are about the workflows
    [admin, supervisor, manager, trainee, biller] = (await Promise.all([adminId, supervisorId, managerId, traineeId, billerId].map((id) => ctxFor(agency.id, id)))) as [Ctx, Ctx, Ctx, Ctx, Ctx];
    today = rules.dayIn(admin.agency.timezone, new Date());
    program = await engine.createRecord(admin, 'program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' }, { system: true });
    member = await newMember('1980-05-01', { phone: '8055550142', sex_at_birth: 'F' });
    minor = await newMember(`${Number(today.slice(0, 4)) - 15}-01-10`);
    episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: manager.user.id, supervisor_id: supervisor.user.id }, { system: true });
  }, 180_000);

  afterAll(async () => { await db?.pool.end(); });

  describe('forms and screening tools', () => {
    it('seeds the standard library once; forms that need a licence stay unpublished', async () => {
      const first = await forms.seedStandardForms(admin, true);
      expect(first.created).toEqual(expect.arrayContaining(['phq9', 'gad7', 'dhcs_8765_a', 'note_soap', 'ecm_comprehensive_assessment']));
      expect((await forms.seedStandardForms(admin, true)).created).toEqual([]);
      const { forms: list } = await forms.listForms(manager);
      const byKey = Object.fromEntries(list.map((f) => [f.key, f]));
      expect(byKey.phq9).toMatchObject({ status: 'published', published_version: 1, standard: true, locked_content: true });
      expect(byKey.dast10).toMatchObject({ status: 'draft', wording_pending: true, license_status: 'permission_needed' });
      expect(byKey.epds).toMatchObject({ status: 'draft', wording_pending: true });
      expect((await error(() => forms.startResponse(manager, { formKey: 'dast10', memberId: member.id }))).message).toMatch(/wording is not loaded/);
      expect((await error(() => forms.publishForm(admin, String(byKey.dast10!.id)))).message).toMatch(/No license is recorded|wording of this form is not loaded/);
      expect(byKey.pcl5).toMatchObject({ status: 'draft', license_status: 'not_recorded' });
      expect((await error(() => forms.publishForm(admin, String(byKey.pcl5!.id)))).message).toMatch(/Record the license/);
    });

    it('brings a new edition to an agency that never changed the form, and leaves a changed one alone', async () => {
      await forms.seedStandardForms(admin, true); const { EARLIER_EDITIONS, ecmAssessment } = await import('../../src/modules/clinical/standard-forms.js'); const { hashOf } = await import('../../src/modules/clinical/rules.js'); const key = 'ecm_comprehensive_assessment';
      const old = { ...ecmAssessment, title: 'ZZTEST earlier edition' }; const hash = hashOf(old); EARLIER_EDITIONS[key]!.push(hash); const [f] = await db.query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and key = $2`, [admin.agency.id, key]);
      const back = (draft: unknown) => db.query(`with v as (update o_form_version set definition = $2::jsonb, checksum = $4 where form_id = $1 and version = (select published_version from o_form_definition where id = $1)) update o_form_definition set draft = $3::jsonb where id = $1`, [f!.id, JSON.stringify(old), JSON.stringify(draft), hash]); const now = async () => (await db.query<{ v: number; title: string }>(`select published_version::int as v, draft->>'title' as title from o_form_definition where id = $1`, [f!.id]))[0]!;
      const start = await now(); await back({ ...old, title: 'ZZTEST our own' }); await forms.seedStandardForms(admin, true); expect(await now()).toEqual({ v: start.v, title: 'ZZTEST our own' });
      await back(old); await forms.seedStandardForms(admin, true); expect(await now()).toEqual({ v: start.v + 1, title: ecmAssessment.title }); await forms.seedStandardForms(admin, true); expect((await now()).v).toBe(start.v + 1); EARLIER_EDITIONS[key]!.pop();
    });

    it('a PHQ-9 is scored, flags item 9, creates the follow-up task, and locks', async () => {
      const started = await forms.startResponse(manager, { formKey: 'phq9', memberId: member.id, episodeId: episode.id });
      const id = started.response.id;
      expect(started.response).toMatchObject({ status: 'draft', version: 1, form_key: 'phq9' });
      const partial = await forms.saveResponse(manager, id, { q1: 2, q2: 2 });
      expect(partial.evaluation!.complete).toBe(false);
      expect((await error(() => forms.completeResponse(manager, id))).statusCode).toBe(400);
      const done = await forms.completeResponse(manager, id, { q1: 2, q2: 2, q3: 2, q4: 2, q5: 1, q6: 1, q7: 1, q8: 0, q9: 1 });
      expect(done.response).toMatchObject({ status: 'completed', total_score: 12, score_band: 'Moderate depression', verified: true });
      expect(done.response.flags).toEqual(expect.arrayContaining(['suicide_risk', 'depression_screen_positive']));
      const tasks = await openTasks(`form_response:${id}:%`);
      expect(tasks.map((t) => t.priority).sort()).toEqual(['high', 'urgent']);
      expect(tasks.find((t) => t.priority === 'urgent')!.subject).toMatch(/Suicide risk follow-up/);
      const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 order by created_at desc limit 1`, [admin.agency.id, supervisor.user.id]);
      expect(`${note!.title} ${note!.body}`).not.toMatch(/Zztest|suicid|PHQ/i); // neutral: no name, no clinical detail
      expect((await error(() => forms.saveResponse(manager, id, { q1: 0 }))).message).toMatch(/completed and locked/);
      expect((await error(() => engine.updateRecord(manager, 'form_response', id, { answers: { q1: 0 } }))).message).toMatch(/completed and locked/);
      const signed = await forms.signResponse(manager, id);
      expect(signed.response).toMatchObject({ status: 'signed', signer_name: 'Casey Caremanager' });
      expect(await forms.verifyResponseSignature(manager, id)).toMatchObject({ signed: true, intact: true });
      const amended = await forms.amendResponse(manager, id, { reason: 'Member corrected an answer', text: 'Question 5 should read “several days”.' });
      expect(amended.response.status).toBe('amended');
      expect((amended.response.amendments as unknown[]).length).toBe(1);
      expect((amended.response.answers as Record<string, unknown>).q5).toBe(1);
      const history = await forms.scoreHistory(manager, member.id, 'phq9');
      expect(history.points.at(-1)).toMatchObject({ total_score: 12 });
      const print = await forms.printResponse(manager, id);
      expect(print).toMatchObject({ title: 'PHQ-9 (Patient Health Questionnaire-9)', version: 1, watermark: null });
      expect(print.signatures[0]!.name).toBe('Casey Caremanager'); expect(print.amendments).toHaveLength(1);
    });

    it('an open form goes on saving after the app or a colleague added answers, and asks only when both changed the same one', async () => {
      const created = await forms.createForm(admin, { key: 'zz_open', name: 'ZZ open', category: 'intake', definition: { schema: 1, key: 'zz_open', title: 'ZZ open', languages: ['en'], pages: [{ key: 'p', sections: [{ key: 's', fields: ['a', 'b', 'c'].map((key) => ({ key, type: 'short_text' as const, label: `Question ${key}` })) }] }] } }); await forms.publishForm(admin, created.form.id, 'First version');
      const opened = (await forms.startResponse(manager, { formId: created.form.id, memberId: member.id })).response; const version = new Date(opened.updated_at as string).toISOString(); const was = { a: 'one' };
      await forms.saveResponse(manager, opened.id, { a: 'one', b: 'from the session' }, {});
      const saved = await forms.saveResponse(manager, opened.id, { a: 'one and more', c: 'typed' }, { version, was }); expect(saved.response.answers).toEqual({ a: 'one and more', b: 'from the session', c: 'typed' });
      const twice = await error(() => forms.saveResponse(manager, opened.id, { b: 'mine' }, { version, was: { b: 'earlier' } })); expect(twice).toMatchObject({ statusCode: 409 }); expect((await forms.getResponse(manager, opened.id)).response.answers).toMatchObject({ b: 'from the session' });
      await db.query(`delete from o_form_response where id = $1`, [opened.id]);
    });

    it('responses keep the version they were answered on when the form changes', async () => {
      const created = await forms.createForm(admin, { key: 'zz_intake', name: 'ZZ intake', category: 'intake', definition: { schema: 1, key: 'zz_intake', title: 'ZZ intake', languages: ['en'], pages: [{ key: 'p', sections: [{ key: 's', fields: [{ key: 'phone', type: 'phone', label: 'Best phone number' }] }] }], settings: { whoMayFill: ['staff', 'member'] }, prefill: [{ field: 'phone', source: 'member.phone' }], writeback: [{ field: 'phone', target: 'member.phone', mode: 'overwrite' }] } });
      const formId = created.form.id;
      await forms.publishForm(admin, formId, 'First version');
      const first = await forms.startResponse(manager, { formId, memberId: member.id });
      expect(first.response.answers).toEqual({ phone: '+18055550142' }); // prefilled from the member's record
      const draft = structuredClone(created.form.draft as import('../../src/modules/clinical/forms-eval.js').FormDefinition);
      draft.pages[0]!.sections[0]!.fields.push({ key: 'best_time', type: 'short_text', label: 'Best time to call' });
      await forms.saveFormDraft(admin, formId, draft);
      expect((await forms.compareVersions(admin, formId, 1, 'draft')).diff.added).toEqual(['best_time']);
      const published = await forms.publishForm(admin, formId, 'Added best time');
      expect(published.form.published_version).toBe(2);
      expect((await error(() => forms.publishForm(admin, formId))).statusCode).toBe(409);
      expect((await forms.getResponse(manager, first.response.id)).definition.pages[0]!.sections[0]!.fields).toHaveLength(1);
      expect((await forms.startResponse(manager, { formId, memberId: member.id })).response.version).toBe(2);
      expect((await error(() => forms.saveFormDraft(manager, formId, draft))).statusCode).toBe(403);

      // Member link: nothing from the record is shown; the answer is "member-reported" until staff check it.
      const link = await forms.createMemberLink(manager, first.response.id);
      const shown = await forms.publicForm(link.token);
      expect(shown.answers).toEqual({});
      expect(JSON.stringify(shown)).not.toContain('5550142');
      await forms.publicSave(link.token, { phone: '8055550199' }, true);
      expect((await error(() => forms.publicForm(link.token))).statusCode).toBe(410);
      expect((await error(() => forms.publicForm('x'.repeat(43)))).statusCode).toBe(404);
      const after = await forms.getResponse(manager, first.response.id);
      expect(after.response).toMatchObject({ status: 'completed', fill_source: 'member', verified: false });
      expect((await engine.getRecord(admin, 'member', member.id)).phone).toBe('+18055550142'); // not written yet
      expect((await error(() => forms.signResponse(manager, first.response.id))).message).toMatch(/check the member’s answers/);
      expect(await openTasks(`form_response:${first.response.id}:verify`)).toHaveLength(1);
      await forms.verifyResponse(manager, first.response.id, ['phone']);
      expect((await engine.getRecord(admin, 'member', member.id)).phone).toBe('+18055550199');
    });

    it('the wording of a standard instrument cannot be edited, but a copy can', async () => {
      const phq = await forms.getFormByKey(admin, 'phq9');
      const changed = structuredClone(phq.draft as import('../../src/modules/clinical/forms-eval.js').FormDefinition);
      changed.pages[0]!.sections[0]!.fields[0]!.label = 'Changed wording';
      expect((await error(() => forms.saveFormDraft(admin, phq.id, changed))).message).toMatch(/locked/);
      expect((await error(() => engine.updateRecord(admin, 'form_definition', phq.id, { draft: changed }))).message).toMatch(/locked/);
      const copy = await forms.createForm(admin, { key: 'zz_phq_copy', name: 'ZZ mood check', copyFromId: phq.id });
      expect(copy.form).toMatchObject({ locked_content: null, license_status: 'agency_owned', category: 'instrument' });
    });

    it('the DHCS adult tool runs in practice mode until the plan designates the agency, and the score can be overridden only by a listed practitioner', async () => {
      expect((await error(() => forms.startResponse(manager, { formKey: 'dhcs_8765_a', memberId: minor.id }))).message).toBe('This form is for members age 21 and older.');
      expect((await error(() => forms.startResponse(manager, { formKey: 'dhcs_8765_c_youth', memberId: member.id }))).message).toBe('This form is for members age 20 and younger.');
      const started = await forms.startResponse(manager, { formKey: 'dhcs_8765_a', memberId: member.id, episodeId: episode.id });
      expect(started.response.practice_mode).toBe(true); expect(started.watermark).toBe('NOT FOR REFERRAL');
      expect((await error(() => forms.completeResponse(manager, started.response.id, { q1: 'no' }))).message).toMatch(/how the answers were collected/);
      await forms.saveResponse(manager, started.response.id, {}, { merge: true, answerSource: 'phone' });
      const done = await forms.completeResponse(manager, started.response.id, { q1: 'no', q3: 'no', q4: 'yes', q5: 'yes', q13: 'yes' });
      expect(done.response).toMatchObject({ answer_source: 'phone', completed_by: manager.user.id });
      expect((await forms.recordSudOffer(manager, started.response.id, 'declined')).sud_offer).toMatchObject({ state: 'declined', by: manager.user.id });
      expect(done.response).toMatchObject({ total_score: 2, outcome: 'refer_mcp' });
      expect(done.tasks).toHaveLength(0); // practice mode: no referral task
      expect((await forms.printResponse(manager, started.response.id)).watermark).toBe('NOT FOR REFERRAL');
      const input = { reason: 'HIGHER' as const, rationale: 'History shared during the call points to a higher level of need.' };
      // A practice result is for nobody to act on: no override and no referral.
      expect((await error(() => forms.overrideScreening(supervisor, started.response.id, input))).message).toMatch(/practice mode/);
      const referral = await engine.createRecord(admin, 'referral_out', { member_id: member.id, service: 'mental_health_services', organization_name: 'ZZTEST County MHP' }, { system: true });
      expect((await error(() => forms.attachToReferral(supervisor, started.response.id, referral.id))).message).toMatch(/practice mode. It is not for referral/);

      // Whether the agency may screen is the plan's own rule of the program.
      await (await import('../../src/platform/actions.js')).runAction(admin, 'set_program_rule', { program_id: program.id, rule_key: 'mh_screening_designated', value: 'yes', confirmed: true, source_document: 'ZZTEST contract' });
      // The plan's rule decides for a program that has one, whatever the agency's own setting says.
      await (await import('../../src/platform/actions.js')).runAction(admin, 'set_program_rule', { program_id: program.id, rule_key: 'mh_screening_designated', value: 'yes', confirmed: true, source_document: 'ZZTEST letter of the plan' });
      const designated = { ...manager, agency: { ...manager.agency, settings: { ...manager.agency.settings, clinical: { screeningDesignated: true } } } };
      const real = await forms.startResponse(designated, { formKey: 'dhcs_8765_a', memberId: member.id, episodeId: episode.id });
      expect(real.response.practice_mode).toBe(false);
      const protocol = { ...designated, agency: { ...designated.agency, settings: { clinical: { screeningDesignated: true, crisisProtocol: 'ZZTEST call the on-call clinician' } } } };
      await forms.saveResponse(manager, real.response.id, {}, { merge: true, answerSource: 'video' });
      // A real result: the override asks to be attached, attaching it closes the task and the referral says both results.
      const used = await forms.startResponse(designated, { formKey: 'dhcs_8765_a', memberId: member.id, episodeId: episode.id });
      await forms.saveResponse(designated, used.response.id, {}, { merge: true, answerSource: 'phone' }); await forms.completeResponse(designated, used.response.id, { q1: 'no', q3: 'no', q4: 'yes', q5: 'yes', q13: 'yes' });
      expect((await error(() => forms.overrideScreening(manager, used.response.id, input))).message).toMatch(/license types the state lists/);
      // Typed credentials are not enough: the license is a verified item on the staff record.
      expect((await error(() => forms.overrideScreening(supervisor, used.response.id, input))).message).toMatch(/license types the state lists/);
      const license = await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: supervisor.user.id, type: 'professional_license', name: 'ZZTEST license', license_type: 'lcsw', license_standing: 'registered' }, { system: true });
      await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [license.id]);
      expect((await error(() => forms.overrideScreening(supervisor, used.response.id, input))).message).toMatch(/expiration date .* not on file/); await db.query(`update o_staff_credential set expiry_date = '2099-01-31' where id = $1`, [license.id]);
      const over = await forms.overrideScreening(supervisor, used.response.id, input); expect(over.effectiveOutcome).toBe('refer_mhp'); expect(over.response).toMatchObject({ total_score: 2, outcome: 'refer_mcp' }); // the recorded score never changes
      expect(over.response.override).toMatchObject({ original_score: 2, outcome: 'refer_mhp', credentials: 'LCSW', practitioner_type: 'Licensed Clinical Social Worker', standing: 'Registered' });
      const overTask = `form_response:${used.response.id}:override_referral`; expect(await openTasks(overTask)).toHaveLength(1);
      expect(String((await forms.attachToReferral(supervisor, used.response.id, referral.id)).screening_summary)).toMatch(/score 2.*Overridden to refer to the county mental health plan/); expect(await openTasks(overTask)).toHaveLength(0);
      const stopped = await forms.completeResponse(protocol, real.response.id, { q1: 'yes' });
      expect(stopped.crisisProtocol).toBe('ZZTEST call the on-call clinician');
      expect(stopped.response).toMatchObject({ outcome: 'crisis', total_score: null });
      expect(stopped.response.stop_reason).toMatch(/Emergency or crisis/);
    });

    it('a form whose licence must be confirmed cannot be used until someone confirms it', async () => {
      expect((await error(() => forms.startResponse(manager, { formKey: 'cssrs_screener', memberId: member.id }))).message).toMatch(/confirm its license terms/);
      const form = await forms.getFormByKey(admin, 'cssrs_screener');
      await forms.confirmLicense(admin, form.id, 'Terms checked on the Columbia Lighthouse Project site, ZZTEST file 12');
      const started = await forms.startResponse(manager, { formKey: 'cssrs_screener', memberId: member.id });
      const done = await forms.completeResponse(manager, started.response.id, { q1: 'no', q2: 'no', q6: 'no' });
      expect(done.response).toMatchObject({ total_score: 0, outcome: 'none' });
    });

    it('sensitive answers are hidden from people without access, and their saves do not overwrite them', async () => {
      const form = await forms.getFormByKey(admin, 'ahc_hrsn');
      const started = await forms.startResponse(supervisor, { formId: form.id, memberId: member.id });
      await forms.saveResponse(supervisor, started.response.id, { q1: 'steady', q7: 4 });
      const seen = await forms.getResponse(manager, started.response.id); // care managers do not hold "see sensitive information"
      expect((seen.response.answers as Record<string, unknown>).q7).toBe('•••••');
      await forms.saveResponse(manager, started.response.id, { ...(seen.response.answers as Record<string, unknown>), q5: 'yes' });
      expect(((await forms.getResponse(supervisor, started.response.id)).response.answers as Record<string, unknown>)).toMatchObject({ q7: 4, q5: 'yes' });
    });
  });

  describe('notes', () => {
    const draft = (extra: Record<string, unknown> = {}) => ({ member_id: member.id, episode_id: episode.id, type: 'care_coordination', service_date: today, contact_method: 'phone', start_time: '06:00', end_time: '06:15', core_services: ['coordination'], narrative: 'Called the clinic with the member and booked a visit.', billable: false, ...extra });

    it('offers templates for a note type, and a templated note carries its text', async () => {
      // Where the agency asks for it, nobody uses a template that nobody approved (CLIN-057). Without that every published one is offered.
      const strict = { ...manager, agency: { ...manager.agency, settings: { ...manager.agency.settings, clinical: { templatesNeedApproval: true } } } }; expect((await notes.noteTemplatesFor(manager, 'crisis')).forms.length).toBeGreaterThan(3); expect((await notes.noteTemplatesFor(strict, 'crisis')).forms).toEqual([]);
      await import('../../src/modules/clinical/note-actions.js'); await (await import('../../src/platform/actions.js')).runAction(admin, 'approve_shipped_templates', {});
      const list = await notes.noteTemplatesFor(strict, 'crisis');
      const keys = list.forms.map((f) => f.key);
      expect(keys).toEqual(expect.arrayContaining(['note_crisis', 'note_soap', 'note_dap', 'note_birp', 'note_progress']));
      expect(keys).not.toContain('note_outreach');
      const soap = list.forms.find((f) => f.key === 'note_soap')!;
      const { note } = await notes.createNote(manager, draft({ narrative: null, template_form_id: soap.id, content: { subjective: 'Feels steadier this week.' } }));
      expect(note.template_version).toBe(1);
      expect(note.narrative).toBe('Subjective: what the member said:\nFeels steadier this week.');
      const problem = await error(() => notes.signNote(manager, note.id));
      expect(problem.message).toMatch(/Objective/); // the template's required sections block signing
      await notes.saveDraft(manager, note.id, { content: { subjective: 'Feels steadier this week.', objective: 'Calm, on time.', assessment: 'Improving.', plan: 'Meet again Friday.' } });
      expect((await notes.signNote(manager, note.id)).note.status).toBe('signed');
    });

    it('workforce rules reach clinical work: an expired credential under a blocking rule stops a signature and a case assignment', async () => {
      const { saveWorkforceSettings } = await import('../../src/modules/workforce/settings.js');
      const cred = await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: manager.user.id, type: 'professional_license', name: 'ZZTEST license', expiry_date: '2020-01-01', essential: true }, { system: true });
      const { note } = await notes.createNote(manager, draft({ narrative: 'ZZTEST workforce rule' }));
      // With no rule the expired credential only warns: the note can be signed and the case assigned.
      const other = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Assignrule', date_of_birth: '1971-01-01' });
      const ep = await engine.createRecord(admin, 'episode', { member_id: other.id, program_id: program.id, stage: 'referral' });
      await engine.updateRecord(admin, 'episode', String(ep.id), { care_manager_id: manager.user.id });
      await engine.updateRecord(admin, 'episode', String(ep.id), { care_manager_id: null });
      await saveWorkforceSettings(admin.agency.id, { credentialRules: { professional_license: 'block_both' } });
      expect((await error(() => notes.signNote(manager, note.id))).message).toMatch(/You cannot sign a note.*ZZTEST license expired on Jan 1, 2020/);
      expect((await error(() => engine.updateRecord(admin, 'episode', String(ep.id), { care_manager_id: manager.user.id }))).message).toMatch(/cannot be assigned the case: ZZTEST license expired/);
      // Renewed: both go through.
      await engine.updateRecord(admin, 'staff_credential', String(cred.id), { expiry_date: '2099-01-01' }, { system: true });
      await engine.updateRecord(admin, 'episode', String(ep.id), { care_manager_id: manager.user.id });
      expect((await notes.signNote(manager, note.id)).note.status).toBe('signed');
      await saveWorkforceSettings(admin.agency.id, { credentialRules: {} });
      await engine.deleteRecord(admin, 'staff_credential', String(cred.id));
      await engine.updateRecord(admin, 'episode', String(ep.id), { care_manager_id: null });
    });

    it('signs, locks, and takes amendments without changing the signed text', async () => {
      const { note } = await notes.createNote(manager, draft());
      expect(note).toMatchObject({ status: 'draft', late_entry: false, author_role: 'care_manager' });
      expect(note.sign_due_at).toBeTruthy(); expect(note.entered_at).toBeTruthy();
      expect((await error(() => notes.signNote(supervisor, note.id))).message).toBe('Only the person who wrote a note can sign it.');
      const { note: signed, cosign } = await notes.signNote(manager, note.id);
      expect(cosign.required).toBe(false);
      expect(signed).toMatchObject({ status: 'signed', signed_by: manager.user.id, signer_name: 'Casey Caremanager' });
      expect(String(signed.content_hash)).toMatch(/^[0-9a-f]{64}$/);
      // Locked for the workflow and for the generic record route alike, and a request body cannot claim to be the system.
      expect((await error(() => notes.saveDraft(manager, note.id, { narrative: 'Changed' }))).message).toMatch(/signed and locked/);
      expect((await error(() => engine.updateRecord(manager, 'note', note.id, { narrative: 'Changed' }))).message).toMatch(/signed and locked/);
      expect((await error(() => engine.updateRecord(manager, 'note', note.id, { narrative: 'Changed', __system: true }))).message).toMatch(/signed and locked/);
      expect((await error(() => notes.signNote(manager, note.id))).message).toMatch(/already signed/);
      const { note: amended } = await notes.amendNote(manager, note.id, { reason: 'Left out the visit date', text: 'The visit is on the 3rd.' });
      expect(amended.status).toBe('amended');
      expect(amended.narrative).toBe('Called the clinic with the member and booked a visit.');
      expect(amended.amendments).toMatchObject([{ reason: 'Left out the visit date', text: 'The visit is on the 3rd.', by_name: 'Casey Caremanager' }]);
      const { note: twice } = await notes.amendNote(supervisor, note.id, { kind: 'addendum', reason: 'Supervisor addition', text: 'Reviewed with the care manager.' });
      expect((twice.amendments as unknown[]).length).toBe(2);
      expect(await notes.verifyNote(manager, note.id)).toMatchObject({ signed: true, intact: true, amendments: 2 });
      expect((await error(() => notes.amendNote(biller, note.id, { reason: 'x y z', text: 'x' }))).statusCode).toBe(403);
      await db.query(`update o_note set narrative = 'Tampered' where id = $1`, [note.id]);
      expect((await notes.verifyNote(manager, note.id)).intact).toBe(false);
    });

    it('marks a late entry and keeps both dates', async () => {
      const { note } = await notes.createNote(manager, draft({ service_date: daysAgo(5), start_time: '10:00', end_time: '10:30' }));
      expect(note).toMatchObject({ late_entry: true, duration_minutes: 30 });
      expect(String(note.service_date)).toBe(daysAgo(5)); expect(note.entered_late_at).toBeTruthy();
      expect(new Date(note.sign_due_at as string).getTime()).toBeLessThan(Date.now());
      const list = await notes.unsignedWorklist(manager);
      const row = list.notes.find((n) => n.id === note.id)!;
      expect(row.aging!.bucket).toBe('overdue');
      expect(list.counts.overdue).toBeGreaterThanOrEqual(1);
      const { note: moved } = await notes.saveDraft(manager, note.id, { service_date: today, start_time: null, end_time: null });
      expect(moved.late_entry).toBe(false);
      expect((await error(() => notes.unsignedWorklist(manager, { scope: 'all' }))).statusCode).toBe(403);
      expect((await notes.unsignedWorklist(supervisor, { scope: 'all' })).byAuthor.some((a) => a.author_id === manager.user.id)).toBe(true);
    });

    it('a trainee’s note waits for the supervisor’s co-signature; return and co-sign both work', async () => {
      await expect(notes.createNote(trainee, draft({ narrative: 'Visited the member at home.' })).then((x) => notes.signNote(trainee, x.note.id))).rejects.toThrow(/you are a trainee/);
      await (await import('../../src/platform/actions.js')).runAction(trainee, 'record_trainee_disclosure', { member_id: member.id, answer: 'accepts', disclosed_on: today });
      const { note } = await notes.createNote(trainee, draft({ narrative: 'Visited the member at home.' }));
      const { note: sent, cosign } = await notes.signNote(trainee, note.id);
      expect(sent.status).toBe('pending_cosign');
      expect(cosign).toMatchObject({ required: true, cosigner: { id: supervisor.user.id } });
      expect((await error(() => notes.saveDraft(trainee, note.id, { narrative: 'x' }))).message).toMatch(/waiting for a co-signature/);
      const queue = await supervision.reviewQueue(supervisor);
      const item = queue.items.find((i) => i.record_id === note.id)!;
      expect(item).toMatchObject({ type: 'cosign', status: 'pending', requested_by: trainee.user.id });
      expect((await error(() => notes.cosignNote(trainee, note.id))).statusCode).toBe(403);
      expect((await error(() => supervision.reviewQueue(trainee))).statusCode).toBe(403);

      await supervision.decideReview(supervisor, String(item.id), 'returned', 'Add who was present.');
      const back = await notes.getNote(trainee, note.id);
      expect(back.note).toMatchObject({ status: 'draft', signed_at: null, return_comment: 'Add who was present.' });
      expect(await openTasks(`note_return:${note.id}`)).toHaveLength(1);
      await notes.saveDraft(trainee, note.id, { participants: 'Member and sister' });
      await notes.signNote(trainee, note.id);
      const again = (await supervision.reviewQueue(supervisor)).items.find((i) => i.record_id === note.id)!;
      expect(again).toMatchObject({ id: item.id, round: 2 });
      const { note: done } = await notes.cosignNote(supervisor, note.id, { comment: 'Good detail.' });
      expect(done).toMatchObject({ status: 'signed', cosigner_id: supervisor.user.id, cosigner_name: 'Sam Supervisor', cosigner_credentials: 'LCSW', signed_by: trainee.user.id });
      expect(new Date(done.cosigned_at as string).getTime()).toBeGreaterThanOrEqual(new Date(done.signed_at as string).getTime());
      expect((await supervision.reviewQueue(supervisor)).items.some((i) => i.record_id === note.id)).toBe(false);
      expect((await supervision.reviewQueue(trainee, { scope: 'sent', status: 'approved' })).total).toBe(1);
    });

    it('a restricted note opens only for people with access to sensitive records', async () => {
      const { note } = await notes.createNote(supervisor, draft({ sensitive: true, restriction_reason: 'part2', narrative: 'Substance use treatment session.' }));
      // Restricted rows are hidden by the record engine, so the note answers as not found rather than confirming it exists.
      expect((await error(() => notes.getNote(manager, note.id))).statusCode).toBe(404);
      expect((await notes.getNote(supervisor, note.id)).note.id).toBe(note.id);
      expect((await notes.unsignedWorklist(manager, { scope: 'mine' })).notes.some((n) => n.id === note.id)).toBe(false);
      expect((await notes.unsignedWorklist(supervisor)).notes.some((n) => n.id === note.id)).toBe(true);
      expect((await error(() => notes.copyForwardNote(manager, { memberId: member.id, fromNoteId: note.id }))).statusCode).toBe(404);
    });

    it('copies forward only where the template allows it, marks the copied text, and asks for its review', async () => {
      const dap = (await notes.noteTemplatesFor(manager, 'care_coordination')).forms.find((f) => f.key === 'note_dap')!;
      const content = { data: 'Said the week went better.', assessment: 'Improving.', plan: 'Call again next week.' };
      const { note: first } = await notes.createNote(manager, draft({ contact_method: 'phone', narrative: null, template_form_id: dap.id, content, service_date: daysAgo(1) }));
      await notes.signNote(manager, first.id);
      // Off unless the agency turns it on for the template (CLIN-040).
      expect((await error(() => notes.copyForwardNote(manager, { memberId: member.id, fromNoteId: first.id }))).message).toMatch(/Copying forward is off/);
      await engine.updateRecord(admin, 'form_definition', dap.id, { copy_forward: true });
      const copy = await notes.copyForwardNote(manager, { memberId: member.id, fromNoteId: first.id });
      expect(copy.note).toMatchObject({ status: 'draft', contact_method: 'phone', copied_from_note_id: first.id, content });
      expect(copy.note.copied_fields).toMatchObject({ from_number: first.number, sections: [{ key: 'data', confirmed: false }, { key: 'assessment', confirmed: false }, { key: 'plan', confirmed: false }] });
      expect(String(copy.note.service_date)).toBe(today);
      await notes.saveDraft(manager, copy.note.id, { start_time: '06:00', end_time: '06:15', core_services: ['coordination'] });
      expect((await error(() => notes.signNote(manager, copy.note.id))).message).toMatch(/Confirm your review of the copied text/);
      const run = (await import('../../src/platform/actions.js')).runAction;
      for (const section of ['data', 'assessment', 'plan']) await run(manager, 'confirm_copied_section', { note_id: copy.note.id, section });
      expect((await notes.signNote(manager, copy.note.id)).note.status).toBe('signed');
    });

    it('keeps draft versions and can go back to one', async () => {
      const { note } = await notes.createNote(manager, draft({ narrative: 'First wording.' }));
      await notes.saveDraft(manager, note.id, { narrative: 'Second wording.' }, { keepVersion: true });
      await notes.saveDraft(manager, note.id, { narrative: 'Third wording.' }, { keepVersion: true });
      const { versions } = await notes.noteVersions(manager, note.id);
      expect(versions.map((v) => (v as Record<string, unknown>).version)).toEqual([3, 2, 1]);
      const first = versions.at(-1) as { id: string; snapshot: Record<string, unknown> };
      expect(first.snapshot.narrative).toBe('First wording.');
      expect((await notes.restoreVersion(manager, note.id, first.id)).note.narrative).toBe('First wording.');
      expect((await error(() => engine.createRecord(manager, 'note_version', { note_id: note.id }))).message).toMatch(/saved automatically/);
    });

    it('warns about overlapping times for the same staff member or member, without blocking', async () => {
      const { note: a } = await notes.createNote(manager, draft({ service_date: daysAgo(2), start_time: '09:00', end_time: '10:00' }));
      const other = await newMember('1975-03-03');
      const b = await notes.createNote(manager, { member_id: other.id, type: 'outreach', service_date: daysAgo(2), start_time: '09:30', end_time: '10:15', narrative: 'Street outreach.' });
      expect(b.warnings).toMatchObject([{ noteId: a.id, with: 'same_staff' }]);
      const c = await notes.createNote(supervisor, draft({ service_date: daysAgo(2), start_time: '09:45', end_time: '10:30' }));
      expect(c.warnings).toMatchObject([{ noteId: a.id, with: 'same_member' }]);
      const d = await notes.createNote(manager, draft({ service_date: daysAgo(2), start_time: '10:15', end_time: '11:00' }));
      expect(d.warnings.map((w) => [w.noteId, w.with])).toEqual([[c.note.id, 'same_member']]); // back-to-back with the 9:30 note is not an overlap
    });

    it('a group session becomes one note per person who came, from the roll call on the calendar', async () => {
      const groups = await import('../../src/modules/clinical/group-notes.js'); const act = async (name: string, input: Record<string, unknown>) => (await (await import('../../src/platform/actions.js')).runAction(manager, name, input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const second = await newMember('1990-02-02'); const absent = await newMember('1991-03-03'); const late = await newMember('1992-04-04');
      const { instance_id } = await act('record_past_group_session', { title: 'ZZTEST Parenting class', date: daysAgo(1), start: '14:00', end: '15:00', contact_method: 'in_person', program_id: program.id, member_ids: [member.id, second.id, absent.id] });
      await db.query(`update o_calendar_event set location_type = 'site' where id = $1`, [instance_id]);
      const { id } = await act('open_group_notes', { event_id: instance_id }); expect(await act('open_group_notes', { event_id: instance_id })).toEqual({ id, started: false }); expect((await error(() => groups.createGroupNotes(manager, id))).message).toMatch(/Take attendance first: 3 people have no attendance/); expect((await act('get_group_notes', { id })).time).toEqual({ start: '14:00', end: '15:00' }); expect((await error(() => act('save_group_notes', { id, end: '13:00' }))).message).toMatch(/before the start/);
      await act('save_group_notes', { id, template_form_id: null, core_services: ['health_promotion'], narrative: 'The group practiced calm-down routines.', people: [{ member_id: member.id, narrative: 'Shared an example from home.' }, { member_id: second.id, narrative: 'Left at the break.', minutes: 30 }] });
      const stamp = (v: unknown) => new Date(v as string).toISOString(); let version = stamp((await act('get_group_notes', { id })).version); for (const minutes of [31, 30]) version = stamp((await act('save_group_notes', { id, version, people: [{ member_id: second.id, minutes }] })).version);
      // Two windows write about two people: both stay, and the first window hears that something is new.
      const known = { people: { [member.id]: { narrative: 'Shared an example from home.' } } }; const old = version; await act('save_group_notes', { id, version, people: [{ member_id: second.id, narrative: 'Left early.' }] });
      expect(await act('save_group_notes', { id, version: old, was: known, people: [{ member_id: member.id, narrative: 'Shared an example from home.' }] })).toMatchObject({ newer: true }); await act('save_group_notes', { id, people: [{ member_id: second.id, narrative: 'Left at the break.' }] });
      expect((await error(() => act('save_group_notes', { id, people: [{ member_id: late.id, narrative: 'x' }] }))).message).toMatch(/not on the roster/);
      await act('confirm_group_roll_call', { event_id: instance_id, topic: 'Routines', marks: [{ member_id: member.id, attendance: 'attended' }, { member_id: second.id, attendance: 'left_early' }, { member_id: absent.id, attendance: 'absent' }] });
      expect((await groups.createGroupNotes(manager, id)).created).toBe(2); expect((await groups.createGroupNotes(manager, id)).created).toBe(0); // running again makes no duplicates
      const rows = await db.query<Record<string, unknown>>(`select id::text, member_id, shared_section, narrative, encounter_status, duration_minutes, type from o_note where group_session_id = $1`, [id]); const of = (m: RecordRow) => rows.find((r) => r.member_id === m.id)!;
      expect(of(member)).toMatchObject({ shared_section: 'The group practiced calm-down routines.', narrative: 'Shared an example from home.', encounter_status: 'completed', duration_minutes: 60, type: 'group_session' }); expect(of(second)).toMatchObject({ narrative: 'Left at the break.', duration_minutes: 30 });
      expect(rows.some((r) => r.member_id === absent.id)).toBe(false); expect(JSON.stringify(of(second))).not.toContain('example from home'); // nobody else's part
      const [event] = await db.query<{ status: string; roster: Array<Record<string, unknown>> }>(`select status, roster from o_calendar_event where id = $1`, [instance_id]); expect(event!.status).toBe('completed'); expect(event!.roster.find((e) => e.member_id === member.id)).toMatchObject({ note_id: of(member).id });
      const view = await act('get_group_notes', { id }); expect(view.people.map((p: Record<string, unknown>) => [p.attendance, Boolean(p.note)])).toEqual([['attended', true], ['left_early', true], ['absent', false]]); expect(view.roll_call).toMatchObject({ open: true, done: true });
      expect((await notes.overlapWarnings(manager, { ...of(member), author_id: manager.user.id, service_date: daysAgo(1), start_time: '14:00', end_time: '15:00', group_session_id: id })).length).toBe(0);
      // Only the notes that were opened and read are signed.
      expect(await groups.signGroupNotes(manager, id, [String(of(member).id)])).toEqual({ signed: 1, problems: [] }); expect((await act('list_group_sessions', { days: 7 })).sessions.find((s: Record<string, unknown>) => s.notes_id === id)).toMatchObject({ enrolled: 3, came: 2, notes: 2, unsigned: 1 });
    });

    it('group sessions kept before the calendar was the one place for attendance move there with everyone', async () => {
      const groups = await import('../../src/modules/clinical/group-notes.js'); const second = await newMember('1990-02-02'); const third = await newMember('1991-03-03');
      const old = await engine.createRecord(manager, 'group_session', { title: 'ZZTEST Old group', program_id: program.id, session_date: daysAgo(20), start_time: '14:00', end_time: '15:00', shared_narrative: 'Old words.', attendees: [{ member_id: member.id, attendance: 'attended', individual_narrative: 'Took part.' }, { member_id: second.id, attendance: 'no_show' }, { member_id: third.id, attendance: null }] });
      expect(await groups.moveGroupsToCalendar()).toBeGreaterThan(0); expect(await groups.moveGroupsToCalendar()).toBe(0); const view = await groups.groupNotesView(manager, old.id);
      expect(view.people.map((p) => [p.member_id, p.attendance, p.narrative])).toEqual([[member.id, 'attended', 'Took part.'], [second.id, 'absent', null], [third.id, null, null]]); expect(view.event).toMatchObject({ title: 'ZZTEST Old group', status: 'scheduled' }); expect(view.shared.narrative).toBe('Old words.');
    });
  });

  describe('consents and disclosures', () => {
    // The scanned signed form a paper consent is recorded with.
    let scanId = '';
    beforeAll(async () => { scanId = (await db.query<{ id: string }>(`insert into o_document (agency_id, name) values ($1, 'ZZTEST signed ASCMI scan.pdf') returning id`, [admin.agency.id]))[0]!.id; });
    const ascmi = (extra: Record<string, unknown> = {}) => ({
      member_id: member.id, type: 'ascmi_ab133', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, choices: { SUD_PART2: 'Yes', HOUSING: 'No / Does not apply to me' },
      contact_choice: 'Text only', contact_phone: '8055550142', signers: ['member'], determined_by: manager.user.id, method: 'written', document_id: scanId, signed_on: daysAgo(10), ...extra,
    });

    it('a consent is recorded as signed only with proof: a completed signature request, or where the paper copy is kept', async () => {
      expect((await error(() => consents.recordConsent(manager, ascmi({ method: 'electronic', document_ref: null })))).message).toMatch(/with a signature request/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ method: 'written', document_id: null, document_ref: 'In the cabinet' })))).message).toMatch(/Upload the scanned signed form/);
    });

    it('with no form on file, nothing is blocked but Part 2 information may not be shared', async () => {
      const panel = await consents.consentPanel(manager, member.id);
      expect(panel.ascmi).toMatchObject({ status: 'not_signed' });
      expect(panel.checklist.map((c) => c.status)).toEqual(['not_signed', 'not_signed', 'not_signed', 'not_signed']);
      const check = await consents.canDiscloseMany(manager, { memberId: member.id, categories: ['general_medical', 'sud_part2'], purpose: 'care_coordination' });
      expect(check.allowed).toBe(false);
      expect(check.decisions.map((d) => [d.category, d.allowed])).toEqual([['general_medical', true], ['sud_part2', false]]);
    });

    it('refuses an ASCMI record that breaks the form’s rules', async () => {
      expect((await error(() => consents.recordConsent(manager, ascmi({ choices: { SUD_PART2: 'Yes' } })))).message).toMatch(/missing: HOUSING/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ type: 'ascmi_non_ab133' })))).message).toMatch(/AB 133 form \(DHCS 0303\)/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ contact_phone: null })))).message).toMatch(/needs a phone number/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ method: 'verbal' })))).message).toMatch(/recording reference or name a staff witness/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ criteria: undefined })))).message).toMatch(/three AB 133 questions/);
      expect((await error(() => consents.recordConsent(manager, ascmi({ signed_on: rules.addDays(today, 1) })))).message).toMatch(/cannot be in the future/);
      expect((await error(() => engine.createRecord(manager, 'consent', ascmi({ signers: [] })))).message).toMatch(/Record who signed/); // the generic route is held to the same rules
    });

    it('records the form, works out the one-year expiry, and answers the sharing check from it', async () => {
      const { consent } = await consents.recordConsent(manager, ascmi());
      expect(consent).toMatchObject({ status: 'active', form_number: 'DHCS 0303', form_edition: 'Revised 08/2025, Version 2.0' });
      expect(String(consent.expires_on)).toBe(rules.addYears(daysAgo(10), 1));
      expect(await consents.canDisclose(manager, { memberId: member.id, category: 'sud_part2' })).toMatchObject({ allowed: true, basis: 'ascmi_permission', consent_id: consent.id });
      expect(await consents.canDisclose(manager, { memberId: member.id, category: 'housing' })).toMatchObject({ allowed: false });
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'sud_part2', on: daysAgo(11) })).allowed).toBe(false);
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'sud_part2', on: String(consent.expires_on) })).allowed).toBe(false);
      expect((await error(() => engine.updateRecord(manager, 'consent', consent.id, { choices: { SUD_PART2: 'Yes', HOUSING: 'Yes' } }))).message).toMatch(/signed consent cannot be changed/);

      const blocked = await error(() => consents.logDisclosure(manager, { memberId: member.id, recipientName: 'Zztest Housing Partners', purpose: 'care_coordination', categories: ['housing'], description: 'Housing history' }));
      expect(blocked.statusCode).toBe(403); expect(blocked.message).toMatch(/This cannot be shared/);
      expect((await openTasks(`consent_offer:${member.id}`)).length).toBe(1);
      const { disclosure } = await consents.logDisclosure(manager, { memberId: member.id, recipientName: 'Zztest Recovery Center', purpose: 'care_coordination', categories: ['sud_part2', 'general_medical'], part2Notice: true, description: 'Treatment summary and medication list', route: 'fax' });
      expect(disclosure).toMatchObject({ legal_basis: 'ascmi_permission', consent_id: consent.id, disclosed_by: manager.user.id });
      expect(String(disclosure.number)).toMatch(/^DIS-/);
      expect((await error(() => engine.updateRecord(admin, 'disclosure', disclosure.id, { description: 'Edited' }))).message).toMatch(/Disclosure log entries can’t be edited/);
      expect((await error(() => engine.createRecord(manager, 'disclosure', { member_id: member.id, recipient_name: 'X', purpose: 'other', categories: ['housing'], description: 'x', legal_basis: 'none' }))).message).toMatch(/so the consent check runs/);
      expect((await consents.disclosureAccounting(manager, member.id)).disclosures).toHaveLength(1);
    });

    it('a revocation applies from the later of signed and received, to every permission', async () => {
      const other = await newMember('1970-07-07');
      const { consent } = await consents.recordConsent(manager, ascmi({ member_id: other.id, signed_on: daysAgo(40) }));
      expect((await error(() => consents.revokeConsent(manager, consent.id, { signedOn: daysAgo(5), receivedOn: daysAgo(6), method: 'written' }))).message).toMatch(/cannot be received before it is signed/);
      expect((await error(() => consents.revokeConsent(manager, consent.id, { signedOn: daysAgo(5), receivedOn: daysAgo(3), method: 'verbal' }))).message).toMatch(/in writing/);
      const revoked = await consents.revokeConsent(manager, consent.id, { signedOn: daysAgo(5), receivedOn: daysAgo(3), method: 'written' });
      expect(String(revoked.effectiveOn)).toBe(daysAgo(3));
      expect(revoked.consent).toMatchObject({ status: 'revoked', revocation_form: 'DHCS 0310' });
      expect((await consents.canDisclose(manager, { memberId: other.id, category: 'sud_part2', on: daysAgo(4) })).allowed).toBe(true);
      expect(await consents.canDisclose(manager, { memberId: other.id, category: 'sud_part2', on: daysAgo(3) })).toMatchObject({ allowed: false });
      expect((await error(() => consents.revokeConsent(manager, consent.id, { signedOn: daysAgo(2), receivedOn: daysAgo(2), method: 'written' }))).message).toMatch(/already revoked/);
    });

    it('a new form replaces the earlier one from the day it is signed', async () => {
      const { consent: newer } = await consents.recordConsent(manager, ascmi({ choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes' }, signed_on: daysAgo(2) }));
      const panel = await consents.consentPanel(manager, member.id);
      expect(panel.ascmi).toMatchObject({ id: newer.id, status: 'active' });
      expect(panel.consents.filter((c) => c.status === 'superseded')).toHaveLength(1);
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'sud_part2' })).allowed).toBe(false);
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'sud_part2', on: daysAgo(3) })).allowed).toBe(true);
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'housing' })).allowed).toBe(true);
    });

    it('a minor’s consent ends at 18, and a reminder task is raised before a consent ends', async () => {
      const turning = await newMember(rules.addDays(rules.addYears(today, -18), 20)); // turns 18 in 20 days
      const { consent } = await consents.recordConsent(manager, ascmi({ member_id: turning.id, signers: ['member', 'representative'], signed_on: daysAgo(30) }));
      expect(String(consent.expires_on)).toBe(rules.addDays(today, 20));
      expect(consent.status).toBe('expiring');
      const upkeep = await consents.consentUpkeep(manager);
      expect(upkeep.reminders).toBeGreaterThanOrEqual(1);
      const [task] = await openTasks(`consent_expiry:${consent.id}`);
      expect(task!.subject).toMatch(/18th birthday/);
      expect((await consents.consentUpkeep(manager)).reminders).toBeGreaterThanOrEqual(1); // same task is reused, not duplicated
      expect(await openTasks(`consent_expiry:${consent.id}`)).toHaveLength(1);
    });

    it('a release of information needs a recipient, kinds of information and an end', async () => {
      const base = { member_id: member.id, type: 'release_of_information', method: 'written', document_id: scanId, signed_on: daysAgo(1), signers: ['member'] };
      expect((await error(() => consents.recordConsent(manager, base))).message).toMatch(/kinds of information/);
      expect((await error(() => consents.recordConsent(manager, { ...base, categories: ['mental_health'], recipient_name: 'Zztest School' }))).message).toMatch(/end date or an event/);
      const { consent } = await consents.recordConsent(manager, { ...base, categories: ['minor_consent_service'], recipient_name: 'Zztest School', expires_on: rules.addDays(today, 90) });
      expect(consent.status).toBe('active');
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'minor_consent_service', recipientName: 'Zztest School' })).basis).toBe('release_of_information');
      expect((await consents.canDisclose(manager, { memberId: member.id, category: 'minor_consent_service', recipientName: 'Someone Else' })).allowed).toBe(false);
    });

    it('tells staff which ASCMI form to use and lists its permissions as printed', () => {
      const choice = consents.ascmiChoice({ managed_care: false, bh_services: false, ji_prerelease: false });
      expect(choice).toMatchObject({ type: 'ascmi_non_ab133', formNumber: 'DHCS 0309' });
      expect(choice.permissions.map((p) => p.key)).toEqual(['SUD_PART2', 'HOUSING', 'MENTAL_HEALTH', 'IDD', 'HIV', 'GENETIC']);
      expect(choice.permissions[2]!.text).toBe('I give permission for my Care Partners to share my mental health information.');
      expect(() => consents.ascmiChoice({ managed_care: true })).toThrow(/Answer all three/);
    });
  });

  describe('care plans', () => {
    let planId: string; let goalId: string;
    const noNeed = Object.fromEntries(['physical_developmental', 'mental_health', 'dementia', 'substance_use', 'ltss', 'oral_health', 'palliative', 'community_social'].map((k) => [k, 'no_need']));
    const relaxed = (ctx: Ctx): Ctx => ({ ...ctx, agency: { ...ctx.agency, settings: { ...ctx.agency.settings, clinical: { carePlanRequiresAssessment: false } } } });

    it('starts as a draft without an assessment, and says that approval needs one', async () => {
      const early = await careplans.createCarePlan(manager, { episodeId: episode.id }); expect(early.problems[0]).toMatch(/needs a signed assessment first/);
      expect((await error(() => careplans.submitCarePlan(manager, early.plan.id as string))).message).toMatch(/needs a signed assessment first/); await engine.deleteRecord(admin, 'care_plan', early.plan.id as string, { system: true });
    });

    it('is written, sent for approval, approved by someone else, and then locked', async () => {
      const created = await careplans.createCarePlan(relaxed(manager), { episodeId: episode.id });
      planId = created.plan.id;
      expect(created.plan).toMatchObject({ status: 'draft', version: 1, review_cycle_months: 6, author_id: manager.user.id });
      expect((await error(() => careplans.createCarePlan(relaxed(manager), { episodeId: episode.id }))).statusCode).toBe(409);
      expect((await error(() => careplans.submitCarePlan(relaxed(manager), planId))).message).toMatch(/Add at least one goal/);
      const goal = await engine.createRecord(manager, 'care_plan_goal', { care_plan_id: planId, domain: 'housing', goal: 'I will have a safe, stable place to live.', target_date: rules.addDays(today, 120), member_words: 'I want my own key.', core_services: ['coordination'] });
      goalId = goal.id;
      expect(goal.member_id).toBe(member.id); expect(goal.lineage_id).toBeTruthy();
      await engine.createRecord(manager, 'care_plan_intervention', { goal_id: goalId, description: 'Complete the housing application with the member.', responsible_type: 'staff', responsible_user_id: manager.user.id, frequency: 'Weekly', due_date: rules.addDays(today, 14) });
      await engine.createRecord(manager, 'care_plan_intervention', { goal_id: goalId, description: 'Bring ID and income papers.', responsible_type: 'member', responsible_name: 'Member' });
      await engine.updateRecord(manager, 'care_plan', planId, { strengths: 'Motivated', member_words: 'I want to stay near my sister.' });
      expect((await error(() => careplans.submitCarePlan(relaxed(manager), planId))).message).toMatch(/record “No need identified”/);
      await engine.updateRecord(manager, 'care_plan', planId, { domains: noNeed });
      expect((await error(() => careplans.submitCarePlan(relaxed(manager), planId))).message).toMatch(/whether the member took part/);
      await engine.updateRecord(manager, 'care_plan', planId, { member_participated: true, participation_method: 'in_person', participation_date: today });
      const view = await careplans.getCarePlan(relaxed(manager), planId);
      expect(view.problems).toEqual([]);
      expect(view.domainCoverage.find((d) => d.key === 'housing')!.state).toBe('goal');
      expect(view.goals[0]!.interventions).toHaveLength(2);

      const sent = await careplans.submitCarePlan(relaxed(manager), planId);
      expect(sent.plan).toMatchObject({ status: 'in_review', reviewer_id: supervisor.user.id });
      expect((await error(() => engine.updateRecord(manager, 'care_plan', planId, { strengths: 'Changed' }))).message).toMatch(/waiting for approval/);
      expect((await error(() => engine.updateRecord(manager, 'care_plan_goal', goalId, { goal: 'Changed' }))).message).toMatch(/waiting for approval/);
      expect((await error(() => careplans.approveCarePlan(manager, planId))).statusCode).toBe(403);
      await careplans.returnCarePlan(supervisor, planId, 'Add a transportation goal.');
      expect((await careplans.getCarePlan(manager, planId)).plan).toMatchObject({ status: 'returned', return_comment: 'Add a transportation goal.' });
      await engine.updateRecord(manager, 'care_plan', planId, { summary: 'Housing first, transport covered by sister.' });
      await careplans.submitCarePlan(relaxed(manager), planId);
      const approved = await careplans.approveCarePlan(supervisor, planId, 'Approved.');
      expect(approved.plan).toMatchObject({ status: 'active', approved_by: supervisor.user.id, approver_name: 'Sam Supervisor', approver_credentials: 'LCSW' });
      expect(String(approved.plan.review_due)).toBe(rules.addMonths(today, 6));
      expect(approved.tasksCreated).toBe(1); // the staff action with a date became a task
      expect(approved.goals[0]!.interventions.find((i) => i.responsible_type === 'staff')!.task_id).toBeTruthy();
      expect(String((await engine.getRecord(admin, 'episode', episode.id)).care_plan_done)).toBe(today);
      expect((await error(() => engine.updateRecord(manager, 'care_plan', planId, { strengths: 'Changed' }))).message).toMatch(/approved and locked/);
      expect((await error(() => engine.updateRecord(manager, 'care_plan_goal', goalId, { goal: 'Changed' }))).message).toMatch(/approved and locked/);
      expect((await error(() => engine.createRecord(manager, 'care_plan_goal', { care_plan_id: planId, domain: 'food', goal: 'New goal' }))).message).toMatch(/approved and locked/);
      await engine.updateRecord(manager, 'care_plan_goal', goalId, { progress_pct: 10, status: 'in_progress' }); // progress on an approved plan is allowed
      const signed = await careplans.recordMemberSignature(manager, planId, { signerName: 'Alex Zztest', method: 'written' });
      expect(signed.plan.member_signer_name).toBe('Alex Zztest');
      expect(signed.plan.approved_by).toBe(supervisor.user.id); // approval and member signature are separate facts
    });

    it('a signed note updates the goals it addressed', async () => {
      const { note } = await notes.createNote(manager, { member_id: member.id, episode_id: episode.id, type: 'care_plan', service_date: today, contact_method: 'phone', start_time: '05:00', end_time: '05:15', core_services: ['coordination'], narrative: 'Submitted the housing application together.', billable: false, goal_links: [{ goal_id: goalId, progress_pct: 40, progress_note: 'Application submitted.' }] });
      const other = await newMember('1988-08-08');
      expect((await error(() => notes.createNote(manager, { member_id: other.id, type: 'care_plan', service_date: today, narrative: 'x', goal_links: [{ goal_id: goalId }] }))).message).toMatch(/not on this member’s care plan/);
      expect(Number((await engine.getRecord(manager, 'care_plan_goal', goalId)).progress_pct)).toBe(10); // nothing until the note is signed
      await notes.signNote(manager, note.id);
      const goal = await engine.getRecord(manager, 'care_plan_goal', goalId);
      expect(Number(goal.progress_pct)).toBe(40);
      expect((goal.progress_log as Array<Record<string, unknown>>).at(-1)).toMatchObject({ note_id: note.id, progress_note: 'Application submitted.', progress_pct: 40 });
      expect((await notes.getNote(manager, note.id)).goals).toHaveLength(1);
      // The link runs both ways: the plan shows, on the goal, the note that worked on it.
      expect((await careplans.getCarePlan(manager, planId)).goals.find((g) => g.id === goalId)!.notes.map((n) => n.id)).toContain(note.id);
    });

    it('a change starts a new version; versions can be compared; approving it replaces the old one', async () => {
      const draft = await careplans.newVersion(manager, planId, 'Member found a roommate');
      expect(draft.plan).toMatchObject({ version: 2, status: 'draft', prior_version_id: planId, change_reason: 'Member found a roommate' });
      expect(draft.goals).toHaveLength(1);
      expect((await error(() => careplans.newVersion(manager, planId, 'Again'))).statusCode).toBe(409);
      const copied = draft.goals[0]!;
      await engine.updateRecord(manager, 'care_plan_goal', String(copied.id), { target_date: rules.addDays(today, 60) });
      await engine.createRecord(manager, 'care_plan_goal', { care_plan_id: draft.plan.id, domain: 'food', goal: 'Enough food each month.', member_words: 'I want to eat every day.', core_services: ['coordination'] }).then((g) => engine.createRecord(manager, 'care_plan_intervention', { goal_id: g.id, description: 'Apply for CalFresh.' }));
      const diff = await careplans.compareCarePlans(manager, draft.plan.id);
      expect(diff.from).toMatchObject({ version: 1 }); expect(diff.to).toMatchObject({ version: 2 });
      expect(diff.diff!.goals.added.map((g) => g.goal)).toEqual(['Enough food each month.']);
      expect(diff.diff!.goals.changed[0]!.changes.map((c) => c.field)).toEqual(expect.arrayContaining(['target_date']));
      expect(diff.diff!.interventions.added).toHaveLength(1);
      await engine.updateRecord(manager, 'care_plan', draft.plan.id, { member_participated: true });
      await careplans.submitCarePlan(relaxed(manager), draft.plan.id);
      await careplans.approveCarePlan(supervisor, draft.plan.id);
      const list = await careplans.plansForEpisode(manager, episode.id);
      expect(list.plans.map((p) => [p.version, p.status])).toEqual([[2, 'active'], [1, 'superseded']]);
      expect(list.current).toMatchObject({ version: 2 });
      expect((await careplans.reviewsDue(manager, { withinDays: 200 })).reviews.some((r) => r.id === draft.plan.id)).toBe(true);
      const reviewed = await careplans.markReviewed(manager, draft.plan.id);
      expect(String(reviewed.plan.last_reviewed_on)).toBe(today);
    });

    it('adds a goal with its usual actions from the agency’s library', async () => {
      expect((await careplans.seedPlanLibrary(admin)).created).toBeGreaterThan(5);
      expect((await careplans.seedPlanLibrary(admin)).created).toBe(0);
      const other = await newMember('1966-06-06');
      const ep = await engine.createRecord(admin, 'episode', { member_id: other.id, program_id: program.id, stage: 'enrolled', care_manager_id: manager.user.id }, { system: true });
      const plan = await careplans.createCarePlan(relaxed(manager), { episodeId: ep.id });
      const [template] = await db.query<{ id: string }>(`select id from o_care_plan_template where agency_id = $1 and library_key = 'find_housing'`, [admin.agency.id]);
      const withGoal = await careplans.applyTemplate(manager, plan.plan.id, template!.id);
      expect(withGoal.goals[0]).toMatchObject({ domain: 'housing', goal: 'Find and move into a safe and stable home.' });
      expect(withGoal.goals[0]!.interventions).toHaveLength(5);
    });
  });

  describe('referrals out', () => {
    it('checks what is shared, logs the disclosure, and tracks the loop to an outcome', async () => {
      const refused = await error(() => referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'substance_use_treatment', organization_name: 'Zztest Recovery Center', what_was_sent: 'Treatment history', shared_categories: ['sud_part2'] }));
      expect(refused.message).toMatch(/cannot include that information/); // the newer ASCMI form says No to Part 2
      // By wire only to an organization with an agreement and a route that somebody confirmed.
      const partner = await engine.createRecord(admin, 'organization', { name: 'Zztest Housing Partners' }, { system: true }); const send = (over: Record<string, unknown> = {}) => referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', episode_id: episode.id, service: 'housing_navigation', organization_id: partner.id, what_was_sent: 'Referral form and housing history', route: 'fax', sent_on: daysAgo(3), shared_categories: ['housing'], ...over });
      expect((await error(() => send())).message).toMatch(/No agreement with this organization/); await engine.createRecord(admin, 'partner_agreement', { organization_id: partner.id, type: 'data_sharing', signed_on: daysAgo(400), expires_on: rules.addDays(today, 100) }, { system: true });
      expect((await error(() => send())).message).toMatch(/No confirmed route/); await engine.createRecord(admin, 'partner_route', { organization_id: partner.id, kind: 'fax', value: '(805) 555-0142', confirmed_with: 'Zztest Front Desk', confirmed_on: daysAgo(20), status: 'active' }, { system: true });
      const { referral } = await send();
      expect(referral).toMatchObject({ status: 'sent', loop_status: null, consent_basis: 'ascmi', follow_up_count: 0 }); expect(referral.route_id).toBeTruthy(); expect(referral.need_id ?? null).toBeNull();
      expect(String(referral.follow_up_date)).toBe(rules.addDays(daysAgo(3), 14));
      expect(referral.disclosure_id).toBeTruthy(); expect(referral.follow_up_task_id).toBeTruthy();
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'accepted', on: daysAgo(5) }))).message).toMatch(/earlier than the previous entry/);
      expect((await referrals.addReferralStatus(manager, referral.id, { status: 'accepted', on: daysAgo(2) })).referral).toMatchObject({ status: 'accepted' });
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'closed_unresolved' }))).message).toMatch(/Reason is required/);
      const followed = await referrals.recordReferralFollowUp(manager, referral.id, { note: 'Intake booked for next week.' });
      expect(followed.referral.follow_up_count).toBe(1);
      const closed = (await referrals.addReferralStatus(manager, referral.id, { status: 'closed_resolved' })).referral;
      expect(closed).toMatchObject({ status: 'closed_resolved', closed_on: today, outcome: 'connected', outcome_source: 'staff', outcome_by: manager.user.name }); expect((closed.status_history as unknown[]).length).toBe(3);
      expect(await openTasks(`referral_out:${referral.id}:follow_up`)).toHaveLength(0);
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'accepted' }))).message).toMatch(/referral is closed/);
      const again = await referrals.reReferral(manager, referral.id); expect(again.referral).toMatchObject({ prior_referral_id: referral.id, reason: 'ZZTEST: needs this service.', status: 'draft', sent_on: null });
      expect((await error(() => referrals.addReferralStatus(manager, again.referral.id, { status: 'accepted' }))).message).toMatch(/draft/); expect((await referrals.sendDraft(manager, again.referral.id, { route: 'phone' })).referral).toMatchObject({ status: 'sent', sent_on: today });
    });

    it('a plan-authorized service takes no status before the plan decides; other referrals take an outcome', async () => {
      const { referral } = await referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'medically_tailored_meals', organization_name: 'Zztest Meals', plan_tracked: true });
      expect(referral.status_history ?? []).toEqual([]);
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'accepted' }))).message).toMatch(/Record the plan’s decision/);
      expect((await error(() => referrals.recordReferralOutcome(manager, referral.id, { outcome: 'connected' }))).message).toMatch(/Record a status instead/);
      const actions = await import('../../src/platform/actions.js'); const answer = (over: object) => actions.runAction(manager, 'record_plan_authorization_status', { object: 'referral_out', referral_id: referral.id, received_on: today, source: 'ZZTEST letter', ...over }); await answer({ status: 'under_review' });
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'accepted' }))).message).toMatch(/Record the plan’s decision/); await answer({ status: 'approved', decision_on: today }); expect(await engine.getRecord(manager, 'referral_out', referral.id)).toMatchObject({ loop_status: 'pending', authorization_status: 'approved' });
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'outreach_initiated', closureReason: '2' }))).message).toMatch(/applies only to Declined/);
      expect((await referrals.addReferralStatus(manager, referral.id, { status: 'declined' })).warnings).toHaveLength(1);

      const { referral: plain } = await referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'food_assistance', organization_name: 'Zztest Food Bank', sent_on: daysAgo(45), follow_up_date: daysAgo(31) });
      const list = await referrals.referralWorklist(manager);
      const row = list.referrals.find((r) => r.id === plain.id)!;
      expect(row).toMatchObject({ follow_up_overdue: true, aging: { bucket: '30_to_59', stale: true } });
      expect(list.counts.stale).toBeGreaterThanOrEqual(1);
      await db.query(`update o_task set status = 'done' where source_key = $1`, [`referral_out:${plain.id}:follow_up`]);
      expect((await referrals.referralUpkeep(manager)).reminders).toBeGreaterThanOrEqual(1); // nothing came back: a reminder is raised
      expect(await openTasks(`referral_out:${plain.id}:follow_up`)).toHaveLength(1);
      const done = await referrals.recordReferralOutcome(manager, plain.id, { outcome: 'connected', notes: 'Picked up a box Tuesday.' });
      expect(done.referral).toMatchObject({ outcome: 'connected' });
      expect((await referrals.referralWorklist(manager)).referrals.some((r) => r.id === plain.id)).toBe(false);
    });

    it('says what to expect from the plan, suggests a status from recorded work and lists what is unknown', async () => {
      const { referral } = await referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'medically_tailored_meals', organization_name: 'Zztest Meals', plan_tracked: true, sent_on: daysAgo(12) });
      let guide = await referrals.referralGuide(manager, referral.id);
      // Twelve days on with no decision: the plan's five business days have passed, so it is time to ask. It is the plan's date, with its source.
      expect(guide.planDuties.find((d) => d.key === 'decision')).toMatchObject({ state: 'overdue', source: expect.stringMatching(/DHCS/) }); expect(guide.planDuties.map((d) => d.key)).toEqual(['decision', 'closure']);
      expect(guide.suggestion).toBeNull();
      expect(guide.unknown).toEqual(expect.arrayContaining([expect.stringMatching(/plan’s authorization decision/), expect.stringMatching(/accepted the referral/), 'Service received']));
      expect((await error(() => referrals.addReferralStatus(manager, referral.id, { status: 'loop_closed', closureReason: '7' }))).message).toMatch(/plan/);
      // The plan's denial closes the referral with that reason, set by the plan.
      const { runAction } = await import('../../src/platform/actions.js'); await runAction(manager, 'record_plan_authorization_status', { object: 'referral_out', referral_id: referral.id, status: 'denied', received_on: daysAgo(1), decision_on: daysAgo(2), source: 'ZZTEST letter', denial_reason: 'Not eligible' });
      expect(await engine.getRecord(manager, 'referral_out', referral.id)).toMatchObject({ loop_status: 'loop_closed', closure_reason: '7', closed_on: daysAgo(2) });
      guide = await referrals.referralGuide(manager, referral.id); expect(guide).toMatchObject({ suggestion: null, unknown: [] }); expect(guide.planDuties.filter((d) => ['decision', 'closure'].includes(d.key)).map((d) => d.state)).toEqual(['done', 'done']);
      // The decision has its own two dates from the plan: the referring party within 24 hours, the member within 2 business days.
      expect(guide.planDuties.map((d) => d.key)).toEqual(expect.arrayContaining(['referrer_told', 'member_told']));
      await runAction(manager, 'record_plan_notice', { object: 'referral_out', referral_id: referral.id, notice: 'member_decision', on: daysAgo(1), method: 'phone' });
      expect((await referrals.referralGuide(manager, referral.id)).planDuties.find((d) => d.key === 'member_told')).toMatchObject({ state: 'done' });
      // Nobody is told of a closure when the family referred the member (EXCH-172).
      const { referral: family } = await referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'medically_tailored_meals', organization_name: 'Zztest Meals', plan_tracked: true, referrer_kind: 'family' }); expect((await referrals.referralGuide(manager, family.id)).planDuties.map((d) => d.key)).toEqual(['decision']);
      // A referral the plan does not track has no plan duties.
      const { referral: plain } = await referrals.createReferralOut(manager, { member_id: member.id, reason: 'ZZTEST: needs this service.', service: 'food_assistance', organization_name: 'Zztest Food Bank' });
      expect((await referrals.referralGuide(manager, plain.id)).planDuties).toEqual([]);
      // Sharing blocked for want of permission: one task to ask the member, however often it is asked for.
      const first = await referrals.consentTaskForReferral(manager, { memberId: member.id, categories: ['substance_use', 'housing'], recipientName: 'Zztest Housing' });
      const second = await referrals.consentTaskForReferral(manager, { memberId: member.id, categories: ['housing', 'substance_use'], recipientName: 'Zztest Housing' });
      expect(second.taskId).toBe(first.taskId);
      const [task] = await db.query<{ subject: string; description: string }>(`select subject, description from o_task where id = $1`, [first.taskId]);
      expect(task!.subject).toMatch(/^Ask .+ Zztest\d for permission to share: substance use, housing$/);
      expect(task!.description).toMatch(/may decline; the referral goes on/);
    });
  });

  describe('health record', () => {
    it('keeps one primary diagnosis, works out body mass index, and summarizes the chart', async () => {
      const first = await engine.createRecord(manager, 'diagnosis', { member_id: member.id, code: 'f33.1', description: 'Major depressive disorder, recurrent, moderate', is_primary: true, onset_date: '2024-03-01' });
      expect(first.code).toBe('F33.1');
      const second = await engine.createRecord(manager, 'diagnosis', { member_id: member.id, code: 'Z59.01', description: 'Sheltered homelessness', kind: 'social_need', is_primary: true });
      expect((await engine.getRecord(manager, 'diagnosis', first.id)).is_primary).toBe(false);
      expect((await error(() => engine.updateRecord(manager, 'diagnosis', second.id, { resolved_date: '2020-01-01', onset_date: '2024-01-01' }))).message).toMatch(/before the start date/);
      expect((await engine.updateRecord(manager, 'diagnosis', second.id, { onset_date: '2024-01-01', resolved_date: today })).status).toBe('resolved');
      const vitals = await engine.createRecord(manager, 'vital_sign', { member_id: member.id, height_in: 65, weight_lb: 150, systolic: 128, diastolic: 82 });
      expect(Number(vitals.bmi)).toBe(25);
      expect(Number((await engine.updateRecord(manager, 'vital_sign', vitals.id, { weight_lb: 180 })).bmi)).toBe(30);
      expect((await error(() => engine.createRecord(manager, 'vital_sign', { member_id: member.id, systolic: 80, diastolic: 90 }))).message).toMatch(/lower than the top number/);
      await engine.createRecord(manager, 'allergy', { member_id: member.id, allergen: 'Penicillin', type: 'medication', reaction: 'Rash', severity: 'moderate' });
      await engine.createRecord(manager, 'medication', { member_id: member.id, name: 'Sertraline', dose: '50 mg', frequency: 'Daily', source: 'member' });
      await engine.createRecord(manager, 'immunization', { member_id: member.id, vaccine: 'Influenza', given_on: daysAgo(60), status: 'reported' });
      await engine.createRecord(manager, 'lab_result', { member_id: member.id, test_name: 'Hemoglobin A1c', value: '7.2', unit: '%', flag: 'high', collected_on: daysAgo(20) });
      const chart = await health.chartSummary(manager, member.id);
      expect(chart.problems.active.map((d) => d.code)).toEqual(['F33.1']);
      expect(chart.medications.active).toHaveLength(1); expect(chart.allergies.list).toHaveLength(1); expect(chart.labs).toHaveLength(1); expect(chart.immunizations).toHaveLength(1);
      expect(chart.vitals.latest).toMatchObject({ bmi: 30, bmi_category: 'Obesity' });
      expect(chart.flags.map((f) => f.flag)).toEqual(expect.arrayContaining(['suicide_risk']));
      expect(chart.screenings.length).toBeGreaterThan(0);
      expect(chart.icd10.codes).toBeGreaterThan(90_000);
      const forBilling = await health.chartSummary(biller, member.id); // billing can open the member but sees no clinical lists
      expect([forBilling.problems.active, forBilling.medications.active, forBilling.labs, forBilling.screenings]).toEqual([[], [], [], []]);
    });

    it('knows the whole ICD-10-CM set and the dates each code is valid', async () => {
      const { codeProblem } = await import('../../src/modules/clinical/icd10.js');
      expect((await health.searchIcd10(manager, 'homelessness')).results.map((r) => r.code)).toEqual(expect.arrayContaining(['Z59.00', 'Z59.01', 'Z59.02']));
      expect((await health.searchIcd10(manager, 'diabetes foot ulcer')).results[0]!.description).toMatch(/diabetes.*foot ulcer/i);
      expect(await health.checkIcd10(manager, 'f41.1')).toMatchObject({ known: true, billable: true, description: 'Generalized anxiety disorder', problem: null });
      expect((await health.checkIcd10(manager, 'E11')).problem).toMatch(/heading, not a complete code\. Choose a more specific one, such as E11\./);
      // The 2027 edition began on October 1, 2026.
      expect(await codeProblem('C78.31', '2026-09-30')).toBe('C78.31 is valid only from 10/01/2026.'); expect(await codeProblem('C78.31', '2026-10-01')).toBeNull();
      expect(await codeProblem('D69.1', '2026-09-30')).toBeNull(); expect(await codeProblem('D69.1', '2026-10-01')).toContain('heading'); expect(await codeProblem('Q00.00', '2026-10-01')).toBe('Q00.00 is not an ICD-10-CM code.');
    });

    it('any transition starts the same follow-up: template tasks, an alert to acknowledge, escalation, take-over, and the rule where ECM may end', async () => {
      const transitions = await import('../../src/modules/clinical/transitions.js');
      const release = await engine.createRecord(manager, 'transition_event', { member_id: member.id, episode_id: episode.id, type: 'custody_release', admit_date: daysAgo(1), source: 'facility', source_detail: 'ZZTEST county jail discharge planner', backup_user_id: supervisor.user.id });
      const tasks = await openTasks(`transition:${release.id}:%`);
      expect(tasks.map((t) => t.subject)).not.toContain('Contact the member after release from custody'); expect((await db.query<{ subject: string }>(`select t.subject from o_task t join o_transition_event e on t.source_key = 'custody:' || e.custody_stay_id || ':first' where e.id = $1`, [release.id])).map((t) => t.subject)).toEqual(['Contact the member after release from custody']);
      expect(tasks.map((t) => t.subject)).toEqual(expect.arrayContaining(['Check that coverage is active again, and help get it back if not', 'Review the care plan after the care transition']));
      const saved = await engine.getRecord(manager, 'transition_event', release.id, { system: true });
      expect(saved).toMatchObject({ ends_service: false, owner_user_id: manager.user.id });
      expect(String(saved.follow_up_due)).toBe(rules.addDays(daysAgo(1), 7));
      expect(new Date(String(saved.ack_due_at)).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
      // The backup watches every task, and the worklist counts the follow-up from the day it happened.
      expect((await db.query<{ watcher_ids: string[] }>(`select watcher_ids from o_task where agency_id = $1 and source_key like $2 limit 1`, [manager.agency.id, `transition:${release.id}:%`]))[0]!.watcher_ids).toContain(supervisor.user.id);
      expect((await health.transitionWorklist(manager)).events.find((e) => e.id === release.id)!.follow_up).toMatchObject({ status: 'due', days_left: 6 });
      // Not acknowledged in time: the backup and the supervisors are told once, and that is recorded.
      // (The job looks at every agency, and this database keeps transitions from earlier runs, so the check is on this one.)
      await transitions.escalateUnacknowledged();
      expect((await engine.getRecord(manager, 'transition_event', release.id, { system: true })).escalated_at ?? null).toBeNull();
      await db.query(`update o_transition_event set ack_due_at = now() - interval '1 hour' where id = $1`, [release.id]);
      expect(await transitions.escalateUnacknowledged()).toBeGreaterThanOrEqual(1);
      expect((await engine.getRecord(manager, 'transition_event', release.id, { system: true })).escalated_at).toBeTruthy();
      expect((await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and title like $3`, [manager.agency.id, supervisor.user.id, `Transition ${String(release.number)} was not acknowledged%`])).length).toBe(1);
      await transitions.escalateUnacknowledged();
      expect((await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and title like $3`, [manager.agency.id, supervisor.user.id, `Transition ${String(release.number)} was not acknowledged%`])).length).toBe(1);
      let guide = await transitions.transitionGuide(supervisor, release.id);
      expect(guide).toMatchObject({ endsEcm: false, canTakeOver: true, acknowledgment: { hours: 24, late: true } });
      // The backup takes it over: the transition and its open tasks are theirs, and it counts as acknowledged.
      expect((await error(() => transitions.takeOver(manager, release.id))).message).toMatch(/already yours/);
      const taken = await transitions.takeOver(supervisor, release.id);
      expect(taken.event).toMatchObject({ owner_user_id: supervisor.user.id, taken_over_from: manager.user.id });
      expect(taken.event.acknowledged_at).toBeTruthy();
      expect(taken.tasks).toBe(tasks.length);
      expect((await openTasks(`transition:${release.id}:%`)).every((t) => t.assignee_id === supervisor.user.id)).toBe(true);
      // A change of plan may end ECM here: the rule is shown as information, a person decides, and nothing is created or switched.
      const before = await db.query<{ n: number }>(`select count(*)::int as n from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null`, [manager.agency.id, member.id]);
      const change = await engine.createRecord(manager, 'transition_event', { member_id: member.id, episode_id: episode.id, type: 'plan_change', admit_date: today, source: 'plan', source_detail: 'ZZTEST eligibility response' });
      guide = await transitions.transitionGuide(manager, change.id);
      expect(guide.endsEcm).toBe(true);
      expect(guide.information.join(' ')).toMatch(/automatically authorize ECM/);
      expect(guide.tasks.map((t) => t.subject)).toEqual(expect.arrayContaining(['Decide with your supervisor whether ECM with this agency ends', expect.stringMatching(/new health plan with an eligibility check$/)]));
      expect(guide.tasks.some((t) => t.subject === 'Review the care plan after the care transition')).toBe(false);
      expect((await db.query<{ n: number }>(`select count(*)::int as n from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null`, [manager.agency.id, member.id]))[0]!.n).toBe(before[0]!.n);
      expect((await engine.getRecord(manager, 'episode', episode.id, { system: true })).payer_id).toBe(episode.payer_id);
      // The agency's own template replaces the built-in tasks for that kind.
      await db.query(`update agency set settings = jsonb_set(settings, '{clinical}', coalesce(settings->'clinical', '{}'::jsonb) || $2::jsonb) where id = $1`, [manager.agency.id, JSON.stringify({ transitionTasks: { housing_change: [{ subject: 'ZZTEST: call the shelter intake line', dueDays: 1, priority: 'high' }] }, transitionAckHours: 4 })]);
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [manager.agency.id]);
      const fresh = { ...manager, agency: row! };
      const housing = await engine.createRecord(fresh, 'transition_event', { member_id: member.id, episode_id: episode.id, type: 'housing_change', admit_date: today, source: 'member' });
      expect((await openTasks(`transition:${housing.id}:t%`)).map((t) => t.subject)).toEqual(['ZZTEST: call the shelter intake line']);
      expect(new Date(String((await engine.getRecord(fresh, 'transition_event', housing.id, { system: true })).ack_due_at)).getTime()).toBeLessThan(Date.now() + 5 * 3_600_000);
    });

    it('a recorded death stops every message to the member at once, queued or later', async () => {
      const sender = await import('../../src/modules/messaging/sender.js');
      const A = manager.agency.id;
      const person = await engine.createRecord(manager, 'member', { first_name: 'Zztest', last_name: 'Stopmessages', date_of_birth: '1950-01-01', phone: '8055550142', ok_text: true }, { system: true });
      const queue = async (body: string) => (await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, member_id, kind, next_attempt_at, created_at) values ($1, 'sms', '+18055550142', '+18055550142', $2, 'queued', $3, 'reminder', '2000-01-01', '2000-01-01') returning id`, [A, body, person.id]))[0]!.id;
      const first = await queue('ZZTEST reminder queued before the death was recorded');
      const event = await engine.createRecord(manager, 'transition_event', { member_id: person.id, type: 'death', admit_date: daysAgo(1), source: 'care_partner', source_detail: 'ZZTEST daughter by phone' });
      expect(await engine.getRecord(manager, 'member', person.id, { system: true })).toMatchObject({ status: 'deceased', date_of_death: daysAgo(1), reminders_exempt: true });
      expect((await db.query<{ status: string; error: string }>(`select status, error from outbox_message where id = $1`, [first]))[0]).toMatchObject({ status: 'blocked', error: expect.stringContaining('recorded as deceased') });
      // Anything queued afterwards, by any part of the product, is refused when its turn comes.
      const later = await queue('ZZTEST message queued after the death was recorded');
      // The oldest queued rows go first, so this one (dated long ago) is in the first batch.
      await sender.deliverDue(5);
      expect((await db.query<{ status: string; error: string }>(`select status, error from outbox_message where id = $1`, [later]))[0]).toMatchObject({ status: 'blocked', error: expect.stringContaining('recorded as deceased') });
      const tasks = await openTasks(`transition:${event.id}:%`);
      expect(tasks.map((t) => t.subject)).toEqual(expect.arrayContaining([expect.stringMatching(/^Close the case: .+ has died$/), expect.stringMatching(/^Tell the care team, and cancel .+’s future appointments$/)]));
    });

    it('a discharge sets the 7-day follow-up, raises tasks, and a medication review updates the list', async () => {
      const event = await engine.createRecord(manager, 'transition_event', { member_id: member.id, episode_id: episode.id, type: 'hospital_admission', facility: 'Zztest Regional', admit_date: daysAgo(6), discharge_date: daysAgo(2) });
      expect(String(event.follow_up_due)).toBe(rules.addDays(daysAgo(2), 7));
      expect((await openTasks(`transition:${event.id}:%`)).map((t) => t.subject).sort()).toEqual(['Check that the provider visit after discharge took place', 'Check whether the care transition can be closed', expect.stringMatching(/^Follow up with .+ after discharge$/), 'Get the discharge summary', expect.stringMatching(/^Review .+’s medications after discharge$/), 'Screen the care transition for risk']);
      // The care plan review of an earlier transition is still open on this case: one task, with both transitions on it.
      const reviews = await db.query<{ description: string }>(`select description from o_task where agency_id = $1 and episode_id = $2 and subject = 'Review the care plan after the care transition' and status = 'open' and deleted_at is null`, [admin.agency.id, episode.id]);
      expect(reviews).toHaveLength(1); expect(reviews[0]!.description).toContain(`Transition ${String(event.number)}`);
      expect((await error(() => engine.createRecord(manager, 'transition_event', { member_id: member.id, type: 'ed_visit', admit_date: today, discharge_date: daysAgo(1) }))).message).toMatch(/before the admission date/);
      const again = await engine.createRecord(manager, 'transition_event', { member_id: member.id, type: 'hospital_admission', facility: 'Zztest Regional', admit_date: today });
      expect(again.readmission).toBe(true);
      const list = await health.transitionWorklist(manager);
      expect(list.events.find((e) => e.id === event.id)!.follow_up).toMatchObject({ status: 'due', days_left: 5 });
      expect(list.counts.stillAdmitted).toBe(1);

      const { reconciliation } = await health.startReconciliation(manager, { memberId: member.id, transitionEventId: event.id });
      const items = reconciliation.items as Array<Record<string, unknown>>;
      expect(items).toMatchObject([{ name: 'Sertraline', action: null }]);
      expect((await error(() => health.completeReconciliation(manager, reconciliation.id, { items: items as never }))).message).toMatch(/Choose what happens with each medication/);
      const done = await health.completeReconciliation(manager, reconciliation.id, { items: [{ ...items[0], name: 'Sertraline', action: 'change', new_dose: '100 mg' }, { name: 'Lisinopril', dose: '10 mg', frequency: 'Daily', action: 'new' }, { name: 'Ibuprofen', action: 'clarify' }] as never, sources: ['discharge_summary', 'member'] });
      expect(done.needsPrescriber).toBe(1);
      const meds = await engine.listRecords(manager, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], sort: [{ field: 'name', dir: 'asc' }] });
      expect(meds.records.map((m) => [m.name, m.dose])).toEqual([['Lisinopril', '10 mg'], ['Sertraline', '100 mg']]);
      expect(await openTasks(`transition:${event.id}:med_rec`)).toHaveLength(0);
      expect(await openTasks(`med_rec:${reconciliation.id}:clarify`)).toHaveLength(1);
      const { runCareStep } = await import('../../src/modules/clinical/tcs.js');
      const followed = await runCareStep(manager, 'transition_event', event.id, 'contact', { outcome: 'member', method: 'phone', happened_on: today });
      expect(followed.detail.clocks.find((c) => c.key === 'contact')!.state).toBe('met');
      expect(await openTasks(`transition:${event.id}:follow_up`)).toHaveLength(0);
    });

  });

  describe('supervision', () => {
    it('summarizes each care manager’s caseload in counts', async () => {
      const mine = await supervision.caseloadSummary(manager);
      expect(mine.scope).toBe('one');
      const row = mine.managers[0] as Record<string, unknown>;
      expect(row).toMatchObject({ care_manager_id: manager.user.id, care_manager_name: 'Casey Caremanager' });
      expect((row.stages as Record<string, number>).enrolled).toBeGreaterThanOrEqual(1);
      expect(Number(row.unsigned_notes)).toBeGreaterThan(0);
      const cases = row.cases as Array<Record<string, unknown>>;
      expect(cases.find((c) => c.episode_id === episode.id)).toMatchObject({ no_contact_this_month: false });
      expect(JSON.stringify(mine)).not.toMatch(/Called the clinic|narrative/); // counts and dates only
      const all = await supervision.caseloadSummary(supervisor);
      expect(all.scope).toBe('all');
      expect((await supervision.caseloadSummary(supervisor, { userId: manager.user.id })).managers).toHaveLength(1);
    });

    it('supervision notes are signed by the supervisor, acknowledged by the staff member, and counted', async () => {
      await engine.updateRecord(manager, 'staff_profile', (await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [manager.agency.id, supervisor.user.id]))[0]!.id, { can_supervise: true }, { system: true });
      await engine.createRecord(manager, 'supervision_assignment', { supervisee_id: trainee.user.id, supervisor_id: supervisor.user.id, supervisee_type: 'mft_trainee', start_date: today }, { system: true });
      const session = await engine.createRecord(supervisor, 'supervision_session', { supervisee_id: trainee.user.id, session_date: today, duration_minutes: 60, format: 'individual', notes: 'Reviewed three cases and note quality.', counts_toward_hours: true });
      expect((await error(() => supervision.signSupervision(admin, session.id))).statusCode).toBe(403);
      expect((await error(() => supervision.acknowledgeSupervision(trainee, session.id))).message).toMatch(/has not signed/);
      const signed = await supervision.signSupervision(supervisor, session.id);
      expect(signed.session.signer_name).toBe('Sam Supervisor, LCSW');
      expect((await error(() => engine.updateRecord(supervisor, 'supervision_session', session.id, { notes: 'Changed' }))).message).toMatch(/signed and locked/);
      expect((await supervision.acknowledgeSupervision(trainee, session.id)).session.acknowledged_name).toBe('Terry Trainee');
      expect(await supervision.supervisionLog(trainee, trainee.user.id)).toMatchObject({ signedSessions: 1, hoursCounted: 1 });
      expect((await error(() => supervision.supervisionLog(manager, trainee.user.id))).statusCode).toBe(403);
    });

    it('an assessment is completed, signed, reviewed, and can be repeated as a new record', async () => {
      const person = await newMember('1958-09-09');
      const ep = await engine.createRecord(admin, 'episode', { member_id: person.id, program_id: program.id, stage: 'enrolled', care_manager_id: manager.user.id, supervisor_id: supervisor.user.id }, { system: true });
      const started = await forms.startResponse(manager, { formKey: 'ecm_comprehensive_assessment', memberId: person.id, episodeId: ep.id });
      expect(started.response.answers).toMatchObject({ member_name: expect.stringContaining('Zztest'), date_of_birth: '1958-09-09', assessment_date: today });
      const needs = Object.fromEntries(['physical', 'behavioral', 'substance', 'housing', 'food', 'transportation', 'income', 'legal', 'social', 'functional', 'medications', 'cognitive', 'safety', 'caregiver', 'palliative'].map((d) => [`${d}_need`, 'no']));
      expect((await error(() => forms.completeResponse(manager, started.response.id, { ...(started.response.answers as Record<string, unknown>), ...needs }))).message).toMatch(/Oral health, Is there a need in this area/); Object.assign(needs, { oral_need: 'no', ltss_before: 'yes', ltss_before_on: today, ltss_before_where: 'ZZTEST plan, on file' });
      const answers = { ...(started.response.answers as Record<string, unknown>), ...needs, housing_need: 'yes', housing_summary: 'Wants her own place.', assessment_type: 'initial', method: 'in_person', member_priorities: 'A place of my own.', housing_situation: 'staying_with_others', strengths: 'Persistent.', member_goals: 'My own key.', assessor_summary: 'Housing is the main need.', adl: { bathing: 0, walking: 1, shopping: 2 } };
      // Every question left open is declined or not asked, with the reason; the list is named in the refusal.
      const silent = await error(() => forms.completeResponse(manager, started.response.id, answers)); expect(silent.message).toMatch(/questions have no answer: .*Answer them, or record that the member declined or was not asked/); const left = (silent as unknown as { fields: Array<{ path: string }> }).fields.map((f) => f.path); expect(left).toContain('dental_trouble'); expect(left).not.toContain('barriers');
      const marked = left.map((field, i) => ({ field, state: i ? 'not_asked' as const : 'declined' as const, reason: i ? 'The visit ended early.' : null })); expect((await error(() => forms.completeResponse(manager, started.response.id, answers, marked.map((u) => ({ ...u, reason: null }))))).message).toMatch(/reason why/); expect((await error(() => forms.completeResponse(manager, started.response.id, answers, marked.slice(1)))).message).toMatch(/One question has no answer/);
      const done = await forms.completeResponse(manager, started.response.id, answers, marked); expect(done.response.unanswered).toHaveLength(left.length);
      expect(done.needsSignature).toBe(true);
      expect((done.response.scores as Record<string, { value: number }>).adl!.value).toBe(3);
      expect(done.evaluation!.values.needs_count).toBe(1);
      expect((await error(() => forms.submitResponseForReview(manager, started.response.id))).message).toMatch(/Sign the form before/);
      await forms.signResponse(manager, started.response.id);
      const sent = await forms.submitResponseForReview(manager, started.response.id);
      expect(sent.reviewItem).toMatchObject({ type: 'assessment', reviewer_id: supervisor.user.id });
      expect((await error(() => forms.reviewResponse(manager, started.response.id, 'approved'))).statusCode).toBe(403);
      await supervision.decideReview(supervisor, sent.reviewItem.id, 'approved', 'Complete.');
      expect((await forms.getResponse(manager, started.response.id)).response).toMatchObject({ review_status: 'approved', reviewed_by: supervisor.user.id });
      expect(String((await engine.getRecord(admin, 'episode', ep.id)).assessment_done)).toBe(today);
      const again = await forms.startReassessment(manager, started.response.id);
      expect(again.response).toMatchObject({ status: 'draft', is_reassessment: true, prior_response_id: started.response.id });
      expect(again.response.id).not.toBe(started.response.id);
      expect((again.response.answers as Record<string, unknown>).housing_summary).toBeUndefined(); // nothing is copied in from the earlier one
      expect(again.prior.answers).toMatchObject({ housing_summary: 'Wants her own place.' });
      // With a signed assessment on file, a care plan can now be started under the default rule.
      expect((await careplans.createCarePlan(manager, { episodeId: ep.id })).plan.assessment_id).toBe(started.response.id);
    });
  });
});
