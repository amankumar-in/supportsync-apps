// The referral form on an agency's website (MEMB-078, EXCH-201): it goes on only with the privacy officer's approval, arrives as a
// referral from the web with its source, is answered without health details, and takes a sensitive program's tag. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a referral sent from the website', () => {
  let db: typeof import('../../src/db/client.js'); let forms: typeof import('../../src/modules/crm/forms.js'); let engine: typeof import('../../src/platform/engine.js');
  let admin: any; let token: string; let program: string;
  const from = { ip: '127.0.0.1', userAgent: 'test' };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); forms = await import('../../src/modules/crm/forms.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-webref-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Web referral', slug, timezone: 'America/Los_Angeles' });
    admin = await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'Test-password-4821!' }));
    program = String((await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true, skipHooks: true, incomplete: true })).id);
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  const answers = { sender: 'family', first_name: 'ZZTEST', person_last_name: 'Webb', person_dob: '1980-02-03', reason: 'Needs help finding housing.', referrer_name: 'Ana Friend', referrer_phone: '8055550144', referrer_email: 'ana@example.test', member_aware: 'yes', consent: true };
  const rows = async () => db.query<any>(`select number, arrived_by, origin, status, referrer_name, member_aware from o_referral where agency_id = $1 and person_last_name = 'Webb'`, [admin.agency.id]);

  it('stays off until the privacy officer approves it', async () => {
    const saved = await forms.saveForm(admin, null, { name: 'ZZTEST referrals', config: { kind: 'referral', programs: [program], privacyNoticeUrl: 'https://example.test/privacy' }, active: false });
    expect(saved).toMatchObject({ active: false, approval: 'needed' });
    await expect(forms.saveForm(admin, saved.id, { active: true })).rejects.toThrow(/privacy officer/);
    const { runAction } = await import('../../src/platform/actions.js'); await runAction(admin, 'approve_lead_form', { form_id: saved.id });
    expect((await forms.saveForm(admin, saved.id, { active: true })).active).toBe(true); token = saved.token;
  });

  it('asks in English or Spanish, and what is sent arrives once in the referral inbox', async () => {
    const es = await forms.showForm(token, 'es'); expect(es.questions.map((q) => q.key)).toContain('sender'); expect(JSON.stringify(es)).toContain('Fecha de nacimiento'); expect(es.questions.map((q) => q.key)).not.toContain('program_id');
    await expect(forms.submitForm(token, { ...answers, consent: false }, from)).rejects.toThrow(/Consent/);
    await expect(forms.submitForm(token, { ...answers, referrer_phone: '' }, from)).rejects.toMatchObject({ fields: [{ path: 'referrer_phone' }] });
    const first = await forms.submitForm(token, answers, from); const again = await forms.submitForm(token, answers, from);
    expect(again.reference).toBe(first.reference);
    expect(await rows()).toEqual([{ number: first.reference, arrived_by: 'web_form', origin: 'self_or_family', status: 'new', referrer_name: 'Ana Friend', member_aware: 'yes' }]);
    const mail = await db.query<any>(`select to_address, subject, body from outbox_message where agency_id = $1 and kind = 'referral_received'`, [admin.agency.id]);
    expect(mail).toHaveLength(1); expect(mail[0].to_address).toBe('ana@example.test'); expect(`${mail[0].subject} ${mail[0].body}`).not.toMatch(/housing|Webb|ECM/);
  });

  it('drops junk and a filled trap without saying so', async () => {
    expect(await forms.submitForm(token, { ...answers, person_dob: '1981-02-03', reason: 'Buy http://a.test http://b.test http://c.test' }, from)).toEqual({ ok: true, reference: null });
    expect(await forms.submitForm(token, { ...answers, person_dob: '1982-02-03', website: 'x' }, from)).toEqual({ ok: true });
    expect(await rows()).toHaveLength(1);
  });
});
