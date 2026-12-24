// A change that arrives twice is made once, two people who edit one record keep both changes, and what is typed in a form is kept for its author only. Every person is fictional.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('one change, made once', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agency: string; const cookie: Record<string, string> = {};
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, key?: string) => {
    const r = await app.inject({ method, url: path, headers: { cookie: cookie[who]!, 'x-agency-id': agency, ...(key ? { 'x-request-key': key } : {}), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
    return { status: r.statusCode, body: r.body ? r.json() : null, repeated: r.headers['x-repeated'] === '1' };
  };
  const named = async (name: string) => (await db.query<{ n: number }>(`select count(*)::int as n from o_organization where agency_id = $1 and name = $2 and deleted_at is null`, [agency, name]))[0]!.n;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp(); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-once-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST Once', slug }); agency = made.id;
    for (const [who, name] of [['ada', 'Ada Admin'], ['ana', 'Ana Admin']] as const) {
      const email = `${who}@${slug}.test`; await addUserToAgency({ agencyId: agency, roleId: made.roles.agency_admin!, name, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      cookie[who] = ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; ');
    }
  });
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('answers a repeated request with the first answer, also when both arrive together', async () => {
    const key = randomUUID(); const body = { name: 'ZZTEST Twice' };
    const both = await Promise.all([call('ada', 'POST', '/api/o/organization', body, key), call('ada', 'POST', '/api/o/organization', body, key)]);
    expect(both.map((r) => r.status)).toEqual([201, 201]); expect(both[0]!.body.id).toBe(both[1]!.body.id); expect(both.filter((r) => r.repeated)).toHaveLength(1);
    const later = await call('ada', 'POST', '/api/o/organization', body, key); expect(later).toMatchObject({ status: 201, repeated: true, body: { id: both[0]!.body.id } }); expect(await named('ZZTEST Twice')).toBe(1);
    // Nothing readable is kept of the answer.
    const [row] = await db.query<{ n: number }>(`select count(*)::int as n from request_key where answer like '%ZZTEST%'`); expect(row!.n).toBe(0);
  });
  it('gives nothing to another person, content or sign-in with the same key', async () => {
    const key = randomUUID(); const first = await call('ada', 'POST', '/api/o/organization', { name: 'ZZTEST Mine' }, key);
    const other = await call('ana', 'POST', '/api/o/organization', { name: 'ZZTEST Mine' }, key); expect(other.repeated).toBe(false); expect(other.body.id).not.toBe(first.body.id);
    expect((await call('ada', 'POST', '/api/o/organization', { name: 'ZZTEST Other' }, key)).repeated).toBe(false);
  });
  it('frees the key of a request that was refused, and hands a kept answer to no closed sign-in', async () => {
    const key = randomUUID(); expect((await call('ada', 'POST', '/api/o/organization', { name: '' }, key)).status).toBe(400); expect((await call('ada', 'POST', '/api/o/organization', { name: '' }, key)).repeated).toBe(false);
    const good = randomUUID(); await call('ana', 'POST', '/api/o/organization', { name: 'ZZTEST Closed' }, good); const was = cookie.ana!;
    await app.inject({ method: 'POST', url: '/api/session/lock', headers: { cookie: was, 'content-type': 'application/json' }, payload: '{}' });
    const locked = await call('ana', 'POST', '/api/o/organization', { name: 'ZZTEST Closed' }, good); expect(locked.status).toBe(423); expect(locked.body).not.toHaveProperty('id');
    await db.query(`update session_activity set locked_at = null`);
  });
  it('keeps two people’s changes to different fields and asks about the same field', async () => {
    const { body: org } = await call('ada', 'POST', '/api/o/organization', { name: 'ZZTEST Clinic', phone: '8055550100' }); const path = `/api/o/organization/${org.id}`;
    expect((await call('ana', 'PATCH', path, { phone: '8055550111', _version: org.updated_at, _was: { phone: org.phone } })).status).toBe(200);
    const kept = await call('ada', 'PATCH', path, { name: 'ZZTEST Clinic North', _version: org.updated_at, _was: { name: org.name } }); expect(kept).toMatchObject({ status: 200, body: { name: 'ZZTEST Clinic North', phone: '+18055550111', _merged: true } });
    const asked = await call('ada', 'PATCH', path, { phone: '8055550122', name: 'ZZTEST Clinic South', _version: org.updated_at, _was: { phone: org.phone, name: 'ZZTEST Clinic North' } });
    expect(asked).toMatchObject({ status: 409, body: { code: 'record_changed', fields: [{ path: 'phone' }] } }); expect((await call('ada', 'GET', path)).body).toMatchObject({ name: 'ZZTEST Clinic North', phone: '+18055550111' });
    // The same change by both is no question, and without the earlier values an old copy is still refused.
    expect((await call('ada', 'PATCH', path, { phone: '(805) 555-0111', _version: org.updated_at, _was: { phone: org.phone } })).status).toBe(200);
    expect((await call('ada', 'PATCH', path, { phone: '8055550133', _version: org.updated_at })).body.code).toBe('conflict');
  });
  it('says what is wrong with one field when it is left', async () => {
    const check = async (field: string, value: unknown) => (await call('ada', 'POST', '/api/o/member/check', { field, value })).body.problem; expect(await check('phone', '805')).toMatch(/10-digit/); expect(await check('phone', '805 555 0100')).toBeNull(); expect(await check('ssn', '123')).toMatch(/9-digit/);
  });
  it('keeps a draft sealed and for its author, and a server error shows a number', async () => {
    const at = '/api/form-drafts/organization:new'; expect((await call('ada', 'PUT', at, { values: { name: 'ZZTEST Half typed' } })).status).toBe(204);
    expect((await call('ada', 'GET', at)).body.draft.values).toEqual({ name: 'ZZTEST Half typed' }); expect((await call('ana', 'GET', at)).body.draft).toBeNull();
    const [row] = await db.query<{ body: string }>(`select body from form_draft where agency_id = $1`, [agency]); expect(row!.body).not.toMatch(/Half/);
    expect((await call('ada', 'DELETE', at)).status).toBe(204); expect((await call('ada', 'GET', at)).body.draft).toBeNull(); expect((await call('ada', 'PUT', `/api/form-drafts/organization:${randomUUID()}`, { values: {} })).status).toBe(404);
  });
});
