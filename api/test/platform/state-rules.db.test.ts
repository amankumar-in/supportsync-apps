// A new edition of a state number counts from its day, once a second Operator approved it (NFR-227).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screenStay, stayClocks } from '../../src/modules/clinical/tcs-rules.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('state rules', () => {
  let db: typeof import('../../src/db/client.js'); let rules: typeof import('../../src/modules/platform-console/state-rules.js'); let values: typeof import('../../src/lib/state-values.js');
  const operator = (id: string) => ({ user: { id, name: `ZZTEST ${id}`, email: `${id}@zztest.example` }, role: 'admin', title: null, keys: new Set<string>(), scopeAgencyId: null }) as never;
  beforeAll(async () => {
    process.env.DATABASE_URL = url; db = await import('../../src/db/client.js'); rules = await import('../../src/modules/platform-console/state-rules.js'); values = await import('../../src/lib/state-values.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    await db.query(`delete from pc_rule_edition where source like 'ZZTEST%'`);
  }, 120_000);
  afterAll(async () => { if (db) { await db.query(`delete from pc_rule_edition where source like 'ZZTEST%'`); values.setEditions([]); await db.pool.end(); } });

  it('counts from its day after a second person approved it', async () => {
    const contact = (discharge: string) => stayClocks({ path: 'high', discharge, contactOn: null, visitOn: null, closedOn: null, agencyContactDays: 3, today: discharge }).find((c) => c.key === 'contact')!.days;
    expect(screenStay).toBeTypeOf('function'); expect(contact('2027-03-01')).toBe(7);
    const id = await rules.proposeEdition(operator('zz-one'), { key: 'tcs_contact_days', effective_from: '2027-02-01', value: '5', source: 'ZZTEST letter' });
    await rules.loadEditions(); expect(contact('2027-03-01')).toBe(7);
    await expect(rules.approveEdition(operator('zz-one'), id)).rejects.toThrow('Another Operator');
    await rules.approveEdition(operator('zz-two'), id);
    expect(contact('2027-03-01')).toBe(5); expect(contact('2027-01-31')).toBe(7);
    expect((await rules.listStateRules()).find((r) => r.key === 'tcs_contact_days')!.editions).toHaveLength(1);
  });
  it('takes whole numbers and billing codes only', () => {
    expect(rules.readValue('codes_education', '98960, 98961')).toEqual(['98960', '98961']);
    expect(() => rules.readValue('codes_education', 'nine')).toThrow('billing codes'); expect(() => rules.readValue('text_day_limit', '1.5')).toThrow('whole number');
  });
});
