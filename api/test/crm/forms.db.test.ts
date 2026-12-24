// Public lead forms: the form decides what is saved, a form about a person's health needs the privacy officer, and a try-out saves nothing.
import { solved } from '../challenge.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('web-to-lead forms', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let forms: typeof import('../../src/modules/crm/forms.js'); let actions: typeof import('../../src/platform/actions.js');
  let app: FastifyInstance; let admin: Ctx; let officer: Ctx; let n = 0;
  const person = async (agency: Ctx['agency'], roles: Record<string, string>, name: string, role: string): Promise<Ctx> => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const id = await addUserToAgency({ agencyId: agency.id, roleId: roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [r] = await db.query<{ record_access: Ctx['role']['record_access']; permissions: string[] }>(`select record_access, permissions from role where id = $1`, [roles[role]!]); const permissions = new Set(r!.permissions);
    return { user: { id, name, email: `${id}@x.test` }, agency, membership: { id: '', role_id: roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: roles[role]!, key: role, name: role, record_access: r!.record_access }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
  };
  // Every visitor comes from an address of its own, so the flood limit stays out of the way.
  const send = async (token: string, payload: Record<string, unknown>, ip = `10.0.${++n}.1`) => app.inject({ method: 'POST', url: `/api/public/lead-forms/${token}`, payload: { first_name: 'ZZTEST Vera', consent: true, challenge: await solved(app, `/api/public/lead-forms/${token}`), ...payload }, headers: { 'x-forwarded-for': ip } });
  const leadOf = async (email: string) => (await db.query<Record<string, unknown>>(`select * from o_lead where agency_id = $1 and email = $2`, [admin.agency.id, email]))[0];

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    forms = await import('../../src/modules/crm/forms.js'); actions = await import('../../src/platform/actions.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    const made = await createAgency({ name: 'ZZTEST Forms', slug: `zztest-forms-${Date.now()}`, timezone: 'America/Los_Angeles' });
    const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    admin = await person(agency!, made.roles, 'ZZTEST Avery', 'agency_admin'); officer = await person(agency!, made.roles, 'ZZTEST Pat', 'privacy_officer');
  });
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('saves a partner inquiry with only what the form asks', async () => {
    const f = await forms.saveForm(admin, null, { name: 'ZZTEST Partners', config: { kind: 'partner', questions: [{ key: 'company', required: true }, { key: 'job_title' }, { key: 'email', required: true }, { key: 'need', label: 'Message' }, { key: 'source_detail', hidden: true, param: 'utm_source' }] } });
    expect([f.active, f.approval]).toEqual([true, 'not_needed']);
    expect((await send(f.token, { email: 'vera@one.example' })).json().fields).toEqual([{ path: 'company', message: 'Organization is required.' }]);
    expect((await send(f.token, { email: 'vera@one.example', company: 'ZZTEST Clinic', job_title: 'Director', need: 'Let us meet', source_detail: 'newsletter', cin: '91234567A', do_not_contact: true, owner_id: officer.user.id })).statusCode).toBe(200);
    const lead = await leadOf('vera@one.example'); expect(lead).toMatchObject({ type: 'partner', job_title: 'Director', source_detail: 'newsletter', cin: null, do_not_contact: null, owner_id: admin.user.id, consent_to_contact: true, consent_method: 'electronic' });
  });

  it('keeps a form about health off until the privacy officer approves it, and again when it asks more', async () => {
    const config = { kind: 'member' as const, questions: [{ key: 'last_name' }, { key: 'phone' }, { key: 'email' }, { key: 'need' }] };
    const f = await forms.saveForm(admin, null, { name: 'ZZTEST Ask for help', config }); expect([f.active, f.approval]).toEqual([false, 'needed']);
    await expect(forms.saveForm(admin, f.id, { active: true })).rejects.toThrow('privacy notice');
    await forms.saveForm(admin, f.id, { config: { ...config, privacyNoticeUrl: 'https://agency.example/privacy' } });
    const task = async () => (await db.query<{ assignee_id: string; status: string }>(`select assignee_id, status from o_task where source_key = $1`, [`lead_form_approval:${f.id}`]))[0]; expect(await task()).toMatchObject({ assignee_id: officer.user.id, status: 'open' });
    await expect(actions.runAction(admin, 'approve_lead_form', { form_id: f.id })).rejects.toThrow(); await expect(forms.saveForm(admin, f.id, { active: true })).rejects.toThrow('privacy officer');
    expect((await app.inject({ url: `/api/public/lead-forms/${f.token}` })).statusCode).toBe(404);
    expect([(await forms.listForms(admin)).canApprove, (await forms.listForms(officer)).canApprove]).toEqual([false, true]); // the page offers the button only to who may press it
    await actions.runAction(officer, 'approve_lead_form', { form_id: f.id }); expect((await task())!.status).toBe('done');
    expect((await forms.saveForm(admin, f.id, { active: true })).active).toBe(true); expect((await app.inject({ url: `/api/public/lead-forms/${f.token}` })).json().privacyNoticeUrl).toBe('https://agency.example/privacy');
    const more = await forms.saveForm(admin, f.id, { config: { ...config, questions: [...config.questions, { key: 'date_of_birth' }], privacyNoticeUrl: 'https://agency.example/privacy' } }); expect([more.active, more.approval]).toEqual([false, 'needed']);
  });

  it('ignores an answer to a question that was not shown, and skips one answered before', async () => {
    const f = await forms.saveForm(admin, null, { name: 'ZZTEST Depends', config: { kind: 'member', questions: [{ key: 'email', required: true }, { key: 'preferred_contact' }, { key: 'best_time', required: true, showIf: { key: 'preferred_contact', value: 'phone_call' } }, { key: 'zip', required: true, once: true }] } });
    expect((await send(f.token, { email: 'dan@one.example', preferred_contact: 'phone_call', zip: '93401' })).json().fields[0].path).toBe('best_time');
    expect((await send(f.token, { email: 'dan@one.example', preferred_contact: 'email', best_time: 'never', zip: '93401' })).statusCode).toBe(200); expect((await leadOf('dan@one.example'))!.best_time).toBeNull();
    expect((await send(f.token, { email: 'dan@one.example' })).statusCode).toBe(400); expect((await send(f.token, { email: 'dan@one.example', answered: ['zip'] })).statusCode).toBe(200);
    await expect(forms.saveForm(admin, f.id, { config: { kind: 'member', questions: [{ key: 'best_time', showIf: { key: 'email', value: 'x' } }, { key: 'email' }] } })).rejects.toThrow('must come before');
  });

  it('puts leads of a form in its queue and tells its people, and shows a try-out without saving it', async () => {
    const q = await engine.createRecord(admin, 'task_queue', { name: 'ZZTEST Intake', active: true, member_ids: [officer.user.id] }, { system: true });
    const config = { kind: 'member' as const, queueId: q.id, questions: [{ key: 'last_name' }, { key: 'email' }] }; const f = await forms.saveForm(admin, null, { name: 'ZZTEST Queue', config });
    const before = (await db.query(`select 1 from o_lead where agency_id = $1`, [admin.agency.id])).length;
    expect((await forms.tryForm(admin, config, { first_name: 'ZZTEST Try', last_name: 'Out', email: 'try@one.example' })).writes.map((w) => [w.field, w.value])).toEqual([['First name', 'ZZTEST Try'], ['Last name', 'Out'], ['Email', 'try@one.example']]);
    expect((await db.query(`select 1 from o_lead where agency_id = $1`, [admin.agency.id])).length).toBe(before);
    await send(f.token, { last_name: 'Waits', email: 'queue@one.example' }); const lead = await leadOf('queue@one.example'); expect([lead!.queue_id, lead!.owner_id]).toEqual([q.id, null]);
    const [note] = await db.query<{ title: string }>(`select title from notification where user_id = $1 and link = $2`, [officer.user.id, `/o/lead/${String(lead!.id)}`]); expect(note!.title).toBe(`New lead ${String(lead!.number)}`);
  });

  it('refuses a robot, an answer that is not on the list, and a sixth try in a minute', async () => {
    const f = await forms.saveForm(admin, null, { name: 'ZZTEST Safe', config: { kind: 'member', questions: [{ key: 'email' }, { key: 'language' }] } });
    await send(f.token, { email: 'bot@one.example', website: 'x' }); expect(await leadOf('bot@one.example')).toBeUndefined();
    expect((await send(f.token, { email: 'lan@one.example', language: 'klingon' })).statusCode).toBe(400); expect((await send(f.token, { email: 'no@one.example', consent: false })).statusCode).toBe(400);
    const codes = []; for (let i = 0; i < 6; i++) codes.push((await send(f.token, { email: 'many@one.example' }, '10.9.9.9')).statusCode); expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
