// A file about a member opens to people who may open the member, whatever else it hangs on. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('files about a member on other records', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId: string; let sys: any; let member = ''; let n = 0;
  const people: Record<string, { id: string; cookie: string }> = {};
  const call = async (who: string, method: string, path: string, payload?: object) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload ? { payload } : {}) }); let b: any = null; try { b = JSON.parse(r.payload); } catch { /* a file */ } return { s: r.statusCode, b, text: r.payload }; };
  const make = async (object: string, data: Record<string, unknown>) => (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id;
  /** A file the administrator put on a record, as an upload there makes it. */
  const file = async (object: string, record: string, about: string | null) => { const [d] = await db.query<{ id: string }>(`insert into o_document (agency_id, name, category, member_id, created_by, owner_id) values ($1, $2, 'other', $3, $4, $4) returning id`, [agencyId, `ZZTEST file ${++n}.pdf`, about, people.admin!.id]); await db.query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1, $2, $3, $4, now())`, [agencyId, d!.id, object, record]); return d!.id; };
  /** What a person gets: the record, the file by its address, and whether the record's list of files names it. */
  const seen = async (who: string, object: string, record: string, doc: string) => { const list = await call(who, 'GET', `/api/documents/record/${object}/${record}`); return { record: (await call(who, 'GET', `/api/o/${object}/${record}`)).s, file: (await call(who, 'GET', `/api/documents/${doc}`)).s, listed: (list.b?.documents ?? []).some((d: any) => d.id === doc) }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false }); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-files-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Files Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, role] of [['admin', agency.roles.agency_admin], ['cara', agency.roles.care_manager], ['quinn', agency.roles.care_manager]] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: role!, name: `ZZTEST ${key}`, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.4.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); member = await make('member', { first_name: 'ZZTEST', last_name: 'Fairweather', date_of_birth: '1980-01-01', care_manager_id: people.cara!.id, owner_id: people.admin!.id, status: 'active' });
  }, 120_000);
  afterAll(async () => { await app?.close(); });

  it('keeps the member’s file closed to a queue that may open the task or the lead', async () => {
    const queue = await make('task_queue', { name: 'ZZTEST Queue', member_ids: [people.quinn!.id, people.cara!.id], active: true });
    const task = await make('task', { subject: 'ZZTEST Call', status: 'open', member_id: member, queue_id: queue, owner_id: people.admin!.id }); const doc = await file('task', task, member);
    expect(await seen('quinn', 'task', task, doc)).toEqual({ record: 200, file: 404, listed: false }); expect(await seen('cara', 'task', task, doc)).toEqual({ record: 200, file: 200, listed: true }); expect(await seen('admin', 'task', task, doc)).toEqual({ record: 200, file: 200, listed: true });
    expect((await call('quinn', 'DELETE', `/api/documents/${doc}/links/task/${task}`)).s).toBe(404); expect(await db.query(`select 1 from doc_link where document_id = $1`, [doc])).toHaveLength(1);
    // A file about no member still opens with the task, and one the person is given by name does too.
    const plain = await file('task', task, null); expect(await seen('quinn', 'task', task, plain)).toEqual({ record: 200, file: 200, listed: true });
    await db.query(`insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level) values ($1, 'file', $2, 'user', $3, 'view')`, [agencyId, doc, people.quinn!.id]); expect(await seen('quinn', 'task', task, doc)).toEqual({ record: 200, file: 200, listed: true });
    const lead = await make('lead', { first_name: 'ZZTEST', last_name: 'Fairweather', status: 'new', source: 'other', queue_id: queue, owner_id: people.admin!.id }); const onLead = await file('lead', lead, member); expect(await seen('quinn', 'lead', lead, onLead)).toEqual({ record: 200, file: 404, listed: false });
  });
  it('keeps it closed on a record every staff member may open', async () => {
    const org = await make('organization', { name: 'ZZTEST Clinic', type: 'other' }); const doc = await file('organization', org, member); expect(await seen('quinn', 'organization', org, doc)).toEqual({ record: 200, file: 404, listed: false }); expect(await seen('cara', 'organization', org, doc)).toEqual({ record: 200, file: 200, listed: true });
  });
  it('opens it with a record of that member which is the person’s own work', async () => {
    const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); const own = { program_id: program, person_first_name: 'ZZTEST', person_last_name: 'Fairweather', owner_id: people.quinn!.id };
    const referral = await make('referral', { ...own, member_id: member }); expect(await seen('quinn', 'referral', referral, await file('referral', referral, member))).toEqual({ record: 200, file: 200, listed: true });
    // Another member's file that hangs on it by mistake stays closed.
    const other = await make('member', { first_name: 'ZZTEST', last_name: 'Bystander', date_of_birth: '1981-01-01', owner_id: people.admin!.id, status: 'active' }); expect(await seen('quinn', 'referral', referral, await file('referral', referral, other))).toEqual({ record: 200, file: 404, listed: false });
  });
  it('names the records a file hangs on only to those who may open them', async () => {
    const [doc] = await db.query<{ id: string }>(`insert into o_document (agency_id, name, category, created_by, owner_id) values ($1, 'ZZTEST letter.pdf', 'other', $2, $2) returning id`, [agencyId, people.quinn!.id]); await db.query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1, $2, 'member', $3, now())`, [agencyId, doc!.id, member]);
    const names = async (who: string) => ((await call(who, 'GET', `/api/documents/${doc!.id}`)).b.links as any[]).map((l) => l.name); expect(await names('quinn')).toEqual(['A member you cannot open']); expect((await names('admin'))[0]).toContain('Fairweather');
  });
});
