// Forms on the member website and on a handed-over device, over HTTP: who may open one, what a helper is shown, and that a staff sign-in
// handed to a member does nothing until its password is entered again. Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FormDefinition, FormField } from '../../src/modules/clinical/forms-eval.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('forms on the member website', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let sys: any;
  let agencyId = ''; let memberId = ''; let n = 0; const slug = `zztest-pforms-${Date.now()}`;
  let staff: Record<string, string>; let member: Record<string, string>; let helper: Record<string, string>; let contactId = ''; let openCase = ''; let otherCase = '';
  const call = async (who: Record<string, string>, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { ...who, 'x-forwarded-for': `10.8.0.${++n % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: (r.body.startsWith('{') ? r.json() : r.body) as any }; };
  const signIn = async (email: string, password = PASS) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } }); expect(r.statusCode, r.body).toBe(200); return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; };
  let k = 0;
  const published = async (fields: FormField[], more: Partial<FormDefinition> = {}) => {
    const key = `zz_p${++k}`;
    const definition: FormDefinition = { schema: 1, key, title: `ZZTEST member form ${k}`, languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields }] }], settings: { whoMayFill: ['staff', 'member'] }, ...more };
    const made = await call(staff, 'POST', '/api/clinical/forms', { key, name: `ZZTEST member form ${k}`, category: 'intake', definition }); expect(made.s, JSON.stringify(made.b)).toBe(201);
    expect((await call(staff, 'POST', `/api/clinical/forms/${made.b.form.id}/publish`, {})).s).toBe(200);
    return made.b.form.id as string;
  };
  const asked = async (formId: string, more: Record<string, unknown> = {}) => { const r = await call(staff, 'POST', '/api/clinical/responses', { formId, memberId, fillSource: 'member', ...more }); expect(r.s, JSON.stringify(r.b)).toBe(201); return r.b.response.id as string; };
  const invite = async (email: string, extra: Record<string, unknown>, body: Record<string, unknown>) => {
    const made = await call(staff, 'POST', `/api/members/${memberId}/portal/invites`, { kind: 'link', email, send: false, ...extra }); expect(made.s, JSON.stringify(made.b)).toBe(201);
    const token = (made.b.path as string).split('/').pop()!.split('?')[0]!;
    expect((await call({}, 'POST', `/api/portal/invite/${token}`, { password: PASS, accept_terms: true, ...body })).s).toBe(200);
    return signIn(email);
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const agency = await createAgency({ name: 'ZZTEST Member Forms Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `avery@${slug}.test`, password: PASS });
    // A helper's access is approved by a second person, so there has to be one.
    await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Sasha Second', email: `sasha@${slug}.test`, password: PASS });
    staff = { ...(await signIn(`avery@${slug}.test`)), 'x-agency-id': agencyId };
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    const make = async (object: string, v: Record<string, unknown>) => (await engine.createRecord(sys, object, v, { system: true })).id;
    memberId = await make('member', { first_name: 'ZZTEST', last_name: 'Appmember', date_of_birth: '1980-01-31', email: `mila@${slug}.test`, phone: '805-555-0160', status: 'active' });
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' });
    openCase = await make('episode', { member_id: memberId, program_id: program }); otherCase = await make('episode', { member_id: memberId, program_id: program, sensitive: true });
    member = await invite(`mila@${slug}.test`, {}, { date_of_birth: '1980-01-31' });
    contactId = (await call(staff, 'POST', '/api/o/member_contact', { member_id: memberId, first_name: 'Nora', last_name: 'Zzhelper', relationship: 'sibling', may_discuss: true, may_sign: true, authority_basis: 'Conservator, court order', authority_verified_on: '2026-01-02', valid_from: '2026-01-02', email: `nora@${slug}.test` })).b.id;
    const granted = await call(staff, 'POST', `/api/members/${memberId}/portal/grants`, { contact_id: contactId, scopes: ['todos'], basis: 'court_order', proof: 'Court order seen', expires_on: '2027-12-31' }); expect(granted.s, JSON.stringify(granted.b)).toBeLessThan(300);
    await db.query(`update portal_grant set approved_at = now() where contact_id = $1`, [contactId]);
    helper = await invite(`nora@${slug}.test`, { contact_id: contactId }, {});
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  const plain: FormField[] = [{ key: 'story', type: 'short_text', label: 'Story' }];

  it('gives a helper a form only when their access covers to-dos and its Episode, by the address as by the list', async () => {
    const form = await published(plain);
    const [mine, private_] = [await asked(form, { episodeId: openCase }), await asked(form, { episodeId: otherCase })];
    expect((await call(helper, 'GET', `/api/portal/forms/${mine}`)).s).toBe(200);
    expect((await call(member, 'GET', `/api/portal/forms/${private_}`)).s).toBe(200);
    for (const [method, path, body] of [['GET', '', undefined], ['POST', '', { answers: { story: 'x' }, submit: true }], ['GET', '/pdf/story', undefined]] as const) expect((await call(helper, method, `/api/portal/forms/${private_}${path}`, body)).s, `${method} ${path}`).toBe(404);
    // Without the to-do permission there is nothing at all.
    await db.query(`update portal_grant set scopes = $2 where contact_id = $1`, [contactId, ['messages']]);
    expect((await call(helper, 'GET', `/api/portal/forms/${mine}`)).s).toBeGreaterThanOrEqual(403);
    await db.query(`update portal_grant set scopes = $2 where contact_id = $1`, [contactId, ['todos']]);
  });

  it('keeps the member’s earlier answers from a helper, and names the helper on what they send', async () => {
    const form = await published(plain);
    expect((await call(staff, 'POST', '/api/actions/save_form_rules', { form_id: form, rules: { carryForward: true } })).s).toBe(200);
    const first = await asked(form, { episodeId: openCase });
    expect((await call(member, 'POST', `/api/portal/forms/${first}`, { answers: { story: 'ZZTEST earlier words' }, submit: true })).s).toBe(200);
    const next = await asked(form, { episodeId: openCase });
    expect((await call(member, 'GET', `/api/portal/forms/${next}`)).b.answers).toEqual({ story: 'ZZTEST earlier words' });
    expect((await call(helper, 'GET', `/api/portal/forms/${next}`)).b.answers).toEqual({});
    expect((await call(helper, 'POST', `/api/portal/forms/${next}`, { answers: { story: 'ZZTEST from the helper' }, submit: true })).s).toBe(200);
    const [row] = await db.query<{ history: Array<{ by_name: string }> }>(`select history from o_form_response where id = $1`, [next]);
    expect(row!.history.at(-1)!.by_name).toBe('Nora Zzhelper (helper)');
  });

  it('never hands a helper the member’s signing page', async () => {
    const form = await published([...plain, { key: 'sig', type: 'signature', label: 'Signature', signer: 'member' }]);
    const theirs = await asked(form, { episodeId: openCase });
    const sent = await call(helper, 'POST', `/api/portal/forms/${theirs}`, { answers: {}, submit: true });
    expect(sent.s, JSON.stringify(sent.b)).toBe(200); expect(sent.b.sign).toBeNull();
    const own = await asked(form, { episodeId: openCase });
    expect((await call(member, 'POST', `/api/portal/forms/${own}`, { answers: {}, submit: true })).b.sign).toMatch(/\/sign\//);
  });

  it('locks a handed-over staff sign-in until its password, and ends the turn for good', async () => {
    const form = await published(plain);
    const made = await call(staff, 'POST', '/api/actions/assign_forms', { member_id: memberId, form_id: form, send: 'kiosk' }); expect(made.s, JSON.stringify(made.b)).toBe(200);
    const path = (made.b.link ?? made.b.result?.link).path as string; const token = path.split('/').pop()!;
    // Opened from anywhere else, the page locks nobody.
    expect((await call({}, 'GET', `/api/public/forms/${token}`)).s).toBe(200);
    expect((await call(staff, 'GET', '/api/meta')).s).toBe(200);
    expect((await call(staff, 'GET', `/api/public/forms/${token}`)).s).toBe(200);
    const locked = await call(staff, 'GET', `/api/o/member/${memberId}`);
    expect([locked.s, locked.b.code]).toEqual([423, 'handed_over']);
    expect((await call(staff, 'POST', '/api/esign/unlock', { secret: 'not-the-password' })).s).not.toBe(200);
    expect((await call({}, 'POST', `/api/public/forms/${token}/end`, {})).s).toBe(200);
    expect((await call({}, 'GET', `/api/public/forms/${token}`)).s).toBeGreaterThanOrEqual(400);
    expect((await call({}, 'GET', `/api/public/forms/${token}.0`)).s).toBeGreaterThanOrEqual(400);
    expect((await call(staff, 'POST', '/api/esign/unlock', { secret: PASS })).s).toBe(200);
    expect((await call(staff, 'GET', `/api/o/member/${memberId}`)).s).toBe(200);
  });

  it('leaves an emailed link as it is: it cannot be ended by whoever holds it, and it locks nothing', async () => {
    const form = await published(plain);
    const made = await call(staff, 'POST', '/api/actions/assign_forms', { member_id: memberId, form_id: form, send: 'link' });
    const token = ((made.b.link ?? made.b.result?.link).path as string).split('/').pop()!;
    await call({}, 'POST', `/api/public/forms/${token}/end`, {});
    expect((await call(staff, 'GET', `/api/public/forms/${token}`)).s).toBe(200);
    expect((await call(staff, 'GET', '/api/meta')).s).toBe(200);
  });
});
