// The staff file and the HR role on a real database: who opens which file and what they read there, how a paper goes from the worker to HR, who decides, and that every opening is kept. Everyone is fictional.
import { PDFDocument } from '@cantoo/pdf-lib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the staff file and HR', () => {
  let app: any; let db: any; let engine: any; let agencyId = ''; let day = ''; let paper: Buffer; const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; h: Record<string, string> }> = {};
  const plus = (k: number) => new Date(Date.parse(`${day}T12:00:00Z`) + k * 864e5).toISOString().slice(0, 10);
  const call = async (as: string, method: string, path: string, payload?: any) => { const r = await app.inject({ method, url: `/api${path}`, headers: who[as]!.h, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() as any : null, said: r.body as string }; };
  const act = (as: string, name: string, input: unknown) => call(as, 'POST', `/actions/${name}`, input);
  const add = async (as: string, fields: Record<string, string>, file = true) => {
    const b = 'zzboundary'; const payload = Buffer.concat([...Object.entries(fields).map(([k, v]) => Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`)), ...(file ? [Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="zztest.pdf"\r\ncontent-type: application/pdf\r\n\r\n`), paper, Buffer.from('\r\n')] : []), Buffer.from(`--${b}--\r\n`)]);
    const r = await app.inject({ method: 'POST', url: '/api/workforce/my-file', headers: { ...who[as]!.h, 'content-type': `multipart/form-data; boundary=${b}` }, payload }); return { status: r.statusCode as number, body: r.json() as any };
  };
  const file = async (as: string, of: string) => (await call(as, 'GET', `/workforce/staff/${who[of]!.id}/file`)).body; const item = (f: any, title: string) => f.items.find((i: any) => i.title === title);
  const tasks = (as: string) => db.query(`select subject, description, description_rich::text as rich from o_task where agency_id = $1 and assignee_id = $2 and status not in ('done', 'cancelled') and deleted_at is null`, [agencyId, who[as]!.id]) as Promise<Array<{ subject: string }>>;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const a = await createAgency({ name: `ZZTEST Files ${tag}`, slug: `zztest-files-${tag}`, timezone: 'America/Los_Angeles' }); agencyId = a.id; let n = 0;
    for (const [key, name, role] of [['admin', 'Avery Admin', 'agency_admin'], ['hr', 'Harper Records', 'hr'], ['dir', 'Dana Director', 'executive_director'], ['sam', 'Sam Supervisor', 'supervisor'], ['lee', 'Lee Clinical', 'clinician'], ['nia', 'Nia Newhire', 'care_manager'], ['tia', 'Tia Trainee', 'trainee'], ['cole', 'Cole League', 'care_manager']] as const) {
      const email = `${key}@${tag}.test`; const id = await addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}` }, payload: { email, password: PASS } }); who[key] = { id, h: { cookie: [r.headers['set-cookie']].flat().map((c: unknown) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId, origin: 'http://localhost:5173' } };
    }
    await db.query(`update o_staff_profile set supervisor_id = $2 where agency_id = $1 and user_id = any($3::text[])`, [agencyId, who.sam!.id, [who.nia!.id, who.tia!.id]]);
    day = (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles'); const d = await PDFDocument.create(); d.addPage([300, 300]); paper = Buffer.from(await d.save());
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('opens a file to the person, their direct supervisor, HR and the director, and to nobody else', async () => {
    expect((await call('nia', 'GET', '/workforce/my-file')).body.reader).toBe('worker');
    for (const [as, reader] of [['hr', 'hr'], ['dir', 'hr'], ['admin', 'hr'], ['sam', 'supervisor']] as const) expect([as, (await file(as, 'nia')).reader]).toEqual([as, reader]);
    for (const as of ['lee', 'tia', 'cole']) expect([as, (await call(as, 'GET', `/workforce/staff/${who.nia!.id}/file`)).status]).toEqual([as, 403]);
    expect((await call('sam', 'GET', '/workforce/files')).body.files.map((f: any) => f.name).sort()).toEqual(['Nia Newhire', 'Tia Trainee']); expect((await call('hr', 'GET', '/workforce/files')).body.files).toHaveLength(7); expect((await call('cole', 'GET', '/workforce/files')).body.files).toEqual([]);
  });

  it('keeps members, their notes and their messages closed to HR, whatever is ticked for the role', async () => {
    const [role] = await db.query(`select id, permissions from role where agency_id = $1 and key = 'hr'`, [agencyId]); const { getObject } = await import('../../src/platform/registry.js'); const { lockOf } = await import('../../src/platform/staff-roles.js');
    const held = role.permissions as string[]; expect(held.filter((p) => ['care', 'clinical', 'foster', 'billing', 'exchange', 'crm'].includes(getObject(p.slice(0, p.lastIndexOf('.')))?.group ?? '') && !getObject(p.slice(0, p.lastIndexOf('.')))?.everyoneViews)).toEqual([]); expect(held).not.toContain('messaging.members');
    for (const p of ['member.view', 'note.view', 'notes.sign', 'phi.sensitive', 'care_plan.view', 'messaging.members']) expect(lockOf({ key: 'custom_1', based_on: 'hr' }, p)).toMatch(/HR works on staff files/);
    await db.query(`update role set permissions = permissions || array['member.view','note.view'] where id = $1`, [role.id]);
    const admin = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, who.admin!.id))!; const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Mona', last_name: 'Closedbook', date_of_birth: '1980-01-01', status: 'active' }, { system: true });
    await engine.createRecord(admin, 'task', { subject: 'ZZTEST Call Mona Closedbook', member_id: m.id, assignee_id: who.cole!.id, owner_id: who.cole!.id, status: 'open' }, { system: true });
    for (const o of ['member', 'note']) expect((await call('hr', 'POST', `/o/${o}/query`, { pageSize: 10 })).status).toBe(403);
    for (const path of ['/o/task/query', '/o/document/query', '/o/calendar_event/query']) expect((await call('hr', 'POST', path, { pageSize: 50 })).said).not.toContain('Closedbook');
  });

  it('takes a paper from the worker to HR and back, and names it in no task or notice', async () => {
    expect((await add('nia', { kind: 'credential', type: 'background_check' })).status).toBe(400); expect((await add('nia', { kind: 'credential', type: 'tb_test', done_on: plus(-3) })).status).toBe(400); expect((await add('nia', { kind: 'credential', type: 'professional_license' })).status).toBe(400);
    expect((await add('nia', { kind: 'credential', type: 'tb_test', done_on: plus(-3) }, false)).status).toBe(201);
    const made = await add('nia', { kind: 'document', type: 'agreement', title: 'ZZTEST offer letter' }); expect(made.status).toBe(201); expect(item(await file('nia', 'nia'), 'ZZTEST offer letter')).toMatchObject({ state: 'waiting', move: 'hr' });
    const line = await tasks('hr'); expect(line.map((t) => t.subject)).toContain('Look at a new item in the staff file of Nia Newhire'); expect(JSON.stringify(line)).not.toMatch(/offer letter|TB/); expect((await tasks('dir')).filter((t) => /staff file/.test(t.subject))).toEqual([]);
    expect((await act('sam', 'accept_file_document', { id: made.body.id })).status).toBe(403); expect((await act('nia', 'accept_file_document', { id: made.body.id })).status).toBe(403);
    expect((await act('hr', 'send_back_file_item', { kind: 'document', id: made.body.id, reason: 'The signature is missing' })).status).toBe(200); expect(item(await file('nia', 'nia'), 'ZZTEST offer letter')).toMatchObject({ state: 'returned', move: 'worker', words: 'Sent back: The signature is missing' });
    const notes = await db.query(`select title, body, link from notification where agency_id = $1 and user_id = $2`, [agencyId, who.nia!.id]); expect(notes.map((x: any) => x.title)).toContain('HR sent back an item in your staff file'); expect(JSON.stringify(notes)).not.toMatch(/offer letter|signature/);
    const again = await add('nia', { kind: 'document', type: 'agreement', title: 'ZZTEST offer letter' }); expect((await file('nia', 'nia')).items.filter((i: any) => i.title === 'ZZTEST offer letter')).toHaveLength(1);
    expect((await act('hr', 'accept_file_document', { id: again.body.id })).status).toBe(200); expect(item(await file('nia', 'nia'), 'ZZTEST offer letter').state).toBe('ok');
  });

  it('shows a supervisor what holds the person up, without health items and papers only HR reads', async () => {
    const seen = await file('sam', 'nia'); const text = JSON.stringify(seen); expect(text).not.toMatch(/TB test|offer letter|tb_test/); expect(seen.items.map((i: any) => i.title)).toContain('A health requirement'); expect(seen.sees.openings).toBe(false); expect(seen.earlier).toEqual([]);
    expect(item(await file('hr', 'nia'), 'TB test')).toMatchObject({ state: 'waiting', move: 'hr' });
  });

  it('lets nobody decide about their own file: HR’s goes to the director', async () => {
    const mine = await add('hr', { kind: 'document', type: 'policy', title: 'ZZTEST handbook' }); expect((await tasks('dir')).map((t) => t.subject)).toContain('Look at a new item in the staff file of Harper Records');
    expect((await act('hr', 'accept_file_document', { id: mine.body.id })).status).toBe(400); expect((await act('dir', 'accept_file_document', { id: mine.body.id })).status).toBe(200);
    const { hrPeople } = await import('../../src/modules/workforce/hr.js'); expect(await hrPeople(agencyId)).toEqual([who.hr!.id]); expect(await hrPeople(agencyId, who.hr!.id)).toEqual([who.dir!.id]);
    const { ensurePersonalCalendar } = await import('../../src/modules/scheduling/access.js'); const ctx = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, who.hr!.id))!; const cal = await ensurePersonalCalendar(ctx, who.hr!.id);
    const off = await engine.createRecord(ctx, 'calendar_event', { title: 'ZZTEST away', kind: 'out_of_office', calendar_id: cal.id, status: 'scheduled', approval_status: 'approved', start_at: `${plus(-1)}T00:00:00Z`, end_at: `${plus(2)}T00:00:00Z`, staff_id: who.hr!.id, organizer_id: who.hr!.id, owner_id: who.hr!.id }, { system: true });
    expect(await hrPeople(agencyId)).toEqual([who.dir!.id]); await engine.deleteRecord(ctx, 'calendar_event', off.id, { system: true });
  });

  it('gives the right to be a clinical supervisor to one person, by HR alone, and shows both supervisors by full name', async () => {
    const [sam] = await db.query(`select id from o_staff_profile where agency_id = $1 and user_id = $2`, [agencyId, who.sam!.id]); const right = async (key: string) => (await db.query(`select can_supervise from o_staff_profile where agency_id = $1 and user_id = $2`, [agencyId, who[key]!.id]))[0].can_supervise === true;
    await call('sam', 'PATCH', `/o/staff_profile/${sam.id}`, { can_supervise: true }); expect(await right('sam')).toBe(false); expect((await act('sam', 'set_clinical_supervisor_right', { user_id: who.sam!.id, on: true, license: 'LCSW 1' })).status).toBe(403); expect((await act('hr', 'set_clinical_supervisor_right', { user_id: who.hr!.id, on: true, license: 'LCSW 1' })).status).toBe(400);
    expect((await act('hr', 'set_clinical_supervisor_right', { user_id: who.lee!.id, on: true })).status).toBe(400); expect((await act('hr', 'change_supervisor_of_record', { supervisee_id: who.tia!.id, supervisor_id: who.lee!.id, kind: 'new', start_on: day, reason: 'New placement' })).status).toBe(400);
    expect((await act('hr', 'set_clinical_supervisor_right', { user_id: who.lee!.id, on: true, license: 'LMFT 99887' })).status).toBe(200); expect((await act('hr', 'change_supervisor_of_record', { supervisee_id: who.tia!.id, supervisor_id: who.lee!.id, kind: 'new', start_on: day, reason: 'New placement' })).status).toBe(200);
    const f = await file('sam', 'tia'); expect([f.direct.name, f.clinical.name]).toEqual(['Sam Supervisor', 'Lee Clinical']); expect((await call('hr', 'GET', '/workforce/files')).body.files.find((x: any) => x.name === 'Tia Trainee').clinical.name).toBe('Lee Clinical');
    expect((await act('hr', 'set_clinical_supervisor_right', { user_id: who.lee!.id, on: false })).said).toMatch(/Tia Trainee/);
  });

  it('keeps every opening, also through the person’s page, and shows the log to HR alone', async () => {
    const log = await act('hr', 'list_staff_file_openings', { user_id: who.nia!.id }); const names = log.body.openings.map((o: any) => o.name); for (const n of ['Nia Newhire', 'Harper Records', 'Dana Director', 'Avery Admin', 'Sam Supervisor']) expect(names).toContain(n);
    await call('sam', 'GET', `/workforce/staff/${who.tia!.id}`); expect((await act('hr', 'list_staff_file_openings', { user_id: who.tia!.id })).body.openings.map((o: any) => o.name)).toContain('Sam Supervisor');
    const own = (await file('hr', 'nia')).items.find((i: any) => i.title === 'ZZTEST offer letter'); await call('hr', 'GET', `/documents/${own.document_id}/content`); expect((await act('hr', 'list_staff_file_openings', { user_id: who.nia!.id })).body.openings.map((o: any) => o.what)).toContain('Opened ZZTEST offer letter');
    for (const as of ['sam', 'nia']) expect((await act(as, 'list_staff_file_openings', { user_id: who.nia!.id })).status).toBe(403); expect((await call('hr', 'GET', '/workforce/directory')).status).toBe(200);
  });

  it('lets a new hire who is not cleared add and open their own papers, and keeps the papers of a file out of everybody else’s documents', async () => {
    const { saveWorkforceSettings } = await import('../../src/modules/workforce/settings.js'); await saveWorkforceSettings(agencyId, { clearance: { on: true } }); expect((await call('nia', 'POST', '/o/document/query', { pageSize: 5 })).status).toBe(403);
    const mine = await add('nia', { kind: 'document', type: 'identification', title: 'ZZTEST permit' }); expect(mine.status).toBe(201); const id = item(await file('nia', 'nia'), 'ZZTEST permit').document_id;
    const open = (as: string) => call(as, 'GET', `/workforce/staff/${who.nia!.id}/file/${id}`); for (const as of ['nia', 'hr', 'dir']) expect([as, (await open(as)).status]).toEqual([as, 200]); for (const as of ['sam', 'cole', 'lee']) expect([as, (await open(as)).status < 300]).toEqual([as, false]);
    await saveWorkforceSettings(agencyId, { clearance: { on: false } }); expect((await call('sam', 'GET', `/documents/${id}/content`)).status).toBe(404); expect((await call('sam', 'GET', '/documents?q=zztest')).said).not.toContain(id); expect((await call('hr', 'GET', `/documents/${id}/content`)).status).toBe(200);
  });

  it('reminds of what runs out without naming it', async () => {
    const admin = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, who.hr!.id))!; await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: who.cole!.id, type: 'cpr', name: 'ZZTEST CPR card', expiry_date: plus(20) }, { system: true }); await engine.createRecord(admin, 'staff_document', { user_id: who.cole!.id, category: 'identification', title: 'ZZTEST work permit', expires_on: plus(-1) }, { system: true });
    await (await import('../../src/modules/workforce/service.js')).runWorkforceReminders();
    const told = async (key: string) => (await db.query(`select title, body, link from notification where agency_id = $1 and user_id = $2`, [agencyId, who[key]!.id])) as Array<{ title: string }>;
    expect((await told('cole')).map((x) => x.title)).toEqual(expect.arrayContaining(['An item in your staff file expires in 20 days', 'An item in your staff file has expired'])); expect((await told('hr')).map((x) => x.title)).toContain('An item in the staff file of Cole League has expired');
    expect(JSON.stringify([await told('cole'), await told('hr'), await tasks('cole')])).not.toMatch(/CPR|work permit/);
  });
});
