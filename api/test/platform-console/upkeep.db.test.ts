// Upkeep in the console, on a real database: a list that loads marks its job done, a bad file changes nothing, the key is never shown again, who may use it, reminders and changed links.
// Every person and list entry is fictional, and nothing leaves this machine: `fetch` is replaced.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('upkeep', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let upkeep: typeof import('../../src/modules/platform-console/upkeep.js'); let today: string; let was: string | undefined; let madeCompany = false; let agencyId = ''; let n = 0; let switches: typeof import('../../src/modules/platform-console/switches.js');
  const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {}; const KEY = `ZZTEST-key-${tag}-WXYZ`; const ROOT = '/api/console/upkeep';
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const send = async (as: string, list: string, name: string, data: Buffer | string) => {
    const b = 'zzboundary'; const payload = Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: application/octet-stream\r\n\r\n`), Buffer.from(data as any), Buffer.from(`\r\n--${b}--\r\n`)]);
    const r = await app.inject({ method: 'POST', url: `${ROOT}/lists/${list}`, headers: { cookie: who[as]!.cookie, 'content-type': `multipart/form-data; boundary=${b}` }, payload }); return { status: r.statusCode as number, body: r.json() as any, said: r.body as string };
  };
  const page = async () => (await call('owner', 'GET', ROOT)).body; const job = async (key: string) => (await page()).jobs.find((j: any) => j.key === key); const list = async (key: string) => (await page()).lists.find((l: any) => l.list === key);
  const samCsv = (extra = '') => `Classification,Name,First,Middle,Last,City,State / Province,NPI,Exclusion Type,Active Date,Cross-Reference\nIndividual,,OMAR,,SAMPLEWOOD,RENO,NV,,Ineligible,01/02/2020,\nIndividual,,PIA,,RIVERSTONE${extra},RENO,NV,,Ineligible,01/02/2020,`;
  const samName = (back: number, end = 'CSV') => { const t = new Date(Date.now() - back * 864e5); return `SAM_Exclusions_Public_Extract_V2_${String(t.getUTCFullYear()).slice(2)}${String(Math.floor((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 0)) / 864e5)).padStart(3, '0')}.${end}`; };
  /** A ZIP with one file in it, not packed. The reader does not look at the checksum. */
  const zip = (name: string, text: string) => {
    const f = Buffer.from(name); const d = Buffer.from(text); const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(d.length, 18); local.writeUInt32LE(d.length, 22); local.writeUInt16LE(f.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt32LE(d.length, 20); central.writeUInt32LE(d.length, 24); central.writeUInt16LE(f.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + f.length, 12); end.writeUInt32LE(30 + f.length + d.length, 16); return Buffer.concat([local, f, d, central, f, end]);
  };
  let answer: () => Response = () => { throw new Error('No network in this test'); }; const asked = vi.fn(async (_to: unknown) => answer());

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' }); vi.stubGlobal('fetch', asked);
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); upkeep = await import('../../src/modules/platform-console/upkeep.js');
    today = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const a = await createAgency({ name: `ZZTEST Upkeep ${tag}`, slug: `zztest-upkeep-${tag}`, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    for (const [key, name, role, keys, scope] of [['owner', 'Olive Owner', 'admin', [], null], ['backup', 'Ben Backup', 'operator', ['operations.manage'], null], ['limited', 'Lia Limited', 'operator', ['operations.manage'], a.id], ['none', 'Noor Nokey', 'operator', ['audit.view'], null]] as const) {
      const email = `${key}@upkeep${tag}.test`; const id = await addUserToAgency({ agencyId: a.id, roleId: a.roles.agency_admin!, name, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope]);
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.7.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    }
    if (!(await db.query(`select 1 from agency where settings->'platform'->>'company' = 'true'`)).length) { madeCompany = true; await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', coalesce(settings->'platform', '{}') || '{"company":"true"}') where id = $1`, [agencyId]); }
    for (const t of ['exclusion_version', 'exclusion_source', 'upkeep_job', 'credential_link']) await db.query(`delete from ${t}`);
    await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('hiring_checks','Hiring checks','release','ZZTEST',false,0,now(),'ZZTEST') on conflict (key) do update set archived_at = null`); await db.query(`delete from pc_flag_rule where flag = 'hiring_checks'`); switches = await import('../../src/modules/platform-console/switches.js'); switches.forgetSwitches();
  }, 180_000);
  afterAll(async () => {
    vi.unstubAllGlobals(); if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was;
    for (const t of ['exclusion_version', 'exclusion_source', 'upkeep_job', 'credential_link']) await db?.query(`delete from ${t}`).catch(() => undefined);
    for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [Object.values(who).map((w) => w.id)]).catch(() => undefined);
    await db?.query(`delete from pc_flag where key = 'hiring_checks'`).catch(() => undefined); if (madeCompany) await db.query(`update agency set settings = settings #- '{platform,company}' where id = $1`, [agencyId]).catch(() => undefined);
    await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('refuses an Operator of one agency, and one without the permission, on every route', async () => {
    const routes: Array<[string, string, any?]> = [['GET', ROOT], ['POST', `${ROOT}/lists/sam/automatic`, { on: false }], ['POST', `${ROOT}/sam-key`, { key: KEY, made_on: today, account_ends_on: plus(today, 300) }], ['POST', `${ROOT}/sam-account`, { account_ends_on: plus(today, 300) }], ['POST', `${ROOT}/jobs/credential_links`, { owner_id: null, backup_id: null }], ['POST', `${ROOT}/jobs/credential_links/done`, {}], ['POST', `${ROOT}/links`, { url: 'https://x.test', new_url: null }]];
    for (const [as, why] of [['limited', 'limited to one agency'], ['none', 'does not have this permission']] as const) {
      for (const [method, path, payload] of routes) { const r = await call(as, method, path, payload); expect(r.status, `${as} ${path}`).toBe(403); expect(r.said).toContain(why); }
      const r = await send(as, 'sam', samName(0), samCsv()); expect(r.status).toBe(403); expect(r.said).toContain(why);
    }
    expect(await db.query(`select 1 from exclusion_version`)).toEqual([]); expect((await page()).owners.map((o: any) => o.label)).not.toContain('Lia Limited');
  }, 40_000);

  it('downloads, reminds and reports nothing while no agency has the checks, also when the flag was made', async () => {
    asked.mockClear(); await upkeep.refreshLists(true); await upkeep.remindUpkeep(); expect(asked).not.toHaveBeenCalled(); expect(await upkeep.upkeepFindings()).toEqual([]); expect((await page()).in_use).toBe(false); expect(await db.query(`select 1 from exclusion_source`)).toEqual([]);
    await db.query(`insert into pc_flag_rule (flag, scope, value, is_on) values ('hiring_checks','agency',$1,true)`, [agencyId]); switches.forgetSwitches(); expect((await page()).in_use).toBe(true);
    answer = () => new Response('', { status: 503 }); await upkeep.refreshLists(); expect(asked.mock.calls.map(([to]) => String(to))).toEqual(['https://oig.hhs.gov/exclusions/downloadables/UPDATED.csv']); expect((await upkeep.upkeepFindings()).length).toBeGreaterThan(0); asked.mockClear();
  }, 40_000);

  it('marks the job done when its list loads, and sets the next date', async () => {
    expect(await job('sam_file')).toMatchObject({ due_on: today, last_done_on: null, late: false }); const r = await send('owner', 'sam', samName(1), samCsv()); expect(r.status, r.said).toBe(200); expect(r.body).toEqual({ records: 2 });
    expect(await job('sam_file')).toMatchObject({ due_on: plus(today, 7), last_done_on: today, last_done_by: 'Olive Owner', late: false }); expect(await list('sam')).toMatchObject({ trouble: null, records: 2, loaded_by: 'Olive Owner', automatic: false });
    const month = new Date(`${today.slice(0, 7)}-15T12:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).toLowerCase(); const m = await send('backup', 'medical', `list-${month}-${today.slice(0, 4)}.csv`, 'Last Name,First Name,Middle Name,A/K/A,Address,Provider Type,License Number,Provider Number,Date of Suspension\nZEDWICK,ANN,,,1 MAIN ST,AIDE,,,1/2/2020'); expect(m.status, m.said).toBe(200);
    expect(await job('medical_file')).toMatchObject({ due_on: plus(today, 30), last_done_on: today, last_done_by: 'Ben Backup' }); expect((await call('owner', 'POST', `${ROOT}/jobs/sam_file/done`, {})).status).toBe(400);
  }, 40_000);

  it('refuses a bad or an older file, and keeps the last good list', async () => {
    const before = await db.query<{ id: string }>(`select id from exclusion_version where source = 'sam' and state = 'current'`); const done = await job('sam_file');
    for (const [name, data, why] of [[samName(0), '<html><body>Sign in</body></html>', 'web page'], [samName(0), 'One,Two\n1,2', 'columns'], [samName(0), '', 'empty'], [samName(3), samCsv('S'), 'older than the one in use'], [samName(1), samCsv(), 'already in use']] as const) { const r = await send('owner', 'sam', name, data); expect(r.status, why).toBe(400); expect(r.said).toContain(why); }
    expect(await db.query(`select id from exclusion_version where source = 'sam' and state = 'current'`)).toEqual(before); expect(await db.query(`select 1 from exclusion_version where state = 'loading'`)).toEqual([]); expect(await db.query(`select 1 from exclusion_record where version_id = $1`, [before[0]!.id])).toHaveLength(2); expect(await job('sam_file')).toEqual(done);
  }, 40_000);

  it('takes the ZIP file that SAM.gov gives', async () => {
    const r = await send('owner', 'sam', samName(0, 'ZIP'), zip(samName(0), samCsv('T'))); expect(r.status, r.said).toBe(200); expect(r.body).toEqual({ records: 2 });
  }, 40_000);

  it('saves the owner and the backup, who are two different Operators', async () => {
    const at = `${ROOT}/jobs/sam_file`; expect((await call('owner', 'POST', at, { owner_id: who.owner!.id, backup_id: who.owner!.id })).said).toContain('somebody else'); expect((await call('owner', 'POST', at, { owner_id: 'nobody', backup_id: null })).status).toBe(400);
    const r = await call('owner', 'POST', at, { owner_id: who.owner!.id, backup_id: who.backup!.id }); expect(r.status, r.said).toBe(200); expect(await job('sam_file')).toMatchObject({ owner_id: who.owner!.id, backup_id: who.backup!.id, due_on: plus(today, 7) });
  });

  it('reminds the owner on the day, and the backup too once it is late, once a day', async () => {
    const mails = async () => (await db.query<{ to: string }>(`select "to" from outbox_message where kind = 'operator_alert' and "to" = any($1::text[]) and subject like '%SAM.gov list%' order by "to"`, [[who.owner!.email, who.backup!.email]])).map((m) => m.to); const age = (days: number) => db.query(`update exclusion_version set loaded_at = now() - make_interval(days => $1) where source = 'sam' and state = 'current'`, [days]);
    await upkeep.remindUpkeep(); expect(await mails()).toEqual([]);
    await age(7); await upkeep.remindUpkeep(); expect(await mails()).toEqual([who.owner!.email]);
    await db.query(`update upkeep_job set reminded_on = null`); await age(10); expect(await job('sam_file')).toMatchObject({ late: true, due_on: plus(today, -3) }); await upkeep.remindUpkeep(); await upkeep.remindUpkeep(); expect(await mails()).toEqual([who.backup!.email, who.owner!.email, who.owner!.email]);
    expect((await upkeep.upkeepFindings()).find((f) => f.key === 'upkeep:sam_file')).toMatchObject({ severity: 3, assignee: who.owner!.id }); await age(0);
  }, 40_000);

  it('brings a changed link to the credential list, and takes it back', async () => {
    const { catalog } = await import('../../src/modules/workforce/lookups/lookups.js'); const [first] = (await page()).links; const uses = async (address: string) => (await catalog()).filter((i) => i.links.some((l) => l.url === address)).length; const next = 'https://moved.example.test/search'; expect(first.used).toBeGreaterThan(0); expect(await uses(first.url)).toBe(first.used);
    expect((await call('owner', 'POST', `${ROOT}/links`, { url: first.url, new_url: 'http://moved.example.test' })).status).toBe(400); expect((await call('owner', 'POST', `${ROOT}/links`, { url: 'https://unknown.example.test', new_url: next })).status).toBe(400);
    expect((await call('owner', 'POST', `${ROOT}/links`, { url: first.url, new_url: next })).status).toBe(200); expect([await uses(next), await uses(first.url)]).toEqual([first.used, 0]); expect((await page()).links[0]).toMatchObject({ url: first.url, new_url: next, by: 'Olive Owner' });
    expect((await call('owner', 'POST', `${ROOT}/links`, { url: first.url, new_url: null })).status).toBe(200); expect([await uses(next), await uses(first.url)]).toEqual([0, first.used]);
    expect((await call('owner', 'POST', `${ROOT}/jobs/credential_links/done`, {})).status).toBe(200); expect(await job('credential_links')).toMatchObject({ due_on: plus(today, 90), last_done_on: today, last_done_by: 'Olive Owner' });
  }, 40_000);

  const key = { key: KEY, made_on: '', account_ends_on: '' };
  it('asks for the password, tries the key first, and never gives it back', async () => {
    Object.assign(key, { made_on: today, account_ends_on: plus(today, 300) }); await db.query(`update exclusion_version set download_name = 'by-hand.csv' where source = 'sam' and state = 'current'`); expect((await call('owner', 'POST', `${ROOT}/lists/sam/automatic`, { on: true })).status).toBe(400);
    const first = await call('owner', 'POST', `${ROOT}/sam-key`, key); expect([first.status, first.body.code]).toEqual([403, 'confirm_identity']); expect(asked).not.toHaveBeenCalled(); expect((await call('owner', 'POST', '/api/console/confirm', { password: PASS })).status).toBeLessThan(300);
    answer = () => new Response('', { status: 403 }); const bad = await call('owner', 'POST', `${ROOT}/sam-key`, key); expect(bad.status).toBe(400); expect(bad.said).toContain('refused the key'); expect(bad.said).not.toContain(KEY); expect((await page()).sam.tested_at).toBeNull();
    answer = () => new Response(zip(samName(0), samCsv('U')), { status: 200 }); const ok = await call('owner', 'POST', `${ROOT}/sam-key`, key); expect(ok.status, ok.said).toBe(200); expect(asked.mock.calls.every(([to]) => String(to).startsWith('https://api.sam.gov/'))).toBe(true);
    const now = await page(); expect(now.sam).toMatchObject({ key_end: 'WXYZ', key_made_on: today, account_ends_on: plus(today, 300) }); expect(now.jobs.map((j: any) => j.key)).not.toContain('sam_file'); expect(now.jobs.find((j: any) => j.key === 'sam_key')).toMatchObject({ due_on: plus(today, 75) }); expect(now.jobs.find((j: any) => j.key === 'sam_account')).toMatchObject({ due_on: plus(today, 240) });
    const said = [ok.said]; for (const [method, path, payload] of [['GET', ROOT], ['GET', '/api/console/health'], ['GET', '/api/console/audit'], ['POST', `${ROOT}/sam-account`, { account_ends_on: plus(today, 350) }], ['POST', `${ROOT}/lists/sam/automatic`, { on: false }], ['POST', `${ROOT}/lists/sam/automatic`, { on: true }], ['POST', `${ROOT}/jobs/sam_key/done`, {}]] as Array<[string, string, any?]>) said.push((await call('owner', method, path, payload)).said);
    const [kept] = await db.query<{ key_sealed: string }>(`select key_sealed from exclusion_source where source = 'sam'`); expect(kept!.key_sealed).toBeTruthy(); for (const s of [...said, kept!.key_sealed, JSON.stringify(await db.query(`select * from pc_audit where target = 'sam'`))]) { expect(s).not.toContain(KEY); expect(s).not.toContain(encodeURIComponent(KEY)); } for (const s of said) expect(s).not.toContain(kept!.key_sealed);
  }, 60_000);

  it('tries a new key also when today’s file is already in use', async () => {
    await db.query(`update exclusion_version set download_name = $1 where source = 'sam' and state = 'current'`, [(await import('../../src/modules/workforce/exclusions/sources.js')).samFileName(new Date())]); asked.mockClear(); answer = () => new Response('', { status: 403 });
    const r = await call('owner', 'POST', `${ROOT}/sam-key`, { ...key, key: `ZZTEST-wrong-${tag}-0000` }); expect(asked).toHaveBeenCalled(); expect(r.status, r.said).toBe(400); expect((await page()).sam.key_end).toBe('WXYZ');
  });
});
