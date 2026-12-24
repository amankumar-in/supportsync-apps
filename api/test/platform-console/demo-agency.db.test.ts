// A demo agency is shown to customers: it takes any name, any file and any import, like every other agency (CONS-038 asked otherwise and was not built).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('a demo agency inside', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let headers: Record<string, string> = {};
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-demo-inside-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Demo Inside', slug });
    await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agency.id, { kind: 'demo' });
    await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    app = await (await import('../../src/app.js')).buildApp();
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' } });
    headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agency.id };
  }, 200_000);
  afterAll(async () => { await app?.close(); });

  it('takes an ordinary name, a rename, an imported list and an uploaded PDF', async () => {
    const act = async (name: string, payload: object) => { const r = await app.inject({ method: 'POST', url: `/api/actions/${name}`, headers, payload }); expect(r.statusCode, `${name}: ${r.body}`).toBeLessThan(300); return r.json(); };
    const made = await app.inject({ method: 'POST', url: '/api/o/member', headers, payload: { first_name: 'Maria', last_name: 'Lopez', date_of_birth: '1980-02-02', status: 'active' } });
    expect(made.statusCode, made.body).toBe(201);
    const renamed = await app.inject({ method: 'PATCH', url: `/api/o/member/${made.json().id}`, headers, payload: { last_name: 'Ortega' } });
    expect(renamed.statusCode, renamed.body).toBe(200); expect(renamed.json().last_name).toBe('Ortega');

    const boundary = 'demoboundary';
    const file = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="people.csv"\r\nContent-Type: text/csv\r\n\r\nFirst name,Last name,DOB\r\nJordan,Reyes,1975-03-04\r\n--${boundary}--\r\n`;
    const up = await app.inject({ method: 'POST', url: '/api/imports/upload/member', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: file });
    expect(up.statusCode, up.body).toBe(201); const import_id = up.json().import_id;
    const { drainImports } = await import('../../src/modules/imports/service.js');
    await act('check_import', { import_id }); await drainImports(); await act('run_import', { import_id }); await drainImports();
    await expect.poll(async () => (await db.query(`select 1 from o_member where first_name = 'Jordan' and last_name = 'Reyes' and agency_id = $1`, [headers['x-agency-id']])).length, { timeout: 30_000 }).toBe(1);

    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
    const started = await app.inject({ method: 'POST', url: '/api/documents/uploads', headers, payload: { name: 'Lease.pdf', size: pdf.length, fields: { member_id: made.json().id } } });
    expect(started.statusCode, started.body).toBe(201); const uploadId = started.json().id;
    const part = await app.inject({ method: 'PUT', url: `/api/documents/uploads/${uploadId}?offset=0`, headers: { ...headers, 'content-type': 'application/octet-stream' }, payload: pdf });
    expect(part.statusCode, part.body).toBe(200);
    const done = await app.inject({ method: 'POST', url: `/api/documents/uploads/${uploadId}/finish`, headers, payload: {} });
    expect(done.statusCode, done.body).toBe(200);
  }, 120_000);
});
