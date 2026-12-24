// A demo agency, also one that was never given a kind, uses every starter form for members with ordinary names; a real agency uses approved wording only. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('blanks of the starter consent forms', () => {
  let f: Fixture; let forms: typeof import('../../src/modules/consents/forms.js'); let send: typeof import('../../src/modules/consents/send.js'); let member: string; let admin: any; const sys = { system: true, skipHooks: true };
  const of = async (type: string) => (await forms.allForms(f.agencyId)).find((x) => x.consent_type === type)!;
  const kind = async (platform: object | null) => { await f.db.query(`update agency set settings = case when $2::jsonb is null then settings - 'platform' else jsonb_set(settings, '{platform}', $2::jsonb) end where id = $1`, [f.agencyId, platform && JSON.stringify(platform)]); const [a] = await f.db.query<any>(`select * from agency where id = $1`, [f.agencyId]); return { ...f.officer, agency: { ...f.officer.agency, ...a }, can: () => true } as any; };
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); forms = await import('../../src/modules/consents/forms.js'); send = await import('../../src/modules/consents/send.js'); admin = await kind(null);
    await forms.ensureStarterConsentForms(f.agencyId); member = (await f.engine.createRecord(admin, 'member', { first_name: 'Rosa', last_name: 'Delgado', date_of_birth: '1980-01-01', status: 'active', phone: '8055550142' }, sys)).id;
  }, 180_000);
  afterAll(async () => { await f?.end(); });

  it('lets an agency without a kind use drafts for a member with an ordinary name, and a real agency only what is approved', async () => {
    const release = await of('release_of_information'); const problem = async (ctx: any) => (await send.consentOptions(ctx, member)).forms.find((x: any) => x.key === release.key)!.languages.english!.problem;
    expect(await problem(admin)).toBeNull(); expect(await problem(await kind({ kind: 'demo' }))).toBeNull(); expect(await problem(await kind({ kind: 'production', baaReference: 'ZZTEST' }))).toMatch(/not approved/); admin = await kind(null);
  });

  it('fills in what the records of the agency say, in both languages, and only once', async () => {
    await f.db.query(`update o_program set deleted_at = now() where agency_id = $1`, [f.agencyId]);
    await f.engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, sys); await f.engine.createRecord(admin, 'program', { name: 'ZZTEST Housing', type: 'cs', status: 'active' }, sys);
    await f.db.query(`insert into o_policy (agency_id, number, name, status, effective_on) values ($1, 'POL-Z1', 'Notice of Privacy Practices', 'active', '2026-12-01')`, [f.agencyId]);
    expect(await forms.fillKnownEverywhere()).toBeGreaterThanOrEqual(4); const services = await of('services'); const notice = await of('privacy_notice');
    expect(services.wording.english.texts.body).toContain('receive Enhanced Care Management and Community Supports from'); expect(services.wording.spanish.texts.body).toContain('Administración de la Atención Mejorada y Apoyos Comunitarios');
    expect(notice.wording.english.texts.body).toContain('dated December 1, 2026'); expect(notice.wording.spanish.texts.body).toContain('1 de diciembre de 2026'); expect(forms.wordingProblem(notice, 'english', true)).toBeNull(); expect(await forms.fillKnownEverywhere()).toBe(0);
  });

  it('asks an administrator for the rest with a proposal for each, and then every form can be used', async () => {
    for (const form of (await forms.allForms(f.agencyId)).filter((x) => !x.state)) {
      const view = await forms.viewForm(admin, form.key); const open = view.blanks.english!; if (!open.length) continue;
      expect(open.every((b) => b.label && b.start && b.line.includes('…') === Boolean(b.line))).toBe(true);
      await expect(forms.fillBlanks(admin, { form_key: form.key, language: 'english', answers: [] })).rejects.toThrow('is required');
      await forms.fillBlanks(admin, { form_key: form.key, language: 'english', answers: open.map((b) => ({ blank: b.blank, text: b.start })) });
    }
    for (const form of (await forms.allForms(f.agencyId)).filter((x) => !x.state)) { expect(forms.wordingProblem(form, 'english', true)).toBeNull(); expect(forms.blanksIn(form.wording.spanish.texts), form.name).toEqual([]); expect(form.wording.english.status).toBe('draft'); }
    const telehealth = await of('telehealth_video'); expect(telehealth.wording.english.texts.verbal_script).toContain('For example the video or sound may stop working');
    const sent = await send.sendConsents(admin, { member_id: member, forms: [telehealth.key, (await of('recording')).key, (await of('services')).key], delivery: 'paper' } as never); expect(sent.requests).toHaveLength(3);
  });
});
