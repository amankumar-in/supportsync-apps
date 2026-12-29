// The rows of plan files, imports and the like are stored encrypted, and the keys that connect them hold no Medi-Cal number: from before this rule, after the keys of an agency were
// replaced, and on the way back to an earlier version. Every person is fictional.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('numbers outside the records', () => {
  let f: Fixture; let owner: typeof import('../../src/db/owner.js'); let tags: typeof import('../../src/db/tags.js'); let col: typeof import('../../src/modules/exchange/schema.js').col; let mif = ''; let cs = '';
  const [ONE, TWO] = ['91234567A', '92345678B']; const payer = randomUUID(); const ID = 'Medi-Cal Member Client Index Number (CIN)'; let first: { file: string; name: string };
  /** What lies in the table: asked as bytes, because words are opened as they are read. */
  const lies = async (table: string, column: string) => (await owner.ownerPool.query(`select convert_to("${column}"::text, 'UTF8') as x from ${table} where agency_id = $1 and "${column}" is not null`, [f.agencyId])).rows.map((r) => (r.x as Buffer).toString()).sort();
  const old = async (table: string, run: () => Promise<unknown>) => { await owner.ownerPool.query(`alter table ${table} disable trigger zzz_only_sealed`); try { await run(); } finally { await owner.ownerPool.query(`alter table ${table} enable trigger zzz_only_sealed`); } };
  const keys = async () => ({ rows: await lies('exchange_file_row', 'row_key'), links: await lies('exchange_record_link', 'link_key'), task: (await f.db.query<any>(`select source_key, description from o_task where agency_id = $1 and source_key like 'MIF-%' order by source_key`, [f.agencyId])), left: (await f.db.query<any>(`select changes->'dropped' as d from o_exchange_file where id = $1`, [first.file]))[0].d });
  const expected = (one: string, two: string, bracket: string) => ({ rows: [one, `${two}|Asthma|01/02/2026`].sort(), links: [`MIF-auth:${payer}:${one}:2026-01-01`, `MIF-dropped:${first.file}`].sort(),
    task: [{ source_key: `MIF-dropped:${first.file}`, description: `These members were in the last file: ZZTEST One${bracket}. Check coverage.` }, { source_key: `MIF-termed:${payer}:${one}:2026-01-31`, description: 'ZZTEST' }], left: [{ key: one, name: 'ZZTEST One' }] });
  const key = (id: string) => tags.matchKey(f.agencyId, 'cin', id);

  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); owner = await import('../../src/db/owner.js'); tags = await import('../../src/db/tags.js'); ({ col } = await import('../../src/modules/exchange/schema.js')); mif = col('MIF', ID); cs = col('CS_AUTH', ID);
    const file = randomUUID(); first = { file, name: 'zztest.csv' };
    await owner.ownerPool.query(`insert into o_exchange_file (id, agency_id, kind, direction, changes, created_at, updated_at) values ($1, $2, 'MIF', 'inbound', $3, now(), now())`, [file, f.agencyId, JSON.stringify({ new: 1, dropped: [{ key: ONE, name: 'ZZTEST One' }] })]);
    await old('exchange_file_row', () => owner.ownerPool.query(`insert into exchange_file_row (agency_id, file_id, row_index, raw, "values", row_key) values ($1, $2, 0, $3, $3, $5), ($1, $2, 1, $4, $4, $6)`, [f.agencyId, file, JSON.stringify({ [mif]: ONE }), JSON.stringify({ [cs]: TWO }), ONE, `${TWO}|Asthma|01/02/2026`]));
    await owner.ownerPool.query(`insert into exchange_record_link (agency_id, link_key, object, record_id) values ($1, $2, 'authorization', $4), ($1, $3, 'task', $4)`, [f.agencyId, `MIF-auth:${payer}:${ONE}:2026-01-01`, `MIF-dropped:${file}`, randomUUID()]);
    for (const [k, words] of [[`MIF-termed:${payer}:${ONE}:2026-01-31`, 'ZZTEST'], [`MIF-dropped:${file}`, `These members were in the last file: ZZTEST One (${ONE}). Check coverage.`]]) await owner.ownerPool.query(`insert into o_task (agency_id, subject, status, source_key, description, created_at, updated_at) values ($1, 'ZZTEST', 'open', $2, $3, now(), now())`, [f.agencyId, k, words]);
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('refuses such a value in clear, whoever writes it', async () => {
    const { SEALED_TABLES } = await import('../../src/platform/sealed-tables.js');
    for (const table of [...Object.keys(SEALED_TABLES), 'o_member']) expect((await owner.ownerPool.query(`select 1 from pg_trigger where tgname = 'zzz_only_sealed' and tgrelid = $1::regclass and tgenabled <> 'D'`, [table])).rowCount, table).toBe(1);
    await expect(owner.ownerPool.query(`insert into exchange_file_row (agency_id, file_id, row_index, "values") values ($1, $2, 9, '{"a": "b"}')`, [f.agencyId, first.file])).rejects.toThrow('must be stored encrypted');
    await expect(owner.ownerPool.query(`insert into o_member (agency_id, first_name, last_name, cin) values ($1, 'ZZTEST', 'Clear', $2)`, [f.agencyId, ONE])).rejects.toThrow('must be stored encrypted');
    // A number that is removed leaves no key behind, whoever removes it.
    const m = await f.engine.createRecord(f.officer, 'member', { first_name: 'ZZTEST', last_name: 'Removed', date_of_birth: '1980-01-01', cin: '93456789C' }, { system: true, skipHooks: true }); await f.db.query(`update o_member set cin = null where id = $1`, [m.id]); expect(await f.db.query(`select cin__match as k from o_member where id = $1`, [m.id])).toEqual([{ k: null }]);
  });
  it('encrypts at start-up what is there, takes the number out of the keys, and does nothing the second time', async () => {
    const { sealStoredValues } = await import('../../src/platform/sealed-values.js'); const { keysWithoutIds } = await import('../../src/modules/exchange/keys.js');
    expect(await sealStoredValues()).toBeGreaterThanOrEqual(4); expect(await keysWithoutIds()).toBeGreaterThanOrEqual(5); expect(await sealStoredValues()).toBe(0); expect(await keysWithoutIds()).toBe(0);
    for (const c of ['raw', 'values']) for (const x of await lies('exchange_file_row', c)) { expect(x).toMatch(/^\{"sealed": "\{\{sealed1:/); expect(x).not.toMatch(/91234567|92345678/); }
    expect((await f.db.query<any>(`select "values" as v from exchange_file_row where file_id = $1 order by row_index`, [first.file])).map((r) => r.v)).toEqual([{ [mif]: ONE }, { [cs]: TWO }]); expect(await keys()).toEqual(expected(key(ONE), key(TWO), ''));
  });
  it('leaves the key of a prepared row alone, and gives back one that an earlier start turned', async () => {
    const { keysWithoutIds } = await import('../../src/modules/exchange/keys.js'); const [file, episode, entry, lost] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]; const link = JSON.stringify([{ object: 'episode', id: episode, label: 'ZZTEST' }]);
    await owner.ownerPool.query(`insert into o_exchange_file (id, agency_id, kind, direction, created_at, updated_at) values ($1, $2, 'ECM_RTF', 'outbound', now(), now())`, [file, f.agencyId]);
    const add = (i: number, k: string, result: unknown = {}) => f.db.query(`insert into exchange_file_row (agency_id, file_id, row_index, row_key, links, result, excluded, levels) values ($1, $2, $3, $4, $5, $6, true, '{}')`, [f.agencyId, file, i, k, link, JSON.stringify(result)]);
    await add(0, key(`episode:${episode}`)); await add(1, key(`episode:${episode}:status:${entry}`), { entries: [entry] }); await add(2, `episode:${lost}`); await add(3, key(`episode:${lost}`));
    await owner.ownerPool.query(`insert into o_task (agency_id, subject, status, source_key, created_at, updated_at) values ($1, 'ZZTEST', 'open', $2, now(), now())`, [f.agencyId, `exchange_file_row:${file}:${key(`episode:${episode}`)}`]);
    expect(await keysWithoutIds()).toBe(2); expect(await keysWithoutIds()).toBe(0);
    expect((await f.db.query<any>(`select row_key as k from exchange_file_row where file_id = $1 order by row_index`, [file])).map((r) => r.k)).toEqual([`episode:${episode}`, `episode:${episode}:status:${entry}`, `episode:${lost}`, key(`episode:${lost}`)]);
    expect((await f.db.query<any>(`select source_key as k from o_task where agency_id = $1 and source_key like 'exchange_file_row:%'`, [f.agencyId])).map((r) => r.k)).toEqual([`exchange_file_row:${file}:episode:${episode}`]);
    await f.db.query(`delete from exchange_file_row where file_id = $1`, [file]);
  });
  it('still connects a member of the next file after the keys of the agency were replaced', async () => {
    const before = key(ONE); const { replaceKeys } = await import('../../src/platform/replace-keys.js'); const { inAgency } = await import('../../src/db/scope.js'); await inAgency(f.agencyId, () => replaceKeys(f.agencyId));
    expect(key(ONE)).not.toBe(before); expect(await keys()).toEqual(expected(key(ONE), key(TWO), '')); expect((await f.db.query<any>(`select "values" as v from exchange_file_row where file_id = $1 and row_index = 0`, [first.file]))[0].v).toEqual({ [mif]: ONE });
  }, 60_000);
  // Last: from here on this process writes as the earlier version did.
  it('writes everything for the earlier version as that one reads it', async () => {
    const { goBack } = await import('../../src/platform/go-back.js'); const { inAgency } = await import('../../src/db/scope.js'); await inAgency(f.agencyId, () => goBack(f.agencyId));
    expect((await lies('exchange_file_row', 'values')).map((x) => JSON.parse(x))).toEqual([{ [mif]: ONE }, { [cs]: TWO }].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))); expect(await keys()).toEqual(expected(ONE, TWO, ''));
  }, 60_000);
});
