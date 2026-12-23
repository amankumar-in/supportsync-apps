// Notes on a record: words with simple marks, colleagues they name, files, and what is kept while somebody writes. Every person is fictional.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readNote } from '../../src/platform/notes.js';

const url = process.env.TEST_DATABASE_URL;

describe('the words of a formatted note', () => {
  it('keeps simple marks and the same words as plain text', () => {
    expect(readNote('<div>Call <b>Ana</b></div><ol><li>One</li><li>Two &amp; three</li></ol><p>End</p>')).toEqual({ text: 'Call Ana\n1. One\n2. Two & three\nEnd', html: '<div>Call <b>Ana</b></div><ol><li>One</li><li>Two &amp; three</li></ol><p>End</p>' });
    expect(readNote('Just words<br>on two lines')).toEqual({ text: 'Just words\non two lines', html: null });
  });
  it('drops everything else, also when it is hidden or left open', () => {
    const bad = readNote('<b onclick="x()">Hi</b><script>steal()</script><img src=x onerror=y><a href="javascript:x()">one</a> <a href="https://example.org/?a=1&amp;b=2" onmouseover="z">two</a> &lt;script&gt; <i>open');
    expect(bad.html).toBe('<b>Hi</b>one <a href="https://example.org/?a=1&amp;b=2">two</a> &lt;script&gt; <i>open</i>'); expect(bad.text).toBe('Hione two <script> open');
    expect(readNote('<a href="java&#115;cript:x()">x</a>1 < 2 <<b>b</b>').html).toBe('x1 &lt; 2 &lt;<b>b</b>');
  });
});

describe.skipIf(!url)('notes on a record', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agency: string; const cookie: Record<string, string> = {}; const ids: Record<string, string> = {}; let org: { id: string };
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { cookie: cookie[who]!, 'x-agency-id': agency, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) }); return { status: r.statusCode, body: r.json() }; };
  const list = async (who: string, q = '') => (await call(who, 'GET', `/api/o/organization/${org.id}/activity${q}`)).body;
  const write = (who: string, note: object) => call(who, 'POST', `/api/o/organization/${org.id}/activity`, { type: 'note', ...note });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp(); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-notes-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST Notes', slug }); agency = made.id;
    for (const [who, name, role] of [['ada', 'Ada Admin', 'agency_admin'], ['ana', 'Ana Admin', 'agency_admin'], ['bo', 'Bo Biller', 'billing_specialist']] as const) {
      const email = `${who}@${slug}.test`; await addUserToAgency({ agencyId: agency, roleId: made.roles[role]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      cookie[who] = ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; '); ids[who] = (await db.query<{ id: string }>('select id from "user" where email = $1', [email]))[0]!.id;
    }
    await db.query(`update role set permissions = array(select p from unnest(permissions) p where p not like 'organization.%') where id = $1`, [made.roles.billing_specialist]);
    org = { id: String((await (await import('../../src/platform/engine.js')).createRecord(await (await import('../../src/modules/workflow/store.js')).systemCtx(agency), 'organization', { name: 'ZZTEST Clinic' }, { system: true })).id) };
  });
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('keeps a draft for its writer only, until the note is saved', async () => {
    expect((await call('ada', 'PUT', `/api/o/organization/${org.id}/activity/draft`, { rich: 'Half a <b>thought</b>' })).status).toBe(200);
    expect((await list('ada')).draft).toBe('Half a <b>thought</b>'); expect((await list('ana')).draft).toBeNull();
    expect((await write('ada', { rich: 'A whole <b>thought</b>' })).status).toBe(201);
    const after = await list('ana'); expect(after.draft).toBeNull(); expect(after.entries[0]).toMatchObject({ body: 'A whole thought', meta: { rich: 'A whole <b>thought</b>' } }); expect((await list('ada')).draft).toBeNull();
  });
  it('tells a named colleague once, and refuses a colleague who cannot open the record', async () => {
    const told = async (id: string) => (await db.query<{ n: number }>(`select count(*)::int as n from notification where agency_id = $1 and user_id = $2 and title like '%mentioned you in a note'`, [agency, id]))[0]!.n;
    const made = await write('ada', { rich: 'See this @Ana Admin', mentions: [ids.ana!] }); expect(made.status).toBe(201); expect(await told(ids.ana!)).toBe(1);
    expect((await call('ada', 'PATCH', `/api/activity/${made.body.id}`, { rich: 'See this <i>today</i> @Ana Admin', mentions: [ids.ana!] })).status).toBe(200); expect(await told(ids.ana!)).toBe(1);
    expect((await list('ana')).entries.find((e: { id: string }) => e.id === made.body.id)).toMatchObject({ body: 'See this today @Ana Admin', meta: { mentions: [ids.ana!], rich: 'See this <i>today</i> @Ana Admin' } });
    const no = await write('ada', { rich: '@Bo Biller look', mentions: [ids.bo!] });
    expect(no.status).toBe(400); expect(JSON.stringify(no.body)).toContain('cannot open this record'); expect(await told(ids.bo!)).toBe(0);
  });
  it('refuses a file that is not on the record, and says when there is more than it hands over', async () => {
    expect((await write('ada', { files: ['00000000-0000-4000-8000-000000000001'] })).status).toBe(400);
    await db.query(`insert into activity (agency_id, object, record_id, type, body, occurred_at, user_id, created_at, updated_at) select $1, 'organization', $2, 'note', 'Old ' || n, now() - n * interval '1 day', $3, now(), now() from generate_series(1, 510) n`, [agency, org.id, ids.ada!]);
    const first = await list('ada'); expect(first.more).toBe(true); expect(first.entries).toHaveLength(500); const all = await list('ada', '?all=1'); expect(all.more).toBe(false); expect(all.entries.length).toBeGreaterThan(510);
  });
});
