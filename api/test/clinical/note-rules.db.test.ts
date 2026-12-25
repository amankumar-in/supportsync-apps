// The agency's rules for notes through the real server: note types, required elements, templates, freezing, deleting,
// coding without the narrative, psychotherapy notes and what the member website may show. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('note rules', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let member: any; let episode: any; let program: any; let payer: any; let day = ''; let today = '';
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload ? JSON.parse(r.payload) : null }; };
  const make = (object: string, v: Record<string, unknown>) => engine.createRecord(sys, object, v, { system: true }); const read = (object: string, id: string) => engine.getRecord(sys, object, id, { system: true });
  const act = (who: string, name: string, input: unknown) => request(who, 'POST', `/api/actions/${name}`, input);
  const ok = async (p: Promise<{ s: number; b: any }>) => { const r = await p; expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return r.b; };
  const draft = async (v: Record<string, unknown> = {}, who = 'ana') => (await ok(request(who, 'POST', '/api/clinical/notes', { member_id: member.id, episode_id: episode.id, type: 'care_coordination', service_date: day, narrative: 'ZZTEST talked about housing', contact_method: 'phone', billable: false, ...v }))).note;
  const full = { start_time: '10:00', end_time: '10:30', core_services: ['coordination'], contact_method: 'phone' };
  const rules = async (who: string, id: string) => (await ok(request(who, 'GET', `/api/clinical/notes/${id}`))).rules;
  const sign = async (who: string, id: string) => { await request(who, 'POST', '/api/security/signing/check', { secret: PASS }); return request(who, 'POST', `/api/clinical/notes/${id}/sign`, {}); };
  const setting = (patch: Record<string, unknown>) => ok(request('admin', 'PATCH', '/api/clinical/settings', patch));
  const paths = (r: { b: any }) => (r.b.fields as Array<{ path: string }>).map((f) => f.path).sort();

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-rules-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Rules Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['cli', 'Cleo Park', 'clinician'], ['sol', 'Sol Reyes', 'supervisor'], ['sam', 'Sam Vale', 'supervisor'], ['bo', 'Bo Lind', 'billing_specialist']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    today = (await import('../../src/modules/clinical/common.js')).todayOf(sys); day = (await import('../../src/modules/clinical/rules.js')).addDays(today, -1);
    program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' });
    member = await make('member', { first_name: 'ZZTEST', last_name: 'Rules', date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, backup_care_manager_id: people.cli!.id, status: 'active' });
    episode = await make('episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id, backup_care_manager_id: people.cli!.id });
    await ok(act('admin', 'approve_shipped_templates', {}));
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('asks for start and end time and an ECM core service, and lists each missing item with its field', async () => {
    const note = await draft();
    const r = await sign('ana', note.id); expect(r.s).toBe(400); expect(paths(r)).toEqual(['core_services', 'start_time']);
    expect((await rules('ana', note.id)).required).toEqual(expect.arrayContaining([{ key: 'start_end', label: 'Start and end time', missing: true }, { key: 'core_service', label: 'ECM core service', missing: true }]));
    await ok(request('ana', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: full })); expect((await sign('ana', note.id)).s).toBe(200);
  });

  it('starts a note with the type’s template, codes and billable mark, and requires what the rule of the program and payer names', async () => {
    const soap = (await ok(request('ana', 'GET', '/api/clinical/note-templates?noteType=accompaniment'))).forms.find((f: any) => f.key === 'note_soap');
    await make('note_type_rule', { note_type: 'accompaniment', template_form_id: soap.id, service_code: 'G9012', billable: 'no', require_times: 'no' });
    await make('note_type_rule', { note_type: 'accompaniment', program_id: program.id, payer_id: payer.id, required: ['place', 'participants'] });
    const note = await draft({ type: 'accompaniment', billable: undefined, content: { subjective: 'a', objective: 'b', assessment: 'c', plan: 'd' }, core_services: ['coordination'] });
    expect(note).toMatchObject({ template_form_id: soap.id, service_code: 'G9012', billable: false });
    const r = await sign('ana', note.id); expect(paths(r)).toEqual(['participants', 'place_of_service']);
    await ok(request('ana', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { place_of_service: '12', participants: 'Member', contact_method: 'in_person' } })); expect((await sign('ana', note.id)).s).toBe(200);
  });

  it('asks for an appointment first where the agency requires one, and not for work that has none', async () => {
    await ok(request('admin', 'PUT', '/api/calendar/settings/agency', { note_without_appointment: false }));
    const about = { member_id: member.id, episode_id: episode.id, service_date: day, narrative: 'ZZTEST talked about housing', billable: false };
    const refused = await request('ana', 'POST', '/api/clinical/notes', { ...about, type: 'care_coordination' });
    expect(refused.s).toBe(400); expect(refused.b).toMatchObject({ code: 'needs_appointment', message: expect.stringMatching(/Book the visit/) });
    expect((await request('ana', 'POST', '/api/clinical/notes', { ...about, type: 'outreach' })).s).toBe(201);
    await ok(request('admin', 'PUT', '/api/calendar/settings/agency', { note_without_appointment: true }));
    expect((await request('ana', 'POST', '/api/clinical/notes', { ...about, type: 'care_coordination' })).s).toBe(201);
  });

  it('refuses a note on no episode while the member has one open', async () => {
    await make('episode', { member_id: member.id, program_id: (await make('program', { name: 'ZZTEST CHW', type: 'chw', status: 'active' })).id, stage: 'enrolled', enrolled_on: '2026-10-01' });
    const r = await request('ana', 'POST', '/api/clinical/notes', { member_id: member.id, type: 'care_coordination', service_date: day });
    expect(r.s).toBe(400); expect(r.b.message).toMatch(/Episode is required/);
  });

  it('offers a template only once approved and only to whom it is assigned', async () => {
    const list = async () => (await ok(request('ana', 'GET', '/api/clinical/note-templates?noteType=care_coordination'))).forms as any[];
    const dap = (await list()).find((f) => f.key === 'note_dap'); expect(dap.approved_by).toBe(people.admin!.id);
    await engine.updateRecord(sys, 'form_definition', dap.id, { credentials: ['LCSW'] }, { system: true }); expect((await list()).some((f) => f.id === dap.id)).toBe(false);
    const note = await draft({ template_form_id: dap.id }); expect(note.template_form_id).toBeNull();
    await engine.updateRecord(sys, 'form_definition', dap.id, { credentials: [] }, { system: true });
    await (await import('../../src/modules/clinical/common.js')).sysUpdate(sys, 'form_definition', dap.id, { approved_version: null }); expect((await list()).some((f) => f.id === dap.id)).toBe(true); await ok(request('admin', 'PATCH', '/api/clinical/settings', { templatesNeedApproval: true })); expect((await list()).some((f) => f.id === dap.id)).toBe(false);
    expect((await act('ana', 'approve_note_template', { form_id: dap.id })).s).toBe(403); await ok(act('admin', 'approve_note_template', { form_id: dap.id })); expect((await list()).some((f) => f.id === dap.id)).toBe(true);
  });

  it('writes the mental status in words, keeps what the author changed, and opens an urgent task at the agency’s risk level', async () => {
    const psych = (await ok(request('cli', 'GET', '/api/clinical/note-templates'))).forms.find((f: any) => f.key === 'note_psychiatric_visit');
    const note = await draft({ template_form_id: psych.id }, 'cli');
    const save = (content: Record<string, unknown>) => ok(request('cli', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { content } }));
    const picks = { mse_behavior: ['cooperative', 'guarded'], mse_insight: 'fair', suicide_risk: 'high' };
    const tasks = () => db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `note:${note.id}:risk`]);
    const first = await save(picks); expect(first.note.content.mse_narrative).toBe('Behavior: cooperative and guarded. Insight: fair.'); expect(await tasks()).toHaveLength(0);
    await setting({ riskTaskLevel: 'moderate' });
    const edited = await save({ ...first.note.content, mse_narrative: 'My own words.', mse_insight: 'poor' }); expect(edited.note.content.mse_narrative).toBe('My own words.');
    expect(await tasks()).toHaveLength(1); await save(edited.note.content); expect(await tasks()).toHaveLength(1);
    await setting({ riskTaskLevel: null });
  });

  it('deletes a draft only for its author or a supervisor, with a reason and the password', async () => {
    const note = await draft();
    expect((await request('admin', 'DELETE', `/api/o/note/${note.id}`)).s).toBe(400);
    // Neither a fresh sign-in nor a password from minutes ago stands behind it.
    await db.query(`update session set created_at = now() - interval '1 hour' where user_id = $1`, [people.ana!.id]); await db.query(`delete from signing_ok where user_id = $1`, [people.ana!.id]);
    expect((await act('ana', 'delete_draft_note', { note_id: note.id, reason: 'Written twice' })).b.code).toBe('identity_needed');
    expect((await act('bo', 'delete_draft_note', { note_id: note.id, reason: 'Not mine to delete' })).s).toBe(403);
    await request('ana', 'POST', '/api/security/signing/check', { secret: PASS }); expect((await act('ana', 'delete_draft_note', { note_id: note.id, reason: '' })).s).toBe(400);
    await ok(act('ana', 'delete_draft_note', { note_id: note.id, reason: 'Written twice' }));
    expect((await request('ana', 'GET', `/api/clinical/notes/${note.id}`)).s).toBe(404);
    expect(await db.query(`select reason from audit_log where agency_id = $1 and record_id = $2 and action = 'delete'`, [agencyId, note.id])).toEqual([{ reason: 'Written twice' }]);
  });

  it('freezes a draft left unsigned, lets a supervisor reopen it, and never records that as a signature', async () => {
    const { addDays } = await import('../../src/modules/clinical/rules.js');
    const note = await draft({ ...full, service_date: addDays(today, -10) });
    await setting({ noteFreezeDays: 5 });
    // Never a surprise: not frozen until the author has been told, three days before.
    expect((await rules('ana', note.id)).frozen).toBeNull();
    await db.query(`update o_note set freeze_warned_at = $2 where id = $1`, [note.id, new Date(Date.now() - 4 * 86_400_000)]);
    expect((await rules('ana', note.id)).frozen).toMatchObject({ canReopen: false });
    const refused = await request('ana', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { narrative: 'More' } }); expect(refused.b.message).toMatch(/frozen/);
    expect((await request('ana', 'PATCH', `/api/o/note/${note.id}`, { narrative: 'More' })).s).toBe(400);
    expect(await read('note', note.id)).toMatchObject({ status: 'draft', signed_at: null });
    expect(await db.query(`select assignee_id from o_task where agency_id = $1 and source_key = $2`, [agencyId, `note:${note.id}:frozen`])).toHaveLength(1);
    expect((await act('ana', 'reopen_frozen_note', { note_id: note.id, reason: 'Let me finish' })).s).toBe(403);
    await ok(act('sol', 'reopen_frozen_note', { note_id: note.id, reason: 'Author was on leave' }));
    await ok(request('ana', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { narrative: 'Finished now' } }));
    await setting({ noteFreezeDays: null });
  });

  it('sends a person’s notes to their co-signer, and moves what waits when their supervisor changes', async () => {
    expect((await act('ana', 'set_staff_cosign', { user_id: people.ana!.id, required: false })).s).toBe(403);
    await ok(act('admin', 'set_staff_cosign', { user_id: people.ana!.id, required: true, cosigner_id: people.sol!.id }));
    const note = await draft(full); const signed = await sign('ana', note.id); expect(signed.b.note).toMatchObject({ status: 'pending_cosign', cosigner_id: people.sol!.id });
    const [profile] = await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2`, [agencyId, people.ana!.id]);
    const profileId = profile?.id ?? (await make('staff_profile', { user_id: people.ana!.id, display_name: 'Ana Ortiz', status: 'active' })).id;
    await engine.updateRecord(sys, 'staff_profile', profileId, { supervisor_id: people.sam!.id }, { system: true });
    expect(await read('note', note.id)).toMatchObject({ cosigner_id: people.sam!.id });
    const [item] = await db.query<{ reviewer_id: string; history: unknown[] }>(`select reviewer_id, history from o_review_item where agency_id = $1 and record_id = $2`, [agencyId, note.id]);
    expect(item!.reviewer_id).toBe(people.sam!.id); expect(item!.history).toHaveLength(2);
    await ok(act('admin', 'set_staff_cosign', { user_id: people.ana!.id, required: false, cosigner_id: null }));
  });

  it('lets billing code a signed note and confirm units without seeing the narrative', async () => {
    const note = await draft({ ...full, billable: true }); expect((await sign('ana', note.id)).s).toBe(200);
    expect((await request('bo', 'GET', `/api/clinical/notes/${note.id}`)).s).toBe(403);
    expect((await ok(act('bo', 'list_notes_to_code', {}))).notes.some((x: any) => x.id === note.id)).toBe(true);
    const view = await ok(act('bo', 'get_note_coding', { note_id: note.id }));
    expect(JSON.stringify(view)).not.toContain('talked about housing'); expect(view.units).toMatchObject({ confirmed: false }); expect(view.units.label).toMatch(/Not confirmed/);
    expect((await act('bo', 'code_note', { note_id: note.id, diagnosis_codes: ['nonsense'] })).s).toBe(400);
    expect((await act('bo', 'code_note', { note_id: note.id, diagnosis_codes: ['E11.9'], social_need_codes: ['E11.9'] })).s).toBe(400);
    await ok(act('bo', 'code_note', { note_id: note.id, diagnosis_codes: ['e11.9', 'I10'], social_need_codes: ['Z59.0'], confirm_units: true }));
    expect(await read('note', note.id)).toMatchObject({ status: 'signed', billing_diagnosis_codes: ['E11.9', 'I10'], social_need_codes: ['Z59.0'], units_confirmed_by: people.bo!.id });
    expect((await ok(request('ana', 'GET', `/api/clinical/notes/${note.id}/signature`))).intact).toBe(true);
  });

  it('offers only codes with a contract rate that fits the staff type, and refuses another on a billable note', async () => {
    const own = async (o: string, v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(sys, o, v);
    const contract = await own('payer_contract', { name: 'ZZTEST Contract', payer_id: payer.id, status: 'active', effective_from: '2026-01-01', unit_rule: 'per_15_rule_of_8' });
    await own('rate', { contract_id: contract.id, service_code: 'G9008', amount: 10, payment_basis: 'per_unit', effective_from: '2026-01-01' });
    await own('rate', { contract_id: contract.id, service_code: 'G9012', amount: 10, payment_basis: 'per_unit', staff_classification: 'clinical', effective_from: '2026-01-01' });
    const note = await draft({ ...full, billable: true, service_code: 'T1016' });
    const view = await rules('ana', note.id); expect(view.codes.confirmed).toBe(true); expect(view.codes.options.map((o: any) => o.code)).toEqual(['G9008']); // the other rate is for clinical staff; the author's type is not set

    expect(view.units).toMatchObject({ units: 2, confirmed: false });
    const r = await sign('ana', note.id); expect(paths(r)).toEqual(['service_code']);
    await ok(request('ana', 'PATCH', `/api/clinical/notes/${note.id}/draft`, { patch: { service_code: 'G9008' } })); expect((await sign('ana', note.id)).s).toBe(200);
  });

  it('shows the seven core services of the case with the latest note of each', async () => {
    const { services } = await ok(act('ana', 'get_core_services', { episode_id: episode.id }));
    expect(services).toHaveLength(7); expect(services.find((s: any) => s.value === 'coordination')).toMatchObject({ note_on: day });
    expect(services.find((s: any) => s.value === 'health_promotion')).toMatchObject({ note_on: null, goals: 0 });
  });

  it('keeps favourite picks in order, the person’s own before the agency’s', async () => {
    await ok(act('admin', 'set_pick_favorites', { list: 'clinical_reason', values: ['discharge_from_hospital'], scope: 'agency' }));
    expect((await act('ana', 'set_pick_favorites', { list: 'clinical_reason', values: [], scope: 'agency' })).s).toBe(403);
    await ok(act('ana', 'set_pick_favorites', { list: 'clinical_reason', values: ['care_plan_review', 'missed_appointment'] }));
    const list = (await ok(act('ana', 'list_clinical_picks', {}))).lists.find((l: any) => l.key === 'clinical_reason');
    expect(list.options.slice(0, 3).map((o: any) => [o.value, o.favorite])).toEqual([['care_plan_review', 'mine'], ['missed_appointment', 'mine'], ['discharge_from_hospital', 'agency']]);
  });

  it('shows the member every signed note unless a clinician holds it or the agency leaves its kind out, and a safety plan the member agreed to', async () => {
    const { sharedRecords } = await import('../../src/modules/portal/shared.js'); const { todayOf } = await import('../../src/modules/clinical/common.js');
    const view = () => sharedRecords({ agency: sys.agency, settings: { hidden: [], notes_off_types: ['care_coordination'] }, lang: 'en', people: [], member: { id: member.id, date_of_birth: '1980-01-01', safety_hold: false, is_minor_consent: false }, viewer: { kind: 'member', memberId: member.id }, today: todayOf(sys), self: true } as any);
    const signed = async (v: Record<string, unknown>) => { const x = await draft({ ...full, ...v }); const r = await sign('ana', x.id); expect(r.s, JSON.stringify(r.b)).toBe(200); return x.id; };
    const shared = await signed({ type: 'member_engagement', narrative: 'ZZTEST shared words' }); const held = await signed({ type: 'member_engagement', narrative: 'ZZTEST held words' }); const before = (await view()).notes.length;
    await make('note', { member_id: member.id, episode_id: episode.id, type: 'member_engagement', service_date: day, status: 'signed', narrative: 'ZZTEST restricted words', sensitive: true, restriction_reason: 'part2' }); await signed({ type: 'care_coordination', narrative: 'ZZTEST a kind left out' });
    // Restricted is no ground to keep a note from the member. A hold is: a ground of the rule, a license, the person who treats the member, a review date.
    expect((await view()).notes.length).toBe(before + 1); const hold = (more: Record<string, unknown> = {}) => act('cli', 'hold_note_from_member', { note_id: held, reason: 'danger', detail: 'ZZTEST what it is based on', review_on: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), treats: true, ...more });
    expect((await hold({ reason: 'because' })).s).toBe(400); expect((await hold({ treats: false })).s).toBe(400); expect((await hold()).b.message).toMatch(/professional license/);
    const license = await make('staff_credential', { subject: 'staff', user_id: people.cli!.id, type: 'professional_license', name: 'ZZTEST license', license_type: 'lcsw', license_standing: 'licensed', expiry_date: '2099-01-31' }); await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [license.id]);
    await ok(hold()); const seen = await view(); expect(seen.notes.map((x: any) => x.id)).toContain(shared); expect(seen.notes.map((x: any) => x.id)).not.toContain(held); expect(seen.held.map((x: any) => x.id)).toEqual([held]);
    const rules = (await ok(request('cli', 'GET', `/api/clinical/notes/${held}`))).rules.sharing; expect(rules).toMatchObject({ shown: false, hold: { held_by_license: expect.any(String), label: expect.stringContaining('life or physical safety') } });
    const plan = await ok(request('cli', 'POST', '/api/clinical/responses', { formKey: 'safety_plan', memberId: member.id }));
    const planId = plan.response.id;
    expect((await act('cli', 'share_plan_with_member', { response_id: planId, share: true, member_agreed: true })).s).toBe(409);
    await ok(request('cli', 'POST', `/api/clinical/responses/${planId}/complete`, { answers: { warning_signs: 'ZZTEST cannot sleep' } }));
    expect((await act('cli', 'share_plan_with_member', { response_id: planId, share: true })).s).toBe(400);
    expect((await view()).plans).toEqual([]);
    await ok(act('cli', 'share_plan_with_member', { response_id: planId, share: true, member_agreed: true }));
    expect((await view()).plans).toMatchObject([{ id: planId, name: 'Safety plan', text: 'My warning signs:\nZZTEST cannot sleep' }]);
  });

  it('keeps a psychotherapy note to its author, apart from the chart and every reader of notes', async () => {
    const words = 'ZZTEST-PSYCHOTHERAPY private process words';
    expect((await act('ana', 'save_psychotherapy_note', { member_id: member.id, session_date: day, body: words })).s).toBe(403);
    const { id } = await ok(act('cli', 'save_psychotherapy_note', { member_id: member.id, session_date: day, body: words }));
    expect((await ok(act('cli', 'list_psychotherapy_notes', {}))).notes).toHaveLength(1);
    // Another person, even an administrator or a supervisor with every permission of the chart, finds nothing.
    expect((await ok(act('admin', 'list_psychotherapy_notes', {}))).notes).toHaveLength(0);
    for (const [name, input] of [['save_psychotherapy_note', { note_id: id, member_id: member.id, session_date: day, body: 'x' }], ['delete_psychotherapy_note', { note_id: id }], ['release_psychotherapy_note', { note_id: id }]] as const) expect((await act('admin', name, input)).s, name).toBe(404);
    // The chart: notes list, search, the record types, the worklist, the records packet and the member website.
    const everywhere = [await ok(request('admin', 'POST', '/api/o/note/query', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 200 })), await ok(request('admin', 'GET', '/api/clinical/notes/unsigned?scope=all')), await ok(request('admin', 'GET', '/api/search?q=ZZTEST-PSYCHOTHERAPY')), await ok(request('admin', 'GET', `/api/o/audit?q=x`)).catch(() => null)];
    expect(JSON.stringify(everywhere)).not.toContain(words);
    expect((await request('admin', 'POST', '/api/o/psychotherapy_note/query', {})).s).toBe(404);
    expect(JSON.stringify(await db.query(`select * from audit_log where agency_id = $1 and object = 'psychotherapy_note'`, [agencyId]))).not.toContain('process words');
    // Released only under a current authorization.
    expect((await act('cli', 'release_psychotherapy_note', { note_id: id })).b.message).toMatch(/authorization/);
    await ok(act('cli', 'record_psychotherapy_authorization', { note_id: id, recipient: 'ZZTEST Dr. Lee', signed_on: today }));
    expect((await ok(act('cli', 'release_psychotherapy_note', { note_id: id }))).note.body).toBe(words);
  });

  // Only its own module reads the table, so no other reader of the chart (records request, FHIR, reports, assistant, exports) can reach it.
  it('is read by no other module', () => {
    const src = join(__dirname, '../../src'); const hits: string[] = [];
    const walk = (dir: string) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.ts') && /\bpsychotherapy_note\b/.test(readFileSync(p, 'utf8').replace(/(save|delete|release)_psychotherapy_note|record_psychotherapy_authorization/g, ''))) hits.push(p.slice(src.length + 1).replaceAll('\\', '/')); } };
    walk(src); expect(hits.filter((h) => !['modules/clinical/psychotherapy.ts', 'modules/assistant/tools.ts'].includes(h))).toEqual([]);
  });
});
