// The only administrator of an agency is let back in by two Operators, after a named contact confirmed who they are (PLAT-093). Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('letting the only administrator back in', () => {
  let db: typeof import('../../src/db/client.js'); let rec: typeof import('../../src/modules/platform-console/tenants/admin-recovery.js'); let agencies: typeof import('../../src/lib/agencies.js'); let agency: { id: string; roles: Record<string, string> }; let boss = ''; const run = Date.now();
  const one: any = { user: { id: `zz-op-1-${run}`, name: 'ZZTEST Operator One', email: 'one@example.test' }, ip: '', scopeAgencyId: null, can: () => true, keys: new Set() }; const two: any = { ...one, user: { id: `zz-op-2-${run}`, name: 'ZZTEST Operator Two', email: 'two@example.test' } };
  const contact = { name: 'ZZTEST Contact', title: 'Director', phone: '805-555-0142', email: `contact@zz${run}.test` }; const ask = async () => { const { contacts } = await rec.recoveryOf(one, agency.id); return rec.askRecovery(one, agency.id, { contact_id: contacts[0]!.id, how: 'call_with_contact', reason: 'ZZTEST lost phone' }); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); rec = await import('../../src/modules/platform-console/tenants/admin-recovery.js'); agencies = await import('../../src/lib/agencies.js');
    agency = await agencies.createAgency({ name: 'ZZTEST Alone', slug: `zztest-alone-${run}`, timezone: 'America/Los_Angeles' }) as any; boss = await agencies.addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'ZZTEST Boss', email: `boss@zz${run}.test`, password: 'violet-Harbor-lamp-1!' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('needs a contact who was on file before, and a second Operator', async () => {
    await rec.saveContacts(one, agency.id, [contact]); await expect(ask()).rejects.toThrow(/less than a day ago/); await db.query(`update pc_notice_contact set added_at = added_at - interval '2 days' where agency_id = $1`, [agency.id]);
    const r = await ask(); await expect(ask()).rejects.toThrow(/waiting for approval/); await expect(rec.saveContacts(one, agency.id, [])).rejects.toThrow(/waiting for approval/); await expect(rec.decideRecovery(one, agency.id, r.id, { approve: true })).rejects.toThrow(/Another Operator/);
    expect(await db.query(`select 1 from portal_recovery where user_id = $1`, [boss])).toEqual([]);
    await db.query(`insert into passkey (id, user_id, public_key, credential_id, counter, device_type, backed_up) values ($1, $2, 'k', $1, 0, 'singleDevice', false)`, [`zz-alone-${run}`, boss]); await db.query(`insert into session (id, token, user_id, expires_at, created_at, updated_at) values ($1, $1, $2, now() + interval '1 hour', now(), now())`, [`zz-s-${run}`, boss]);
    const given = await rec.decideRecovery(two, agency.id, r.id, { approve: true }); expect(given.code).toMatch(/^\d{6}$/); expect(given.url).toContain('http'); expect(await db.query(`select 1 from passkey where user_id = $1 union all select 1 from session where user_id = $1`, [boss])).toEqual([]);
    expect((await db.query<{ to_address: string }>(`select to_address from outbox_message where agency_id = $1 and kind = 'admin_recovery' order by 1`, [agency.id])).map((x) => x.to_address)).toEqual([`boss@zz${run}.test`, contact.email]); await expect(rec.decideRecovery(two, agency.id, r.id, { approve: true })).rejects.toThrow(/decided already/);
  });
  it('does nothing where another administrator can help', async () => {
    await agencies.addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'ZZTEST Second', email: `second@zz${run}.test`, password: 'violet-Harbor-lamp-1!' }); await expect(ask()).rejects.toThrow(/another administrator/); expect((await rec.recoveryOf(one, agency.id)).only_admin).toBeNull();
  });
});
