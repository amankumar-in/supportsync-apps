// The shared event feed hears of eligibility and authorizations once, with a record's ID and nothing about anybody (ELIG-248). Every name here is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('eligibility events', () => {
  let db: typeof import('../../src/db/client.js');
  const heard: Array<{ event: string; record_id: string }> = [];

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'ss-events-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const events = await import('../../src/modules/developer/events.js'); await import('../../src/modules/eligibility/events.js');
    const named = new Set(events.EVENTS.map((e) => e.event)); events.onPublished((e) => { if (named.has(e.event)) heard.push({ event: e.event, record_id: e.record_id }); });
  }, 120_000);
  afterAll(async () => { if (db) await db.pool.end(); });

  it('says a check has an answer once, and an authorization once it is approved', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const engine = await import('../../src/platform/engine.js'); const { inAgency } = await import('../../src/db/scope.js');
    const agency = await createAgency({ name: 'ZZTEST Events Agency', slug: `zztest-events-${Date.now()}`, npi: '1234567893' });
    await inAgency(agency.id, async () => {
      const ctx = await systemCtx(agency.id); const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
      const member = await make('member', { first_name: 'Alex', last_name: 'Zztest', date_of_birth: '1980-01-15', status: 'active' });
      const payer = await make('payer', { name: 'ZZTEST Plan', short_name: 'ZZPlan', type: 'medi_cal_mcp', status: 'active' });
      const check = await make('eligibility_check', { member_id: member.id, payer_id: payer.id, status: 'pending', service_date: '2026-12-01', method: 'manual', run_at: new Date().toISOString() });
      expect(heard).toEqual([]);
      await engine.updateRecord(ctx, 'eligibility_check', check.id, { status: 'active', active: true }, { system: true });
      await engine.updateRecord(ctx, 'eligibility_check', check.id, { headline: 'ZZTEST' }, { system: true });
      const auth = await make('authorization', { member_id: member.id, payer_id: payer.id, status: 'draft', type: 'initial' });
      await engine.updateRecord(ctx, 'authorization', auth.id, { status: 'approved', start_date: '2026-12-01', end_date: '2027-03-01' }, { system: true });
      await expect.poll(() => heard).toEqual([{ event: 'eligibility.recorded', record_id: check.id }, { event: 'authorization.recorded', record_id: auth.id }]);
    });
  }, 60_000);
});
