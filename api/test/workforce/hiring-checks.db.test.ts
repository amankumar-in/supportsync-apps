// Exclusion checks with saved proof, HR's decision, and licenses looked up on the official site, on a real database. Every person, list entry and page is fictional.
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('hiring checks', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let clock: typeof import('../../src/lib/clock.js'); let store: typeof import('../../src/modules/workforce/exclusions/store.js'); let check: typeof import('../../src/modules/workforce/exclusions/check.js'); let clearance: typeof import('../../src/modules/workforce/clearance.js');
  let agencyId: string; let otherId = ''; let day: string; let page: Buffer; let page2: Buffer; const tag = Date.now(); const who: Record<string, { id: string; h: Record<string, string> }> = {}; const PASS = 'violet-Harbor-lamp-1!'; let n = 0;
  const plus = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10); const compact = (d: string) => d.replaceAll('-', '');
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: `/api/workforce${path}`, headers: who[as]!.h, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode, body: String(r.headers['content-type']).includes('json') ? r.json() : null, raw: r.rawPayload as Buffer, said: r.statusCode >= 400 ? r.body as string : '' }; };
  const send = async (as: string, path: string, fields: Record<string, string>, files: Array<[string, string, Buffer]> = []) => {
    const b = 'zzboundary'; const payload = Buffer.concat([...Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)), ...files.flatMap(([name, type, data]) => [Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: ${type}\r\n\r\n`), data, Buffer.from('\r\n')]), Buffer.from(`--${b}--\r\n`)]);
    const r = await app.inject({ method: 'POST', url: `/api/workforce${path}`, headers: { ...who[as]!.h, 'content-type': `multipart/form-data; boundary=${b}` }, payload }); return { status: r.statusCode, body: r.json() as any, said: r.body as string };
  };
  const pdf = async (lines: string[]) => { const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica); const p = d.addPage([612, 792]); lines.forEach((l, i) => p.drawText(l, { x: 50, y: 740 - i * 20, size: 12, font: f })); return Buffer.from(await d.save()); };
  const words = async (bytes: Buffer) => (await (await import('../../src/modules/documents/text.js')).extractText(bytes, 'application/pdf'))?.text ?? '';
  const oigFile = (since: string, more: string[] = []) => ({ fileName: 'UPDATED.csv', sourceDate: new Date().toISOString(), bytes: new TextEncoder().encode(['LASTNAME,FIRSTNAME,MIDNAME,BUSNAME,GENERAL,SPECIALTY,UPIN,NPI,DOB,ADDRESS,CITY,STATE,ZIP,EXCLTYPE,EXCLDATE,REINDATE,WAIVERDATE,WVRSTATE', `"SAMPLEWOOD","OMAR","","","OTHER","AIDE","","0000000000","19800215","1 MAIN ST","RENO","NV","89501","1128a1","${compact(since)}","00000000","00000000",""`, ...more].join('\r\n')) });
  const loadAll = async () => {
    const take = (s: any, f: any) => store.takeList(s, f, { name: 'ZZTEST', automatic: false }).catch((e: Error) => { if (!/already in use/.test(e.message)) throw e; }); const t = new Date(); const doy = Math.floor((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 0)) / 864e5);
    await take('oig', oigFile(plus(day, -40)));
    await take('sam', { fileName: `SAM_Exclusions_Public_Extract_V2_${String(t.getUTCFullYear()).slice(2)}${String(doy).padStart(3, '0')}.CSV`, bytes: new TextEncoder().encode('Classification,Name,First,Middle,Last,City,State / Province,NPI,Exclusion Type,Active Date,Cross-Reference\nIndividual,,OMAR,,SAMPLEWOOD,RENO,NV,,Ineligible,01/02/2020,\nIndividual,,PIA,,RIVERSTONE,RENO,NV,,Ineligible,01/02/2020,') });
    await take('medical', { fileName: `list-${new Date(`${day.slice(0, 7)}-15T12:00:00Z`).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }).toLowerCase()}-${day.slice(0, 4)}.csv`, bytes: new TextEncoder().encode('Last Name,First Name,Middle Name,A/K/A,Address,Provider Type,License Number,Provider Number,Date of Suspension\nZEDWICK,ANN,,,1 MAIN ST,AIDE,,,1/2/2020') });
  };
  const flag = async (value: string) => { const s = await import('../../src/modules/platform-console/switches.js'); await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('hiring_checks','Hiring checks','release','ZZTEST',false,0,now(),'ZZTEST') on conflict (key) do update set archived_at = null`); await db.query(`insert into pc_flag_rule (flag, scope, value, is_on) values ('hiring_checks','agency',$1,true) on conflict do nothing`, [value]); (s as any).forgetSwitches?.(); (s as any).dropCache?.(); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    clock = await import('../../src/lib/clock.js'); store = await import('../../src/modules/workforce/exclusions/store.js'); check = await import('../../src/modules/workforce/exclusions/check.js'); clearance = await import('../../src/modules/workforce/clearance.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const a = await createAgency({ name: `ZZTEST Harbor ${tag}`, slug: `zztest-hire-${tag}`, timezone: 'America/Los_Angeles' }); const b = await createAgency({ name: `ZZTEST Other ${tag}`, slug: `zztest-hire2-${tag}`, timezone: 'America/Los_Angeles' }); agencyId = a.id; otherId = b.id;
    for (const [key, name, role, at] of [['admin', 'Avery Admin', 'agency_admin', a], ['nia', 'Nia Newhire', 'care_manager', a], ['omar', 'Omar Samplewood', 'care_manager', a], ['pia', 'Pia Riverstone', 'care_manager', a], ['long', 'Kai Lee Lakeview Stone', 'care_manager', a], ['other', 'Olga Other', 'agency_admin', b]] as const) {
      const email = `${key}@${tag}.test`; const id = await addUserToAgency({ agencyId: at.id, roleId: at.roles[role] ?? at.roles.agency_admin!, name, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, h: { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': at.id } };
    }
    day = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); page = await pdf(['License Type: Registered Nurse', 'Name: NEWHIRE, NIA', 'License Number: 654321', 'License Status: Current', `Expiration Date: ${plus(day, 400)}`]); page2 = await pdf(['Second page', 'Nothing here']);
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.query(`delete from pc_flag_rule where flag = 'hiring_checks'`).catch(() => undefined); await db?.query(`delete from pc_flag where key = 'hiring_checks'`).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const personOf = async (key: string) => (await call('admin', 'GET', `/exclusions/people/${who[key]!.id}`)).body; const clear = async (key: string, item: string) => (await clearance.clearanceFor(agencyId, [who[key]!.id])).get(who[key]!.id)!.missing.find((m) => m.key === item);

  it('does not exist for an agency without it, and then only for whoever may see it', async () => {
    expect((await call('admin', 'GET', '/exclusions')).status).toBe(404); await flag(agencyId); await expect.poll(async () => (await call('admin', 'GET', '/exclusions')).status, { timeout: 20_000, interval: 500 }).toBe(200);
    expect((await call('nia', 'GET', '/exclusions')).status).toBe(403); expect((await call('other', 'GET', '/exclusions')).status).toBe(404); expect((await call('nia', 'GET', '/lookups')).status).toBe(403);
  }, 40_000);
  it('says it could not check while a list is missing, and saves nothing', async () => {
    await db.query(`delete from exclusion_version`); const r = await call('admin', 'POST', `/exclusions/people/${who.nia!.id}/check`); expect(r.status, r.said).toBe(200); expect(r.body.map((x: any) => x.state)).toEqual(['could_not_check', 'could_not_check', 'could_not_check']); expect((await personOf('nia')).checks).toEqual([]);
  });
  it('passes a new hire with one press, with the proof saved, and pressing twice changes nothing', async () => {
    await loadAll(); const r = await call('admin', 'POST', `/exclusions/people/${who.nia!.id}/check`); expect(r.body.map((x: any) => x.state)).toEqual(['no_match', 'no_match', 'no_match']); const p = await personOf('nia'); expect(p.status).toBe('clear'); expect(p.checks.every((c: any) => c.files.length === 1)).toBe(true);
    const f = await call('admin', 'GET', `/exclusions/files/${p.checks[0].files[0].id}`); expect(f.raw.subarray(0, 5).toString()).toBe('%PDF-'); const t = await words(f.raw); for (const w of ['Nia Newhire', 'No match', 'Avery Admin']) expect(t).toContain(w); expect(t).toMatch(/not a government/i); expect(await clear('nia', 'oig')).toBeUndefined();
    expect((await call('other', 'GET', `/exclusions/files/${p.checks[0].files[0].id}`)).status).toBe(404); expect((await call('nia', 'GET', `/exclusions/files/${p.checks[0].files[0].id}`)).status).toBe(403);
    for (const method of ['DELETE', 'PATCH', 'PUT']) expect((await call('admin', method, `/exclusions/files/${p.checks[0].files[0].id}`, {})).status).toBe(404);
  }, 40_000);
  it('asks for the names first when a name can be parted in more than one way', async () => {
    expect((await call('admin', 'POST', `/exclusions/people/${who.long!.id}/check`)).said).toContain('Confirm the first and last name'); const s = await call('admin', 'POST', `/exclusions/people/${who.long!.id}/names`, { first: 'Kai', middle: 'Lee', last: 'Lakeview Stone', former: [], birth_date: '1990-01-01' }); expect(s.status, s.said).toBe(200);
    expect((await call('admin', 'POST', `/exclusions/people/${who.long!.id}/check`)).body[0].state).toBe('no_match'); expect((await call('admin', 'POST', `/exclusions/people/${who.admin!.id}/names`, { first: 'A', last: 'B', former: [] })).said).toContain('Another staff member');
  }, 40_000);

  it('holds a possible match for HR, tells HR once, and never names the strangers outside the proof', async () => {
    await call('admin', 'POST', `/exclusions/people/${who.omar!.id}/names`, { first: 'Omar', last: 'Samplewood', former: [], birth_date: '1991-05-05' }); const r = await call('admin', 'POST', `/exclusions/people/${who.omar!.id}/check`); expect(r.body.map((x: any) => x.state)).toEqual(['possible_match', 'possible_match', 'no_match']); await call('admin', 'POST', `/exclusions/people/${who.omar!.id}/check`);
    const p = await personOf('omar'); expect(p.status).toBe('on_hold'); expect(p.checks.filter((c: any) => c.result === 'possible_match')).toHaveLength(2); expect((await clear('omar', 'oig'))!.why).toMatch(/Possible match/);
    const tasks = await db.query<any>(`select * from o_task where agency_id = $1 and source_key like 'exclusion:%:review' and deleted_at is null`, [agencyId]); expect(tasks).toHaveLength(2); for (const [table, where] of [['o_task', ''], ['o_exclusion_screening', ''], ['notification', '']] as const) expect(JSON.stringify(await db.query(`select * from ${table} where agency_id = $1 ${where}`, [agencyId])), table).not.toMatch(/RENO|1980-02-15/);
  }, 40_000);
  it('closes every way around HR’s decision', async () => {
    const id = (await personOf('omar')).checks.find((c: any) => c.list === 'oig').id; expect((await call('admin', 'POST', `/screening/${id}/review`, { result: 'not_a_match', note: 'x' })).status).toBe(400); expect((await call('admin', 'POST', '/screening/round', { list: 'oig_leie', checked_on: day, user_ids: [who.omar!.id], evidence: 'x', list_date: day })).status).toBe(400);
    const edit = await app.inject({ method: 'PATCH', url: `/api/objects/exclusion_screening/records/${id}`, headers: who.admin!.h, payload: { result: 'clear' } }); expect(edit.statusCode).toBeGreaterThanOrEqual(400); expect((await personOf('omar')).status).toBe('on_hold');
    const s = (x: Record<string, string>, files: any[] = []) => send('admin', `/exclusions/checks/${id}/decision`, x, files); expect((await s({ result: 'not_a_match' })).status).toBe(400); expect((await s({ result: 'maybe', note: 'x' })).status).toBe(400); expect((await send('other', `/exclusions/checks/${id}/decision`, { result: 'not_a_match', note: 'x' })).status).toBe(404); expect((await send('omar', `/exclusions/checks/${id}/decision`, { result: 'not_a_match', note: 'x' })).status).toBe(403);
    // Nor by a new entry from the form of the record, which would clear somebody without a check and without proof.
    const engine = await import('../../src/platform/engine.js'); const admin = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, who.admin!.id))!; await expect(engine.createRecord(admin, 'exclusion_screening', { user_id: who.omar!.id, list: 'medi_cal_suspended', checked_on: day, result: 'clear' })).rejects.toThrow(/saves proof/);
  }, 40_000);
  it('clears the person when HR decided both, and keeps the reason in a new proof', async () => {
    for (const c of (await personOf('omar')).checks.filter((x: any) => x.result === 'possible_match')) { const r = await send('admin', `/exclusions/checks/${c.id}/decision`, { result: 'not_a_match', note: 'Another date of birth' }, c.needs_page ? [['page.pdf', 'application/pdf', page]] : []); expect(r.status, r.said).toBe(200); }
    const p = await personOf('omar'); expect(p.status).toBe('clear'); const c = p.checks.find((x: any) => x.list === 'oig'); const kept = c.files.find((f: any) => f.kind === 'decision'); const t = await words((await call('admin', 'GET', `/exclusions/files/${kept.id}`)).raw); for (const w of ['Another date of birth', 'Not the same person', 'Avery Admin', 'SAMPLEWOOD']) expect(t).toContain(w);
  }, 60_000);
  it('blocks a confirmed match, which only a director can correct, and a clean check never lifts it', async () => {
    await call('admin', 'POST', `/exclusions/people/${who.pia!.id}/check`); const c = (await personOf('pia')).checks.find((x: any) => x.result === 'possible_match'); expect(c.list).toBe('sam'); expect((await send('admin', `/exclusions/checks/${c.id}/decision`, { result: 'confirmed_match', note: 'Same person' }, [['a.pdf', 'application/pdf', page]])).body.status).toBe('blocked');
    await call('admin', 'POST', `/exclusions/people/${who.pia!.id}/names`, { first: 'Pia', last: 'Elsewhere', former: [] }); await call('admin', 'POST', `/exclusions/people/${who.pia!.id}/check`); expect((await personOf('pia')).status).toBe('blocked'); expect((await clear('pia', 'sam'))!.why).toMatch(/Confirmed match/);
  }, 40_000);
  it('takes a page by hand only with the page, never for Medi-Cal, and never a wrong kind of file', async () => {
    const at = `/exclusions/people/${who.nia!.id}/by-hand`; expect((await send('admin', at, { list: 'oig', result: 'no_match' })).status).toBe(400); expect((await send('admin', at, { list: 'medical', result: 'no_match' }, [['a.pdf', 'application/pdf', page]])).status).toBe(400); expect((await send('admin', at, { list: 'oig', result: 'no_match' }, [['a.txt', 'text/plain', Buffer.from('hello')]])).status).toBe(400); expect((await send('nia', at, { list: 'oig', result: 'no_match' }, [['a.pdf', 'application/pdf', page]])).status).toBe(403);
    const ok = await send('admin', at, { list: 'oig', result: 'no_match' }, [['a.pdf', 'application/pdf', page]]); expect(ok.status, ok.said).toBe(200); const c = (await personOf('nia')).checks.find((x: any) => x.list === 'oig'); expect(c.files.map((f: any) => f.kind)).toEqual(['record', 'page']);
    const all = await call('admin', 'GET', `/exclusions/people/${who.nia!.id}/proof`); expect((await PDFDocument.load(all.raw)).getPageCount()).toBeGreaterThanOrEqual(5);
  }, 40_000);
  it('checks everybody once, also when pressed twice', async () => {
    const [a, b] = await Promise.all([call('admin', 'POST', '/exclusions/everyone'), call('admin', 'POST', '/exclusions/everyone')]); expect(a.body.id).toBe(b.body.id); await expect.poll(async () => (await call('admin', 'GET', '/exclusions')).body.run.finished_at, { timeout: 40_000, interval: 300 }).toBeTruthy();
    const { run } = (await call('admin', 'GET', '/exclusions')).body; expect(run.done).toBe(run.total); expect(run.results[who.pia!.id].status).toBe('blocked'); expect(run.results[who.omar!.id].status).toBe('clear');
  }, 60_000);

  const look = (fields: Record<string, string>, files: any[] = [], as = 'admin') => send(as, '/lookups', { userId: who.nia!.id, ...fields }, files); const P: any = () => ['page.pdf', 'application/pdf', page]; const rowFor = async (id: string) => (await call('admin', 'GET', '/lookups')).body.credentials.find((c: any) => c.id === id);
  it('is Current only with the page, and adding the page later keeps one record and what was typed', async () => {
    const base = { item: 'rn', answer: 'current', number: '654321', expires: plus(day, 400) }; expect((await look(base, [], 'nia')).status).toBe(403); expect((await send('other', '/lookups', { ...base, userId: who.nia!.id })).status).toBe(404); expect((await look({ ...base, number: '' })).status).toBe(400);
    const r = await look(base); expect(r.body, r.said).toMatchObject({ state: 'missing_evidence' }); const [c] = await db.query<any>(`select * from o_staff_credential where id = $1`, [r.body.id]); expect(c).toMatchObject({ verification_status: 'not_verified', license_type: expect.any(String) }); expect(c.document_id).toBeNull();
    const later = await send('admin', `/lookups/${r.body.id}/proof`, {}, [P()]); expect(later.body).toEqual({ id: r.body.id, state: 'current' }); expect(await rowFor(r.body.id)).toMatchObject({ number: '654321', state: 'current', expires_on: plus(day, 400) }); expect(await db.query(`select 1 from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, who.nia!.id])).toHaveLength(1);
    const pageId = (await rowFor(r.body.id)).check.pages[0].id; // Kept as it came. What is handed out is a copy with the mark that the app puts on every PDF it gives.
    const [kept] = await db.query<any>(`select sha256 from o_document where id = $1`, [pageId]); expect(kept.sha256).toBe(createHash('sha256').update(page).digest('hex')); const opened = await call('admin', 'GET', `/lookups/pages/${pageId}`); expect(opened.status).toBe(200); expect(opened.raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await call('other', 'GET', `/lookups/pages/${pageId}`)).status).toBe(404); expect((await call('nia', 'GET', `/lookups/pages/${pageId}`)).status).toBe(403);
  }, 40_000);
  it('needs two different pages for a substance use counselor', async () => {
    const r = await look({ item: 'sud', answer: 'current', number: 'C1', expires: plus(day, 300) }, [P(), P()]); expect(r.body.state).toBe('missing_evidence'); expect((await send('admin', `/lookups/${r.body.id}/proof`, {}, [['two.pdf', 'application/pdf', page2]])).body.state).toBe('current');
  }, 40_000);
  it('keeps no file of a TB test, fingerprints or a background check', async () => {
    for (const item of ['tb', 'finger', 'back']) { const f = { item, done: plus(day, -3), ...(item === 'back' ? { clearedToStart: 'yes' } : {}) }; expect((await look(f, [P()])).status, item).toBe(400); const r = await look(f); expect(r.body, r.said).toMatchObject({ state: 'done' }); expect((await send('admin', `/lookups/${r.body.id}/proof`, {}, [P()])).status).toBe(400); }
    expect((await send('admin', '/lookups/read', { userId: who.nia!.id, item: 'tb' }, [P()])).status).toBe(400); expect((await look({ item: 'back', done: day })).status).toBe(400); expect(await clear('nia', 'background')).toBeUndefined();
  }, 40_000);
  it('holds a license with discipline until HR decides with a reason', async () => {
    const r = await look({ item: 'rn', answer: 'discipline', number: '654321', expires: plus(day, 400) }, [P()]); expect(r.body.state).toBe('hr_review'); const { credentialGate } = await import('../../src/modules/workforce/checks.js'); const gate = async () => (credentialGate as any)(agencyId, who.nia!.id, 'schedule'); expect((await gate()).allowed).toBe(false);
    expect((await app.inject({ method: 'DELETE', url: `/api/objects/staff_credential/records/${r.body.id}`, headers: who.admin!.h })).statusCode).toBeGreaterThanOrEqual(400); expect((await rowFor(r.body.id))?.state).toBe('hr_review');
    // A newer check that finds nothing wrong does not lift the hold: only HR does.
    const again = await look({ item: 'rn', answer: 'current', number: '654321', expires: plus(day, 400) }, [P()]); expect(again.body.id).toBe(r.body.id); expect(again.body.state).toBe('hr_review'); expect((await gate()).allowed).toBe(false);
    expect((await call('admin', 'POST', `/lookups/${r.body.id}/decision`, { result: 'yes', note: ' ' })).status).toBe(400); expect((await call('admin', 'POST', `/lookups/${r.body.id}/decision`, { result: 'no', note: 'Open case' })).body.state).toBe('cannot_work'); expect((await gate()).allowed).toBe(false); expect((await call('admin', 'POST', `/lookups/${r.body.id}/decision`, { result: 'yes', note: 'Old case, closed' })).body.state).toBe('cleared_by_hr'); expect((await gate()).allowed).toBe(true);
    expect((await call('admin', 'GET', `/lookups/${r.body.id}/history`)).body.checks).toHaveLength(3);
  }, 40_000);
  it('reads a page on its own server, and only as a suggestion', async () => {
    const r = await send('admin', '/lookups/read', { userId: who.nia!.id, item: 'rn' }, [P()]); expect(r.body, r.said).toMatchObject({ readable: true, number: '654321', expires: plus(day, 400), name: true }); expect((await send('admin', '/lookups/read', { userId: who.omar!.id, item: 'rn' }, [P()])).body.name).toBe(false);
  }, 40_000);
  it('gives one PDF of everything, without the health and background items', async () => {
    const r = await call('admin', 'GET', `/lookups/people/${who.nia!.id}/proof`); const t = await words(r.raw); expect(t).toMatch(/654321/); expect(t).not.toMatch(/TB test|fingerprint|background/i); expect((await PDFDocument.load(r.raw)).getPageCount()).toBeGreaterThanOrEqual(4); expect((await call('other', 'GET', `/lookups/people/${who.nia!.id}/proof`)).status).toBe(404);
  }, 40_000);
  it('keeps the list in use when a new file is not a list', async () => {
    const was = (await store.currentVersions()).oig!; await expect(store.takeList('oig', { fileName: 'UPDATED.csv', bytes: new TextEncoder().encode('<html>'), sourceDate: new Date().toISOString() } as any, { name: 'x', automatic: false })).rejects.toThrow(); expect((await store.currentVersions()).oig!.id).toBe(was.id); expect(await db.query(`select 1 from exclusion_version where state = 'loading'`)).toEqual([]);
  });
  it('says Expires soon in the last 60 days and Expired from the day after', async () => {
    const r = await look({ item: 'rn', answer: 'current', number: '654321', expires: plus(day, 60) }, [P()]); expect(r.body.state).toBe('expires_soon'); const { lookupList } = await import('../../src/modules/workforce/lookups/lookups.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ctx = (await ctxForUser(agencyId, who.admin!.id))!;
    const at = async (days: number) => { clock.setClockOffset(days * 864e5); try { return (await lookupList(ctx)).credentials.find((c) => c.id === r.body.id)!.state; } finally { clock.setClockOffset(0); } }; expect([await at(60), await at(61)]).toEqual(['expires_soon', 'expired']);
  }, 40_000);
  it('repeats by itself when a month has passed, and does not ask again about an entry HR settled', async () => {
    const p = await personOf('omar');
    clock.setClockOffset(31 * 864e5); await db.query(`update exclusion_version set source_date = source_date + interval '31 days' where state = 'current'`); await check.recheckDue(); await db.query(`update exclusion_version set source_date = source_date - interval '31 days' where state = 'current'`); clock.setClockOffset(0);
    const later = await personOf('omar'); expect(later.checks.length).toBeGreaterThan(p.checks.length); expect(later.status).toBe('clear'); expect(later.checks[0].checked_by).toBe('SupportSync');
  }, 60_000);
  void otherId;
});
