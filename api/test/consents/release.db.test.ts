// The release of information: what the paper says, how long it may last, and who signs. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('release of information', () => {
  let db: any; let engine: any; let esign: any; let forms: any; let send: any; let files: any; let ana: any; let ctx: any; let agencyId: string; let m: any; const key: Record<string, string> = {}; let today: string; let dates: any;
  const words = async (requestId: string) => String((await db.query(`select x.content from o_signature_request r join doc_text x on x.document_id = r.document_id where r.id = $1`, [requestId]))[0]?.content ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ');
  const release = (more: Record<string, unknown> = {}) => ({ categories: ['general_medical', 'housing'], recipient_name: 'ZZTEST Housing Partner', expires_on: dates.addMonths(today, 6), ...more });
  const give = (more: Record<string, unknown> = {}, input: Record<string, unknown> = {}) => send.sendConsents(ana, { member_id: m.id, forms: [key.release], delivery: 'paper', release: release(more), ...input });
  const cancel = (id: string) => db.query(`update o_signature_request set status = 'voided' where id = $1`, [id]);
  const signPaper = async (id: string, answers: Record<string, string> = {}) => {
    const { PDFDocument } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(id);
    const scan = await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: m.id }); const [s] = await db.query(`select id from sig_signer where request_id = $1`, [id]);
    await esign.recordPaper(ana, id, s.id, { signed_on: today, scan_id: scan.id, ticked: (await db.query(`select id, choice, label from sig_field where request_id = $1 and type = 'checkbox'`, [id])).filter((f: any) => answers[f.choice] === f.label).map((f: any) => f.id) });
  };

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js'); esign = await import('../../src/modules/documents/esign.js');
    forms = await import('../../src/modules/consents/forms.js'); send = await import('../../src/modules/consents/send.js'); files = await import('../../src/modules/documents/files.js'); dates = await import('../../src/modules/clinical/rules.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-release-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Release Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id; await db.query(`update agency set phone = '8055550100' where id = $1`, [agencyId]);
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' })); ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    today = (await import('../../src/modules/clinical/common.js')).todayOf(ana); await forms.ensureStarterConsentForms(agencyId); expect(await forms.ensureStarterConsentForms(agencyId)).toBe(0); for (const f of await forms.allForms(agencyId)) if (f.consent_type === 'release_of_information') key.release = f.key;
    m = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Release', date_of_birth: '1980-01-01', status: 'active', phone: '8055550142' }, { system: true });
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('starts as a draft in both languages, in 14 point, with nothing left to fill in, and a real member cannot get it before it is approved', async () => {
    const f = await forms.getForm(agencyId, key.release!); expect(f).toMatchObject({ font_size: 14, active: true }); expect([f.wording.english.status, f.wording.spanish.status]).toEqual(['draft', 'draft']);
    for (const l of ['english', 'spanish'] as const) { expect(forms.blanksIn(f.wording[l].texts)).toEqual([]); expect(forms.wordingProblem(f, l, true)).toBeNull(); expect(forms.wordingProblem(f, l, false)).toMatch(/not approved/); }
  });
  it('prints who shares what with whom, why, until when, and the rights the law asks for', async () => {
    const r = await give(); const text = await words(r.requests[0].id);
    for (const part of ['ZZTEST Release, born 01/01/1980', 'Who shares it ZZTEST Release Agency', 'Who may receive it ZZTEST Housing Partner', 'Purpose At the member’s request', 'This permission ends', 'take back this permission at any time, in writing', 'does not undo what was shared before', 'My care, my health plan and my benefits do not depend on it', 'might share it again', '42 CFR Part 2', 'right to a copy', 'may not use it for anything else', 'psychotherapy notes']) expect(text).toContain(part);
    await cancel(r.requests[0].id);
    const es = await give({}, { language: 'spanish' }); const spanish = await words(es.requests[0].id); for (const part of ['Quién la comparte ZZTEST Release Agency', 'Propósito A petición del miembro', 'por escrito', 'Información médica']) expect(spanish).toContain(part); await cancel(es.requests[0].id);
  });
  it('lasts one year at most, unless the member asks for longer', async () => {
    await expect(give({ expires_on: dates.addMonths(today, 13) })).rejects.toThrow(/within one year/); await expect(give({ expires_on: '2020-01-01' })).rejects.toThrow(/in the past/);
    const longer = await give({ expires_on: dates.addMonths(today, 13), longer_asked: true });
    // Another recipient is another permission; the same one is not asked twice.
    await expect(give()).rejects.toThrow(/already waiting/); const other = await give({ recipient_name: 'ZZTEST Clinic' }); for (const x of [longer, other]) await cancel(x.requests[0].id);
    // An event alone is given a last day as well.
    const r = await give({ expires_on: null, expiry_event: 'When I move into my home.' }); expect(await words(r.requests[0].id)).toContain('When I move into my home, and at the latest one year after it is signed');
    await signPaper(r.requests[0].id); const [c] = await db.query(`select to_char(expires_on, 'YYYY-MM-DD') as ends, categories, recipient_name, expiry_event from o_consent where signature_request_id = $1`, [r.requests[0].id]);
    expect(c).toMatchObject({ ends: dates.addMonths(today, 12), categories: ['general_medical', 'housing'], recipient_name: 'ZZTEST Housing Partner' });
  });
  it('names who signs for the member and by what right', async () => {
    const child = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Child', date_of_birth: dates.addMonths(today, -100), status: 'active' }, { system: true });
    const parent = await engine.createRecord(ctx, 'member_contact', { member_id: child.id, first_name: 'ZZTEST', last_name: 'Parent', relationship: 'parent', may_sign: true, authority_basis: 'Parent of a minor', authority_verified_on: today }, { system: true });
    const r = await send.sendConsents(ana, { member_id: child.id, forms: [key.release], delivery: 'paper', signers: [{ kind: 'helper', contact_id: parent.id }], release: release() }); const text = await words(r.requests[0].id);
    expect(text).toMatch(/Signs for the member ZZTEST Parent/); expect(text).toContain('Authority to sign Parent of a minor');
  });
  it('has a child under 12 sign the sharing form beside the parent, each with their own line at once (PORT-116)', async () => {
    const child = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: 'Small', date_of_birth: dates.addMonths(today, -100), status: 'active', phone: '8055550143' }, { system: true });
    const parent = await engine.createRecord(ctx, 'member_contact', { member_id: child.id, first_name: 'ZZTEST', last_name: 'Mum', relationship: 'parent', may_sign: true, authority_basis: 'Parent of a minor', authority_verified_on: today }, { system: true });
    const r = await send.sendConsents(ana, { member_id: child.id, forms: ['ascmi_ab133'], delivery: 'paper', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, signers: [{ kind: 'member' }, { kind: 'helper', contact_id: parent.id }] });
    expect(await db.query(`select s.kind, r.order_mode from sig_signer s join o_signature_request r on r.id = s.request_id where r.id = $1 order by s.kind`, [r.requests[0].id])).toEqual([{ kind: 'helper', order_mode: 'parallel' }, { kind: 'member', order_mode: 'parallel' }]);
    await expect(send.sendConsents(ana, { member_id: child.id, forms: [key.release], delivery: 'paper', signers: [{ kind: 'member' }], release: release() })).rejects.toThrow(/cannot sign/);
  });
});
