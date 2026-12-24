// Who signs by age, and when a signed permission for substance use information is in force (documents/minor-rules.ts).
// A safety hold on a child. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { childSignsToo, sudHold } from '../../src/modules/documents/minor-rules.js';
import { authorityFor, helperProblem, type HelperFacts } from '../../src/modules/documents/who-signs.js';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: '1' }); });

describe('the age rules', () => {
  it('has the child sign too only when young and in substance use treatment', () => {
    expect(childSignsToo({ age: 8, treatment: true })).toBe(true);
    for (const of of [{ age: 8, treatment: false }, { age: 13, treatment: true }, { age: 8, treatment: true, minorConsent: true }, { age: 8, treatment: true, safetyHold: true }]) expect(childSignsToo(of)).toBe(false);
  });
  it('says when a permission is not in force', () => {
    expect(sudHold({ age: 8, signers: ['representative'] })).toBe('child_too'); expect(sudHold({ age: 8, signers: ['member', 'representative'] })).toBeNull();
    expect(sudHold({ age: 13, signers: ['representative'] })).toBe('only_member'); expect(sudHold({ age: 13, signers: ['member'] })).toBeNull();
    expect(sudHold({ age: 18, signers: ['representative'] })).toBeNull(); expect(sudHold({ age: 16, signers: ['representative'], emancipated: true })).toBeNull();
  });
  it('lets a court-named person sign for a child under a safety hold only when recorded as outside it', () => {
    const today = '2026-12-23'; const authority = authorityFor({ date_of_birth: '2018-01-01', safety_hold: true }, today);
    const court: HelperFacts = { may_sign: true, authority_basis: 'Court-appointed guardian', authority_verified_on: today, valid_until: null, revoked_on: null };
    expect(helperProblem(court, today, authority)).toMatch(/Safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign/);
    expect(helperProblem({ ...court, outside_safety_hold: true }, today, authority)).toBeNull();
    expect(helperProblem({ ...court, authority_basis: 'Parent of a minor', outside_safety_hold: true }, today, authority)).toMatch(/Safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign/);
    expect(helperProblem({ ...court, authority_verified_on: null, outside_safety_hold: true }, today, authority)).toMatch(/not been checked/);
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('who signs the sharing form by age', () => {
  let db: any; let engine: any; let esign: any; let send: any; let forms: any; let files: any; let consents: any; let ana: any; let agencyId: string; let today: string; let dates: any; let program: any;
  const criteria = { managed_care: true, bh_services: false, ji_prerelease: false };
  const child = async (age: number, more: Record<string, unknown> = {}, name = 'Young') => {
    const member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST', last_name: name, date_of_birth: dates.addMonths(today, -12 * age - 2), status: 'active', phone: '8055550143', ...more }, { system: true });
    const parent = await engine.createRecord(ana, 'member_contact', { member_id: member.id, first_name: 'ZZTEST', last_name: 'Parent', relationship: 'parent', may_sign: true, authority_basis: 'Parent of a minor', authority_verified_on: today }, { system: true });
    return { member, parent };
  };
  const give = (made: Awaited<ReturnType<typeof child>>, who: Array<'member' | 'helper'>, more: Record<string, unknown> = {}) => send.sendConsents(ana, { member_id: made.member.id, forms: ['ascmi_ab133'], delivery: 'paper', criteria, signers: who.map((kind) => (kind === 'member' ? { kind } : { kind, contact_id: made.parent.id })), ...more });
  /** Records the paper with “Yes” to every permission, one person after another. */
  const sign = async (made: Awaited<ReturnType<typeof child>>, id: string) => {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    for (const s of await db.query(`select id from sig_signer where request_id = $1 order by position`, [id])) {
      const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(s.id);
      const scan = await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: made.member.id });
      const boxes = await db.query(`select id, choice, label from sig_field where request_id = $1 and signer_id = $2 and type = 'checkbox' order by y`, [id, s.id]);
      const ticked = [...new Set(boxes.map((b: any) => b.choice))].map((q) => (boxes.find((b: any) => b.choice === q && b.label.startsWith('Yes')) ?? boxes.filter((b: any) => b.choice === q).at(-1)).id);
      await esign.recordPaper(ana, id, s.id, { signed_on: today, scan_id: scan.id, ticked });
    }
  };
  const share = (made: Awaited<ReturnType<typeof child>>, ctx = ana) => consents.canDisclose(ctx, { memberId: made.member.id, category: 'sud_part2', purpose: 'care_coordination', recipientName: 'ZZTEST Partner' });
  const notes = async (made: Awaited<ReturnType<typeof child>>, ctx = ana) => Object.values((await consents.consentPanel(ctx, made.member.id)).sud_notes);
  const without = () => ({ ...ana, can: (p: string) => p !== 'phi.sensitive' && ana.can(p) });

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js'); esign = await import('../../src/modules/documents/esign.js');
    forms = await import('../../src/modules/consents/forms.js'); send = await import('../../src/modules/consents/send.js'); files = await import('../../src/modules/documents/files.js'); dates = await import('../../src/modules/clinical/rules.js'); consents = await import('../../src/modules/clinical/consents.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-ages-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Ages Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    await db.query(`update agency set settings = settings || '{"practice": true}'::jsonb where id = $1`, [agencyId]);
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' }));
    today = (await import('../../src/modules/clinical/common.js')).todayOf(ana); await forms.ensureStarterConsentForms(agencyId);
    program = await engine.createRecord(ana, 'program', { name: 'ZZTEST Treatment', type: 'bh', part2_program: true }, { system: true });
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('8 years old, no treatment: the parent signs alone, and their yes is not in force for that one permission', async () => {
    const made = await child(8);
    await expect(give(made, ['helper'])).rejects.toThrow(/substance use treatment/);
    await expect(give(made, ['member', 'helper'], { child_treatment: false })).rejects.toThrow(/cannot sign/);
    const r = await give(made, ['helper'], { child_treatment: false }); await sign(made, r.requests[0].id);
    expect(await share(made)).toMatchObject({ allowed: false, reason: 'The child must sign too before substance use information may be shared.' });
    expect(await notes(made)).toEqual(['The child must sign too before substance use information may be shared.']);
    expect(await consents.canDisclose(ana, { memberId: made.member.id, category: 'housing', purpose: 'care_coordination', recipientName: 'ZZTEST Partner' })).toMatchObject({ allowed: true });
  });
  it('8 years old, in treatment: child and parent both sign, the child first, and then it is in force', async () => {
    const made = await child(8);
    await expect(give(made, ['helper'], { child_treatment: true })).rejects.toThrow(/Both must sign/);
    const r = await give(made, ['member', 'helper'], { child_treatment: true });
    expect(await db.query(`select kind from sig_signer where request_id = $1 order by position`, [r.requests[0].id])).toEqual([{ kind: 'member' }, { kind: 'helper' }]);
    await sign(made, r.requests[0].id);
    expect(await share(made)).toMatchObject({ allowed: true });
    expect(await db.query(`select child_treatment from o_consent where signature_request_id = $1`, [r.requests[0].id])).toEqual([{ child_treatment: true }]);
  });
  it('13 years old, the parent’s yes: only the member can permit it, and only staff who may see restricted records read why', async () => {
    const made = await child(13); const r = await give(made, ['helper']); await sign(made, r.requests[0].id);
    expect(await share(made)).toMatchObject({ allowed: false, reason: 'Only the member can permit sharing substance use information.' });
    expect((await share(made, without())).reason).not.toMatch(/member can permit/);
    expect(await notes(made)).toEqual(['Only the member can permit sharing substance use information.']); expect(await notes(made, without())).toEqual([]);
  });
  it('13 years old, care consented to alone: the member signs, and it is in force', async () => {
    const made = await child(13, { is_minor_consent: true }); await expect(give(made, ['helper'])).rejects.toThrow(/cannot sign/);
    const r = await give(made, ['member']); await sign(made, r.requests[0].id); expect(await share(made)).toMatchObject({ allowed: true });
  });
  it('18 years old: the member alone', async () => {
    const made = await child(18); const r = await give(made, ['member']); await sign(made, r.requests[0].id);
    expect(await share(made)).toMatchObject({ allowed: true }); expect(await notes(made)).toEqual([]);
  });
  it('shows the parent of a 13 year old the same page and copy with and without treatment', async () => {
    const seen = async (treated: boolean) => {
      const made = await child(13, {}, 'Same');
      if (treated) await engine.createRecord(ana, 'episode', { member_id: made.member.id, program_id: program.id }, { system: true });
      const sent = await give(made, ['helper'], { delivery: 'in_person' }); const id = sent.requests[0].id;
      const token = sent.sign_path.split('/').pop().split('?')[0];
      await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 't'); await esign.publicDocument(token, '', 't');
      const page = await esign.publicState(token);
      const boxes = await db.query(`select id, choice from sig_field where request_id = $1 and type = 'checkbox' order by y`, [id]);
      await esign.publicSign(token, { method: 'tap', values: Object.fromEntries([...new Map(boxes.reverse().map((b: any) => [b.choice, b.id])).values()].map((x) => [x as string, 'true'])) }, '', 't');
      const [row] = await db.query(`select d.sha256 from o_signature_request r join o_document d on d.id = r.signed_document_id where r.id = $1`, [id]);
      const { extractText, getDocumentProxy } = await import('unpdf'); const storage = await import('../../src/modules/documents/storage.js');
      const copy = (await extractText(await getDocumentProxy(new Uint8Array(await storage.readBlob(agencyId, row.sha256))), { mergePages: true })).text;
      // Names of this run, ids, numbers, fingerprints and clock times differ between any two requests.
      const plain = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\b(SIG|DOC|M)-\d+/g, '$1').replace(/\b[0-9a-f]{12,64}\b/g, 'HASH').replace(/\d{1,2}:\d{2}(:\d{2})?(\.\d+)?/g, 'TIME').replace(/"(sig_[a-z_]*|token|packet)":"[^"]*"/g, '"$1"');
      return { page: plain(JSON.stringify(page)), copy: plain(copy) };
    };
    const [with_, without_] = [await seen(true), await seen(false)];
    expect(with_.page).toBe(without_.page); expect(with_.copy).toBe(without_.copy);
    expect(`${with_.page}${with_.copy}`).not.toMatch(/Only the member can permit|substance use treatment\?/);
  });
  it('asks the supervisor once when a safety hold leaves nobody who may sign, and closes the task when the hold is lifted', async () => {
    const made = await child(8);
    const open = () => db.query(`select count(*)::int as n from o_task where agency_id = $1 and source_key = $2 and status not in ('done','cancelled')`, [agencyId, `consent_hold:${made.member.id}`]).then((r: any) => r[0].n);
    await engine.updateRecord(ana, 'member', made.member.id, { safety_hold: true, safety_hold_reason: 'ZZTEST' }, { system: true });
    await expect.poll(open).toBe(1);
    await expect(give(made, ['helper'], {})).rejects.toThrow(/cannot sign/);
    expect((await send.consentOptions(ana, made.member.id)).nobody).toMatch(/No one can sign for this member yet: safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign/);
    await engine.updateRecord(ana, 'member_contact', made.parent.id, { authority_verified_on: today, notes: 'ZZTEST' }, { system: true });
    expect(await open()).toBe(1);
    await engine.updateRecord(ana, 'member', made.member.id, { safety_hold: false }, { system: true });
    await expect.poll(open).toBe(0);
  });
});
