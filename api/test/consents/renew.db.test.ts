// A signed sharing form that is about to end gets one new form to sign. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a sharing form that is about to end', () => {
  let db: any; let engine: any; let renew: any; let ctx: any; let agencyId: string; let userId: string; let today: string; let dates: any; let n = 0;
  const ending = async (days: number) => {
    const m = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: `Renew${++n}`, date_of_birth: '1980-01-01', status: 'active', phone: '8055550142', email: `renew${n}@example.test`, ok_email: true }, { system: true });
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, `renew${n}@example.test`, m.id]);
    const [c] = await db.query(`insert into o_consent (agency_id, number, member_id, type, criteria, contact_choice, signed_on, expires_on, method, determined_by, contact_choice, created_at, updated_at) values ($1,$2,$3,'ascmi_ab133','{"managed_care":true,"bh_services":false,"ji_prerelease":false}','Text and phone call',$4,$5,'written',$6,'Text only',now(),now()) returning id`, [agencyId, `ZZ-${n}`, m.id, dates.addDays(today, days - 365), dates.addDays(today, days), userId]);
    return { member: m.id as string, consent: c.id as string };
  };
  const made = (member: string) => db.query(`select r.keys->>'renews' as renews, r.status from o_signature_request r where r.member_id = $1`, [member]);

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js');
    renew = await import('../../src/modules/consents/renew.js'); dates = await import('../../src/modules/clinical/rules.js'); const forms = await import('../../src/modules/consents/forms.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-renew-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Renewal Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    userId = await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    today = (await import('../../src/modules/clinical/common.js')).todayOf(ctx); await forms.ensureStarterConsentForms(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('makes one new form inside 30 days, once, and tells the member', async () => {
    const soon = await ending(20); const later = await ending(45);
    await renew.renewSharingForms(agencyId); await renew.renewSharingForms(agencyId);
    const forms = await made(soon.member);
    expect(forms).toEqual([{ renews: soon.consent, status: 'sent' }]);
    expect(await made(later.member)).toEqual([]);
    const messages = await db.query(`select 1 from outbox_message where agency_id = $1 and "to" = 'renew1@example.test'`, [agencyId]);
    expect(messages).toHaveLength(1);
  });
});
