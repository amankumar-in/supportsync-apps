// Whose a file is: an upload names its owner or is refused, the member a file points to is proposed, and agency files that
// name a member are listed for an administrator. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('whose a file is', () => {
  let app: any; let db: any; let engine: any; let agencyId = ''; let memberId = ''; let other = '';
  const cookies: Record<string, string> = {};
  const headers = (who: string) => ({ cookie: cookies[who]!, 'x-agency-id': agencyId, 'x-requested-with': 'supportsync', origin: 'http://localhost:5173' });
  const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: headers(who), payload }); return { s: r.statusCode, b: r.body ? r.json() : null }; };
  const send = async (who: string, path: string, name: string, text: string, fields: Record<string, string> = {}) => {
    const b = 'zzowner';
    const body = Object.entries(fields).map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join('')
      + `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${b}--\r\n`;
    const r = await app.inject({ method: 'POST', url: path, headers: { ...headers(who), 'content-type': `multipart/form-data; boundary=${b}` }, payload: body });
    return { s: r.statusCode, b: r.json() };
  };
  const upload = (who: string, name: string, text: string, fields: Record<string, string> = {}) => send(who, '/api/documents/upload', name, text, fields);
  const stored = async (name: string) => (await db.query(`select id, member_id from o_document where agency_id = $1 and name = $2`, [agencyId, name])) as Array<{ id: string; member_id: string | null }>;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-owner-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Owner Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    let ip = 1;
    for (const [key, name, role] of [['admin', 'Ada Admin', 'agency_admin'], ['cam', 'Cam Reyes', 'care_manager']] as const) {
      const email = `${key}@${slug}.test`; await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.2.0.${ip++}` }, payload: { email, password: PASS } });
      cookies[key] = [r.headers['set-cookie']].flat().map((c: unknown) => String(c).split(';')[0]).join('; ');
    }
    const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const [a] = await db.query(`select user_id from membership where agency_id = $1 order by created_at limit 1`, [agencyId]);
    const ctx = await ctxForUser(agencyId, a.user_id);
    const make = async (first: string, last: string) => (await engine.createRecord(ctx, 'member', { first_name: first, last_name: last, date_of_birth: '1980-01-01', status: 'active' }, { system: true })).id;
    memberId = await make('ZZTESTAnn', 'Quimby'); other = await make('ZZTESTBo', 'Trask');
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('files an upload under the member it names, and refuses one that names an owner it cannot use', async () => {
    const r = await upload('admin', 'letter.txt', 'words', { member_id: memberId });
    expect(r.s).toBe(201); expect((await stored('letter.txt'))[0]!.member_id).toBe(memberId);
    const refused: Array<Record<string, string>> = [{ memberid: memberId }, { member_id: 'nobody' }, { record_id: memberId }, { object: 'member' }, { folder_id: 'mine' }, { sensitive: 'yes' }, { member_id: memberId, object: 'member', record_id: other }, { member_id: '00000000-0000-4000-8000-000000000000' }];
    for (const [i, fields] of refused.entries()) {
      const bad = await upload('admin', `refused-${i}.txt`, 'words', fields);
      expect([i, bad.s >= 400]).toEqual([i, true]);
      expect(await stored(`refused-${i}.txt`)).toEqual([]);
    }
    expect((await call('admin', 'PATCH', `/api/documents/${(await stored('letter.txt'))[0]!.id}`, { memberId: other })).s).toBe(400);
    // A page that attaches to a record sends the record and its member together.
    const [a] = await db.query(`select user_id from membership where agency_id = $1 order by created_at limit 1`, [agencyId]);
    const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const task = (await engine.createRecord((await ctxForUser(agencyId, a.user_id))!, 'task', { subject: 'Call about the letter', member_id: memberId, assignee_id: a.user_id, status: 'open' }, { system: true })).id;
    const both = await upload('admin', 'attached.txt', 'words', { object: 'task', record_id: task, member_id: memberId });
    expect(both.s).toBe(201); expect((await stored('attached.txt'))[0]!.member_id).toBe(memberId);
    expect((await upload('admin', 'wrong.txt', 'words', { object: 'task', record_id: task, member_id: other })).s).toBe(400);
    expect(await stored('wrong.txt')).toEqual([]);
  });

  it('proposes the member a file’s name or words point to, and none when two could be meant', async () => {
    const ask = async (name: string, text: string) => (await send('admin', '/api/documents/owner', name, text)).b;
    const byName = await ask('Consent Quimby ZZTESTAnn.txt', 'words');
    expect(byName.files).toEqual([{ member: { id: memberId, name: 'Quimby, ZZTESTAnn' }, from: 'name' }]);
    expect(byName.agency).toBe('Everyone at ZZTEST Owner Agency who can see documents.');
    expect((await ask('scan.txt', 'Re: ZZTESTBo Trask, seen on Monday')).files).toEqual([{ member: { id: other, name: 'Trask, ZZTESTBo' }, from: 'text' }]);
    expect((await ask('both.txt', 'ZZTESTBo Trask and ZZTESTAnn Quimby')).files).toEqual([{ member: null, from: null }]);
    expect((await ask('rota.txt', 'Holiday rota')).files).toEqual([{ member: null, from: null }]);
    expect(await stored('scan.txt')).toEqual([]);
    // Somebody who goes by another first name is found by it, and listed under it.
    await db.query(`update o_member set preferred_name = 'ZZTESTBee' where id = $1`, [other]);
    expect((await ask('visit.txt', 'ZZTESTBee Trask came in')).files).toEqual([{ member: { id: other, name: 'Trask, ZZTESTBee' }, from: 'text' }]);
    await db.query(`update o_member set preferred_name = null where id = $1`, [other]);
  });

  it('lists agency files that name a member for an administrator, and moves none by itself', async () => {
    await upload('admin', 'Referral ZZTESTAnn Quimby.txt', 'words'); await upload('admin', 'note to file.txt', 'About ZZTESTBo Trask.'); await upload('admin', 'holidays.txt', 'Holiday rota');
    const list = async () => (await call('admin', 'POST', '/api/actions/list_agency_files_about_members', {})).b.files as Array<{ id: string; name: string; member_id: string }>;
    const found = await list();
    expect(found.map((f) => [f.name, f.member_id]).sort()).toEqual([['Referral ZZTESTAnn Quimby.txt', memberId], ['note to file.txt', other]].sort());
    expect((await stored('note to file.txt'))[0]!.member_id).toBeNull();
    expect((await call('cam', 'POST', '/api/actions/list_agency_files_about_members', {})).s).toBe(403);
    const one = found.find((f) => f.name.startsWith('Referral'))!; const two = found.find((f) => f.name === 'note to file.txt')!;
    expect((await call('cam', 'POST', '/api/actions/set_whose_agency_file', { document_id: one.id, member_id: memberId })).s).toBe(403);
    expect((await call('admin', 'POST', '/api/actions/set_whose_agency_file', { document_id: one.id, member_id: memberId })).s).toBe(200);
    expect((await call('admin', 'POST', '/api/actions/set_whose_agency_file', { document_id: two.id, member_id: null })).s).toBe(200);
    expect((await stored('Referral ZZTESTAnn Quimby.txt'))[0]!.member_id).toBe(memberId);
    expect((await stored('note to file.txt'))[0]!.member_id).toBeNull();
    expect(await list()).toEqual([]);
  });
});
