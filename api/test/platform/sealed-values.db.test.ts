// A Social Security number is stored encrypted, comes back whole for whoever may see it, and still finds the same person twice. A document with a sensitive tag leaves for
// somebody outside California, or whose state nobody knows, only with a release. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('protected values', () => {
  let f: Fixture; const sys = { system: true, skipHooks: true };
  beforeAll(async () => { f = await fixture(process.env.TEST_DATABASE_URL!); }, 180_000);
  afterAll(async () => { await f?.end(); });
  const stored = async (id: string) => (await f.db.query<any>(`select encode(convert_to(ssn, 'UTF8'), 'hex') as raw, ssn__match as match from o_member where id = $1`, [id]))[0];
  const plain = (hex: string) => Buffer.from(hex, 'hex').toString();

  it('keeps a Social Security number encrypted and finds it on another record', async () => {
    const make = (first: string, ssn: string) => f.engine.createRecord(f.officer, 'member', { first_name: first, last_name: 'Zztest', date_of_birth: '1980-01-01', ssn }, sys);
    const a = await make('Sealedone', '512-34-6789'); const b = await make('Sealedtwo', '512346789'); const [x, y] = [await stored(a.id), await stored(b.id)];
    expect(plain(x.raw)).toMatch(/^\{\{sealed1:/); expect(plain(x.raw)).not.toContain('512346789'); expect(x.raw).not.toBe(y.raw); expect(x.match).toBe(y.match);
    const seen = await f.engine.getRecord({ ...f.officer, can: () => true } as never, 'member', a.id, { system: true }); expect(seen.ssn).toBe('512346789'); expect(Object.keys(seen).some((k) => k.endsWith('__match'))).toBe(false);
    expect((await f.engine.getRecord(f.worker, 'member', a.id).catch(() => null))?.ssn ?? '•').not.toContain('51234');
    const find = (op: string, value: string) => f.engine.listRecords({ ...f.officer, can: () => true } as never, 'member', { filters: [{ field: 'ssn', op, value }] } as never);
    expect((await find('eq', '512-34-6789')).records.map((r: { id: string }) => r.id).sort()).toEqual([a.id, b.id].sort()); await expect(find('starts_with', '512')).rejects.toThrow('stored encrypted');
    expect(JSON.stringify(await f.db.query(`select changes from audit_log where record_id = $1`, [a.id]))).not.toContain('512346789');
    await f.engine.updateRecord(f.officer, 'member', b.id, { ssn: null }, sys); expect(await stored(b.id)).toEqual({ raw: null, match: null });
  });

  it('encrypts at start-up what was stored before', async () => {
    const m = await f.engine.createRecord(f.officer, 'member', { first_name: 'Older', last_name: 'Zztest', date_of_birth: '1980-01-01' }, sys); const { ownerPool } = await import('../../src/db/owner.js');
    // As an earlier version wrote it; now the database refuses it.
    await ownerPool.query('alter table o_member disable trigger zzz_only_sealed'); await ownerPool.query(`update o_member set ssn = '523456789' where id = $1`, [m.id]); await ownerPool.query('alter table o_member enable trigger zzz_only_sealed');
    const { sealStoredValues } = await import('../../src/platform/sealed-values.js'); expect(await sealStoredValues()).toBeGreaterThanOrEqual(1); const now = await stored(m.id); expect(plain(now.raw)).toMatch(/^\{\{sealed1:/); expect(now.match).toBeTruthy(); expect(await sealStoredValues()).toBe(0);
  });

  it('holds back a tagged document for a recipient outside California or in an unknown state', async () => {
    const { canDisclose, logDisclosure, namesItsTags } = await import('../../src/modules/clinical/consents.js'); const org = async (state: string | null) => (await f.engine.createRecord(f.officer, 'organization', { name: `ZZTEST Clinic ${state ?? 'unknown'}`, state }, sys)).id as string;
    const ask = async (state: string | null, tags: string[] | null) => canDisclose(f.officer, { memberId: f.member, category: 'sud_other', purpose: 'treatment', recipientOrganizationId: await org(state), tags });
    expect((await ask('CA', ['sensitive_service'])).allowed).toBe(true); expect((await ask('NV', null)).allowed).toBe(true);
    for (const state of ['NV', null]) expect(await ask(state, ['sensitive_service'])).toMatchObject({ allowed: false, reason: expect.stringContaining('outside California') });
    expect(() => namesItsTags(['general_medical'], ['abortion'])).toThrow('This record is marked Abortion'); expect(() => namesItsTags(['general_medical'], ['sensitive_service'])).toThrow('Sensitive service'); expect(() => namesItsTags(['reproductive_health'], ['abortion', 'sensitive_service'])).not.toThrow();
    await expect(logDisclosure(f.officer, { memberId: f.member, recipientName: 'ZZTEST Clinic', recipientOrganizationId: await org('NV'), purpose: 'treatment', categories: ['sud_other'], description: 'ZZTEST', tags: ['sensitive_service'] })).rejects.toThrow('cannot be shared');
    expect(await f.db.query(`select 1 from o_disclosure_refusal where agency_id = $1 and recipient_name = 'ZZTEST Clinic'`, [f.agencyId])).toHaveLength(1);
  });

  it('sends the notice for Part 2 records in the words of counsel', async () => {
    const { saveSettings } = await import('../../src/modules/compliance/settings.js'); const { part2Notice, PART2_NOTICE } = await import('../../src/modules/compliance/disclosures.js'); expect(await part2Notice(f.agencyId)).toBe(PART2_NOTICE);
    await expect(saveSettings(f.officer, { part2_notice: 'ZZTEST notice' })).rejects.toThrow('Name the attorney'); await saveSettings(f.officer, { part2_notice: 'ZZTEST notice', part2_notice_by: 'ZZTEST Counsel' }); expect(await part2Notice(f.agencyId)).toBe('ZZTEST notice');
  });
});
