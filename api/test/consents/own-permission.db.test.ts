// The member's own permission about substance use information, from 12 to 17 (42 CFR 2.14(a), minor-rules.ts). Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: '1' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the member’s own permission', () => {
  let db: any; let engine: any; let esign: any; let send: any; let forms: any; let files: any; let consents: any; let ana: any; let casey: any; let agencyId: string; let today: string; let dates: any;
  const criteria = { managed_care: true, bh_services: false, ji_prerelease: false };
  let n = 0;
  const family = async (more: Record<string, unknown> = {}) => {
    n += 1;
    const member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST', last_name: `Teen ${n}`, date_of_birth: dates.addMonths(today, -12 * 13 - 2), status: 'active', phone: `80555501${40 + n}`, email: `teen${n}@example.test`, ok_email: true, ...more }, { system: true });
    const parent = await engine.createRecord(ana, 'member_contact', { member_id: member.id, first_name: 'ZZTEST', last_name: 'Parent', relationship: 'parent', may_sign: true, authority_basis: 'Parent of a minor', authority_verified_on: today, phone: '8055550199', email: `parent${n}@example.test` }, { system: true });
    return { member, parent };
  };
  const give = (f: Awaited<ReturnType<typeof family>>, who: 'member' | 'helper', more: Record<string, unknown> = {}, ctx = ana) => send.sendConsents(ctx, { member_id: f.member.id, forms: ['ascmi_ab133'], delivery: 'paper', criteria, signers: [who === 'member' ? { kind: 'member' } : { kind: 'helper', contact_id: f.parent.id }], ...more });
  const sign = async (f: Awaited<ReturnType<typeof family>>, id: string, yes: boolean) => {
    const { PDFDocument } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(id);
    const scan = await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: f.member.id });
    const [s] = await db.query(`select id from sig_signer where request_id = $1`, [id]);
    const boxes = await db.query(`select id, choice, label from sig_field where request_id = $1 and type = 'checkbox' order by y`, [id]);
    const ticked = [...new Set(boxes.map((b: any) => b.choice))].map((q) => { const of = boxes.filter((b: any) => b.choice === q); return (yes ? of[0] : of.at(-1)).id; });
    await esign.recordPaper(ana, id, s.id, { signed_on: today, scan_id: scan.id, ticked });
  };
  const may = (f: Awaited<ReturnType<typeof family>>, category: string) => consents.canDisclose(ana, { memberId: f.member.id, category, purpose: 'care_coordination', recipientName: 'ZZTEST Partner' });

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js'); esign = await import('../../src/modules/documents/esign.js');
    forms = await import('../../src/modules/consents/forms.js'); send = await import('../../src/modules/consents/send.js'); files = await import('../../src/modules/documents/files.js'); dates = await import('../../src/modules/clinical/rules.js'); consents = await import('../../src/modules/clinical/consents.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-own-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Own Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    await db.query(`update agency set settings = settings || '{"practice": true}'::jsonb where id = $1`, [agencyId]);
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles.supervisor!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' }));
    casey = { ...ana, can: (p: string) => p !== 'phi.sensitive' && ana.can(p) };
    today = (await import('../../src/modules/clinical/common.js')).todayOf(ana); await forms.ensureStarterConsentForms(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('lets a member of 13 sign alone, asks only the substance use question and keeps the form whole', async () => {
    const f = await family();
    expect((await send.consentOptions(ana, f.member.id)).signers.find((s: any) => s.kind === 'member')).toMatchObject({ own_part2: true });
    const r = await give(f, 'member'); const id = r.requests[0].id;
    expect((await db.query(`select distinct choice from sig_field where request_id = $1 and type = 'checkbox'`, [id]))).toHaveLength(1);
    const [text] = await db.query(`select x.content from o_signature_request q join doc_text x on x.document_id = q.document_id where q.id = $1`, [id]);
    expect(text.content).toContain('Your care team will ask you only about this');
    const [{ explanation }] = await db.query(`select explanation from o_signature_request where id = $1`, [id]); expect(explanation.words.questions.map((q: any) => Boolean(q.read_only))).toEqual([false, true, true]);
    await sign(f, id, true);
    const [row] = await db.query(`select type, choices, signers from o_consent where signature_request_id = $1`, [id]);
    expect(row).toMatchObject({ type: 'part2_own', choices: { SUD_PART2: 'Yes' }, signers: ['member'] });
    const [doc] = await db.query(`select bool_and(coalesce(sensitive, false)) as all_sensitive from o_document where member_id = $1 and agency_id = $2`, [f.member.id, agencyId]);
    expect(doc.all_sensitive).toBe(true);
  });
  it('decides substance use information by the member’s own paper and the rest by the parent’s', async () => {
    const f = await family(); const parents = await give(f, 'helper'); await sign(f, parents.requests[0].id, true);
    expect((await may(f, 'sud_part2')).allowed).toBe(false); expect((await may(f, 'housing')).allowed).toBe(true);
    const own = await give(f, 'member'); await sign(f, own.requests[0].id, true);
    expect(await may(f, 'sud_part2')).toMatchObject({ allowed: true }); expect((await may(f, 'housing')).allowed).toBe(true);
    // The member's paper replaces nothing of the parent's.
    expect(await db.query(`select 1 from o_consent where member_id = $1 and superseded_on is not null`, [f.member.id])).toHaveLength(0);
    const g = await family(); const no = await give(g, 'member'); await sign(g, no.requests[0].id, false);
    const yes = await give(g, 'helper'); await sign(g, yes.requests[0].id, true);
    expect(await may(g, 'sud_part2')).toMatchObject({ allowed: false, reason: 'The member answered “No / Does not apply to me” for this kind of information.' });
  });
  it('leaves the parent’s page, copy and waiting list as if the member’s own did not exist', async () => {
    const f = await family(); await give(f, 'member');
    const sent = await give(f, 'helper', { delivery: 'in_person' }); const id = sent.requests[0].id;
    const token = sent.sign_path.split('/').pop().split('?')[0];
    await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 't'); await esign.publicDocument(token, '', 't');
    const page = JSON.stringify(await esign.publicState(token));
    expect(page).not.toMatch(/care team will ask you only|own permission|own_part2/);
    const waiting = (await send.consentOptions(ana, f.member.id)).forms.filter((x: any) => x.waiting);
    expect(waiting.every((x: any) => x.waiting.own_part2 === false)).toBe(true);
  });
  it('sends the member’s own only to a phone or email no helper has', async () => {
    const f = await family(); await engine.updateRecord(ana, 'member_contact', f.parent.id, { phone: f.member.phone, email: f.member.email }, { system: true });
    await expect(give(f, 'member', { delivery: 'send' })).rejects.toThrow(/also used by a helper. Choose In person/);
    const g = await family(); await engine.updateRecord(ana, 'member_contact', g.parent.id, { phone: g.member.phone }, { system: true });
    expect(await send.ownContact(agencyId, g.member.id)).toMatchObject({ sms: false, email: true, problem: null });
    await (await import('../../src/modules/messaging/service.js')).setVerified(ana, { object: 'member', id: g.member.id, channel: 'email', verified: true, how: 'ZZTEST' });
    const r = await give(g, 'member', { delivery: 'send' });
    const out = await db.query(`select channel, "to" from outbox_message where related_id = $1`, [r.requests[0].id]);
    expect(out.length).toBeGreaterThan(0); for (const m of out) expect(m).toMatchObject({ channel: 'email', to: g.member.email });
  });
  it('can be started in person by staff who may not see restricted records', async () => {
    const f = await family(); const r = await give(f, 'member', { delivery: 'in_person' }, casey);
    expect(r.sign_path).toMatch(/\/sign\//);
  });
  it('says who answered about treatment only to staff who may see restricted records', async () => {
    const n8 = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST', last_name: 'Small', date_of_birth: dates.addMonths(today, -100), status: 'active', phone: '8055550177' }, { system: true });
    const parent = await engine.createRecord(ana, 'member_contact', { member_id: n8.id, first_name: 'ZZTEST', last_name: 'Parent', relationship: 'parent', may_sign: true, authority_basis: 'Parent of a minor', authority_verified_on: today }, { system: true });
    const r = await give({ member: n8, parent }, 'helper', { child_treatment: false }); const id = r.requests[0].id;
    expect((await esign.requestDetail(ana, id)).request.child_treatment).toMatchObject({ answer: false, name: 'Ana Ortiz' });
    const hidden = await esign.requestDetail(casey, id);
    expect(hidden.request.child_treatment).toBeNull(); expect(JSON.stringify(hidden)).not.toMatch(/"answer":false|child_treatment":"/);
    await sign({ member: n8, parent }, id, true);
    expect((await consents.consentPanel(ana, n8.id)).consents.find((c: any) => c.signature_request_id === id).child_treatment).toBe(false);
    expect('child_treatment' in (await consents.consentPanel(casey, n8.id)).consents.find((c: any) => c.signature_request_id === id)).toBe(false);
  });
});
