// No file is ever kept in the database: its contents lie in the file store, sealed, and the row names them. This holds the rule for every column there is, tries the move of what stood in the
// database before, and follows a file until it is gone.
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PICTURE = `data:image/png;base64,${PNG.toString('base64')}`; const CLAIM = `ISA*00*          *00*          *ZZ*ZZTEST~${'CLP*ZZTEST*1*100*80~'.repeat(20)}`;
/** Bytes that are no file: keys, passwords of connections, and words that are sealed. A new one is written here with its reason, and a file never is. */
const NO_FILE = ['agency_key.wrapped', 'data_key.wrapped', 'shared_key.wrapped', 'api_webhook.secret', 'api_webhook.old_secret', 'exchange_secret.sealed', 'exchange_file_key.sealed', 'offline_device.secret', // keys
  'visit_caption.sealed', 'visit_chat.sealed', 'visit_dictation.words', 'visit_scribe.sealed', 'visit_transcript.sealed']; // words said or written in a visit

describe.skipIf(!url)('no file in the database', () => {
  let db: typeof import('../../src/db/client.js'); let scope: typeof import('../../src/db/scope.js'); let owner: typeof import('../../src/db/owner.js').ownerPool; let kept: typeof import('../../src/platform/kept-files.js'); let files: typeof import('../../src/db/files.js');
  let agency: string; let folder: string;
  const inA = <T>(run: () => Promise<T>) => scope.inAgency(agency, run); const own = async <T>(text: string, params: unknown[] = []) => (await owner.query(text, params)).rows as T[];
  /** What stands in the column, not what a question makes of it. */
  const lies = async (table: string, column: string, where = 'true') => (await own<{ x: Buffer }>(`select convert_to("${column}"::text, 'UTF8') as x from "${table}" where ${where}`)).map((r) => r.x.toString());
  const REFERENCE = /^\{\{sealed1:[0-9a-f-]{36}:\d+:f[01]:[0-9a-f]{32}:[0-9a-f]{64}\}\}$/;
  const inStore = () => (existsSync(files.keptFolder(agency)) ? readdirSync(files.keptFolder(agency), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)) : []);
  const logo = async (sha = 'a'.repeat(64)) => { const file = await kept.keepFile(agency, PNG); await inA(() => db.query(`insert into agency_image (agency_id, sha256, bytes, mime, width, height, created_at) values ($1, $2, $3, 'image/png', 1, 1, now())`, [agency, sha, file])); };
  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'no-files-')); process.env.DATABASE_URL = url; process.env.UPLOAD_DIR = folder; process.env.BETTER_AUTH_SECRET ??= 'test-secret-test-secret-test-secret-1234'; 
    await import('../../src/objects/index.js'); await import('../../src/startup.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js'); owner = (await import('../../src/db/owner.js')).ownerPool; kept = await import('../../src/platform/kept-files.js'); files = await import('../../src/db/files.js');
    scope.setDefaultWay('test'); const { runMigrations } = await import('../../src/db/migrate.js'); await runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const keys = await import('../../src/platform/keys.js'); await keys.prepareKeys();
    agency = (await db.query<{ id: string }>(`insert into agency (name, slug) values ('ZZTEST files', $1) returning id`, [`zztest-files-${Date.now()}`]))[0]!.id; await keys.keyForNewAgency(agency);
  }, 240_000);
  afterAll(async () => { if (agency) await owner.query(`delete from agency where id = $1`, [agency]); });

  it('has no column of bytes but the keys and sealed words named here', async () => {
    const all = (await own<{ c: string }>(`select c.table_name || '.' || c.column_name as c from information_schema.columns c join information_schema.tables t using (table_schema, table_name) where c.table_schema = 'public' and c.udt_name = 'bytea' and t.table_type = 'BASE TABLE'`)).map((r) => r.c);
    expect(all.filter((c) => !NO_FILE.includes(c)), 'A column of bytes: keep the file with keepFile and name the column in platform/file-columns.ts').toEqual([]);
  });
  it('refuses the contents of a file in every column that is one, and takes the reference', async () => {
    const { fileTables } = await import('../../src/platform/file-columns.js');
    for (const [table, c] of fileTables()) for (const k of [...c.text ?? [], ...c.bytes ?? []]) expect((await own<{ d: string }>(`select pg_get_functiondef(p.oid) as d from pg_trigger t join pg_proc p on p.oid = t.tgfoid where t.tgname = 'zzz_only_files' and t.tgenabled <> 'D' and t.tgrelid = $1::regclass`, [`"${table}"`]))[0]?.d, `${table}.${k}`).toContain(`new."${k}"`);
    await expect(inA(() => db.query(`insert into agency_image (agency_id, sha256, bytes, mime, width, height, created_at) values ($1, $2, $3, 'image/png', 1, 1, now())`, [agency, 'b'.repeat(64), PNG.toString('base64')]))).rejects.toThrow('no file is kept in the database');
    await logo(); expect((await lies('agency_image', 'bytes', `agency_id = '${agency}'`))[0]).toMatch(REFERENCE); const [r] = await inA(() => db.query<{ bytes: Buffer }>(`select bytes from agency_image where agency_id = $1`, [agency])); expect(PNG.equals(r!.bytes)).toBe(true);
    const [file] = inStore(); expect(readFileSync(file!).includes(PNG.subarray(0, 8))).toBe(false); // sealed
  });
  it('takes a picture out of a form, a message or a setting, whoever writes it, and gives it back', async () => {
    const value = { intro: `<p>ZZTEST <img src="${PICTURE}"></p>`, list: [PICTURE] }; await inA(() => db.query(`update agency set settings = $2 where id = $1`, [agency, JSON.stringify(value)]));
    const [raw] = await lies('agency', 'settings', `id = '${agency}'`); expect(raw).not.toContain('base64'); expect(raw).toContain(':f2:'); expect((await inA(() => db.query<{ settings: unknown }>(`select settings from agency where id = $1`, [agency])))[0]!.settings).toEqual(value);
    const before = inStore().length; await inA(() => db.query(`update agency set settings = $2 where id = $1`, [agency, JSON.stringify(value)])); expect(inStore()).toHaveLength(before); // the same picture is kept once
    const { sealValue, unsealText } = await import('../../src/db/tags.js'); const sealed = sealValue(agency, value.intro); expect(sealed.length).toBeLessThan(700); expect(unsealText(sealed)).toBe(value.intro);
  });
  it('opens no file for a reference that somebody wrote by hand, and says so when a file is missing', async () => {
    const [mine] = await lies('agency_image', 'bytes', `agency_id = '${agency}'`); const forged = mine!.replace(/[0-9a-f]{64}\}\}$/, `${'0'.repeat(64)}}}`); expect(files.fileIn(forged)).toBeNull(); expect(files.withFiles(`a ${forged}`)).toBe(`a ${forged}`);
    const at = inStore().find((f) => mine!.includes(path.basename(f)))!; const was = readFileSync(at); const { unlinkSync } = await import('node:fs'); unlinkSync(at); await expect(inA(() => db.query(`select bytes from agency_image where agency_id = $1`, [agency]))).rejects.toThrow('no longer in the file store'); writeFileSync(at, was);
  });
  it('removes a file with its row, and one that no row ever named after a day', async () => {
    const { removeGoneFiles, sweepFiles } = await import('../../src/platform/file-sweep.js'); await removeGoneFiles(); await logo('c'.repeat(64)); const [ref] = await lies('agency_image', 'bytes', `sha256 = '${'c'.repeat(64)}'`); const file = () => inStore().some((f) => ref!.includes(path.basename(f))); expect(file()).toBe(true);
    await inA(() => db.query(`delete from agency_image where sha256 = $1`, ['c'.repeat(64)])); expect(await removeGoneFiles()).toBe(1); expect(file()).toBe(false);
    // One whose save was taken back, one in a form, and one inside a sealed value.
    const lost = await kept.keepFile(agency, Buffer.from('ZZTEST lost')); const { sealValue } = await import('../../src/db/tags.js'); const inside = sealValue(agency, PICTURE.replace('iVBOR', 'iVBOS'));
    await inA(() => db.query(`insert into wf_agency_settings (agency_id, settings) values ($1, jsonb_build_object('note', $2::text)) on conflict (agency_id) do update set settings = excluded.settings`, [agency, inside])); const n = inStore().length; expect(await sweepFiles({ age: 86_400_000 })).toBe(0);
    for (const f of inStore()) utimesSync(f, new Date(0), new Date(0)); expect(await sweepFiles({ age: 86_400_000 })).toBe(1); expect(inStore()).toHaveLength(n - 1); expect(inStore().some((f) => lost.includes(path.basename(f)))).toBe(false);
  });
  it('puts everything back into the database for an earlier version, and moves it out again, each file the same', async () => {
    const { moveFilesBack, moveFilesOut } = await import('../../src/platform/files-moved.js'); const words = await import('../../src/platform/audit-words.js');
    await inA(async () => {
      await db.query(`insert into outbox_message (agency_id, channel, to_address, body, attachments, created_at) values ($1, 'email', 'zztest@zztest.example', 'ZZTEST', $2, now())`, [agency, JSON.stringify(files.attachedFiles(agency, [{ name: 'a.ics', content: 'BEGIN:VCALENDAR ZZTEST' }]))]);
      await (await import('../../src/platform/audit.js')).audit({ agencyId: agency, action: 'update', object: 'remittance', recordId: 'zztest-1', changes: { raw_835: { from: null, to: CLAIM } } });
    });
    const remit = (await own<{ id: string }>(`insert into o_remittance (agency_id, raw_835) values ($1, $2) returning id`, [agency, files.textFile(agency, CLAIM)]))[0]!.id;
    const blank = (await own<{ id: string }>(`select id::text as id from pf_template where bytes is not null limit 1`))[0]?.id;
    const read = async () => { const q = <T>(t: string, p: unknown[] = []) => own<T>(t, p); const lines = await inA(() => words.wordsOf(agency, [{ changes: { raw_835: { from: null, to: `{{words:${wordsId}}}` } } }]));
      return { logo: (await q<{ b: Buffer }>(`select bytes as b from agency_image where agency_id = $1`, [agency])).map((r) => Buffer.from(r.b).toString('hex')), settings: (await q(`select settings from agency where id = $1`, [agency])), sealed: (await q(`select settings from wf_agency_settings where agency_id = $1`, [agency])), claim: (await q(`select raw_835 from o_remittance where id = $1`, [remit])), outbox: (await q(`select attachments from outbox_message where agency_id = $1`, [agency])), words: lines.map((l) => l.text), blank: blank ? (await q<{ b: Buffer }>(`select bytes as b from pf_template where id::text = $1`, [blank])).map((r) => Buffer.from(r.b).toString('hex').length) : [] }; };
    const wordsId = (await own<{ id: string }>(`select id from audit_words where agency_id = $1 and record_id = 'zztest-1'`, [agency]))[0]!.id; const first = await read(); expect(first.words).toEqual([CLAIM]); expect(JSON.stringify(first.sealed)).toContain('iVBOS'); expect(first.claim).toEqual([{ raw_835: CLAIM }]);
    await scope.across('script', () => moveFilesBack()); expect(inStore()).toHaveLength(0); expect((await own<{ t: string }>(`select udt_name::text as t from information_schema.columns where table_name = 'agency_image' and column_name = 'bytes'`))[0]!.t).toBe('bytea');
    expect((await lies('agency', 'settings', `id = '${agency}'`))[0]).toContain(PICTURE); expect((await lies('outbox_message', 'attachments', `agency_id = '${agency}'`))[0]).toContain('BEGIN:VCALENDAR'); expect(await read()).toEqual(first);
    // The store cannot be written: everything stays in the database, and the step says so.
    const was = process.env.KEPT_DIR; const broken = path.join(folder, 'a-file'); writeFileSync(broken, ''); process.env.KEPT_DIR = broken; await expect(scope.across('start-up', () => moveFilesOut())).rejects.toThrow('with files still in the database'); process.env.KEPT_DIR = was;
    expect(await read()).toEqual(first);
    await scope.across('start-up', () => moveFilesOut()); expect(await read()).toEqual(first); expect((await lies('agency_image', 'bytes', `agency_id = '${agency}'`)).every((x) => REFERENCE.test(x))).toBe(true); expect((await lies('o_remittance', 'raw_835', `id = '${remit}'`))[0]).toMatch(REFERENCE);
    expect((await lies('agency', 'settings', `id = '${agency}'`))[0]).not.toContain('base64'); expect((await lies('outbox_message', 'attachments', `agency_id = '${agency}'`))[0]).not.toContain('VCALENDAR'); expect((await lies('audit_words', 'body', `id = '${wordsId}'`))[0]).toMatch(REFERENCE);
    expect(await scope.across('start-up', () => moveFilesOut())).toBe(0);
  }, 240_000);
  it('keeps every file readable after the keys were replaced', async () => {
    const { replaceKeys, replaceSharedKey } = await import('../../src/platform/replace-keys.js'); await inA(() => replaceKeys(agency)); await scope.across('script', () => replaceSharedKey());
    const [r] = await inA(() => db.query<{ bytes: Buffer; settings: { intro: string } }>(`select i.bytes, a.settings from agency_image i join agency a on a.id = i.agency_id where i.agency_id = $1`, [agency])); expect(PNG.equals(r!.bytes)).toBe(true); expect(r!.settings.intro).toContain(PICTURE);
    for (const t of await own<{ b: Buffer }>(`select bytes as b from pf_template where bytes is not null`)) expect(Buffer.isBuffer(t.b)).toBe(true);
  }, 120_000);
});
