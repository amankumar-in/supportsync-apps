// The import service through the real database: matching, checking, duplicates, saving, undo, and who may do it. Every person is fictional.
import { cinKey } from '../cin.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('imports', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let svc: typeof import('../../src/modules/imports/service.js'); let admin: Ctx; let intake: Ctx; let cm: Ctx; let agencyId: string; let roles: Record<string, string>;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const n = async (object: string, where = 'true') => (await db.query<{ n: number }>(`select count(*)::int as n from o_${object} where agency_id = $1 and deleted_at is null and ${where}`, [agencyId]))[0]!.n;
  /** Reads the rows, matches, checks. */
  const ready = async (ctx: Ctx, object: string, text: string, columns: Record<string, unknown> = {}, set: Record<string, unknown> = {}) => {
    const { import_id: id } = await act(ctx, 'start_import', { object, text }); const v = await act(ctx, 'get_import', { import_id: id });
    await act(ctx, 'set_import_columns', { import_id: id, mapping: v.batch.mapping.map((m: any) => ({ ...m, ...((columns[m.column] as object) ?? {}) })), ...set }); await act(ctx, 'check_import', { import_id: id }); await svc.drainImports(); return id as string;
  };
  const rows = async (ctx: Ctx, id: string) => (await act(ctx, 'list_import_rows', { import_id: id })).rows as any[]; const batch = async (id: string) => (await act(admin, 'get_import', { import_id: id })).batch;
  const run = async (ctx: Ctx, id: string) => { await act(ctx, 'run_import', { import_id: id }); await svc.drainImports(); return batch(id); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zz-import-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); svc = await import('../../src/modules/imports/service.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-import-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Import Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles;
    const person = async (name: string, key: string) => (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: roles[key]!, name, email: `${key}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    admin = await person('ZZTEST Avery', 'agency_admin'); intake = await person('ZZTEST Ira', 'intake_coordinator'); cm = await person('ZZTEST Ana', 'care_manager');
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('takes a health fair sheet: maps, asks, fixes, decides on duplicates, imports and undoes', async () => {
    const old = await engine.createRecord(admin, 'lead', { source: 'phone_call', first_name: 'ZZTEST Old', last_name: 'Friend', email: 'old@example.test', phone: '(805) 555-0170' });
    const text = ['First name,Surname,E-mail,Cell,Preferred language,Shoe size', 'ZZTEST Ana,Lima,ana@example.test,805-555-0171,Span.,7', 'ZZTEST Bo,Reyes,bo@example.test,12,English,8', 'ZZTEST Old,Friend,old@example.test,805-555-0170,English,9', '"ZZTEST ""Cy""","O\'Dell, Jr",cy@example.test,805-555-0173,English,'].join('\n');
    const { import_id: id } = await act(intake, 'start_import', { object: 'lead', text }); let v = await act(intake, 'get_import', { import_id: id }); const by = (c: string) => v.columns.find((x: any) => x.column === c);
    expect([by('Surname').map[0].field, by('E-mail').map[0].field, by('Shoe size').map[0].field]).toEqual(['last_name', 'email', null]); const lang = by('Preferred language'); expect(lang.words.find((w: any) => w.word === 'Span.')).toMatchObject({ suggested: 'spanish', count: 1 });
    const mapping = v.batch.mapping.map((m: any) => (m.column === 'Cell' ? { ...m, field: 'phone' } : m)); v = await act(intake, 'set_import_columns', { import_id: id, mapping }); expect(v.problems).toContain('Required: Source.'); v = await act(intake, 'set_import_columns', { import_id: id, same: { source: 'outreach_event' } }); expect(v.problems).toEqual([]); await act(intake, 'check_import', { import_id: id }); await svc.drainImports(); let r = await rows(intake, id);
    // A word nobody matched stops the row. It is not guessed, though it was suggested.
    expect(r.map((x) => x.state)).toEqual(['error', 'error', 'duplicate', 'create']); expect(r[0].issues[0].message).toContain('“Span.” is not matched'); expect(r[1].issues[0]).toMatchObject({ field: 'phone', column: 'Cell' }); expect(r[2].candidates[0]).toMatchObject({ id: old.id }); expect(await n('lead')).toBe(1);
    await act(intake, 'set_import_columns', { import_id: id, mapping: mapping.map((m: any) => (m.column === 'Preferred language' ? { ...m, values: { ...m.values, 'Span.': 'spanish' } } : m)) }); await act(intake, 'check_import', { import_id: id }); await svc.drainImports();
    expect((await act(intake, 'fix_import_row', { import_id: id, row: 2, values: { Cell: '805-555-0172' } })).state).toBe('create'); await act(intake, 'decide_import_rows', { import_id: id, rows: [3], decision: 'update', record_id: old.id }); r = await rows(intake, id); expect(r[2].state).toBe('update');
    const done = await run(intake, id); expect(done).toMatchObject({ status: 'done', counts: { created: 3, updated: 1 } }); expect(await n('lead')).toBe(4); expect(await n('lead', `last_name = 'O''Dell, Jr'`)).toBe(1); expect((await engine.getRecord(admin, 'lead', old.id)).language ?? (await engine.getRecord(admin, 'lead', old.id)).spoken_language).toBe('english');
    const shown = (await rows(intake, id))[0]; expect(shown.record).toMatchObject({ phone: '+18055550171' }); expect(shown.record.language ?? shown.record.spoken_language).toBe('spanish');
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 order by created_at desc limit 1`, [agencyId, intake.user.id]); expect(`${note!.title} ${note!.body}`).toMatch(/3 added, 1 updated, 0 failed/); expect(`${note!.title} ${note!.body}`).not.toContain('ZZTEST');
    // One of the new leads is worked on, so an undo leaves it alone and says why.
    const [ana] = await db.query<{ id: string }>(`select id from o_lead where agency_id = $1 and email = 'ana@example.test'`, [agencyId]); await engine.updateRecord(admin, 'lead', ana!.id, { last_name: 'Changed' });
    await expect(act(intake, 'undo_import', { import_id: id })).rejects.toThrow('delete'); await act(admin, 'undo_import', { import_id: id }); await svc.drainImports(); expect(await batch(id)).toMatchObject({ status: 'undone', undo_result: { undone: 3, kept: 1 } }); expect(await n('lead')).toBe(2);
    const kept = (await rows(admin, id)).find((x) => x.state === 'kept'); expect(kept.issues[0].message).toContain('Changed by ZZTEST Avery');
  });

  it('never joins members on name and birth date, and reads dates only as confirmed', async () => {
    await engine.createRecord(admin, 'member', { first_name: 'ZZTEST John', last_name: 'Avila', date_of_birth: '1980-04-03', cin: '91234567A' });
    const { import_id: ask } = await act(admin, 'start_import', { object: 'member', text: 'First name,Last name,DOB\nZZTEST Amb,Iguous,03/04/1980' }); expect((await act(admin, 'get_import', { import_id: ask })).problems.join()).toContain('Date format is required'); await expect(act(admin, 'check_import', { import_id: ask })).rejects.toThrow('Date format');
    const id = await ready(admin, 'member', 'First name,Last name,DOB,CIN\nZZTEST John,Avila,03/04/1980,\nZZTEST John,Avila,03/04/1980,91234567A\nZZTEST New,Person,01/02/1990,92345678B\nZZTEST Same,Number,01/02/1991,92345678B', { DOB: { date_order: 'dmy' } });
    const r = await rows(admin, id); expect(r.map((x) => x.state)).toEqual(['duplicate', 'duplicate', 'create', 'error']); expect(r[3].issues[0].message).toContain('the same value is in row 4');
    await expect(act(admin, 'decide_import_rows', { import_id: id, rows: [1], decision: 'update' })).rejects.toThrow('Choose the record'); await expect(act(admin, 'decide_import_rows', { import_id: id, rows: [2], decision: 'create' })).rejects.toThrow('same unique number'); expect((await act(admin, 'decide_import_rows', { import_id: id, rows: null, decision: 'skip' })).changed).toBe(2);
    expect((await run(admin, id)).counts).toEqual({ created: 1, skip: 2, error: 1 }); expect(await n('member')).toBe(2);
  });

  it('asks about the same person twice in one file, and never drops a row because of its own neighbors', async () => {
    const id = await ready(admin, 'lead', 'First name,Last name,Phone,Source\nZZTEST Twin,Kim,805-555-0190,Walk-in\nZZTEST Twin,Kim,805-555-0190,Walk-in\nZZTEST Twin,Kimm,805-555-0191,Walk-in'); const r = await rows(admin, id); expect(r.map((x) => x.state)).toEqual(['create', 'duplicate', 'create']); expect(r[1].issues[0].message).toBe('Same name and phone as row 2.');
    await act(admin, 'decide_import_rows', { import_id: id, rows: [2], decision: 'create' }); expect((await run(admin, id)).counts).toEqual({ created: 3 });
  });

  it('tells of a member outside the caseload only when the row already says who it is, and never by name', async () => {
    await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Hidden', last_name: 'Person', date_of_birth: '1977-07-27', phone: '8055550199' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    await db.query(`update role set record_access = 'own', permissions = permissions || array['data.import', 'member.import', 'member.create', 'member.edit'] where id = $1`, [roles.care_manager]); const own = (await ctxForUser(agencyId, cm.user.id))!;
    const id = await ready(own, 'member', 'First name,Last name,DOB,Phone\nZZTEST Hidden,Person,01/22/1990,805-555-0198\nZZTEST Other,Someone,01/23/1991,805-555-0199\nZZTEST Hidden,Person,07/27/1977,805-555-0197'); const r = await rows(own, id);
    expect(r.map((x) => x.state)).toEqual(['create', 'create', 'duplicate']); expect(r[2].candidates).toEqual([expect.objectContaining({ name: 'A member you cannot open', reasons: ['Same name and date of birth'] })]); expect(JSON.stringify(r.slice(0, 2))).not.toContain('cannot open');
  });

  it('shows what an update would change', async () => {
    const old = await engine.createRecord(admin, 'lead', { source: 'phone_call', first_name: 'ZZTEST Dot', last_name: 'Marsh' }); const id = await ready(admin, 'lead', 'First name,Last name,Phone,DOB,Source\nZZTEST Dot,Marsh,805-555-0195,03/24/1988,Phone call'); expect((await rows(admin, id))[0].state).toBe('duplicate');
    expect((await act(admin, 'compare_import_row', { import_id: id, row: 1, record_id: old.id })).changed.sort()).toEqual(['date_of_birth', 'phone']);
  });

  it('takes an export back after an edit, changing only what changed', async () => {
    const org = await engine.createRecord(admin, 'organization', { name: 'ZZTEST Clinic, Inc', type: 'hospital' }); const c = await engine.createRecord(admin, 'contact', { first_name: 'ZZTEST Dee', last_name: 'Poe', organization_id: org.id, phone: '8055550180', tags: ['a', 'b'] }); await engine.createRecord(admin, 'contact', { first_name: 'ZZTEST Eve', last_name: 'Fox', organization_id: org.id });
    const csv = await exported(admin, 'contact'); expect(csv.split('\n')[0]).toMatch(/Record ID$/);
    const id = await ready(admin, 'contact', csv.replace('Poe', 'Poet').replace(/^\uFEFF/, ''), {}, { mode: 'update', match_field: 'id' }); expect((await rows(admin, id)).map((x) => [x.state, x.changed])).toEqual(expect.arrayContaining([['update', ['last_name']], ['same', []]]));
    const b = await run(admin, id); expect(b.counts).toEqual({ updated: 1, same: 1 }); expect(await engine.getRecord(admin, 'contact', c.id)).toMatchObject({ last_name: 'Poet', organization_id: org.id, tags: ['a', 'b'] });
    await act(admin, 'undo_import', { import_id: id }); await svc.drainImports(); expect((await engine.getRecord(admin, 'contact', c.id)).last_name).toBe('Poe');
  });

  it('keeps to the person’s role and agency', async () => {
    await expect(act(cm, 'start_import', { object: 'member', text: 'First name\nZZTEST' })).rejects.toThrow(); await expect(act(intake, 'start_import', { object: 'payer', text: 'Name\nZZTEST' })).rejects.toThrow('does not allow'); await expect(act(admin, 'start_import', { object: 'claim', text: 'Name\nZZTEST' })).rejects.toThrow('cannot be imported');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const other = await createAgency({ name: 'ZZTEST Other', slug: `zztest-other-${Date.now()}` }); const stranger = (await ctxForUser(other.id, await addUserToAgency({ agencyId: other.id, roleId: other.roles.agency_admin!, name: 'ZZTEST Stranger', email: `s${Date.now()}@example.test`, password: 'violet-Harbor-lamp-1!' })))!;
    const { import_id: id } = await act(admin, 'start_import', { object: 'lead', text: 'First name\nZZTEST' }); for (const [a, i] of [['get_import', {}], ['list_import_rows', {}], ['run_import', {}], ['undo_import', {}]] as const) await expect(act(stranger, a, { import_id: id, ...i })).rejects.toThrow('Import not found');
  });

  it('adds staff, appointments and charges the way their screens do', async () => {
    const id = await ready(admin, 'staff', 'Name,Email,Role,Start date\nZZTEST Nia Nurse,nia@example.test,Nurse,2026-01-05\nZZTEST Bad Role,bad@example.test,Wizard,2026-01-05'); expect((await rows(admin, id)).map((x) => x.state)).toEqual(['create', 'error']); expect((await run(admin, id)).counts).toEqual({ created: 1, error: 1 }); await expect(act(admin, 'undo_import', { import_id: id })).rejects.toThrow('Deactivate them');
    const [m] = await db.query<{ number: string }>(`select number from o_member where agency_id = $1 and cin__match = '${await cinKey(agencyId, '91234567A')}'`, [agencyId]);
    const visits = await ready(admin, 'calendar_event', `Member,Start date and time,Duration (minutes),Staff\n${m!.number},01/15/2024 2:30 PM,45,ZZTEST Ana\n"Avila, ZZTEST John",01/16/2024 2:30 PM,45,ZZTEST Ana`); const r = await rows(admin, visits); expect(r.map((x) => x.state)).toEqual(['create', 'error']); expect(r[1].issues[0].message).toContain('A name does not identify a member');
    const sent = async () => (await db.query<{ n: number }>(`select count(*)::int as n from outbox_message where agency_id = $1 and coalesce(meta->>'staff', '') <> 'true'`, [agencyId]))[0]!.n; const before = await sent(); expect((await run(admin, visits)).counts).toEqual({ created: 1, error: 1 }); expect(await sent()).toBe(before);
    const [v] = await db.query<{ start_at: Date; end_at: Date; use_default_reminders: boolean }>(`select start_at, end_at, use_default_reminders from o_calendar_event where agency_id = $1 and kind = 'appointment'`, [agencyId]); expect([v!.start_at.toISOString(), v!.end_at.toISOString(), v!.use_default_reminders]).toEqual(['2024-01-15T22:30:00.000Z', '2024-01-15T23:15:00.000Z', false]);
  });

  it('updates every record of a filtered list after a check, and puts them back', async () => {
    const make = (name: string, city: string) => engine.createRecord(admin, 'organization', { name, city }); const a = await make('ZZTEST Mass A', 'Goleta'); await make('ZZTEST Mass B', 'Goleta'); await make('ZZTEST Mass C', 'Lompoc'); const other = await make('ZZTEST Mass D', 'Santa Maria');
    const list = { filters: [{ field: 'name', op: 'contains', value: 'ZZTEST Mass' }, { field: 'city', op: 'ne', value: 'Santa Maria' }] };
    const { import_id: id } = await act(admin, 'start_mass_update', { object: 'organization', list, set: { city: 'Lompoc' } }); await svc.drainImports(); const v = await act(admin, 'get_import', { import_id: id });
    expect(v.batch).toMatchObject({ source: 'list', status: 'ready', counts: { update: 2, same: 1 } }); expect(v.set).toEqual([{ key: 'city', value: 'Lompoc', name: null }]); expect((await rows(admin, id)).map((r) => r.record._name).sort()).toEqual(['ZZTEST Mass A', 'ZZTEST Mass B', 'ZZTEST Mass C']); expect((await engine.getRecord(admin, 'organization', a.id)).city).toBe('Goleta');
    expect((await run(admin, id)).counts).toEqual({ updated: 2, same: 1 }); expect((await engine.getRecord(admin, 'organization', a.id)).city).toBe('Lompoc'); expect((await engine.getRecord(admin, 'organization', other.id)).city).toBe('Santa Maria');
    await act(admin, 'undo_import', { import_id: id }); await svc.drainImports(); expect((await engine.getRecord(admin, 'organization', a.id)).city).toBe('Goleta');
    await expect(act(admin, 'start_mass_update', { object: 'organization', list, set: { name: null } })).rejects.toThrow('required'); await expect(act(admin, 'start_mass_update', { object: 'service_line', list: {}, set: { units: 1 } })).rejects.toThrow('cannot be changed'); await expect(act({ ...admin, can: (p: string) => p !== 'data.bulk_edit' && admin.can(p) } as Ctx, 'start_mass_update', { object: 'organization', list, set: { city: 'X' } })).rejects.toThrow('does not allow');
  });

  it('checks an imported charge like one that is typed, and makes no claim', async () => {
    const [m] = await db.query<{ number: string }>(`select number from o_member where agency_id = $1 and cin__match = '${await cinKey(agencyId, '91234567A')}'`, [agencyId]); const claims = await n('claim');
    const id = await ready(admin, 'service_line', `Member,Date of service,Procedure code,Modifier 1,Units\n${m!.number},01/15/2026,G9012,U2,1\n${m!.number},01/15/2026,ZZ999,,1\n${m!.number},01/15/2094,G9012,U2,1\n${m!.number},01/15/2024,G9012,U2,1`); const r = await rows(admin, id);
    expect(r.map((x) => x.state)).toEqual(['create', 'error', 'error', 'error']); expect(r[1].issues[0].message).toContain('not in the code library'); expect(r[2].issues[0].message).toContain('future'); expect(r[3].issues[0].message).toContain('after the date of service');
    expect((await run(admin, id)).counts).toEqual({ created: 1, error: 3 }); const [line] = await db.query<{ status: string; claim_id: string | null; check_results: unknown }>(`select status, claim_id, check_results from o_service_line where agency_id = $1 and deleted_at is null`, [agencyId]);
    expect(line!.claim_id).toBeNull(); expect(line!.check_results).toBeTruthy(); expect(['held', 'ready', 'encounter_only']).toContain(line!.status); expect(await n('claim')).toBe(claims);
  });

  it('tells the person when it is done, in the app and by email, with counts only', async () => {
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and event = 'import.finished' and user_id = $2 order by created_at desc limit 1`, [agencyId, admin.user.id]); expect(note!.body).toMatch(/^\d+ (added|undone)/);
    const mails = await db.query<{ subject: string; body: string }>(`select subject, body from outbox_message where agency_id = $1 and channel = 'email' and subject like 'Import %'`, [agencyId]); expect(mails.length).toBeGreaterThan(0); expect(mails.some((x) => /\d+ (added|undone), \d+/.test(x.body))).toBe(true); expect(mails.every((x) => !/ZZTEST (Dee|Mass|Avila)/.test(`${x.subject} ${x.body}`))).toBe(true);
  });

  it('answers the API with the same checks, a dry run that keeps nothing, and an entry in the history', async () => {
    const { importRowsNow } = await import('../../src/modules/imports/api.js'); const before = await n('organization'); const audits = async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1`, [agencyId]))[0]!.n; const a = await audits();
    const dry = await importRowsNow(admin, 'organization', { dryRun: true, rows: [{ name: 'ZZTEST API One' }, { name: '' , npi: '12' }] }); expect(dry.results.map((r) => r.status)).toEqual(['ok', 'error']); expect([await n('organization'), await audits()]).toEqual([before, a]);
    const real = await importRowsNow(admin, 'organization', { rows: [{ name: 'ZZTEST API One', relationships: ['payer'] }, { name: 'ZZTEST API Two' }] }); expect(real.results.map((r) => r.status)).toEqual(['created', 'created']); expect(await batch(real.import_id!)).toMatchObject({ source: 'api', status: 'done', counts: { created: 2 } });
    await act(admin, 'undo_import', { import_id: real.import_id }); await svc.drainImports(); expect(await n('organization')).toBe(before);
  });

  it('picks up after the server stopped, saves no row twice, and forgets the rows after the undo period', async () => {
    const id = await ready(admin, 'organization', 'Organization name\nZZTEST Stop A\nZZTEST Stop B'); await act(admin, 'run_import', { import_id: id }); await db.query(`update import_row set state = 'working' where batch_id = $1 and n = 1`, [id]); const b = await svc.loadBatch(admin, id); await engine.createRecord(admin, 'organization', { name: 'ZZTEST Stop A' }, { reason: `Import ${b.number}, row 1` });
    await svc.drainImports(); expect((await batch(id)).counts).toEqual({ created: 2 }); expect(await n('organization', `name like 'ZZTEST Stop%'`)).toBe(2);
    await db.query(`update import_batch set undo_until = now() - interval '1 day' where id = $1`, [id]); await svc.forgetRows(); expect((await rows(admin, id)).every((r) => r.raw.length === 0)).toBe(true); await expect(act(admin, 'undo_import', { import_id: id })).rejects.toThrow('has passed');
  });

  /** What the Export button downloads, through the real address. */
  async function exported(ctx: Ctx, object: string): Promise<string> {
    const signIn = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: ctx.user.email, password: 'violet-Harbor-lamp-1!' } }); const cookie = (signIn.headers['set-cookie'] as string[] | string | undefined); const jar = [cookie].flat().map((c) => String(c).split(';')[0]).join('; ');
    const r = await app.inject({ method: 'POST', url: `/api/o/${object}/export`, headers: { cookie: jar, 'x-agency-id': agencyId }, payload: {} }); expect(r.statusCode).toBe(200); return r.body;
  }
});
