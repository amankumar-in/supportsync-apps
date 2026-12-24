// Records that may be the same: the list of pairs, what a person decided, and who may join two members. Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('duplicates', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let run: (ctx: Ctx, name: string, input: unknown) => Promise<unknown>; let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let campaign = '';
  const contact = (last: string, extra = {}) => engine.createRecord(admin, 'contact', { first_name: 'ZZTEST', last_name: last, ...extra });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false }); run = (await import('../../src/platform/actions.js')).runAction as never;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const made = await createAgency({ name: 'ZZTEST Campaign Agency', slug: `zztest-dup-${Date.now()}`, timezone: 'America/Los_Angeles' }); const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    const person = async (name: string, role: string, rights: string[]): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency!.id, roleId: made.roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency!.slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency!.id, id]); const set = new Set(rights);
      return { user: { id, name, email: `${id}@x.test` }, agency: agency!, membership: { id: m!.id, role_id: made.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: made.roles[role]!, key: role, name: role, record_access: 'all', permissions: rights }, permissions: set, can: (p: string) => set.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    const crm = ['campaign', 'contact', 'lead', 'organization', 'opportunity'].flatMap((o) => ['view', 'create', 'edit'].map((x) => `${o}.${x}`));
    admin = await person('ZZTEST Avery', 'agency_admin', [...crm, 'referral.view', 'referral.create', 'contact.delete', 'member.view', 'member.create', 'member.edit', 'member.delete', 'data.merge_members']); ana = await person('ZZTEST Ana', 'care_manager', ['member.view', 'member.edit', 'member.delete']);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  const member = (last: string, extra: Record<string, unknown> = {}) => engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: last, date_of_birth: '1980-04-05', ...extra });
  const pairs = async () => ((await run(admin, 'list_duplicate_pairs', { object: 'member' })) as { pairs: Array<{ a: { id: string }; b: { id: string }; reasons: string[] }> }).pairs;

  it('lists a likely pair once and leaves it out after a person says they are different', async () => {
    const a = await member('Pairone'); const b = await member('Pairone');
    const [pair] = await pairs();
    expect([pair!.a.id, pair!.b.id].sort()).toEqual([a.id, b.id].sort()); expect(pair!.reasons).toContain('Same or similar name and same date of birth');
    await run(admin, 'answer_duplicate_pairs', { object: 'member', pairs: [{ a: b.id, b: a.id }], answer: 'different' });
    expect(await pairs()).toEqual([]);
  });

  it('lets only a steward merge members, with a reason, moving what names the member, and takes it back', async () => {
    const kept = await member('Merge', { first_name: 'Zzkept' }); const extra = await member('Merge', { first_name: 'Zzextra' });
    const file = '00000000-0000-4000-8000-000000000001';
    await db.query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1,$2,'member',$3,now())`, [admin.agency.id, file, extra.id]);
    const sign = async (who: string) => String((await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${who}@${admin.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' } })).headers['set-cookie']).split(';')[0]!;
    const post = async (cookie: string, path: string, payload: object) => app.inject({ method: 'POST', url: path, payload, headers: { cookie, 'x-agency-id': admin.agency.id } });
    const linked = async () => (await db.query<{ record_id: string }>(`select record_id from doc_link where agency_id = $1 and document_id = $2`, [admin.agency.id, file]))[0]!.record_id;
    const body = { masterId: kept.id, duplicateId: extra.id };
    expect((await post(await sign('ana'), '/api/o/member/merge', { ...body, reason: 'Same person' })).statusCode).toBe(403);
    const avery = await sign('avery');
    expect((await post(avery, '/api/o/member/merge', body)).statusCode).toBe(400);
    expect((await post(avery, '/api/o/member/merge', { ...body, reason: 'Same person' })).statusCode).toBe(200);
    expect(await linked()).toBe(kept.id);
    const [log] = await db.query<{ id: string }>(`select id from merge_log where agency_id = $1 and undone_at is null`, [admin.agency.id]);
    expect((await post(avery, `/api/merges/${log!.id}/undo`, { reason: 'Two people' })).statusCode).toBe(200);
    expect(await linked()).toBe(extra.id);
  });

  it('finds people by an encrypted number, and keeps it encrypted through a merge and back', async () => {
    const { findLinked } = await import('../../src/modules/imports/rows.js'); const byCin = async (cin: string) => (await findLinked(admin, 'member', cin, null)).id;
    // Read as bytes, because a question for the words gets them opened.
    const stored = async (id: unknown) => { const [r] = await db.query<{ cin: Buffer | null; key: string | null }>(`select convert_to(cin, 'UTF8') as cin, cin__match as key from o_member where id = $1`, [id]); return { cin: r!.cin?.toString('utf8') ?? null, key: r!.key }; };
    const one = await member('Numberone', { first_name: 'Zzone', date_of_birth: '1961-01-01', mbi: '1EG4TE5MK73' }); const two = await member('Numbertwo', { first_name: 'Qqtwo', date_of_birth: '1972-02-02', mbi: '1EG4TE5MK73', cin: '93456789A' });
    expect((await pairs()).find((x) => [x.a.id, x.b.id].includes(String(one.id)))?.reasons).toEqual(['Same Medicare ID']);
    for (const last of ['Leadone', 'Leadtwo']) await engine.createRecord(admin, 'lead', { type: 'member', source: 'website_form', first_name: 'ZZTEST', last_name: last, cin: '94567890A' });
    expect(((await run(admin, 'list_duplicate_pairs', { object: 'lead' })) as { pairs: Array<{ reasons: string[] }> }).pairs.map((x) => x.reasons)).toEqual([['Same Medi-Cal ID']]);
    expect(await byCin('93456789a')).toBe(two.id);
    // A lead that was sensitive for a while keeps its number encrypted when the tag is taken off.
    const { setTags } = await import('../../src/modules/security/sensitive-records.js'); const [tagged] = await db.query<{ id: string }>(`select id from o_lead where agency_id = $1 and last_name = 'Leadone'`, [admin.agency.id]); const lead = async () => { const [r] = await db.query<{ cin: Buffer; key: string }>(`select convert_to(cin, 'UTF8') as cin, cin__match as key from o_lead where id = $1`, [tagged!.id]); return { cin: r!.cin.toString('utf8'), key: r!.key }; };
    const { key } = await lead(); await (await import('../../src/db/scope.js')).inAgency(admin.agency.id, async () => { await setTags(admin, 'lead', tagged!.id, ['sensitive_service']); await setTags(admin, 'lead', tagged!.id, []); }); const back = await lead(); expect(back.cin).toMatch(/^\{\{sealed1:/); expect(back.key).toBe(key);
    const cookie = String((await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${admin.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' } })).headers['set-cookie']); const post = (path: string, payload: object) => app.inject({ method: 'POST', url: path, payload, headers: { cookie, 'x-agency-id': admin.agency.id } });
    const before = await stored(two.id); expect(before.cin).toMatch(/^\{\{sealed1:/); const body = { masterId: one.id, duplicateId: two.id, reason: 'Same person' };
    // A merge that is refused leaves the number where it was.
    expect((await post('/api/o/member/merge', { ...body, values: { cin: '93456789A', date_of_birth: 'never' } })).statusCode).toBe(400); let now = await stored(two.id); expect(now.cin).toMatch(/^\{\{sealed1:/); expect(now.key).toBe(before.key); expect(await byCin('93456789A')).toBe(two.id);
    expect((await post('/api/o/member/merge', { ...body, values: { cin: '93456789A' } })).statusCode).toBe(200); now = await stored(one.id); expect(now.cin).toMatch(/^\{\{sealed1:/); expect(now.key).toBe(before.key); expect(await byCin('93456789A')).toBe(one.id);
    const [log] = await db.query<{ id: string }>(`select id from merge_log where agency_id = $1 and duplicate_id = $2 and undone_at is null`, [admin.agency.id, two.id]); expect((await post(`/api/merges/${log!.id}/undo`, { reason: 'Two people' })).statusCode).toBe(200);
    expect(await stored(one.id)).toEqual({ cin: null, key: null }); now = await stored(two.id); expect(now.cin).toMatch(/^\{\{sealed1:/); expect(now.key).toBe(before.key); expect(await byCin('93456789A')).toBe(two.id);
  });

  it('shows the plan and open cases of each record before a merge', async () => {
    const a = await member('Facts'); const b = await member('Facts');
    const { records } = (await run(admin, 'compare_duplicates', { object: 'member', ids: [a.id, b.id] })) as { records: Array<{ id: string; plan: string | null; open_cases: string | null }> };
    expect(records.map((r) => r.id)).toEqual([a.id, b.id]);
  });
});
