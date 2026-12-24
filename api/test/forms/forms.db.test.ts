// Forms through the real server: publishing rules, limits, files and links, signatures, packets, reminders, time points, responses and PDFs.
// Every person is made up.
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import type { FormDefinition, FormField } from '../../src/modules/clinical/forms-eval.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('forms', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let member: any; let episode: any; let program: any;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload && String(r.headers['content-type']).includes('json') ? JSON.parse(r.payload) : r.payload, raw: r }; };
  const open = async (method: string, path: string, payload?: unknown, proof?: string) => { const r = await app.inject({ method: method as 'GET', url: `/api/public/forms/${path}`, headers: { 'x-forwarded-for': `10.9.0.${++n % 250}`, ...(proof ? { 'x-form-proof': proof } : {}) }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: JSON.parse(r.payload) }; };
  const act = (who: string, name: string, input: unknown) => request(who, 'POST', `/api/actions/${name}`, input);
  const make = (object: string, v: Record<string, unknown>): Promise<any> => engine.createRecord(sys, object, v, { system: true }); const read = (object: string, id: string): Promise<any> => engine.getRecord(sys, object, id, { system: true });
  const definition = (fields: FormField[], more: Partial<FormDefinition> = {}): FormDefinition => ({ schema: 1, key: 'x', title: 'ZZTEST form', languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields }] }], settings: { whoMayFill: ['staff', 'member'] }, ...more });
  let k = 0;
  const newForm = async (fields: FormField[], more: Partial<FormDefinition> = {}, who = 'admin') => {
    const made = await request(who, 'POST', '/api/clinical/forms', { key: `zz_${++k}`, name: `ZZTEST form ${k}`, category: 'intake', definition: definition(fields, { title: `ZZTEST form ${k}`, ...more }) });
    expect(made.s, JSON.stringify(made.b)).toBe(201); return made.b.form.id as string;
  };
  const publish = (id: string, who = 'admin') => request(who, 'POST', `/api/clinical/forms/${id}/publish`, {});
  const published = async (fields: FormField[], more: Partial<FormDefinition> = {}) => { const id = await newForm(fields, more); const r = await publish(id); expect(r.s, JSON.stringify(r.b)).toBe(200); return id; };
  const name: FormField[] = [{ key: 'story', type: 'short_text', label: 'Story', required: true }];
  const start = (formId: string, who = 'ana', more: Record<string, unknown> = {}) => request(who, 'POST', '/api/clinical/responses', { formId, memberId: member.id, episodeId: episode.id, ...more });
  const complete = (id: string, answers: Record<string, unknown>, who = 'ana') => request(who, 'POST', `/api/clinical/responses/${id}/complete`, { answers });
  const link = async (id: string) => { const r = await request('ana', 'POST', `/api/clinical/responses/${id}/member-link`, {}); expect(r.s, JSON.stringify(r.b)).toBe(200); return { token: r.b.path.split('/').at(-1) as string, code: r.b.code as string | null }; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-forms-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Forms Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, person, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sol', 'Sol Reyes', 'supervisor']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: person, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.1.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); member = await make('member', { first_name: 'ZZTEST', last_name: 'Formperson', date_of_birth: '1980-01-31', phone: '805-555-0101', email: 'zz@example.test', care_manager_id: people.ana!.id, status: 'active' }); episode = await make('episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('publishes only what is licensed, reviewed and, where asked, approved by a second person', async () => {
    expect((await request('ana', 'POST', '/api/clinical/forms', { key: 'zz_no', name: 'ZZTEST no' })).s).toBe(403);
    const es = await newForm([{ key: 'q', type: 'short_text', label: { en: 'Name', es: 'Nombre' } }], { languages: ['en', 'es'], title: { en: 'T', es: 'T' } });
    expect((await publish(es)).b.message).toMatch(/who reviewed the Spanish/);
    const made = await request('admin', 'GET', `/api/clinical/forms/${es}`); const def = made.b.form.draft as FormDefinition;
    def.pages[0]!.title = { en: 'P', es: 'P' }; def.pages[0]!.sections[0]!.title = { en: 'S', es: 'S' };
    await request('admin', 'PUT', `/api/clinical/forms/${es}/draft`, { definition: def });
    expect((await act('admin', 'record_translator_review', { form_id: es, reviewer: 'ZZTEST Translator' })).s).toBe(200);
    expect((await publish(es)).b.form.status).toBe('published');
    expect((await act('admin', 'save_form_settings', { requireApproval: true })).s).toBe(200);
    const two = await newForm(name);
    expect((await publish(two)).b.form).toMatchObject({ status: 'draft', publish_request: { by: people.admin!.id } });
    expect((await publish(two)).b.message).toMatch(/Another person must approve/);
    expect((await publish(two, 'sol')).b.form.status).toBe('published');
    await act('admin', 'save_form_settings', { requireApproval: false });
  });

  it('keeps the form’s limits, carries the last answers over, and refuses a repeated unique answer', async () => {
    const id = await published([{ key: 'code', type: 'short_text', label: 'Code', validation: { unique: true } }, { key: 'uid', type: 'unique_id', label: 'ID' }, { key: 'seq', type: 'sequence', label: 'No.' }, { key: 'at', type: 'timestamp', label: 'At' }, { key: 'h', type: 'hidden', label: 'H', default: 'z' }]);
    expect((await act('admin', 'save_form_rules', { form_id: id, rules: { carryForward: true, editAfterSubmit: true } })).s).toBe(200);
    const one = (await start(id)).b.response; expect(one.answers).toMatchObject({ seq: 1, h: 'z' }); expect(one.answers.uid).toHaveLength(10);
    const done = await complete(one.id, { code: 'A-1', uid: 'typed', seq: 99 }); expect(done.s, JSON.stringify(done.b)).toBe(200); expect(done.b.response.answers).toMatchObject({ code: 'A-1', seq: 1, h: 'z' }); expect(done.b.response.answers.uid).not.toBe('typed'); expect(done.b.response.answers.at).toBeTruthy();
    const two = (await start(id)).b.response; expect(two.answers.code).toBe('A-1'); expect(two.carried.values.code).toBe('A-1');
    const kept = await request('ana', 'PATCH', `/api/clinical/responses/${two.id}`, { answers: two.answers }); expect(kept.b.response.carried.values.code).toBe('A-1');
    const sure = await request('ana', 'PATCH', `/api/clinical/responses/${two.id}`, { answers: two.answers, confirmed: ['code'] }); expect(sure.b.response.carried?.values?.code).toBeUndefined();
    expect((await complete(two.id, { code: 'a-1' })).b.message).toMatch(/already used/);
    expect((await act('ana', 'correct_form_response', { response_id: one.id, answers: { code: 'A-2' }, reason: 'Wrong code' })).s).toBe(200);
    expect((await read('form_response', one.id)).history.at(-1)).toMatchObject({ reason: 'Wrong code', answers: { code: 'A-1' } });
    expect((await db.query<{ changes: unknown }>(`select changes from audit_log where record_id = $1 and summary like 'Corrected an answer%'`, [one.id]))[0]?.changes).toEqual({ Code: { from: 'A-1', to: 'A-2' } });
    await act('admin', 'save_form_rules', { form_id: id, rules: { onePerMember: true } });
    expect((await start(id)).b.message).toMatch(/can have it only once/);
    await act('admin', 'save_form_rules', { form_id: id, rules: { onePerMember: false, closesOn: '2020-01-01' } });
    expect((await start(id)).b.message).toMatch(/closed on/);
  });

  it('shows answers carried from last time only to a member who has shown who they are, and sends nothing they were not shown', async () => {
    const id = await published([{ key: 'town', type: 'short_text', label: 'Town' }, { key: 'pet', type: 'short_text', label: 'Pet' }, { key: 'more', type: 'short_text', label: 'More' }]);
    expect((await act('admin', 'save_form_rules', { form_id: id, rules: { carryForward: true } })).s).toBe(200);
    const one = (await start(id)).b.response; expect((await complete(one.id, { town: 'Lompoc', pet: 'Cat' })).s).toBe(200);
    // No check on the link: whoever holds it sees nothing from last time, and none of it is sent for them.
    const two = (await start(id)).b.response; expect(two.answers.town).toBe('Lompoc');
    const bare = await link(two.id);
    const unseen = await open('GET', bare.token); expect(unseen.b.answers).toEqual({}); expect(unseen.b.carried).toEqual({});
    expect((await open('POST', bare.token, { answers: { more: 'x' }, submit: true })).s).toBe(200);
    expect((await read('form_response', two.id)).answers).toEqual({ more: 'x' });
    expect((await act('admin', 'save_form_rules', { form_id: id, rules: { carryForward: true, linkCheck: 'dob' } })).s).toBe(200);
    expect((await complete((await start(id)).b.response.id, { town: 'Lompoc', pet: 'Cat' })).s).toBe(200);
    const three = (await start(id)).b.response; const sure = await link(three.id);
    const proof = (await open('POST', `${sure.token}/identity`, { date_of_birth: '1980-01-31' })).b.proof;
    const seen = await open('GET', sure.token, undefined, proof); expect(seen.b.carried).toEqual({ town: 'Lompoc', pet: 'Cat' });
    expect((await open('POST', sure.token, { answers: seen.b.answers, confirmed: ['town'] }, proof)).s).toBe(200);
    expect((await open('GET', sure.token, undefined, proof)).b.carried).toEqual({ pet: 'Cat' });
    // Cleared by the member stays cleared.
    expect((await open('POST', sure.token, { answers: { town: 'Lompoc' }, submit: true }, proof)).s).toBe(200);
    expect((await read('form_response', three.id)).answers).toEqual({ town: 'Lompoc' });
  });

  it('creates an alert’s follow-up task when the member sends the form, and no second one when staff check it', async () => {
    const id = await published([{ key: 'mood', type: 'single_choice', label: 'Mood', options: [{ value: 'good', label: 'Good' }, { value: 'bad', label: 'Bad' }] }],
      { alerts: [{ key: 'low', when: { field: 'mood', op: 'eq', value: 'bad' }, severity: 'high', message: 'Today is bad.', task: { subject: 'ZZTEST call them', assignTo: 'author' } }] });
    const one = (await start(id)).b.response; const { token } = await link(one.id);
    const tasks = async () => db.query<{ assignee_id: string; status: string }>(`select assignee_id, status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `form_response:${one.id}:low`]);
    expect((await open('POST', token, { answers: { mood: 'bad' }, submit: true })).s).toBe(200);
    expect(await tasks()).toEqual([{ assignee_id: people.ana!.id, status: 'open' }]);
    const checked = await request('ana', 'POST', `/api/clinical/responses/${one.id}/verify`, { acceptFields: [] }); expect(checked.s, JSON.stringify(checked.b)).toBe(200);
    expect(await tasks()).toHaveLength(1);
  });

  it('restricts the file to be signed when an answer in it is restricted', async () => {
    const id = await published([{ key: 'worry', type: 'short_text', label: 'Worry', sensitive: true }, { key: 'sig', type: 'signature', label: 'Sign', signer: 'member' }]);
    const one = (await start(id)).b.response; const done = await complete(one.id, { worry: 'money' }); expect(done.s, JSON.stringify(done.b)).toBe(200);
    const [file] = await db.query<{ sensitive: boolean }>(`select d.sensitive from o_signature_request r join o_document d on d.id = r.document_id where r.id = $1`, [done.b.response.signature_request_id]);
    expect(file?.sensitive).toBe(true);
  });

  it('shows nobody a record through a lookup question that their role does not let them see, and a member none at all', async () => {
    const hidden = await make('member', { first_name: 'ZZTEST', last_name: 'Elsewhere', date_of_birth: '1970-02-02' });
    const trainee = (await (await import('../../src/lib/agencies.js')).addUserToAgency({ agencyId, roleId: (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'trainee'`, [agencyId]))[0]!.id, name: 'ZZTEST Toni', email: `toni-${Date.now()}@example.test`, password: PASS }));
    const [who] = await db.query<{ email: string }>(`select email from "user" where id = $1`, [trainee]);
    const signed = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: process.env.BETTER_AUTH_URL! }, payload: { email: who!.email, password: PASS } });
    people.toni = { id: trainee, cookie: String([signed.headers['set-cookie']].flat()[0]).split(';')[0]! };
    // On this case, because a case with its own care manager is not open to the member's other care managers.
    await db.query(`update o_member set care_manager_id = $2 where id = $1`, [member.id, trainee]);
    await db.query(`update o_episode set backup_care_manager_id = $2 where id = $1`, [episode.id, trainee]);
    const found = async (who: string) => (await request(who, 'GET', '/api/forms/lookup/member?q=ZZTEST')).b.options.map((o: { id: string }) => o.id);
    expect(await found('admin')).toContain(hidden.id);
    expect(await found('toni')).not.toContain(hidden.id);
    expect((await request('toni', 'GET', '/api/forms/lookup/payer_claim')).s).toBe(404);

    const id = await published([{ key: 'rel', type: 'lookup', label: 'Relative', lookup: { object: 'member' } }]);
    const one = (await start(id)).b.response;
    const refused = await request('toni', 'PATCH', `/api/clinical/responses/${one.id}`, { answers: { rel: { id: hidden.id, name: 'x' } } }); expect(refused.s, JSON.stringify(refused.b)).toBe(400);
    // The name comes from the record, never from what was sent.
    const chosen = await request('ana', 'PATCH', `/api/clinical/responses/${one.id}`, { answers: { rel: { id: member.id, name: 'made up' } } });
    expect(chosen.b.response.answers.rel.name).toContain('Formperson');
    expect((await request('admin', 'PATCH', `/api/clinical/responses/${one.id}`, { answers: { rel: { id: hidden.id, name: '' } } })).s).toBe(200);
    const seenBy = async (who: string) => (await request(who, 'GET', `/api/clinical/responses/${one.id}`)).b.response.answers.rel.name;
    expect(await seenBy('toni')).toBe('Restricted');
    expect(await seenBy('admin')).toContain('Elsewhere');
    // Saving what they were shown leaves the choice as it was.
    expect((await request('toni', 'PATCH', `/api/clinical/responses/${one.id}`, { answers: { rel: { id: '', name: 'Restricted' } } })).s).toBe(200);
    expect((await read('form_response', one.id)).answers.rel.id).toBe(hidden.id);

    // Service codes: found by code or by name, read with the name and never a price, and only by a role that may see them.
    const code = await make('service_code', { code: 'H2015', name: 'ZZTEST community support', status: 'active' });
    for (const q of ['H2015', 'community support']) {
      const found = (await request('admin', 'GET', `/api/forms/lookup/service_code?q=${encodeURIComponent(q)}`)).b.options;
      expect(found.find((o: { id: string }) => o.id === code.id)?.name).toBe('H2015 · ZZTEST community support');
      expect(JSON.stringify(found)).not.toMatch(/rate|amount|price/);
    }
    expect((await request('toni', 'GET', '/api/forms/lookup/service_code?q=H2015')).s).toBe(403);

    // Through a link: no search, no record types, and nothing sent can name a record.
    const two = (await start(id)).b.response; const { token } = await link(two.id);
    const view = await open('GET', token); expect(JSON.stringify(view.b.definition)).not.toContain('"object"');
    expect((await app.inject({ method: 'GET', url: '/api/forms/lookup/member?q=ZZ' })).statusCode).toBe(401);
    expect((await open('POST', token, { answers: { rel: { id: hidden.id, name: 'x' } }, submit: true })).s).toBe(200);
    expect((await read('form_response', two.id)).answers.rel).toBeUndefined();
  });

  it('holds a form that needs a license until someone records it, whether it came so or was set so in the builder', async () => {
    const made = await newForm(name, { license: { status: 'permission_needed', holder: 'ZZTEST owner' } });
    expect((await read('form_definition', made)).license_confirm_needed).toBe(true);
    const later = await newForm(name);
    const def = (await request('admin', 'GET', `/api/clinical/forms/${later}`)).b.form.draft as FormDefinition;
    expect((await request('admin', 'PUT', `/api/clinical/forms/${later}/draft`, { definition: { ...def, license: { status: 'agency_owned', confirmBeforeUse: true } } })).s).toBe(200);
    expect((await publish(later)).b.message).toMatch(/Confirm the license/);
    expect((await request('admin', 'POST', `/api/clinical/forms/${later}/confirm-license`, { reference: 'ZZTEST letter 1' })).s).toBe(200);
    expect((await publish(later)).b.form.status).toBe('published');
  });

  it('asks an initials question as initials: a box of that kind beside its words on the page to be signed', async () => {
    const id = await published([{ key: 'rights', type: 'initials', label: 'I was told my rights', signer: 'member' }, { key: 'privacy', type: 'initials', label: 'I got the privacy notice', signer: 'member' }]);
    const r = (await start(id)).b.response; const done = await complete(r.id, {}); const request_id = done.b.response.signature_request_id;
    expect(request_id, JSON.stringify(done.b)).toBeTruthy();
    const fields = await db.query<{ type: string; page: number; x: number; y: number }>(`select type, page, x, y from sig_field where request_id = $1 order by y`, [request_id]);
    const initials = fields.filter((f) => f.type === 'initials');
    expect(initials).toHaveLength(2);
    expect(Number(initials[0]!.y)).toBeLessThan(Number(initials[1]!.y));
    expect(fields.filter((f) => f.type === 'signature')).toHaveLength(1);
  });

  it('hands the device to the second signer after the first has signed', async () => {
    await db.query(`insert into o_member_contact (agency_id, owner_id, created_at, updated_at, member_id, first_name, last_name, may_sign, authority_basis, authority_verified_on, valid_from, email) values ($1,$2,now(),now(),$3,'ZZTEST','Conservator',true,'Conservator, court order',current_date - 10,current_date - 30,'zz-cons@example.test')`, [agencyId, people.ana!.id, member.id]);
    const id = await published([{ key: 'note', type: 'short_text', label: 'Note' }, { key: 'one', type: 'signature', label: 'Member', signer: 'member' }, { key: 'two', type: 'signature', label: 'Conservator', signer: 'helper' }]);
    const r = (await start(id)).b.response; const done = await complete(r.id, { note: 'x' }); expect(done.b.response.signature_request_id, JSON.stringify(done.b)).toBeTruthy();
    const request_id = done.b.response.signature_request_id;
    expect((await act('ana', 'sign_form_in_person', { response_id: r.id })).s).toBe(200);
    await db.query(`update sig_signer set status = 'signed' where request_id = $1 and kind = 'member'`, [request_id]);
    const second = await act('ana', 'sign_form_in_person', { response_id: r.id }); expect(second.s, JSON.stringify(second.b)).toBe(200);
    await db.query(`update sig_signer set status = 'signed' where request_id = $1`, [request_id]);
    expect((await act('ana', 'sign_form_in_person', { response_id: r.id })).b.message).toMatch(/Everyone has signed/);
    await db.query(`delete from o_member_contact where agency_id = $1 and first_name = 'ZZTEST' and last_name = 'Conservator'`, [agencyId]);
  });

  it('asks for the date of birth, locks after five tries, takes a file and never a drawn signature', async () => {
    const id = await published([{ key: 'story', type: 'short_text', label: 'Story', required: true }, { key: 'pic', type: 'file', label: 'Photo', validation: { fileTypes: ['.png'], maxFiles: 1 } }, { key: 'sig', type: 'signature', label: 'Signature', required: true }]);
    await act('admin', 'save_form_rules', { form_id: id, rules: { linkCheck: 'dob', notify: [{ user_id: people.sol!.id }], approver: { user_id: people.sol!.id } } });
    const r = (await start(id)).b.response; const { token } = await link(r.id);
    expect((await open('GET', token)).b.code).toBe('needs_birth_date');
    expect((await open('POST', `${token}/identity`, { date_of_birth: '1999-01-01' })).b.message).toMatch(/4 tries left/);
    const proof = (await open('POST', `${token}/identity`, { date_of_birth: '1980-01-31' })).b.proof;
    expect((await open('GET', token, undefined, proof)).b.title).toContain('ZZTEST');
    const boundary = 'zz'; const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`), png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const up = await app.inject({ method: 'POST', url: `/api/public/forms/${token}/files/pic`, headers: { 'content-type': `multipart/form-data; boundary=${boundary}`, 'x-form-proof': proof }, payload: body });
    expect(up.statusCode, up.payload).toBe(200); const file = JSON.parse(up.payload);
    const sent = await open('POST', token, { submit: true, answers: { story: 'hello', pic: [file, { id: '00000000-0000-4000-8000-000000000000', name: 'other' }], sig: { name: 'Forged', image: 'data:x' } } }, proof);
    expect(sent.s, JSON.stringify(sent.b)).toBe(200);
    const saved = await read('form_response', r.id);
    expect(saved.answers.pic).toHaveLength(1); expect(saved.answers.sig).toBeUndefined();
    expect(saved).toMatchObject({ status: 'completed', verified: false, signature_status: 'waiting', review_status: 'pending' });
    expect(saved.signature_request_id).toBeTruthy(); expect(sent.b.sign).toMatch(/^\/sign\//);
    const note = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 and title = 'Form submitted'`, [agencyId, people.sol!.id]);
    expect(note.length).toBe(1);
    expect((await open('POST', token, { submit: true, answers: {} }, proof)).s).toBe(410);
    const other = (await start(id)).b.response; const second = await link(other.id);
    for (let i = 0; i < 5; i += 1) await open('POST', `${second.token}/identity`, { date_of_birth: '1900-01-01' });
    expect((await open('POST', `${second.token}/identity`, { date_of_birth: '1980-01-31' })).b.code).toBe('link_locked');
  });

  it('assigns a packet, sends only what may be sent, and ends it with the case', async () => {
    const a = await published(name); const b = await published(name);
    const packet = await act('admin', 'save_form_packet', { name: 'ZZTEST Intake', items: [{ kind: 'form', form_id: a }, { kind: 'form', form_id: b, required: false }], due_days: 3, reminder_days: 2 });
    expect(packet.s, JSON.stringify(packet.b)).toBe(200);
    // No recorded agreement to email, and then a safety hold: nothing leaves, and the person is told why.
    const queued = async () => (await db.query(`select 1 from outbox_message where agency_id = $1 and member_id = $2`, [agencyId, member.id])).length;
    const unagreed = await act('ana', 'assign_forms', { member_id: member.id, packet_id: packet.b.id, send: 'email' });
    expect(unagreed.s, JSON.stringify(unagreed.b)).toBe(200); expect(unagreed.b.problems[0]).toMatch(/^Not sent/); expect(await queued()).toBe(0);
    await db.query(`update o_member set ok_email = true, ok_text = true, safety_hold = true where id = $1`, [member.id]);
    expect((await act('ana', 'assign_forms', { member_id: member.id, packet_id: packet.b.id, send: 'text' })).b.problems[0]).toMatch(/^Not sent/); expect(await queued()).toBe(0);
    await db.query(`update o_member set safety_hold = false where id = $1`, [member.id]);
    await db.query(`delete from o_form_assignment where agency_id = $1`, [agencyId]);
    // The one send function also wants the address confirmed as this person's; it may wait for the morning.
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, 'email', 'zz@example.test', 'member', $2, now(), now())`, [agencyId, member.id]);
    const sent = await act('ana', 'assign_forms', { member_id: member.id, packet_id: packet.b.id, send: 'email' });
    expect(sent.s, JSON.stringify(sent.b)).toBe(200); expect(sent.b.problems).toEqual([]);
    const [mail] = await db.query<{ body: string; subject: string }>(`select subject, body from outbox_message where agency_id = $1 and kind = 'form_request'`, [agencyId]);
    expect(mail!.body).toContain('/form/'); expect(`${mail!.subject} ${mail!.body}`).not.toMatch(/Formperson|Intake/);
    const handed = await act('ana', 'create_assignment_link', { assignment_id: sent.b.assignment.id });
    const token = handed.b.path.split('/').at(-1);
    expect((await open('GET', token)).b.list.items.map((i: any) => i.state)).toEqual(['open', 'open']);
    expect((await open('GET', `${token}.0`)).b.title).toContain('ZZTEST');
    expect((await open('POST', `${token}.0`, { submit: true, answers: { story: 'x' } })).s).toBe(200);
    expect((await read('form_assignment', sent.b.assignment.id)).status).toBe('done');

    const again = await act('ana', 'assign_forms', { member_id: member.id, form_id: a, send: 'portal', due_date: '2026-01-01', reminder_days: 1 });
    const { runFormJobs, cancelMemberAssignments } = await import('../../src/modules/forms/assign.js');
    await db.query(`update o_form_assignment set created_at = created_at - interval '2 days' where agency_id = $1 and status = 'open'`, [agencyId]); const round = await runFormJobs(agencyId);
    expect(round).toMatchObject({ reminded: 1, overdue: 1 });
    expect(await cancelMemberAssignments(sys, member.id, 'The member died')).toBe(1);
    const gone = await read('form_assignment', again.b.assignment.id); expect(gone.status).toBe('cancelled');
    expect((await db.query(`select 1 from o_form_response where id = $1 and deleted_at is null`, [gone.items[0].response_id])).length).toBe(0);
    expect((await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [agencyId, `form_assignment:${gone.id}:overdue`])).length).toBe(0);
  });

  it('ends what was asked of a member who died', async () => {
    const who = await make('member', { first_name: 'ZZTEST', last_name: 'Gone', date_of_birth: '1950-05-05', care_manager_id: people.ana!.id, status: 'active' });
    await make('episode', { member_id: who.id, program_id: program.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id });
    const asked = await act('ana', 'assign_forms', { member_id: who.id, form_id: await published(name), send: 'portal' }); expect(asked.s, JSON.stringify(asked.b)).toBe(200);
    const { closeAfterDeath } = await import('../../src/modules/casework/care-rules.js');
    expect(await closeAfterDeath(sys, who.id)).toBe(1);
    expect((await read('form_assignment', asked.b.assignment.id)).status).toBe('cancelled');
  });

  it('asks what a booked visit still needs, from the appointment type’s own list', async () => {
    const id = await published(name);
    await act('admin', 'save_form_settings', { sendOnBooking: true });
    const type = await make('appointment_type', { name: 'ZZTEST Visit', default_duration: 30, required_forms: [id], required_consents: [] });
    const calendar = await make('calendar', { name: 'ZZTEST Cal', type: 'personal', staff_id: people.ana!.id });
    const event = await make('calendar_event', { title: 'ZZTEST visit', kind: 'appointment', member_id: member.id, appointment_type_id: type.id, calendar_id: calendar.id, start_at: '2027-01-15T18:00:00Z', end_at: '2027-01-15T18:30:00Z', status: 'scheduled' });
    await expect.poll(async () => (await db.query(`select 1 from o_form_assignment where agency_id = $1 and source_key = $2`, [agencyId, `visit:${event.id}`])).length, { timeout: 5000 }).toBe(1);
    await act('admin', 'save_form_settings', { sendOnBooking: false });
  });

  it('shows time points, puts them and reassessments on the one due list', async () => {
    const id = await published(name);
    await act('admin', 'save_form_rules', { form_id: id, rules: { schedule: { points: [{ label: 'Start', months: 0 }, { label: '3 months', months: 3 }] } } });
    await db.query(`update o_form_definition set category = 'assessment' where id = $1`, [id]);
    const grid = await request('ana', 'GET', `/api/forms/${id}/grid?memberId=${member.id}`);
    expect(grid.s, JSON.stringify(grid.b)).toBe(200); expect(grid.b.rows[0].points.map((p: any) => [p.due, p.state])).toEqual([['2026-10-01', 'missed'], ['2027-01-01', 'due']].map(([d, s]) => [d, d! < '2026-12-20' ? 'missed' : s]));
    const r = (await start(id)).b.response; await complete(r.id, { story: 'x' }, 'ana');
    const due = await request('ana', 'GET', '/api/clinical/assessments/due?withinDays=400');
    expect(due.s, JSON.stringify(due.b)).toBe(200);
    expect(due.b.items.some((i: any) => i.kind === 'time_point')).toBe(true);
    expect(due.b.items.some((i: any) => i.kind === 'reassessment' && i.response_id === r.id)).toBe(Boolean((await read('form_response', r.id)).next_due));
  });

  it('lists, sums, exports, comments on and deletes responses, and hides restricted answers', async () => {
    const id = await published([{ key: 'mood', type: 'single_choice', label: 'Mood', options: [{ value: 'g', label: 'Good' }, { value: 'b', label: 'Bad' }] }, { key: 'age', type: 'number', label: 'Age' }, { key: 'secret', type: 'short_text', label: 'Secret', sensitive: true }]);
    const one = (await start(id, 'admin')).b.response; await complete(one.id, { mood: 'g', age: 40, secret: 'hidden-words' }, 'admin');
    const two = (await start(id, 'admin')).b.response; await complete(two.id, { mood: 'b', age: 20 }, 'admin');
    const table = await request('ana', 'GET', `/api/forms/${id}/responses`);
    expect(table.b.total).toBe(2); expect(table.b.rows.find((r: any) => r.id === one.id).values).toMatchObject({ mood: 'Good', secret: 'Restricted' });
    const summary = await request('ana', 'GET', `/api/forms/${id}/summary`);
    expect(summary.b.questions.find((q: any) => q.key === 'age')).toMatchObject({ average: 30, min: 20, max: 40 });
    expect((await request('ana', 'GET', `/api/forms/${id}/export?format=csv`)).s).toBe(403);
    const csv = await request('sol', 'GET', `/api/forms/${id}/export?format=csv&values=codes`);
    expect(csv.s).toBe(200); expect(csv.b).toContain('mood'); expect(csv.b).toMatch(/,g,/);
    expect((await db.query(`select 1 from audit_log where agency_id = $1 and action = 'export' and record_id = $2`, [agencyId, id])).length).toBe(1);
    expect((await act('ana', 'add_form_comment', { response_id: one.id, body: 'Call back' })).b.comments).toHaveLength(1);
    expect((await act('ana', 'delete_form_response', { response_id: two.id, reason: 'Entered twice' })).s).toBe(403);
    expect((await act('admin', 'delete_form_response', { response_id: two.id, reason: 'Entered twice' })).s).toBe(200);
    const pdf = await request('admin', 'GET', `/api/forms/responses/${one.id}/pdf`); expect(pdf.s).toBe(200); expect(pdf.raw.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
    const blank = await request('admin', 'GET', `/api/forms/${id}/blank-pdf`); expect(blank.s, String(blank.b).slice(0, 300)).toBe(200);
    const { PDFDocument } = await import('@cantoo/pdf-lib'); expect((await PDFDocument.load(blank.raw.rawPayload)).getForm().getFields().length).toBeGreaterThan(2);
    const file = await request('admin', 'GET', `/api/forms/${id}/questions-file?format=csv`);
    const { pagesFromDictionary } = await import('../../src/modules/forms/library.js'); const { parseCsv } = await import('../../src/modules/exchange/table.js');
    expect(pagesFromDictionary(parseCsv(String(file.b).replace(/^\uFEFF/, '')))[0]!.sections[0]!.fields.map((f) => f.key)).toEqual(['mood', 'age', 'secret']);
  });

  it('shows a file of the agency’s own, tells them it arrived without any answer, and prints the table', async () => {
    clock.setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now()); onTestFinished(() => clock.setClockOffset(0)); // noon in California: a run at night would find quiet hours
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js');
    const { PDFDocument } = await import('@cantoo/pdf-lib'); const blank = await PDFDocument.create(); blank.addPage();
    const bytes = Buffer.from(await blank.save());
    const own = await createDocumentFromBuffer(sys, bytes, { name: 'ZZTEST rights.pdf', mime: 'application/pdf' });
    const theirs = await createDocumentFromBuffer(sys, bytes, { name: 'ZZTEST theirs.pdf', mime: 'application/pdf', memberId: member.id });
    const fields = (doc: string): FormField[] => [{ key: 'born', type: 'date', label: 'Date of birth', showAge: true }, { key: 'read', type: 'pdf', label: 'Your rights', document: { id: doc, name: 'ZZTEST' } }, { key: 'worry', type: 'short_text', label: 'ZZTEST private worry' }];
    const refused = await newForm(fields(theirs.id)); expect((await publish(refused)).b.message).toMatch(/belongs to no record/);
    const id = await published(fields(own.id));
    expect((await act('admin', 'save_form_rules', { form_id: id, rules: { receipt: true } })).s).toBe(200);
    // A member who agreed to email, so that the receipt may leave.
    const who = await make('member', { first_name: 'ZZTEST', last_name: 'Receipt', date_of_birth: '1981-04-04', email: `zz-receipt-${Date.now()}@example.test`, ok_email: true, care_manager_id: people.ana!.id });
    const episodeOf = await make('episode', { member_id: who.id, program_id: program.id, care_manager_id: people.ana!.id });
    const [at] = await db.query<{ email: string }>(`select email from o_member where id = $1`, [who.id]);
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, at!.email.toLowerCase(), who.id]);
    const forThem = () => request('ana', 'POST', '/api/clinical/responses', { formId: id, memberId: who.id, episodeId: episodeOf.id });
    const one = (await forThem()).b.response; const { token } = await link(one.id);
    const shown = await app.inject({ method: 'GET', url: `/api/public/forms/${token}/pdf/read` }); expect(shown.statusCode).toBe(200); expect(shown.headers['content-type']).toBe('application/pdf');
    expect((await app.inject({ method: 'GET', url: `/api/public/forms/${token}/pdf/born` })).statusCode).toBe(404);
    expect((await open('POST', token, { answers: { worry: 'ZZTEST rent' }, submit: true })).s).toBe(200);
    const [sent] = await db.query<{ body: string; subject: string | null }>(`select body, subject from outbox_message where agency_id = $1 and kind = 'form_received' and related_id = $2`, [agencyId, one.id]);
    const [blocked] = sent ? [] : [await (await import('../../src/modules/messaging/send.js')).sendToPerson({ agencyId, userId: people.ana!.id, to: { memberId: who.id }, channel: 'either', use: 'form_received', words: { en: 'x' }, subject: { en: 'x' }, ask: true })];
    expect(sent, JSON.stringify(blocked ?? 'no receipt queued')).toBeTruthy();
    expect(`${sent!.subject ?? ''} ${sent!.body}`).not.toMatch(/rent|worry|ZZTEST form/);
    const pdf = await app.inject({ method: 'GET', url: `/api/forms/${id}/export?format=pdf`, headers: { cookie: people.admin!.cookie, 'x-agency-id': agencyId } });
    expect(pdf.statusCode, pdf.body.slice(0, 200)).toBe(200); expect(pdf.rawPayload.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('keeps one agency’s forms from another', async () => {
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-other-${Date.now()}`; const other = await createAgency({ name: 'ZZTEST Other Agency', slug, timezone: 'America/Los_Angeles' });
    const email = `o@${slug}.test`; await addUserToAgency({ agencyId: other.id, roleId: other.roles.agency_admin!, name: 'Oli Other', email, password: PASS });
    const sign = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': '10.8.2.9' }, payload: { email, password: PASS } });
    const id = await published(name);
    const r = await app.inject({ method: 'GET', url: `/api/forms/${id}/responses`, headers: { cookie: [sign.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': other.id } });
    expect(r.statusCode).toBe(404);
  });
});
