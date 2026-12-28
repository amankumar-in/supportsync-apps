// Signature requests from preparing to the sealed copy. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('signature requests', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let esign: typeof import('../../src/modules/documents/esign.js'); let ctx: import('../../src/lib/context.js').Ctx; let ana: import('../../src/lib/context.js').Ctx; let agencyId: string;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  let serial = 0;
  // The one send function writes only to an address somebody confirmed is theirs.
  const confirm = (object: string, id: unknown, email: unknown) => db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,$3,$4,now(),now())`, [agencyId, String(email).toLowerCase(), object, id]);
  const person = async (data: Record<string, unknown> = {}) => { const m = await make('member', { first_name: 'ZZTEST', last_name: `Signer${++serial}`, date_of_birth: '1980-01-01', status: 'active', phone: '8055550142', email: `zz${serial}@example.test`, ...data }); await confirm('member', m.id, m.email); return m; };
  const template = (data: Record<string, unknown> = {}) => make('document_template', { name: `ZZTEST Letter ${++serial}`, kind: 'letter', status: 'active', body: 'I agree.', ...data });
  const signerOf = (m: any) => ({ kind: 'member' as const, name: `${m.first_name} ${m.last_name}`, email: m.email, phone: m.phone, member_id: m.id });
  const draft = async (m: any, signers = [signerOf(m)]) => esign.createRequest(ana, { templateId: (await template()).id as string, memberId: m.id, signers });
  const sent = (id: string) => db.query<any>(`select channel, "to", kind from outbox_message where related_id = $1 order by created_at`, [id]);

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); esign = await import('../../src/modules/documents/esign.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-esign-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Signing Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id; const add = (role: string, name: string) => addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email: `${role}@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = (await ctxForUser(agencyId, await add('supervisor', 'Ana Ortiz')))!; ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  /** An agency without a kind counts as a demo and sends nothing. Where a test is about what arrives, this one may send. */
  const whileItMaySend = () => {
    let before: string;
    const reread = async () => { const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = (await ctxForUser(agencyId, ana.user.id))!; };
    beforeAll(async () => { before = JSON.stringify((await db.query<any>(`select settings from agency where id = $1`, [agencyId]))[0].settings); await (await import('../sending.js')).allowSending(agencyId); await reread(); });
    afterAll(async () => { await db.query(`update agency set settings = $2::jsonb where id = $1`, [agencyId, before]); await reread(); });
  };

  describe('who may be sent a message', () => {
    whileItMaySend();
    const refusal = async (r: any) => (await esign.sendRequest(ana, r.id)).links[0]!;
    it('sends through the one send function, by the channel the member agreed to', async () => {
      const m = await person({ ok_email: true }); const r = await draft(m); const link = await refusal(r);
      expect(link, link.refused).toMatchObject({ delivered: true, url: null }); expect(await sent(r.id)).toMatchObject([{ channel: 'email', kind: 'signature_request' }]);
    });
    it('writes nothing, gives no link and says why without permission', async () => {
      const m = await person(); const r = await draft(m); const link = await refusal(r);
      expect(link).toMatchObject({ delivered: false, url: null }); expect(link.refused).toContain('not agreed'); expect(link.refused).toContain('on paper'); expect(await sent(r.id)).toEqual([]);
      const [s] = await db.query<any>(`select id, not_sent, token_hash from sig_signer where request_id = $1`, [r.id]); expect(s.not_sent).toBe(link.refused); expect(s.token_hash).toBeNull();
      await expect(esign.issueLink(ana, r.id, s.id)).rejects.toThrow('Not sent'); await expect(esign.remind(ana, r.id)).rejects.toThrow('No one could be reminded');
    });
    it('stops everything under a safety hold, whatever was agreed', async () => {
      const m = await person({ ok_text: true, ok_email: true, safety_hold: true }); const r = await draft(m); const link = await refusal(r);
      expect(link.refused).toContain('safety hold'); expect(link.url).toBeNull(); expect(await sent(r.id)).toEqual([]);
    });
    it('asks a helper’s permission too', async () => {
      const m = await person({ ok_email: true }); const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Helper', email: 'helper@example.test', may_sign: true, authority_basis: 'Conservator', authority_verified_on: '2026-01-05' });
      const signer = { kind: 'helper' as const, name: 'ZZTEST Helper', email: 'helper@example.test', contact_id: h.id as string, member_id: m.id as string };
      await confirm('member_contact', h.id, 'helper@example.test');
      const r = await draft(m, [signer as any]); expect((await refusal(r)).refused).toContain('not allowed to receive messages'); expect(await sent(r.id)).toEqual([]);
      await engine.updateRecord(ctx, 'member_contact', h.id as string, { may_receive_messages: true }, { system: true });
      const again = await draft(m, [signer as any]); const link = await refusal(again); expect(link.delivered, link.refused).toBe(true);
    });
  });

  const box = (signer: number, type: string, y: number, more: Record<string, unknown> = {}) => ({ signer, type, page: 1, x: 0.1, y, w: 0.3, h: 0.04, ...more });
  const helperOf = async (m: any, data: Record<string, unknown>) => { const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: `Kin${++serial}`, may_sign: true, authority_basis: 'Conservator', authority_verified_on: '2026-01-05', ...data }); return { kind: 'helper' as const, name: `ZZTEST Kin${serial}`, contact_id: h.id as string, member_id: m.id as string }; };

  describe('taking electronic consent back through staff', () => {
    it('logs who, how and when, and sends later documents to paper', async () => {
      const m = await person({ ok_email: true }); const agreement = await import('../../src/modules/consents/agreement.js'); const { recordWithdrawal } = await import('../../src/modules/consents/withdraw.js');
      await agreement.recordAgreement(ctx, { memberId: m.id as string, name: 'ZZTEST', language: 'english' });
      const waiting = await draft(m); await esign.sendRequest(ana, waiting.id);
      const give = { memberId: m.id as string, givenBy: 'The member', how: 'phone' as const, on: (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles', (await import('../../src/lib/clock.js')).now()) };
      await expect(recordWithdrawal(ana, { ...give, on: '2999-01-01' })).rejects.toThrow('future');
      await recordWithdrawal(ana, give);
      expect((await agreement.agreementOf(ana.agency, m.id as string)).state).toBe('withdrawn');
      expect((await db.query<any>(`select notes from o_consent where member_id = $1 and type = 'electronic_records'`, [m.id]))[0].notes).toContain('by phone, recorded by Ana Ortiz');
      await expect(esign.sendRequest(ana, (await draft(m)).id)).rejects.toThrow('This member chose paper documents (they withdrew their electronic-documents agreement)');
      await expect(recordWithdrawal(ana, give)).rejects.toThrow('no agreement');
    });
  });

  describe('after electronic consent is taken back, every door offers paper', () => {
    const today = async () => (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles', (await import('../../src/lib/clock.js')).now());
    let m: any; let out: { id: string }; let token: string; let outSigner: string;
    const modules = async () => ({ agreement: await import('../../src/modules/consents/agreement.js'), withdraw: await import('../../src/modules/consents/withdraw.js'), after: await import('../../src/modules/documents/sign-after.js') });
    const refused = (promise: Promise<unknown>) => expect(promise).rejects.toMatchObject({ code: 'paper_only' });
    beforeAll(async () => {
      const { agreement, withdraw } = await modules();
      m = await person({ ok_email: true }); await agreement.recordAgreement(ctx, { memberId: m.id, name: 'ZZTEST', language: 'english' });
      out = await draft(m); await esign.sendRequest(ana, out.id, { quiet: true });
      const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [out.id]); outSigner = s.id;
      token = (await esign.startInPerson(ana, out.id, outSigner)).token;
      await withdraw.recordWithdrawal(ana, { memberId: m.id, givenBy: 'The member', how: 'in_person', on: await today() });
    });
    it('a request already out stops taking a screen signature and says so to staff, who can record paper', async () => {
      expect(await esign.publicState(token)).toMatchObject({ step: 'problem', problem: 'paper' });
      await expect(esign.publicConsent(token, true, '', 't')).rejects.toThrow('asked for paper');
      await expect(esign.publicSign(token, { method: 'tap' }, '', 't')).rejects.toThrow('asked for paper');
      await expect(esign.publicDocument(token, '', 't')).rejects.toThrow('asked for paper');
      expect((await esign.requestDetail(ana, out.id)).paper_only).toEqual([outSigner]);
    });
    it('send, sign in person, remind, resend and correct are refused', async () => {
      const fresh = await draft(m);
      await refused(esign.sendRequest(ana, fresh.id)); await refused(esign.sendRequest(ana, fresh.id, { inPerson: true })); await refused(esign.sendRequest(ana, fresh.id, { quiet: true }));
      await refused(esign.remind(ana, out.id)); await refused(esign.startInPerson(ana, out.id, outSigner));
      await expect(esign.issueLink(ana, out.id, outSigner)).rejects.toThrow('This member chose paper documents (they withdrew their electronic-documents agreement)');
      const { after } = await modules(); expect(await after.correctSigner(ana, out.id, outSigner, { language: 'es' })).toMatchObject({ delivered: false, refused: expect.stringContaining('paper documents') });
      const before = (await sent(out.id)).length; await db.query(`update o_signature_request set sent_at = now() - interval '10 days', last_reminded_at = null where id = $1`, [out.id]); await esign.signatureSweep(); expect(await sent(out.id)).toHaveLength(before);
    });
    it('send to many leaves them out by name, and makes no draft for them', async () => {
      const { after } = await modules(); const t = await template();
      const result = await after.sendMany(ana, { template_id: t.id as string, member_ids: [m.id] });
      expect(result.results).toMatchObject([{ request_id: null, problem: esign.PAPER_ONLY }]);
    });
    it('a consent can be given on paper only, and so can a form that asks for a signature', async () => {
      const forms = await import('../../src/modules/consents/forms.js'); const send = await import('../../src/modules/consents/send.js');
      const key = (await forms.saveForm(ctx, { name: `ZZTEST paper consent ${++serial}`, consent_type: 'services', body: 'I agree.' })).form.key;
      await expect(send.sendConsents(ana, { member_id: m.id, forms: [key], delivery: 'send' })).rejects.toThrow('On paper');
      await expect(send.sendConsents(ana, { member_id: m.id, forms: [key], delivery: 'in_person' })).rejects.toThrow('On paper');
      const paper = await send.sendConsents(ana, { member_id: m.id, forms: [key], delivery: 'paper' });
      expect(await db.query(`select 1 from sig_signer where request_id = $1 and wants_paper_at is not null`, [paper.requests[0]!.id])).toHaveLength(1);
      expect(await sent(paper.requests[0]!.id)).toEqual([]);
      await refused(send.signInPerson(ana, paper.requests[0]!.id));
      const asked = await draft(m); const { signNow } = await import('../../src/modules/forms/after.js');
      await refused(signNow(ana, asked.id, 'member'));
      expect((await esign.requestDetail(ana, asked.id)).request.status).toBe('sent');
    });
    it('opens again when the member agrees anew', async () => {
      const { agreement } = await modules(); await agreement.recordAgreement(ctx, { memberId: m.id, name: 'ZZTEST', language: 'english' });
      expect((await esign.requestDetail(ana, out.id)).paper_only).toEqual([]);
      expect((await esign.publicState((await esign.startInPerson(ana, out.id, outSigner)).token)).step).not.toBe('problem');
      await expect(esign.sendRequest(ana, (await draft(m)).id)).resolves.toBeTruthy();
    });
  });

  describe('replacing the file that is out', () => {
    it('keeps the people, moves them to the new file, and refuses text we wrote or anything signed', async () => {
      const files = await import('../../src/modules/documents/files.js'); const after = await import('../../src/modules/documents/sign-after.js');
      const { textToPdf } = await import('../../src/modules/documents/pdf.js'); const m = await person();
      const file = async (text: string) => files.createDocumentFromBuffer(ana, await textToPdf({ title: text, body: text, agencyName: 'ZZTEST' }), { name: `${text}.pdf`, mime: 'application/pdf', memberId: String(m.id), links: [{ object: 'member', recordId: String(m.id) }] });
      const first = await file('First'); const second = await file('Second');
      const r = await esign.createRequest(ana, { documentId: first.id, memberId: m.id as string, signers: [signerOf(m)] });
      await db.query(`insert into sig_field (agency_id, request_id, signer_id, type, page, x, y, w, h) select agency_id, request_id, id, 'signature', 1, 0.1, 0.8, 0.3, 0.05 from sig_signer where request_id = $1`, [r.id]);
      await esign.sendRequest(ana, r.id, { quiet: true });
      await after.replaceDocument(ana, r.id, second.id);
      const [row] = await db.query<{ document_id: string; source_sha256: string }>(`select document_id, source_sha256 from o_signature_request where id = $1`, [r.id]);
      expect(row).toEqual({ document_id: second.id, source_sha256: second.sha256 });
      await expect(after.replaceDocument(ana, r.id, second.id)).rejects.toThrow('already out');
      await db.query(`update sig_signer set status = 'signed' where request_id = $1`, [r.id]);
      await expect(after.replaceDocument(ana, r.id, first.id)).rejects.toThrow('has signed');
      await expect(after.replaceDocument(ana, (await draft(m)).id, first.id)).rejects.toThrow(/waiting for signatures|written by SupportSync/);
    });
  });
  describe('who may sign', () => {
    const tryHelper = async (m: any, data: Record<string, unknown>) => { const h = await helperOf(m, data); const r = await draft(m, [h as any]); return esign.sendRequest(ana, r.id, { quiet: true }); };
    it('asks a parent or guardian for a child, and the child only for care they agreed to alone', async () => {
      const child = await person({ date_of_birth: '2016-02-01' });
      await expect(esign.sendRequest(ana, (await draft(child)).id, { quiet: true })).rejects.toThrow('under 18');
      await expect(tryHelper(child, { authority_basis: 'Parent' })).resolves.toBeTruthy();
      await expect(tryHelper(child, { authority_basis: 'Power of attorney' })).rejects.toThrow('not that of a parent');
      const alone = await person({ date_of_birth: '2010-02-01', is_minor_consent: true });
      await expect(esign.sendRequest(ana, (await draft(alone)).id, { quiet: true })).resolves.toBeTruthy();
      await expect(tryHelper(alone, { authority_basis: 'Parent' })).rejects.toThrow('Only the member signs');
    });
    it('asks no parent to sign a paper with what a member of 12 to 17 said in private, and puts it in one file with nothing', async () => {
      const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const { textToPdf } = await import('../../src/modules/documents/pdf.js'); const { internal } = await import('../../src/modules/planforms/internal.js'); const { sha256 } = await import('../../src/modules/planforms/own-to-form-h.js');
      const paper = async (m: any) => createDocumentFromBuffer(ana, await textToPdf({ title: 'ZZTEST', body: 'ZZTEST', agencyName: 'ZZTEST' }), { name: 'ZZTEST form.pdf', mime: 'application/pdf', memberId: m.id } as never);
      for (const [born, group, refused] of [['2012-02-01', { Group24: 'Choice2' }, true], ['2012-02-01', {}, false], ['2020-02-01', { Group24: 'Choice2' }, false]] as const) {
        const m = await person({ date_of_birth: born }); const doc = await paper(m); const other = await paper(m); await make('plan_form', internal({ member_id: m.id, form_id: 'zztest', form_title: 'ZZTEST form', form_kind: 'assessment', blank_sha256: sha256, entries: { text: {}, checks: { ...group } }, filled_document_id: doc.id }));
        const parent = await helperOf(m, { authority_basis: 'Parent' }); const send = async () => esign.sendRequest(ana, (await esign.createRequest(ana, { documentId: doc.id as string, memberId: m.id, signers: [parent as any] } as never)).id, { quiet: true }); const both = () => esign.createRequest(ana, { documentIds: [doc.id, other.id], memberId: m.id, signers: [signerOf(m)] } as never);
        if (refused) { await expect(send()).rejects.toThrow('said in private'); await expect(both()).rejects.toThrow('by itself'); } else { await expect(send()).rejects.toThrow('Place a signature box'); await expect(both()).resolves.toBeTruthy(); }
      }
    });
    it('keeps an adult’s signature their own unless somebody has a checked, current authority', async () => {
      const m = await person();
      await expect(tryHelper(m, { authority_basis: 'Conservator' })).resolves.toBeTruthy();
      await expect(tryHelper(m, { authority_basis: 'Power of attorney for health care', authority_covers: 'health_care' })).resolves.toBeTruthy();
      await expect(tryHelper(m, { authority_basis: 'Parent' })).rejects.toThrow('does not let them sign for an adult');
      await expect(tryHelper(m, { authority_basis: 'Family friend' })).rejects.toThrow('does not let them sign for an adult');
      await expect(tryHelper(m, { authority_basis: 'Conservator', valid_until: '2025-01-01' })).rejects.toThrow('expired');
      await expect(tryHelper(m, { authority_basis: 'Conservator', authority_verified_on: null })).rejects.toThrow('not been checked');
      await expect(tryHelper(await person({ safety_hold: true }), { authority_basis: 'Conservator' })).rejects.toThrow('safety hold');
      expect((await esign.suggestSigners(ana, m.id as string)).why).toContain('adult');
    });
  });

  const outsider = (name: string, more: Record<string, unknown> = {}) => ({ kind: 'outside' as const, name, email: `${name.replace(/\s/g, '.').toLowerCase()}@example.test`, ...more });
  const picture = async () => { const sharp = (await import('sharp')).default; const noise = Buffer.from(Array.from({ length: 60 * 20 * 3 }, (_, i) => (i * 131) % 251)); return `data:image/png;base64,${(await sharp(noise, { raw: { width: 60, height: 20, channels: 3 } }).png().toBuffer()).toString('base64')}`; };
  /** Opens a signer's link without the message, as handing the device over does. */
  const open = async (requestId: string, name: string) => { const [s] = await db.query<any>(`select id from sig_signer where request_id = $1 and name = $2`, [requestId, name]); return (await esign.startInPerson(ana, requestId, s.id)).token; };
  const read = async (token: string) => { await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 'test'); await esign.publicDocument(token, '', 'test'); };

  describe('roles and fields', () => {
    it('refuses boxes that contradict themselves', async () => {
      const r = await draft(await person(), [outsider('Pat One') as any]);
      const save = (f: any) => esign.saveSetup(ana, r.id, { fields: [f] });
      await expect(save(box(0, 'signature', 0.5, { props: { value: 'Pat' } }))).rejects.toThrow('can’t have a default value');
      await expect(save(box(0, 'name', 0.5, { props: { prefill: 'member.first_name' } }))).rejects.toThrow('can’t have a default value');
      await expect(save(box(0, 'dropdown', 0.5, { props: { options: ['one'] } }))).rejects.toThrow('at least two');
      await expect(save(box(0, 'text', 0.5, { props: { showWhen: { field: 'nothing', value: 'x' } } }))).rejects.toThrow('no field has that name');
    });
    it('works sums, conditions and rules out for each signer, and lets an approver and a reader act', async () => {
      const r = await esign.createRequest(ana, { templateId: (await template()).id as string, signers: [outsider('Pat One'), outsider('Ray Approver', { role: 'approver' }), outsider('Vic Reader', { role: 'viewer' }), outsider('Cleo Copy', { role: 'copy' })] as any });
      await esign.saveSetup(ana, r.id, { fields: [box(0, 'signature', 0.5), box(0, 'number', 0.55, { name: 'a', label: 'Visits' }), box(0, 'formula', 0.6, { name: 'total', props: { formula: 'a * 2' } }), box(0, 'dropdown', 0.65, { name: 'way', label: 'Way', props: { options: ['Bus', 'Car'] } }), box(0, 'text', 0.7, { label: 'Plate', props: { showWhen: { field: 'way', value: 'Car' } } })] as any });
      await esign.sendRequest(ana, r.id);
      const pat = await open(r.id, 'Pat One'); await read(pat);
      const fields = (await db.query<any>(`select id, type from sig_field where request_id = $1 order by y`, [r.id])); const id = (type: string) => fields.find((f) => f.type === type)!.id;
      const sign = (values: Record<string, string>) => esign.publicSign(pat, { method: 'tap', values }, '', 'test');
      await expect(sign({ [id('number')]: 'three', [id('dropdown')]: 'Bus' })).rejects.toThrow('Enter a number');
      await expect(sign({ [id('number')]: '3', [id('dropdown')]: 'Train' })).rejects.toThrow('Choose one of the answers');
      await expect(sign({ [id('number')]: '3', [id('dropdown')]: 'Car' })).rejects.toThrow('Plate');
      // A box that is not shown is not asked for.
      await sign({ [id('number')]: '3', [id('dropdown')]: 'Bus' });
      expect((await db.query<any>(`select value from sig_field where id = $1`, [id('formula')]))[0].value).toBe('6');
      const ray = await open(r.id, 'Ray Approver'); await read(ray);
      await expect(esign.publicSign(ray, { method: 'type', typed: 'Ray' }, '', 't')).rejects.toThrow('Approve the document');
      await esign.publicSign(ray, { method: 'approve' }, '', 't');
      const vic = await open(r.id, 'Vic Reader'); await read(vic);
      // Somebody who only receives a copy holds nobody up.
      expect((await esign.publicSign(vic, { method: 'seen' }, '', 't')).completed).toBe(true);
      expect(await db.query(`select 1 from outbox_message where related_id = $1 and kind = 'signed_copy' and "to" = 'cleo.copy@example.test'`, [r.id])).toHaveLength(1);
      expect((await esign.verifyRequest(ana, r.id)).ok).toBe(true);
    });
    it('joins several files and shows a signer only theirs', async () => {
      const files = await import('../../src/modules/documents/files.js'); const { textToPdf, pageSizes } = await import('../../src/modules/documents/pdf.js');
      const make2 = async (name: string) => (await files.createDocumentFromBuffer(ana, await textToPdf({ title: name, body: 'Words.', agencyName: 'ZZ', footer: 'f' }), { name: `${name}.pdf`, mime: 'application/pdf', kind: 'file', source: 'upload' })).id;
      const r = await esign.createRequest(ana, { documentIds: [await make2('One'), await make2('Two')], signers: [outsider('Sue All'), outsider('Tom Second', { sees: [1] })] as any });
      expect(r.parts).toMatchObject([{ name: 'One.pdf', from: 1, to: 1 }, { name: 'Two.pdf', from: 2, to: 2 }]);
      await esign.saveSetup(ana, r.id, { fields: [box(0, 'signature', 0.5), { ...box(1, 'signature', 0.5), page: 2 }] as any }); await esign.sendRequest(ana, r.id);
      const tom = await open(r.id, 'Tom Second').catch(() => null); expect(tom).toBeNull();
      const sue = await open(r.id, 'Sue All'); await read(sue); await esign.publicSign(sue, { method: 'tap' }, '', 't');
      const t = await open(r.id, 'Tom Second'); await esign.publicSample(t, ''); await esign.publicConsent(t, true, '', 't');
      expect(await pageSizes(await esign.publicDocument(t, '', 't'))).toHaveLength(1);
      expect((await esign.publicState(t) as any).fields).toMatchObject([{ page: 1 }]);
    });
  });

  describe('after sending', () => {
    whileItMaySend();
    it('corrects somebody who has not signed, hands the request over and takes their questions', async () => {
      const after = await import('../../src/modules/documents/sign-after.js');
      const r = await draft(await person(), [outsider('Pat Wrong') as any]); await esign.sendRequest(ana, r.id);
      const [s] = await db.query<any>(`select id, token_hash from sig_signer where request_id = $1`, [r.id]);
      await expect(after.correctSigner(ana, r.id, s.id, { email: 'nope' })).rejects.toThrow('valid email');
      expect(await after.correctSigner(ana, r.id, s.id, { email: 'right@example.test', name: 'Pat Right' })).toMatchObject({ delivered: true });
      const [now] = await db.query<any>(`select email, token_hash from sig_signer where id = $1`, [s.id]); expect(now.email).toBe('right@example.test'); expect(now.token_hash).not.toBe(s.token_hash);
      await after.transferRequest(ana, r.id, ana.user.id); await expect(after.transferRequest(ana, r.id, 'nobody')).rejects.toThrow('staff member');
      const token = await open(r.id, 'Pat Right'); await after.publicQuestion(token, 'What happens next?', '');
      const [q] = await db.query<any>(`select id from sig_question where request_id = $1`, [r.id]);
      expect(await db.query(`select 1 from o_task where source_key = $1 and status <> 'completed'`, [`sign_question:${q.id}`])).toHaveLength(1);
      await after.answerQuestion(ana, r.id, q.id, 'We file your copy.'); await expect(after.answerQuestion(ana, r.id, q.id, 'Again')).rejects.toThrow('already answered');
      expect(((await esign.publicState(token)) as any).questions).toMatchObject([{ answer: 'We file your copy.' }]);
    });
    it('asks no question: the summary is read, then they sign, and staff can note that they explained it', async () => {
      // A template from before the question was taken out still carries one.
      const t = await template({ kind: 'signable', summary: 'S', what_it_means: 'M', check_question: 'Q?', check_options: ['Yes', 'No'], check_answer: 'Yes', font_size: 12 });
      // Wording that nobody approved goes to nobody at a real agency, also not to a person outside who is no member.
      const real = { ...ana, agency: { ...ana.agency, settings: { ...ana.agency.settings, platform: { kind: 'production', baaReference: 'ZZ-1' } } } } as typeof ana; await expect(esign.createRequest(real, { templateId: t.id as string, signers: [outsider('Wren Unsure') as any] })).rejects.toThrow('not approved for real members');
      await engine.updateRecord(ana, 'document_template', t.id as string, { lawyer_approval: 'ZZTEST letter of 2027-01-04' } as never, { system: true });
      const r = await esign.createRequest(real, { templateId: t.id as string, signers: [outsider('Wren Unsure') as any] }); await esign.sendRequest(ana, r.id);
      const token = await open(r.id, 'Wren Unsure'); await esign.publicSample(token, ''); await esign.publicConsent(token, true, '', 't');
      expect(await esign.publicState(token)).toMatchObject({ step: 'explain', explanation: { summary: 'S', what_it_means: 'M', question: null, options: [] } });
      expect(await esign.publicExplain(token, '', '')).toEqual({ ok: true });
      expect(await esign.publicState(token)).toMatchObject({ step: 'sign' });
      const [signer] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
      await esign.staffExplained(ana, r.id, signer.id, 'went over it', 'phone');
      // A request sent while a question was still asked is signed without answering it, also by someone the old rule had stopped.
      await db.query(`update o_signature_request set require_explanation = true, explanation = explanation || '{"question":"Q?","options":["Yes","No"],"answer":"Yes"}' where id = $1`, [r.id]);
      await db.query(`update sig_signer set explained_at = null, staff_explain_needed = true where id = $1`, [signer.id]);
      expect(await esign.publicState(token)).toMatchObject({ step: 'explain', explanation: { question: null } });
      await esign.publicDocument(token, '', 't');
      expect((await esign.publicSign(token, { method: 'tap', values: {} } as any, '', 't')).completed).toBe(true);
      expect(await db.query(`select 1 from o_task where source_key like $1`, [`sign_explain:${r.id}:%`])).toHaveLength(0);
    });
    it('refuses an incomplete document to sign, and a release in small type', async () => {
      await expect(template({ kind: 'signable' })).rejects.toThrow('Summary');
      await expect(template({ kind: 'signable', category: 'release', summary: 'S', what_it_means: 'M', font_size: 12 })).rejects.toThrow('at least 14');
      await expect(template({ kind: 'signable', summary: 'S', what_it_means: 'M', font_size: 12 })).resolves.toBeTruthy();
    });
    it('places a staff member’s saved signature only after their password', async () => {
      const after = await import('../../src/modules/documents/sign-after.js');
      await after.saveMySignature(ana, await picture());
      const r = await esign.createRequest(ana, { templateId: (await template()).id as string, signers: [{ kind: 'staff', name: ana.user.name, user_id: ana.user.id }] }); await esign.sendRequest(ana, r.id);
      const { token } = await esign.myLink(ana, r.id); await read(token);
      await expect(esign.publicSign(token, { method: 'saved', secret: 'wrong' }, '', 't')).rejects.toThrow('password');
      expect((await esign.publicSign(token, { method: 'saved', secret: 'violet-Harbor-lamp-42' }, '', 't')).completed).toBe(true);
    });
    it('sends one template to many, each a request of their own, and counts them in the report', async () => {
      const after = await import('../../src/modules/documents/sign-after.js');
      const a = await person({ ok_email: true }); const b = await person(); const t = await template();
      const out = await after.sendMany(ana, { template_id: t.id as string, member_ids: [a.id as string, b.id as string], people: [{ name: 'Lee Outside', email: 'lee@example.test' }] });
      expect(out).toMatchObject({ total: 3, sent: 2 }); expect(new Set(out.results.map((x) => x.request_id)).size).toBe(3); expect(out.results.find((x) => x.problem)!.problem).toContain('not agreed');
      const report = await after.signingReport(ana, {}); expect(report.total.sent).toBeGreaterThanOrEqual(3); expect(report.by_sender.map((x) => x.name)).toContain('Ana Ortiz');
      expect(await after.signingReportCsv(ana, {})).toContain('"Request","Name","Title"');
    });
    it('offers an open link only for a template that uses nothing from a record', async () => {
      const after = await import('../../src/modules/documents/sign-after.js');
      await expect(after.createSelfLink(ctx, (await template({ body: 'Hello {{member.first_name}}.' })).id as string)).rejects.toThrow('member information');
      const made = await after.createSelfLink(ctx, (await template()).id as string);
      const { token } = await after.publicLinkStart(made.path.replace('/sign/link-', ''), { name: 'Dee Walkin' });
      await read(token); expect((await esign.publicSign(token, { method: 'type', typed: 'Dee Walkin' }, '', 't')).completed).toBe(true);
      await expect(after.publicLinkStart('not-a-link-at-all-000000000', { name: 'Dee' })).rejects.toThrow();
    });
    it('keeps a daily copy of the trail’s newest hash, and seals the copy when a certificate is set', async () => {
      const { sealFileFor } = await import('../seal-certificate.js'); process.env.SEAL_CERT_P12 = (await sealFileFor('zz')).p12.toString('base64'); process.env.SEAL_CERT_PASSWORD = 'zz';
      try {
        const r = await esign.createRequest(ana, { templateId: (await template()).id as string, signers: [outsider('Sam Seal') as any] }); await esign.sendRequest(ana, r.id);
        const token = await open(r.id, 'Sam Seal'); await read(token); await esign.publicSign(token, { method: 'tap' }, '', 't');
        const [row] = await db.query<any>(`select signed_sha256 from o_signature_request where id = $1`, [r.id]);
        const { readBlob } = await import('../../src/modules/documents/storage.js'); const pdf = (await readBlob(agencyId, row.signed_sha256)).toString('latin1');
        expect(pdf).toContain('/ByteRange'); expect(pdf).toContain('ETSI.CAdES.detached'); expect(pdf).toContain('Seal applied by SupportSync');
        const { sealHolds } = await import('../seal-certificate.js'); expect(await sealHolds(Buffer.from(pdf, 'latin1'))).toBe(true);
      } finally { delete process.env.SEAL_CERT_P12; delete process.env.SEAL_CERT_PASSWORD; }
      expect(await esign.anchorChains()).toBeGreaterThanOrEqual(0); expect(await esign.anchorChains()).toBe(0);
      expect(await db.query(`select 1 from audit_log where agency_id = $1 and summary like 'Signing trail anchor:%'`, [agencyId])).toHaveLength(1);
    });
  });

  describe('a link already out stops at once (PORT-115)', () => {
    /** A helper and the member on one request, both with their links open. */
    const both = async (contact: Record<string, unknown> = {}) => {
      const m = await person({ ok_email: true });
      const helper = await helperOf(m, { email: 'kin@example.test', authority_basis: 'conservator', ...contact });
      const r = await draft(m, [signerOf(m), helper as any]); await esign.sendRequest(ana, r.id, { quiet: true });
      await db.query(`update o_signature_request set order_mode = 'parallel' where id = $1`, [r.id]);
      const theirs = await open(r.id, helper.name); const own = await open(r.id, `${m.first_name} ${m.last_name}`);
      const [kin] = await db.query<any>(`select id from sig_signer where request_id = $1 and name = $2`, [r.id, helper.name]);
      return { m, r, helper, theirs, own, kin };
    };
    const doors = async (token: string) => {
      const after = await import('../../src/modules/documents/sign-after.js');
      return [() => esign.publicSample(token, ''), () => esign.publicSendCode(token, ''), () => esign.publicIdentity(token, { code: '000000' }, ''), () => esign.publicConsent(token, true, '', 'test'), () => esign.publicExplain(token, 'Yes', ''), () => esign.publicDocument(token, '', 'test'),
        () => esign.publicSign(token, { method: 'tap', values: {} } as any, '', 'test'), () => esign.publicAsk(token, 'paper', 'en', ''), () => esign.publicDecline(token, 'ZZTEST', ''), () => esign.publicSignedCopy(token, ''),
        () => after.publicAttach(token, { key: 'a', name: 'a.pdf', data: 'JVBERi0=' }, ''), () => after.publicPassOn(token, { name: 'ZZTEST X', email: 'x@example.test' }, ''), () => after.publicQuestion(token, 'ZZTEST?', '')];
    };
    const stops = async (made: Awaited<ReturnType<typeof both>>, why: RegExp) => {
      const state = await esign.publicState(made.theirs);
      expect(state).toMatchObject({ step: 'problem', problem: 'call' }); expect(JSON.stringify(state)).not.toMatch(why); expect(state).not.toHaveProperty('title'); expect(state).not.toHaveProperty('fields');
      for (const door of await doors(made.theirs)) {
        const refused = await door().then(() => 'opened', (e: Error) => e.message);
        expect(refused).toMatch(/cannot be opened here/); expect(refused).not.toMatch(why);
      }
      expect(await esign.publicState(made.own)).not.toMatchObject({ step: 'problem' });
      const detail = await esign.requestDetail(ana, made.r.id);
      expect(detail.stopped).toEqual([{ signer_id: made.kin.id, why: expect.stringMatching(why) }]);
      await expect(esign.startInPerson(ana, made.r.id, made.kin.id)).rejects.toThrow(why);
      await expect(esign.recordVerbal(ana, made.r.id, made.kin.id, { witness: 'ZZTEST Wit', script_read: true })).rejects.toThrow(why);
      await expect(esign.staffExplained(ana, made.r.id, made.kin.id, 'ZZTEST')).rejects.toThrow(why);
    };
    const opens = async (made: Awaited<ReturnType<typeof both>>) => expect(await esign.publicState(made.theirs)).not.toMatchObject({ step: 'problem' });

    it('when a safety hold is set, including an in-person session already open', async () => {
      const made = await both(); await opens(made);
      await db.query(`update o_member set safety_hold = true where id = $1`, [made.m.id]);
      await stops(made, /safety hold/);
    });
    it('when the helper’s authority ends, is revoked, or signing is taken away', async () => {
      for (const [set, why] of [[`valid_until = '2020-01-01'`, /authority/], [`revoked_on = '2020-01-01'`, /authority/], [`may_sign = false`, /allowed to sign/], [`authority_verified_on = null`, /not been checked/], [`deleted_at = now()`, /no longer on/]] as const) {
        const made = await both(); await opens(made);
        await db.query(`update o_member_contact set ${set} where id = $1`, [made.helper.contact_id]);
        await stops(made, why);
      }
    });
  });

  describe('authority to sign, not website access (PORT-114, 115)', () => {
    const scanOf = async (m: any, r: { id: string }) => {
      const { PDFDocument } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(r.id);
      const files = await import('../../src/modules/documents/files.js');
      return { signed_on: files.todayIn('America/Los_Angeles'), scan_id: (await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: m.id })).id };
    };
    const child = () => person({ date_of_birth: '2018-02-01', ok_email: true });
    /** A parent who may be sent messages: a private link goes by email, like any message to them. */
    const parentOf = async (m: any, data: Record<string, unknown> = {}) => { const email = `parent${++serial}@example.test`; const h = await helperOf(m, { authority_basis: 'Parent', email, may_receive_messages: true, ...data }); await confirm('member_contact', h.contact_id, email); return { ...h, email }; };
    const asked = async (m: any, helper: any) => { const r = await draft(m, [helper]); await esign.sendRequest(ana, r.id, { quiet: true }); const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]); return { r, signer: s.id as string }; };
    /** The private link as the helper receives it: in the message. */
    const byMessage = async (made: { r: { id: string }; signer: string }) => { await esign.issueLink(ana, made.r.id, made.signer); const [sent] = await db.query<any>(`select body from outbox_message where related_id = $1 and body like '%/sign/%' order by created_at desc limit 1`, [made.r.id]); return String(sent.body).match(/\/sign\/([A-Za-z0-9_-]+)/)![1]!; };
    const noAccess = async (m: any) => expect(await db.query(`select 1 from portal_grant where member_id = $1`, [m.id])).toHaveLength(0);

    it('a parent without website access signs on paper, in person and by link', async () => {
      const m = await child(); await noAccess(m);
      const paper = await asked(m, await parentOf(m)); await esign.recordPaper(ana, paper.r.id, paper.signer, await scanOf(m, paper.r));
      expect((await esign.requestDetail(ana, paper.r.id)).request.status).toBe('completed');
      for (const inPerson of [true, false]) {
        const helper = await parentOf(m); const made = await asked(m, helper);
        const token = inPerson ? (await esign.startInPerson(ana, made.r.id, made.signer)).token : await byMessage(made);
        await read(token); await esign.publicSign(token, { method: 'tap', values: {} } as any, '', 'x');
        expect((await esign.requestDetail(ana, made.r.id)).request.status).toBe('completed');
      }
      await noAccess(m);
    });

    it('authority that ended before sending is refused, and one not checked says so', async () => {
      const m = await child();
      await expect(asked(m, await parentOf(m, { valid_until: '2020-01-01' }))).rejects.toThrow(/expired/);
      await expect(asked(m, await parentOf(m, { authority_verified_on: null }))).rejects.toThrow(/not been checked/);
      await expect(asked(m, await parentOf(m, { authority_basis: null }))).rejects.toThrow(/not recorded/);
    });

    it('authority that ended after sending stops the link, the in-person session and paper', async () => {
      const m = await child(); const helper = await parentOf(m); const made = await asked(m, helper);
      const link = await byMessage(made);
      await db.query(`update o_member_contact set valid_until = '2020-01-01' where id = $1`, [helper.contact_id]);
      expect(await esign.publicState(link)).toMatchObject({ step: 'problem', problem: 'call' });
      await expect(esign.startInPerson(ana, made.r.id, made.signer)).rejects.toThrow(/authority/);
      await expect(esign.recordPaper(ana, made.r.id, made.signer, await scanOf(m, made.r))).rejects.toThrow(/authority/);
      // A session that was already open on the staff device.
      const other = await parentOf(m); const second = await asked(m, other); const here = (await esign.startInPerson(ana, second.r.id, second.signer)).token; await read(here);
      await db.query(`update o_member_contact set revoked_on = '2020-01-01' where id = $1`, [other.contact_id]);
      await expect(esign.publicSign(here, { method: 'tap', values: {} } as any, '', 'x')).rejects.toThrow(/cannot be opened here/);
    });

    it('a power of attorney signs for care only when it covers care', async () => {
      const m = await person({ ok_email: true });
      const agent = (covers: string | null, basis = 'Power of attorney') => helperOf(m, { authority_basis: basis, ...(covers ? { authority_covers: covers } : {}), may_receive_messages: true });
      await expect(asked(m, await agent('money'))).rejects.toThrow(/money only/);
      await expect(asked(m, await agent(null))).rejects.toThrow(/Record what the power of attorney covers/);
      await expect(asked(m, await agent('health_care'))).resolves.toBeTruthy();
      await expect(asked(m, await agent(null, 'Health care agent'))).resolves.toBeTruthy();
      const helper = await agent('both'); const made = await asked(m, helper);
      const here = (await esign.startInPerson(ana, made.r.id, made.signer)).token; await read(here);
      await db.query(`update o_member_contact set authority_covers = 'money' where id = $1`, [helper.contact_id]);
      expect(await esign.publicState(here)).toMatchObject({ step: 'problem', problem: 'call' });
      await expect(esign.recordPaper(ana, made.r.id, made.signer, await scanOf(m, made.r))).rejects.toThrow(/money only/);
    });

    it('a safety hold set before refuses to send, and set after stops every way', async () => {
      const held = await child(); await db.query(`update o_member set safety_hold = true where id = $1`, [held.id]);
      await expect(asked(held, await parentOf(held))).rejects.toThrow(/[Ss]afety hold/);
      const m = await child(); const made = await asked(m, await parentOf(m));
      const link = await byMessage(made);
      await db.query(`update o_member set safety_hold = true where id = $1`, [m.id]);
      expect(await esign.publicState(link)).toMatchObject({ problem: 'call' });
      await expect(esign.startInPerson(ana, made.r.id, made.signer)).rejects.toThrow(/Safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign/);
      await expect(esign.recordPaper(ana, made.r.id, made.signer, await scanOf(m, made.r))).rejects.toThrow(/Safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign/);
    });

    it('the person agrees to electronic records on a staff device themselves; staff cannot do it for them (PORT-103)', async () => {
      const app = await (await import('../../src/app.js')).buildApp();
      try {
        const adult = await person({ ok_email: true }); const kid = await child(); const parent = await parentOf(kid);
        for (const [m, signer, name] of [[adult, signerOf(adult), `${adult.first_name} ${adult.last_name}`], [kid, parent, parent.name]] as const) {
          const r = await draft(m, [signer as any]); await esign.sendRequest(ana, r.id, { quiet: true });
          const token = await open(r.id, name);
          const at = `/api/public/sign/${token}`;
          expect((await app.inject({ method: 'GET', url: `${at}/sample` })).statusCode).toBe(200);
          expect((await app.inject({ method: 'POST', url: `${at}/consent`, payload: { agree: true } })).statusCode).toBe(200);
          const [e] = await db.query<any>(`select body from sig_event where request_id = $1 and kind = 'consented'`, [r.id]);
          expect(JSON.stringify(e.body)).toContain('staff_device');
          await expect(engine.createRecord(ana, 'consent', { member_id: m.id, type: 'electronic_records', signers: ['member'], method: 'electronic', signed_on: '2026-12-01' })).rejects.toThrow(/Only the person/);
        }
      } finally { await app.close(); }
    }, 60_000);
  });

  describe('signing on their own phone during a video visit', () => {
    const visitFor = async (memberId: string, more: { started?: boolean; ended?: boolean; agency?: string } = {}) => (await db.query<any>(`insert into video_visit (agency_id, event_id, room, member_id, started_at, ended_at) values ($1, gen_random_uuid(), gen_random_uuid()::text, $2, $3, $4) returning id`, [more.agency ?? agencyId, memberId, more.started === false ? null : new Date(), more.ended ? new Date() : null]))[0].id as string;
    const sent = async () => { const m = await person({ ok_email: true }); const r = await draft(m); await esign.sendRequest(ana, r.id, { quiet: true }); const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]); return { m, r, signer: s.id as string }; };

    it('starts at the document after the agreement, locks no device, and is recorded as a video visit', async () => {
      const { m, r, signer } = await sent(); await db.query(`update o_signature_request set identity_check = 'code' where id = $1`, [r.id]); await db.query(`update sig_signer set identity_check = 'code' where id = $1`, [signer]);
      const token = (await esign.startInPerson(ana, r.id, signer, await visitFor(m.id))).token;
      const first = await esign.publicState(token); expect(first).toMatchObject({ step: 'consent', in_person: false }); expect((first as { host?: unknown }).host ?? null).toBeNull();
      await read(token); await esign.publicSign(token, { method: 'tap', values: {} } as any, '', 'x');
      // The same page goes on to the closing words and the copy.
      expect(await esign.publicState(token)).toMatchObject({ step: 'done', can_download: true });
      const detail = await esign.requestDetail(ana, r.id);
      expect(detail.signers[0]).toMatchObject({ visit: true, in_person: false, method_label: expect.any(String) });
      const words = JSON.stringify(detail.events); expect(words).toContain('Signing started during a video visit'); expect(words).toContain('during a video visit'); expect(words).not.toMatch(/in person|In-person/);
    });

    it('needs a visit with this member, of this agency, that is under way', async () => {
      const { m, r, signer } = await sent(); const other = await person();
      for (const [visit, why] of [[await visitFor(m.id, { started: false }), /not under way/], [await visitFor(m.id, { ended: true }), /not under way/], [await visitFor(other.id), /not with this member/], [await visitFor(m.id, { agency: (await db.query<any>(`select id from agency where id <> $1 limit 1`, [agencyId]))[0]?.id ?? '00000000-0000-0000-0000-000000000000' }), /not with this member/]] as const) {
        await expect(esign.startInPerson(ana, r.id, signer, visit)).rejects.toThrow(why);
      }
    });

    it('ends with the visit or at its own expiry, and a safety hold or ended authority stops it', async () => {
      const one = await sent(); const visit = await visitFor(one.m.id); const token = (await esign.startInPerson(ana, one.r.id, one.signer, visit)).token;
      expect(await esign.publicState(token)).not.toMatchObject({ step: 'problem' });
      await db.query(`update video_visit set ended_at = now() where id = $1`, [visit]);
      expect(await esign.publicState(token)).toMatchObject({ problem: 'expired' }); await expect(esign.publicSample(token, '')).rejects.toThrow(/expired/);
      const two = await sent(); const late = (await esign.startInPerson(ana, two.r.id, two.signer, await visitFor(two.m.id))).token;
      await db.query(`update sig_signer set token_expires_at = now() - interval '1 minute' where id = $1`, [two.signer]);
      expect(await esign.publicState(late)).toMatchObject({ problem: 'expired' });
      const m = await person({ date_of_birth: '2018-02-01' }); const helper = await helperOf(m, { authority_basis: 'Parent' });
      const r = await draft(m, [helper as any]); await esign.sendRequest(ana, r.id, { quiet: true }); const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
      const kin = (await esign.startInPerson(ana, r.id, s.id, await visitFor(m.id))).token;
      await db.query(`update o_member set safety_hold = true where id = $1`, [m.id]);
      expect(await esign.publicState(kin)).toMatchObject({ problem: 'call' });
      await db.query(`update o_member set safety_hold = false where id = $1`, [m.id]); await db.query(`update o_member_contact set valid_until = '2020-01-01' where id = $1`, [helper.contact_id]);
      expect(await esign.publicState(kin)).toMatchObject({ problem: 'call' });
      await expect(esign.startInPerson(ana, r.id, s.id, await visitFor(m.id))).rejects.toThrow(/authority|expired/);
    });
  });

  describe('a paper signature (PORT-120)', () => {
    it('keeps the scan openable by the signer and shows it to the member', async () => {
      const m = await person({ ok_email: true }); const r = await draft(m); await esign.sendRequest(ana, r.id, { quiet: true });
      const token = await open(r.id, `${m.first_name} ${m.last_name}`);
      const { PDFDocument } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(r.id);
      const files = await import('../../src/modules/documents/files.js');
      const scan = await files.createDocumentFromBuffer(ana, Buffer.from(await pdf.save()), { name: 'scan.pdf', mime: 'application/pdf', memberId: m.id });
      const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
      await esign.recordPaper(ana, r.id, s.id, { signed_on: files.todayIn('America/Los_Angeles'), scan_id: scan.id });
      expect(await esign.publicState(token)).toMatchObject({ step: 'done', scan: true });
      expect((await esign.publicScan(token, '')).bytes.length).toBeGreaterThan(100);
      expect(await db.query(`select 1 from portal_share where member_id = $1 and ref_id = $2`, [m.id, scan.id])).toHaveLength(1);
      await expect(esign.publicSign(token, { method: 'tap', values: {} } as any, '', 'x')).rejects.toThrow(/already signed/);
    });
  });

  describe('a child under 12 and Part 2 records (PORT-116)', () => {
    it('asks the child and the parent, each at once, when the state’s form releases them', async () => {
      const child = await person({ date_of_birth: `${new Date().getFullYear() - 8}-01-01` });
      const request = { payload: { form_key: 'ascmi_ab133', child_signs: true } };
      const today = '2026-12-23';
      expect(esign.needsBoth(request, child, today)).toBe(true);
      expect(esign.needsBoth(request, { ...child, date_of_birth: '2012-01-01' }, today)).toBe(false);
      expect(esign.needsBoth({ payload: { form_key: 'other' } }, child, today)).toBe(false);
      expect(esign.needsBoth({ payload: { form_key: 'ascmi_ab133', child_signs: false } }, child, today)).toBe(false);
      expect(await esign.signerProblem(ana, child.id, { kind: 'member', role: 'signer', contact_id: null }, true)).toBeNull();
      expect(await esign.signerProblem(ana, child.id, { kind: 'member', role: 'signer', contact_id: null })).toMatch(/under 18/);
    });
  });

  describe('back from paper to the screen (PORT-118)', () => {
    it('is the signer’s own change of mind, with the task closed and the history kept', async () => {
      const m = await person({ ok_email: true }); const r = await draft(m); await esign.sendRequest(ana, r.id, { quiet: true });
      const token = await open(r.id, `${m.first_name} ${m.last_name}`); await esign.publicAsk(token, 'paper', 'en', '');
      const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
      const task = () => db.query<any>(`select status from o_task where source_key = $1`, [`sign_paper:${r.id}`]);
      expect((await task())[0].status).toBe('open');
      const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]);
      await esign.publicAsk(token, 'screen', 'en', '');
      expect((await task())[0].status).not.toBe('open');
      expect((await db.query<any>(`select wants_paper_at from sig_signer where id = $1`, [s.id]))[0].wants_paper_at).toBeNull();
      expect((await esign.requestDetail(ana, r.id)).events.map((e) => e.label)).toContain('Chose to sign on a screen after all');
      await db.query(`update o_signature_request set expires_at = now() - interval '1 minute' where id = $1`, [r.id]);
      await expect(esign.backToScreen(agency, s.id, '')).rejects.toThrow(/no longer waiting/);
      const { withdrawAgreement, recordAgreement } = await import('../../src/modules/consents/agreement.js'); await recordAgreement(ctx, { memberId: m.id, name: 'ZZTEST', language: 'english' }); await withdrawAgreement(ctx, m.id, 'ZZTEST');
      await expect(esign.backToScreen(agency, s.id, '')).rejects.toMatchObject({ code: 'paper_only' });
    });
  });

  describe('a link that can no longer be used', () => {
    it('says whether the request was canceled, declined or has expired', async () => {
      const tpl = (await template()).id as string;
      const sent = async (name: string) => { const r = await esign.createRequest(ana, { templateId: tpl, signers: [outsider(name) as any] }); await esign.sendRequest(ana, r.id); return { id: r.id, token: await open(r.id, name) }; };
      const canceled = await sent('Cal'); await esign.voidRequest(ana, canceled.id, 'ZZTEST wrong document');
      expect(await esign.publicState(canceled.token)).toMatchObject({ step: 'problem', problem: 'voided' });
      const late = await sent('Lou'); await db.query(`update o_signature_request set expires_at = now() - interval '1 minute' where id = $1`, [late.id]); await esign.signatureSweep();
      expect(await esign.publicState(late.token)).toMatchObject({ step: 'problem', problem: 'expired' });
      await expect(esign.publicDecline(late.token, 'ZZTEST', '127.0.0.1')).rejects.toThrow(/expired/);
    });
  });

  describe('one office, many signers', () => {
    it('lets ten people sign at once from one address, and still limits a single link', async () => {
      const app = await (await import('../../src/app.js')).buildApp();
      try {
        const tpl = (await template()).id as string;
        const links: string[] = [];
        for (let i = 0; i < 10; i++) { const r = await esign.createRequest(ana, { templateId: tpl, signers: [outsider(`Office ${i}`) as any] }); await esign.sendRequest(ana, r.id); links.push(await open(r.id, `Office ${i}`)); }
        const get = (url: string) => app.inject({ method: 'GET', url }); const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as Record<string, unknown> });
        // What the signing page asks for while one person goes through it, with a few reloads.
        const one = async (t: string) => {
          const at = `/api/public/sign/${t}`; const codes: number[] = [];
          for (const call of [() => get(at), () => get(`${at}/sample`), () => post(`${at}/consent`, { agree: true }), () => get(at), () => get(`${at}/document`), () => get(at), () => get(at), () => get(at), () => post(`${at}/sign`, { method: 'tap' }), () => get(at), () => get(`${at}/copy`)]) codes.push((await call()).statusCode);
          return codes;
        };
        const all = (await Promise.all(links.map(one))).flat();
        expect(all).toHaveLength(110); expect(all.filter((c) => c === 429)).toEqual([]);
        let last = 0; for (let i = 0; i < 60; i++) last = (await get(`/api/public/sign/${links[0]}`)).statusCode;
        expect(last).toBe(429);
        expect((await get(`/api/public/sign/${links[1]}`)).statusCode).not.toBe(429);
      } finally { await app.close(); }
    }, 60_000);
  });

  describe('a device handed to a signer', () => {
    it('locks the staff sign-in until their password', async () => {
      const app = await (await import('../../src/app.js')).buildApp();
      try {
        const [u] = await db.query<any>(`select email from "user" where id = $1`, [ana.user.id]);
        const signedIn = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: u.email, password: 'violet-Harbor-lamp-42' } });
        const headers = { cookie: [signedIn.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
        const r = await draft(await person(), [outsider('Nia Here', { role: 'in_person' }) as any]);
        const get = (url: string) => app.inject({ method: 'GET', url, headers });
        expect((await app.inject({ method: 'POST', url: `/api/esign/requests/${r.id}/send`, headers, payload: {} })).statusCode).toBe(200);
        const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
        const handed = (await app.inject({ method: 'POST', url: `/api/esign/requests/${r.id}/signers/${s.id}/in-person`, headers, payload: {} })).json();
        expect((await get('/api/esign/inbox')).statusCode).toBe(200);
        const page = await get(`/api/public/sign/${handed.token}`); expect(page.json().host).toBeUndefined();
        expect((await get('/api/esign/inbox')).statusCode).toBe(423);
        expect((await app.inject({ method: 'POST', url: '/api/esign/unlock', headers, payload: { secret: 'wrong' } })).statusCode).toBe(400);
        expect((await app.inject({ method: 'POST', url: '/api/esign/unlock', headers, payload: { secret: 'violet-Harbor-lamp-42' } })).statusCode).toBe(200);
        expect((await get('/api/esign/inbox')).statusCode).toBe(200);
      } finally { await app.close(); }
    }, 60_000);
  });
});
