// New behavior is off behind its release flag until it is turned on for an agency (NFR-230).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('release flags', () => {
  let db: typeof import('../../src/db/client.js'); let switches: typeof import('../../src/modules/platform-console/switches.js');
  beforeAll(async () => {
    process.env.DATABASE_URL = url; db = await import('../../src/db/client.js'); switches = await import('../../src/modules/platform-console/switches.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { if (db) { await db.query(`delete from pc_flag where key like 'zztest%'`); await db.pool.end(); } });

  it('is off until turned on for the agency', async () => {
    const who = { agencyId: '00000000-0000-4000-8000-000000000001' }; const key = `zztest_${Date.now()}`;
    expect(await switches.releasedFor(who)).not.toContain(`release.${key}`); await expect(switches.assertReleased(key, who)).rejects.toThrow('not available yet');
    await db.query(`insert into pc_flag (key, name, type, owner_name, created_at, created_by_name) values ($1,'ZZTEST','release','ZZTEST',now(),'ZZTEST')`, [key]);
    await db.query(`insert into pc_flag_rule (flag, scope, value, is_on) values ($1,'agency',$2,true)`, [key, who.agencyId]); switches.forgetSwitches();
    expect(await switches.releasedFor(who)).toContain(`release.${key}`); expect(await switches.releasedFor({ agencyId: '00000000-0000-4000-8000-000000000002' })).not.toContain(`release.${key}`);
  });
});
