// The consent basis (FORM-206, 207, 223, PORT-114): worked out from the records, kept with each signature, never changed after.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { basisOf, type BasisHelper, type MemberFacts } from '../../src/modules/documents/who-signs.js';
import { grantProblem } from '../../src/modules/portal/access.js';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: '1' }); });

const adult: MemberFacts = { date_of_birth: '1980-01-01' };
const child: MemberFacts = { date_of_birth: '2018-01-01' };
const helper = (authority_basis: string, more: Partial<BasisHelper> = {}): BasisHelper => ({ name: 'ZZTEST Ana Reyes', relationship: 'Parent', relationship_es: 'Padre o madre', may_sign: true, authority_basis, authority_covers: 'both', valid_until: null, revoked_on: null, authority_verified_on: '2026-12-02', ...more });
const on = '2026-12-23';

describe('basisOf', () => {
  it('names each basis, who and why', () => {
    expect(basisOf(adult, null, on)).toMatchObject({ key: 'own_adult', words: 'Own consent, adult' });
    expect(basisOf({ ...child, is_minor_consent: true }, null, on).key).toBe('own_minor');
    expect(basisOf(child, null, on, { basis: 'Court declaration', on: '2026-03-01' })).toMatchObject({ key: 'own_emancipated', words: 'Own consent: emancipated minor (Court declaration, Mar 1, 2026)' });
    expect(basisOf(child, helper('Legal guardian'), on)).toMatchObject({ key: 'parent_guardian', words: 'Guardian: ZZTEST Ana Reyes, parent, authority checked Dec 2, 2026' });
    expect(basisOf(child, helper('Parent'), on).words).toBe('Parent: ZZTEST Ana Reyes, authority checked Dec 2, 2026');
    expect(basisOf(adult, helper('Conservatorship order', { relationship: 'Sibling', valid_until: '2027-05-01' }), on)).toMatchObject({ key: 'conservator', words: 'Conservator: ZZTEST Ana Reyes, sibling, authority checked Dec 2, 2026, valid until May 1, 2027' });
    expect(basisOf(adult, helper('Court order'), on).key).toBe('court_order');
    for (const b of ['Power of attorney', 'Health care agent', 'Health care surrogate']) expect(basisOf(adult, helper(b), on).key).toBe('health_care_agent');
    expect(basisOf(adult, helper('Legal guardian'), on).words_es).toContain('Tutor: ZZTEST Ana Reyes');
  });
  it('says why nobody may sign yet', () => {
    expect(basisOf(child, null, on).key).toBe('none');
    expect(basisOf(adult, helper('Power of attorney', { authority_covers: 'money' }), on)).toMatchObject({ key: 'none', words: expect.stringContaining('covers money only') });
    expect(basisOf(adult, helper('Conservator', { authority_verified_on: null }), on).words).toContain('not been checked');
  });
  it('reads emancipation from the record: the minor consents, a parent no longer counts, and not before its day', () => {
    const free = { date_of_birth: '2010-01-01', emancipated_basis: 'court', emancipated_on: '2026-03-01' };
    expect(basisOf(free, null, on)).toMatchObject({ key: 'own_emancipated', words: 'Own consent: emancipated minor (declared by a court, Mar 1, 2026)' });
    expect(basisOf({ ...free, safety_hold: true }, null, on).key).toBe('own_emancipated');
    expect(basisOf(free, helper('Parent'), on).key).toBe('none');
    expect(basisOf({ ...free, emancipated_on: '2027-06-01' }, null, on).key).toBe('none');
    const member = { id: 'm', ...free, safety_hold: false, is_minor_consent: false };
    expect(grantProblem({ member_id: 'm', basis: 'parent_guardian_of_minor', revoked_at: null, approved_at: 'x', starts_on: null, expires_on: null } as never, member, on)).toBe('turned_18');
  });
  it('names no parent under a safety hold or for care a minor consented to', () => {
    for (const member of [{ ...child, safety_hold: true }, { ...child, is_minor_consent: true }, { ...adult, safety_hold: true }]) {
      for (const found of [basisOf(member, helper('Parent'), on), basisOf(member, null, on)]) expect(`${found.words} ${found.words_es}`).not.toMatch(/ZZTEST|Ana/);
      expect(basisOf(member, helper('Parent'), on).key).toBe('none');
    }
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the consent basis kept with a signature', () => {
  let db: any; let engine: any; let esign: any; let send: any; let forms: any; let files: any; let ana: any; let ctx: any; let agencyId: string; let release: string; let today: string; let dates: any;
  const grant = () => ({ categories: ['general_medical'], recipient_name: `ZZTEST Partner ${Math.random()}`, expires_on: dates.addMonths(today, 6) });
  const make = async (age: number, contact?: Record<string, unknown>, delivery: 'paper' | 'in_person' = 'paper') => {
    const member = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Basis', date_of_birth: dates.addMonths(today, -12 * age), status: 'active', phone: '8055550142' }, { system: true });
    const kin = contact ? await engine.createRecord(ctx, 'member_contact', { member_id: member.id, first_name: 'ZZTEST', last_name: 'Kin', relationship: 'parent', may_sign: true, authority_verified_on: today, ...contact }, { system: true }) : null;
    const sent = await send.sendConsents(ana, { member_id: member.id, forms: [release], delivery, release: grant(), signers: [kin ? { kind: 'helper', contact_id: kin.id } : { kind: 'member' }] });
    const id = sent.requests[0].id as string; const [signer] = await db.query(`select id from sig_signer where request_id = $1`, [id]);
    return { member, kin, id, signer: signer.id as string, path: sent.sign_path as string | null };
  };
  const paper = async (made: Awaited<ReturnType<typeof make>>) => {
    const { PDFDocument } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(made.id);
    const scan = await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: made.member.id });
    const boxes = await db.query(`select id, choice from sig_field where request_id = $1 and type = 'checkbox'`, [made.id]);
    await esign.recordPaper(ana, made.id, made.signer, { signed_on: today, scan_id: scan.id, ticked: [...new Map(boxes.map((b: any) => [b.choice, b.id])).values()] });
  };
  const kept = async (id: string) => (await db.query(`select s.basis, r.consent_basis as on_request, (select c.consent_basis from o_consent c where c.signature_request_id = r.id and c.type <> 'electronic_records' limit 1) as on_consent from o_signature_request r join sig_signer s on s.request_id = r.id where r.id = $1`, [id]))[0];

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js'); esign = await import('../../src/modules/documents/esign.js');
    forms = await import('../../src/modules/consents/forms.js'); send = await import('../../src/modules/consents/send.js'); files = await import('../../src/modules/documents/files.js'); dates = await import('../../src/modules/clinical/rules.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-basis-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Basis Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    await db.query(`update agency set settings = settings || '{"practice": true}'::jsonb where id = $1`, [agencyId]);
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' }));
    ctx = ana;
    today = (await import('../../src/modules/clinical/common.js')).todayOf(ana); await forms.ensureStarterConsentForms(agencyId); release = (await forms.allForms(agencyId)).find((f: any) => f.consent_type === 'release_of_information').key;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps what a helper rested on, and a later change of their record changes nothing', async () => {
    const made = await make(8, { authority_basis: 'Legal guardian' });
    const before = await esign.requestDetail(ana, made.id);
    expect(before.basis).toEqual([expect.objectContaining({ signed: false, words: expect.stringContaining('Guardian: ZZTEST Kin') })]);
    expect((await kept(made.id)).on_request).toBe('parent_guardian');
    await paper(made);
    const row = await kept(made.id);
    expect(row.basis).toMatchObject({ key: 'parent_guardian', helper_basis: 'Legal guardian', checked_on: today });
    expect(row.on_consent).toBe(row.basis.words);
    await engine.updateRecord(ctx, 'member_contact', made.kin.id, { authority_basis: 'Court order', may_sign: false, revoked_on: today }, { system: true });
    expect(await kept(made.id)).toEqual(row);
    const after = await esign.requestDetail(ana, made.id);
    expect(after.basis).toEqual([expect.objectContaining({ signed: true, words: row.basis.words })]);
    expect(after.events.some((e: any) => String(e.detail).includes(`Consent basis: ${row.basis.words}`))).toBe(true);
  });

  it('keeps it for a signature on a screen, and a request signed before this was kept says so', async () => {
    const made = await make(46, undefined, 'in_person');
    const token = made.path!.split('/').pop()!.split('?')[0]!;
    await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 't'); await esign.publicDocument(token, '', 't');
    const boxes = await db.query(`select id, choice from sig_field where request_id = $1 and type = 'checkbox'`, [made.id]);
    await esign.publicSign(token, { method: 'tap', values: Object.fromEntries([...new Map(boxes.map((b: any) => [b.choice, b.id])).values()].map((id) => [id, 'true'])) } as any, '', 't');
    expect(await kept(made.id)).toMatchObject({ basis: { key: 'own_adult' }, on_request: 'own_adult', on_consent: 'Own consent, adult' });
    await db.query(`update sig_signer set basis = null where request_id = $1`, [made.id]);
    expect((await esign.requestDetail(ana, made.id)).basis).toEqual([expect.objectContaining({ words: 'Not recorded at the time' })]);
  });

  it('refuses a child under a safety hold, whose parent is refused as well', async () => {
    const member = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Held', date_of_birth: dates.addMonths(today, -100), status: 'active', safety_hold: true, safety_hold_reason: 'ZZTEST' }, { system: true });
    await expect(send.sendConsents(ana, { member_id: member.id, forms: [release], delivery: 'paper', release: grant(), signers: [{ kind: 'member' }] })).rejects.toThrow(/cannot sign/);
  });
});
