// Forms that anybody may fill in: who may open one, what a visitor learns, automated entries, matching to a member, and what an app may read. Lead forms use the same check.
// Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { work } from '../challenge.js';
import type { FormDefinition, FormField } from '../../src/modules/clinical/forms-eval.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('public forms', () => {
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
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-public-forms-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Forms Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, person, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sol', 'Sol Reyes', 'intake_coordinator']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: person, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.1.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); member = await make('member', { first_name: 'ZZTEST', last_name: 'Formperson', date_of_birth: '1980-01-31', phone: '805-555-0101', email: 'zz@example.test', care_manager_id: people.ana!.id, status: 'active' }); episode = await make('episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const visit = async (method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: `/api/public/open-forms/${path}`, headers: { 'x-forwarded-for': `10.8.0.${++n % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.json() as any }; };
  const who = (more: Record<string, unknown> = {}) => ({ first_name: 'ZZTEST', last_name: 'Formperson', date_of_birth: '1980-01-31', phone: '(805) 555-0101', ...more });
  const opened = async (fields: FormField[], more: Partial<FormDefinition> = {}) => { const id = await published(fields, more); const r = await act('admin', 'open_form_to_public', { form_id: id, on: true, owner_id: people.sol!.id }); expect(r.s, JSON.stringify(r.b)).toBe(200); return { id, token: r.b.token as string }; };
  const send = async (token: string, answers: Record<string, unknown>, more: Record<string, unknown> = {}) => { const page = await visit('GET', token); expect(page.s, JSON.stringify(page.b)).toBe(200); return visit('POST', token, { who: who(), answers, challenge: work(page.b.challenge), ...more }); };
  const waiting = async () => (await request('sol', 'GET', '/api/forms/received')).b.entries as any[];

  it('opens only a published form without files, by who may publish, to someone who may read what comes in', async () => {
    const draft = await newForm(name); expect((await act('admin', 'open_form_to_public', { form_id: draft, on: true, owner_id: people.sol!.id })).b.message).toMatch(/not published/);
    const id = await published(name); expect((await act('ana', 'open_form_to_public', { form_id: id, on: true, owner_id: people.sol!.id })).s).toBe(403);
    expect((await act('admin', 'open_form_to_public', { form_id: id, on: true, owner_id: people.ana!.id })).b.message).toMatch(/intake mailbox/);
    const file = await published([...name, { key: 'card', type: 'file', label: 'Card' }]); expect((await act('admin', 'open_form_to_public', { form_id: file, on: true, owner_id: people.sol!.id })).b.message).toMatch(/asks for a file/);
    const on = await act('admin', 'open_form_to_public', { form_id: id, on: true, owner_id: people.sol!.id }); expect((await visit('GET', on.b.token)).s).toBe(200);
    const off = await act('admin', 'open_form_to_public', { form_id: id, on: false, owner_id: people.sol!.id }); expect(off.b.token).toBe(on.b.token); expect((await visit('GET', on.b.token)).s).toBe(410);
    expect((await visit('GET', 'x'.repeat(32))).s).toBe(404);
  });

  it('gives a visitor the questions and nothing of the agency’s own workings', async () => {
    const { token } = await opened([...name, { key: 'mood', type: 'yes_no', label: 'Safe at home?' }], { alerts: [{ key: 'a', severity: 'critical', message: 'STAFF ONLY', when: { field: 'mood', op: 'eq', value: false } }] } as never);
    const page = JSON.stringify((await visit('GET', token)).b); expect(page).toContain('Safe at home?'); expect(page).not.toContain('STAFF ONLY'); expect(page).not.toContain(member.id); expect(page).not.toContain(people.sol!.id);
  });

  it('takes one sending for each sum, and none without', async () => {
    const { token } = await opened(name); const page = await visit('GET', token); const before = (await waiting()).length; const good = work(page.b.challenge);
    const post = (challenge: unknown, more = {}) => visit('POST', token, { who: who(), answers: { story: 'ZZTEST words' }, challenge, ...more });
    expect((await post(undefined)).b.code).toBe('challenge'); expect((await post({ ...good, answer: good.answer + 1 })).b.code).toBe('challenge'); expect((await post({ ...good, bits: 1 })).b.code).toBe('challenge');
    const other = await opened(name); expect((await post(work((await visit('GET', other.token)).b.challenge))).b.code).toBe('challenge');
    expect((await post(good)).s).toBe(200); expect((await post(good)).b.code).toBe('challenge');
    // A robot that fills the hidden field is told the same, and nothing is kept.
    expect((await post(undefined, { website: 'x' })).b.submitted).toBe(true); expect((await waiting()).length).toBe(before + 1);
  });

  it('asks who it is about and checks the answers', async () => {
    const { token } = await opened(name);
    expect((await send(token, { story: 'a' }, { who: who({ phone: '' }) })).b.fields[0].path).toBe('phone'); expect((await send(token, { story: 'a' }, { who: who({ date_of_birth: '2999-01-01' }) })).b.fields[0].path).toBe('date_of_birth');
    expect((await send(token, {})).b.fields[0].path).toBe('story');
    const sent = await send(token, { story: 'ZZTEST', nothing_asked: 'x' }); expect(sent.b).toMatchObject({ submitted: true }); expect(JSON.stringify(sent.b)).not.toMatch(/match|member/i);
  });

  it('waits until intake matches it, tells nobody by name, and files it on that member', async () => {
    const { token } = await opened(name); await send(token, { story: 'ZZTEST came from the website' }, { who: who({ sent_by: 'ZZTEST Helper', relation: 'Sister' }) });
    expect((await request('ana', 'GET', '/api/forms/received')).s).toBe(403);
    const entry = (await waiting())[0]!; const [task] = await db.query<any>(`select subject, assignee_id, status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `form_entry:${entry.id}`]);
    expect(task).toMatchObject({ assignee_id: people.sol!.id, status: 'open' }); expect(task.subject).not.toMatch(/Formperson/);
    const seen = (await request('sol', 'GET', `/api/forms/received/${entry.id}`)).b; expect(seen.matches.map((m: any) => m.id)).toEqual([member.id]); expect(JSON.stringify(seen.page)).toContain('ZZTEST came from the website');
    const filed = await act('sol', 'file_public_form', { entry_id: entry.id, member_id: member.id }); expect(filed.s, JSON.stringify(filed.b)).toBe(200); expect(filed.b.complete).toBe(true);
    const response = await read('form_response', filed.b.response_id); expect(response).toMatchObject({ member_id: member.id, status: 'completed', fill_source: 'member', verified: false }); expect(response.answers.story).toBe('ZZTEST came from the website');
    expect((await act('sol', 'file_public_form', { entry_id: entry.id, member_id: member.id })).s).toBe(409); expect((await db.query<any>(`select status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `form_entry:${entry.id}`]))[0].status).toBe('done');
  });

  it('puts it back when it cannot be filed, and keeps a discarded one with its reason', async () => {
    const { id, token } = await opened(name); await act('admin', 'save_form_rules', { form_id: id, rules: { onePerMember: true } }); await send(token, { story: 'one' }); await send(token, { story: 'two' });
    const mine = (await waiting()).filter((e) => e.form_id === id); expect((await act('sol', 'file_public_form', { entry_id: mine[0].id, member_id: member.id })).s).toBe(200);
    const second = await act('sol', 'file_public_form', { entry_id: mine[1].id, member_id: member.id }); expect(second.b.message).toMatch(/already has this form/); expect((await waiting()).some((e) => e.id === mine[1].id)).toBe(true);
    expect((await act('sol', 'discard_public_form', { entry_id: mine[1].id })).b.message).toMatch(/Reason/); expect((await act('sol', 'discard_public_form', { entry_id: mine[1].id, reason: 'ZZTEST twice' })).s).toBe(200);
    expect((await request('sol', 'GET', '/api/forms/received?status=discarded')).b.entries[0].reason).toBe('ZZTEST twice'); expect((await act('sol', 'discard_public_form', { entry_id: mine[1].id, bring_back: true })).s).toBe(200);
  });

  it('gives completed forms to a staff app as that person sees them, and to no other app', async () => {
    const { formsOut } = await import('../../src/modules/health-exchange/forms-out.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { search } = await import('../../src/modules/health-exchange/fhir-api.js'); const { inAgency } = await import('../../src/db/scope.js');
    const id = await published([...name, { key: 'secret', type: 'short_text', label: 'Private', sensitive: true }]); const r = await start(id); await complete(r.b.response.id, { story: 'ZZTEST', secret: 'ZZTEST hidden' });
    await inAgency(agencyId, async () => {
      const ana = (await ctxForUser(agencyId, people.ana!.id))!; const list = await formsOut(ana, 'https://x.example/fhir/a', { form: id }); expect(list).toHaveLength(1); expect(list[0]).toMatchObject({ resourceType: 'QuestionnaireResponse', status: 'completed', subject: { reference: `Patient/${member.id}` } });
      expect((list[0]!.item as any[])[0]).toEqual({ linkId: 'story', text: 'Story', answer: [{ valueString: 'ZZTEST' }] }); expect(JSON.stringify(list)).not.toContain('ZZTEST hidden');
      const caller = { agency: ana.agency, token: { scopes: 'system/QuestionnaireResponse.rs' }, app: { kind: 'system' }, ctx: ana, base: '', onlyMember: null, hideSensitive: false, forMember: false } as any;
      await expect(search(caller, 'QuestionnaireResponse', { patient: member.id })).rejects.toMatchObject({ status: 403 });
    });
  });
});
