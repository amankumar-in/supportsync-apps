// The keys that protect records and files: one per agency, wrapped by the server's key, renewed each year, replaced after a leak, and never silently missing.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; /** What a test database is used with otherwise (keyring.ts). */
const DEFAULT = 'only for development and tests, never for real records'; const FIRST = 'zztest-server-key-one-0123456789-0123456789'; const SECOND = 'zztest-server-key-two-0123456789-0123456789';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('keys', () => {
  let db: typeof import('../../src/db/client.js'); let ring: typeof import('../../src/db/keyring.js'); let tags: typeof import('../../src/db/tags.js'); let scope: typeof import('../../src/db/scope.js'); let engine: typeof import('../../src/platform/engine.js'); let keys: typeof import('../../src/platform/keys.js'); let store: typeof import('../../src/modules/documents/storage.js'); let owner: typeof import('../../src/db/owner.js');
  const uploads = mkdtempSync(path.join(tmpdir(), 'zztest-keys-')); const ids: string[] = []; const sys: Record<string, any> = {};
  const raw = async (sql: string, params: unknown[]) => (await owner.ownerPool.query(sql, params)).rows[0] as Record<string, any>;
  const inA = <T>(run: () => Promise<T>) => scope.inAgency(ids[0]!, run);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, SENSITIVE_RECORDS_KEY: FIRST, UPLOAD_DIR: uploads, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); process.env.SENSITIVE_RECORDS_KEY_OLD = DEFAULT;
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); ring = await import('../../src/db/keyring.js'); tags = await import('../../src/db/tags.js'); scope = await import('../../src/db/scope.js'); engine = await import('../../src/platform/engine.js'); keys = await import('../../src/platform/keys.js'); store = await import('../../src/modules/documents/storage.js'); owner = await import('../../src/db/owner.js');
    await import('../../src/modules/migration/agency-key.js'); await import('../../src/modules/exchange/store.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await keys.prepareKeys(); delete process.env.SENSITIVE_RECORDS_KEY_OLD;
    for (const k of ['a', 'b']) { const a = await (await import('../../src/lib/agencies.js')).createAgency({ name: `ZZTEST Keys ${k}`, slug: `zztest-keys-${k}-${Date.now()}`, timezone: 'America/Los_Angeles' }); ids.push(a.id); sys[a.id] = await (await import('../../src/modules/workflow/store.js')).systemCtx(a.id); }
  }, 120_000);
  afterAll(async () => { if (owner) { Object.assign(process.env, { SENSITIVE_RECORDS_KEY: DEFAULT, SENSITIVE_RECORDS_KEY_OLD: FIRST }); await keys.prepareKeys(); delete process.env.SENSITIVE_RECORDS_KEY_OLD; } await db?.pool.end().catch(() => undefined); });
  const member = (id: string, ssn: string) => scope.inAgency(id, () => engine.createRecord(sys[id], 'member', { first_name: 'ZZTEST', last_name: 'Keys', date_of_birth: '1980-01-01', ssn }, { system: true }));

  it('gives every agency a key of its own, kept only in wrapped form', async () => {
    const { rows } = await owner.ownerPool.query(`select agency_id, version, wrapped from data_key where agency_id = any($1)`, [ids]); expect(rows).toHaveLength(2); expect(rows[0].wrapped.equals(rows[1].wrapped)).toBe(false);
    for (const r of rows) expect(r.wrapped.includes(ring.keyOfVersion(r.agency_id, 0)!)).toBe(false);
    // An agency's own work never sees another one's key, wrapped or not.
    expect(await scope.inAgency(ids[1]!, () => db.query(`select agency_id from data_key`))).toEqual([{ agency_id: ids[1] }]);
  });
  it('keeps every file sealed on the disk, and no key of another agency opens it', async () => {
    const words = Buffer.from('ZZTEST a letter about nobody'); const { sha256 } = await inA(() => store.keepBuffer(ids[0]!, words, 'text/plain')); const file = store.blobPath(ids[0]!, sha256); const lies = readFileSync(file);
    expect(lies.includes('letter')).toBe(false); expect(await inA(() => store.readBlob(ids[0]!, sha256))).toEqual(words);
    expect(() => tags.openFile(ids[1]!, sha256, lies)).toThrow(); expect(() => tags.openFile(ids[0]!, 'another name', lies)).toThrow();
    // A large upload is sealed piece by piece and comes out the same.
    const large = Buffer.alloc(3_000_000, 'ZZTEST piece '); const { Readable } = await import('node:stream'); const kept = await inA(async () => store.keepBlob(ids[0]!, await store.receive(Readable.from([large.subarray(0, 1_000_001), large.subarray(1_000_001)])), 'text/plain', 'large.txt')); expect((await inA(() => store.readBlob(ids[0]!, kept.sha256))).equals(large)).toBe(true); expect(await readdir(path.join(uploads, 'tmp'))).toEqual([]);
  });
  it('still reads a file from before, and seals it in the background', async () => {
    const words = Buffer.from('ZZTEST kept in the clear'); const sha = store.sha256Of(words); const file = store.blobPath(ids[0]!, sha); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, words); expect(await inA(() => store.readStored(ids[0]!, sha))).toEqual(words);
    const { sealOldFiles } = await import('../../src/platform/kept-files.js'); expect(await scope.across('jobs', () => sealOldFiles())).toBe(1); expect(tags.isSealedFile(readFileSync(file))).toBe(true); expect(await inA(() => store.readStored(ids[0]!, sha))).toEqual(words); expect(await scope.across('jobs', () => sealOldFiles())).toBe(0);
  });
  it('takes a new key every year, reads what earlier ones sealed, and still finds equal numbers', async () => {
    const before = await member(ids[0]!, '123456789'); await owner.ownerPool.query(`update data_key set created_at = now() - interval '366 days' where agency_id = $1`, [ids[0]]);
    expect(await keys.renewDueKeys()).toBe(1); expect(await keys.renewDueKeys()).toBe(0);
    // It waits until every server knows it.
    expect(ring.sealingKeyOf(ids[0]!)!.version).toBe(0); await owner.ownerPool.query(`update data_key set active_from = now() - interval '1 minute' where agency_id = $1 and version = 1`, [ids[0]]); await keys.prepareKeys(); expect(ring.sealingKeyOf(ids[0]!)!.version).toBe(1);
    const after = await member(ids[0]!, '123456789'); const stored = await raw(`select convert_from(convert_to(a.ssn, 'UTF8'), 'UTF8') is not null as ok, encode(convert_to(a.ssn, 'UTF8'), 'hex') as a, encode(convert_to(b.ssn, 'UTF8'), 'hex') as b, a.ssn__match = b.ssn__match as same from o_member a, o_member b where a.id = $1 and b.id = $2`, [before.id, after.id]);
    expect(Buffer.from(stored.a, 'hex').toString()).toMatch(new RegExp(`^\\{\\{sealed1:${ids[0]}:[0-9a-f]{64,}`)); expect(Buffer.from(stored.b, 'hex').toString()).toContain(`${ids[0]}:1:`); expect(stored.same).toBe(true);
    for (const m of [before, after]) expect((await inA(() => db.query<{ ssn: string }>(`select ssn from o_member where id = $1`, [m.id])))[0]!.ssn).toBe('123456789');
    // The database seals the words of a tagged record with the new key too, and a file as well.
    const note = await inA(() => scope.openTags('tagging', () => engine.createRecord(sys[ids[0]!], 'note', { member_id: after.id, type: 'care_coordination', status: 'draft', narrative: 'ZZTEST restricted words', service_date: '2026-01-02', sensitive_tags: ['behavioral_health'] }, { system: true, skipHooks: true }))); await scope.inAgency(ids[0]!, () => scope.openTags('tagging', () => db.query(`update o_note set sensitive_tags = '{behavioral_health}' where id = $1`, [note.id]))); expect(Buffer.from((await raw(`select encode(convert_to(narrative, 'UTF8'), 'hex') as n from o_note where id = $1`, [note.id])).n, 'hex').toString()).toContain(`${ids[0]}:1:`);
    const { sha256 } = await inA(() => store.keepBuffer(ids[0]!, Buffer.from('ZZTEST second year'), 'text/plain')); expect(tags.fileVersion(readFileSync(store.blobPath(ids[0]!, sha256)))).toBe(1); expect((await inA(() => store.readBlob(ids[0]!, sha256))).toString()).toBe('ZZTEST second year');
  });
  it('never answers with other words when a key is missing', async () => {
    const token = tags.sealValue(ids[0]!, 'ZZTEST'); expect(tags.unsealText(token)).toBe('ZZTEST'); expect(() => tags.unsealText(token.replace(':1:', ':7:'))).toThrow('Key 7');
  });
  it('changes the key of the server without touching what it protects, in both directions', async () => {
    const [m] = await inA(() => db.query<{ id: string }>(`select id from o_member where ssn is not null limit 1`)); const lies = await raw(`select encode(convert_to(ssn, 'UTF8'), 'hex') as x from o_member where id = $1`, [m!.id]);
    process.env.SENSITIVE_RECORDS_KEY = SECOND; await expect(keys.prepareKeys()).rejects.toThrow(/not the one that protects the records of .*Nothing is lost.*SENSITIVE_RECORDS_KEY_OLD/s);
    process.env.SENSITIVE_RECORDS_KEY_OLD = FIRST; expect((await keys.prepareKeys()).rewrapped).toBeGreaterThanOrEqual(3); delete process.env.SENSITIVE_RECORDS_KEY_OLD; expect((await keys.prepareKeys()).rewrapped).toBe(0);
    expect((await inA(() => db.query<{ ssn: string }>(`select ssn from o_member where id = $1`, [m!.id])))[0]!.ssn).toBe('123456789'); expect((await raw(`select encode(convert_to(ssn, 'UTF8'), 'hex') as x from o_member where id = $1`, [m!.id])).x).toBe(lies.x);
    Object.assign(process.env, { SENSITIVE_RECORDS_KEY: FIRST, SENSITIVE_RECORDS_KEY_OLD: SECOND }); await keys.prepareKeys(); delete process.env.SENSITIVE_RECORDS_KEY_OLD; await keys.prepareKeys();
  });
  it('replaces the keys after a leak: everything is sealed again, the earlier ones are gone', async () => {
    const { replaceKeys } = await import('../../src/platform/replace-keys.js'); const old = [0, 1].map((v) => ring.keyOfVersion(ids[0]!, v)!);
    const { keepFile } = await import('../../src/platform/kept-files.js'); const { sha256 } = await inA(() => store.keepBuffer(ids[0]!, Buffer.from('ZZTEST before the leak'), 'text/plain')); await owner.ownerPool.query(`insert into doc_thumb (agency_id, sha256, image) values ($1, $2, $3)`, [ids[0], sha256, await keepFile(ids[0]!, Buffer.from('ZZTEST picture'))]);
    const other = await raw(`select encode(wrapped, 'hex') as w from data_key where agency_id = $1`, [ids[1]]); const done = await inA(() => replaceKeys(ids[0]!)); expect(done.values).toBeGreaterThan(3); expect(done.files).toBeGreaterThanOrEqual(4); expect(done.matches).toBeGreaterThanOrEqual(2);
    expect((await owner.ownerPool.query(`select version, reason from data_key where agency_id = $1`, [ids[0]])).rows).toEqual([{ version: 2, reason: 'replaced' }]); expect(old.some((k) => k.equals(ring.keyOfVersion(ids[0]!, 2)!))).toBe(false); await keys.prepareKeys();
    expect((await inA(() => db.query<{ ssn: string }>(`select ssn from o_member where ssn is not null`))).map((r) => r.ssn)).toEqual(['123456789', '123456789']);
    const matches = (await owner.ownerPool.query(`select distinct ssn__match from o_member where agency_id = $1 and ssn is not null`, [ids[0]])).rows; expect(matches).toEqual([{ ssn__match: tags.matchKey(ids[0]!, 'ssn', '123456789') }]);
    expect((await inA(() => store.readBlob(ids[0]!, sha256))).toString()).toBe('ZZTEST before the leak'); const thumb = await raw(`select image from doc_thumb where agency_id = $1 and sha256 = $2`, [ids[0], sha256]); expect(String(thumb.image)).toBe('ZZTEST picture'); expect((await raw(`select split_part(image, ':', 3) as version from doc_thumb where sha256 = $1`, [sha256])).version).toBe('2');
    const words = await inA(() => db.query<{ id: string; body: string }>(`select id, body from audit_words where agency_id = $1`, [ids[0]])); for (const w of words) expect(JSON.parse(tags.openFile(ids[0]!, `words:${w.id}`, Buffer.from(w.body, 'base64')).toString())).toBeTruthy();
    expect(await raw(`select encode(wrapped, 'hex') as w from data_key where agency_id = $1`, [ids[1]])).toEqual(other); expect((await raw(`select count(*)::int as n from pg_trigger where not tgisinternal and tgenabled = 'D'`, [])).n).toBe(0);
  }, 60_000);
  it('does not take a wrong key for an agency whose records were sealed before keys were kept', async () => {
    const m = await member(ids[1]!, '234567890'); await owner.ownerPool.query(`delete from data_key where agency_id = $1`, [ids[1]]); process.env.SENSITIVE_RECORDS_KEY = SECOND;
    const others = (await owner.ownerPool.query(`delete from data_key returning *`)).rows; const shared = (await owner.ownerPool.query(`delete from shared_key returning *`)).rows; await expect(keys.prepareKeys()).rejects.toThrow('not the one that sealed the records'); expect((await raw(`select count(*)::int as n from data_key where agency_id = $1`, [ids[1]])).n).toBe(0);
    process.env.SENSITIVE_RECORDS_KEY = FIRST; expect((await raw(`select count(*)::int as n from shared_key`, [])).n).toBe(0); for (const o of shared) await owner.ownerPool.query(`insert into shared_key (version, wrapped, wrapped_with, active_from, created_at, reason) values ($1,$2,$3,$4,$5,$6)`, [o.version, o.wrapped, o.wrapped_with, o.active_from, o.created_at, o.reason]); await owner.ownerPool.query(`delete from data_key`); for (const o of others) await owner.ownerPool.query(`insert into data_key (agency_id, version, wrapped, wrapped_with, active_from, created_at, reason) values ($1,$2,$3,$4,$5,$6,$7)`, [o.agency_id, o.version, o.wrapped, o.wrapped_with, o.active_from, o.created_at, o.reason]);
    await keys.prepareKeys(); expect((await scope.inAgency(ids[1]!, () => db.query<{ ssn: string }>(`select ssn from o_member where id = $1`, [m.id])))[0]!.ssn).toBe('234567890');
  }, 90_000);
  it('keeps authenticator secrets encrypted, and moves them when the sign-in secret is replaced', async () => {
    const { symmetricEncrypt, symmetricDecrypt } = await import('better-auth/crypto'); const { env } = await import('../../src/env.js'); const { moveSignInSecrets } = await import('../../src/auth/secret-change.js'); const user = `zztest-keys-${Date.now()}`; const [was, next] = [env.BETTER_AUTH_SECRET, 'zztest-next-secret-0123456789-0123456789'];
    await owner.ownerPool.query(`delete from two_factor`); await owner.ownerPool.query(`insert into "user" (id, name, email) values ($1, 'ZZTEST Keys', $1 || '@demo.supportsync.test')`, [user]); await owner.ownerPool.query(`insert into two_factor (id, secret, backup_codes, user_id) values ($1, $2, $3, $1)`, [user, await symmetricEncrypt({ key: was, data: 'ZZSECRET' }), await symmetricEncrypt({ key: was, data: '["a","b"]' })]);
    const row = () => raw(`select secret, backup_codes from two_factor where id = $1`, [user]); expect(JSON.stringify(await row())).not.toContain('ZZSECRET'); expect(await moveSignInSecrets()).toBe(0);
    env.BETTER_AUTH_SECRET = next; await expect(moveSignInSecrets()).rejects.toThrow('Set the former secret'); env.BETTER_AUTH_SECRET_OLD = was; expect(await moveSignInSecrets()).toBe(1); expect(await moveSignInSecrets()).toBe(0);
    const moved = await row(); expect(await symmetricDecrypt({ key: next, data: moved.secret })).toBe('ZZSECRET'); expect(await symmetricDecrypt({ key: next, data: moved.backup_codes })).toBe('["a","b"]'); env.BETTER_AUTH_SECRET = was; env.BETTER_AUTH_SECRET_OLD = undefined; await owner.ownerPool.query(`delete from "user" where id = $1`, [user]);
  });
  it('does not start without the key, with a short one or with a wrong one, and says what to do', () => {
    const start = (key: string | undefined) => { const env: Record<string, string> = { ...process.env as Record<string, string>, NODE_ENV: 'production', PORT: '4399', DATABASE_URL: url! }; delete env.SENSITIVE_RECORDS_KEY; if (key !== undefined) env.SENSITIVE_RECORDS_KEY = key; const r = spawnSync('npx', ['tsx', 'src/index.ts'], { cwd: path.join(import.meta.dirname, '../..'), env, encoding: 'utf8', timeout: 100_000 }); return { code: r.status, said: r.stderr + r.stdout }; };
    const none = start(undefined); expect(none.code).toBe(1); expect(none.said).toContain('SENSITIVE_RECORDS_KEY is not set'); expect(none.said).toContain('Nothing is lost'); const short = start('short'); expect(short.code).toBe(1); expect(short.said).toContain('shorter than 32');
    const wrong = start(SECOND); expect(wrong.code).toBe(1); expect(wrong.said).toContain('is not the one that protects the records'); expect(wrong.said).not.toContain(SECOND);
  }, 200_000);
});
