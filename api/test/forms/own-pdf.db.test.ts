// The agency's own PDF with the answers of a form in it: what is written where, who signs on it, what is filed, and what is refused.
// Every person is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import type { FormDefinition, FormField } from '../../src/modules/clinical/forms-eval.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('own PDF of a form', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let sys: any;
  let agencyId: string; let n = 0; const people: Record<string, { id: string; cookie: string }> = {}; let member: any; let episode: any; let program: any;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload && String(r.headers['content-type']).includes('json') ? JSON.parse(r.payload) : r.payload, raw: r }; };
  const act = (who: string, name: string, input: unknown) => request(who, 'POST', `/api/actions/${name}`, input);
  const make = (object: string, v: Record<string, unknown>): Promise<any> => engine.createRecord(sys, object, v, { system: true }); const read = (object: string, id: string): Promise<any> => engine.getRecord(sys, object, id, { system: true });
  const definition = (fields: FormField[], more: Partial<FormDefinition> = {}): FormDefinition => ({ schema: 1, key: 'x', title: 'ZZTEST form', languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields }] }], settings: { whoMayFill: ['staff', 'member'] }, ...more });
  let k = 0;
  const newForm = async (fields: FormField[], more: Partial<FormDefinition> = {}, who = 'admin') => {
    const made = await request(who, 'POST', '/api/clinical/forms', { key: `zz_${++k}`, name: `ZZTEST form ${k}`, category: 'intake', definition: definition(fields, { title: `ZZTEST form ${k}`, ...more }) });
    expect(made.s, JSON.stringify(made.b)).toBe(201); return made.b.form.id as string;
  };
  const publish = (id: string, who = 'admin') => request(who, 'POST', `/api/clinical/forms/${id}/publish`, {});
  const published = async (fields: FormField[], more: Partial<FormDefinition> = {}) => { const id = await newForm(fields, more); const r = await publish(id); expect(r.s, JSON.stringify(r.b)).toBe(200); return id; };
  const name: FormField[] = [{ key: 'story', type: 'short_text', label: 'Story', required: true }];
  const start = (formId: string, who = 'ana', more: Record<string, unknown> = {}) => request(who, 'POST', '/api/clinical/responses', { formId, memberId: member.id, episodeId: episode.id, ...more });
  const complete = (id: string, answers: Record<string, unknown>, who = 'ana') => request(who, 'POST', `/api/clinical/responses/${id}/complete`, { answers });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-own-pdf-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Forms Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, person, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sol', 'Sol Reyes', 'intake_coordinator']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: person, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.1.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); member = await make('member', { first_name: 'ZZTEST', last_name: 'Formperson', date_of_birth: '1980-01-31', phone: '805-555-0101', email: 'zz@example.test', care_manager_id: people.ana!.id, status: 'active' }); episode = await make('episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', enrolled_on: '2026-10-01', benefit_start: '2026-10-01', care_manager_id: people.ana!.id });
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const words = async (bytes: Uint8Array) => { const { extractText, getDocumentProxy } = await import('unpdf'); return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: false })).text.map((t) => t.replace(/\s+/g, ' ')); };
  const blank = async (turned = false, memberId: string | null = null) => {
    const pdf = await PDFDocument.create(); const page = pdf.addPage([612, 792]); page.drawText('ZZTEST AGENCY FORM', { x: 50, y: 740, size: 14 }); const box = pdf.getForm().createTextField('Story box'); box.addToPage(page, { x: 50, y: 600, width: 200, height: 20 }); pdf.addPage([612, 792]);
    if (turned) { const { degrees } = await import('@cantoo/pdf-lib'); page.setRotation(degrees(90)); }
    return (await (await import('../../src/modules/documents/files.js')).createDocumentFromBuffer(sys, await pdf.save(), { name: 'ZZTEST form.pdf', mime: 'application/pdf', category: 'other', kind: 'blank', source: 'upload', memberId } as never)).id as string;
  };
  const place = (field: string, more = {}) => ({ field, page: 1, x: 0.1, y: 0.3, w: 0.4, h: 0.03, ...more });
  const setPdf = (id: string, documentId: string, fields: unknown[], by = 'admin') => act(by, 'save_form_rules', { form_id: id, rules: {}, pdf: { documentId, fields } });
  const finished = async (id: string, answers: Record<string, unknown>) => { const r = await start(id); expect(r.s, JSON.stringify(r.b)).toBe(201); const done = await complete(r.b.response.id, answers); expect(done.s, JSON.stringify(done.b)).toBe(200); return r.b.response.id as string; };
  const filed = async (id: string) => { await (await import('../../src/modules/documents/record-copies.js')).fileRecordCopies(agencyId, 40, { object: 'form_response', id }); return (await db.query<any>(`select d.* from record_copy c join o_document d on d.id = c.document_id where c.agency_id = $1 and c.object = 'form_response' and c.record_id = $2 order by d.created_at desc`, [agencyId, id])); };
  const bytesOf = async (sha: string) => (await import('../../src/modules/documents/storage.js')).readBlob(agencyId, sha);
  const pdfOf = async (id: string) => { const r = await app.inject({ method: 'GET', url: `/api/forms/responses/${id}/pdf`, headers: { cookie: people.ana!.cookie, 'x-agency-id': agencyId } }); expect(r.statusCode, r.body.slice(0, 200)).toBe(200); return words(r.rawPayload); };

  it('writes each answer in its place, files the PDF with the member, and leaves nothing that can still be typed in', async () => {
    const id = await published([...name, { key: 'safe', type: 'yes_no', label: 'Safe?' }, { key: 'long', type: 'long_text', label: 'History' }]); const doc = await blank();
    const saved = await setPdf(id, doc, [{ field: 'story', control: 'Story box' }, place('@member', { y: 0.1 }), place('safe', { option: 'yes', w: 0.02, h: 0.02 }), place('long', { y: 0.5, h: 0.03, w: 0.2 })]); expect(saved.s, JSON.stringify(saved.b)).toBe(200);
    const long = Array.from({ length: 60 }, (_, i) => `ZZTEST sentence ${i}.`).join(' ');
    const response = await finished(id, { story: 'ZZTEST story', safe: true, long }); const pages = await pdfOf(response);
    expect(pages[0]).toContain('ZZTEST AGENCY FORM'); expect(pages[0]).toContain('ZZTEST story'); expect(pages[0]).toMatch(/Formperson/); expect(pages[0]).toContain('See the last page'); expect(pages.at(-1)).toContain('ZZTEST sentence 59.');
    const [copy] = await filed(response); expect(copy.member_id).toBe(member.id); const stored = await PDFDocument.load(await bytesOf(copy.sha256)); expect(stored.getForm().getFields()).toHaveLength(0); expect((await words(await bytesOf(copy.sha256)))[0]).toContain('ZZTEST story');
  });

  it('asks for the member’s signature on that PDF at its place, and draws no signature before', async () => {
    const id = await published([...name, { key: 'sig', type: 'signature', label: 'Your signature', signer: 'member', required: false } as FormField]); const doc = await blank();
    await setPdf(id, doc, [place('story'), place('sig', { page: 2, y: 0.8, w: 0.34, h: 0.05 }), place('sig', { page: 2, x: 0.6, y: 0.8, w: 0.18, option: 'date' })]);
    const response = await finished(id, { story: 'ZZTEST signed words' }); const r = await read('form_response', response); expect(r.signature_request_id).toBeTruthy();
    const boxes = await db.query<any>(`select type, page, x, y from signature_field where request_id = $1 order by type`, [r.signature_request_id]).catch(async () => (await (await import('../../src/modules/documents/esign.js')).requestDetail(sys, r.signature_request_id)).fields);
    expect(boxes.map((b: any) => [b.type, Number(b.page), Number(b.x)]).sort()).toEqual([['date', 2, 0.6], ['signature', 2, 0.1]]);
    const request = await read('signature_request', r.signature_request_id); const [d] = await db.query<any>(`select sha256, member_id from o_document where id = $1`, [request.document_id]); expect(d.member_id).toBe(member.id);
    const pages = await words(await bytesOf(d.sha256)); expect(pages[0]).toContain('ZZTEST signed words'); expect(pages[1]!.trim()).toBe('');
    // While the signature is awaited there is no finished copy; the signed one is filed by the signing itself.
    expect(await filed(response)).toHaveLength(0);
  });

  it('uses the standard page for signing when the signature has no place on the PDF', async () => {
    const id = await published([...name, { key: 'sig', type: 'signature', label: 'Your signature', signer: 'member', required: false } as FormField]); await setPdf(id, await blank(), [place('story')]);
    const r = await read('form_response', await finished(id, { story: 'ZZTEST standard' })); const request = await read('signature_request', r.signature_request_id); const [d] = await db.query<any>(`select sha256 from o_document where id = $1`, [request.document_id]);
    const text = (await words(await bytesOf(d.sha256))).join(' '); expect(text).not.toContain('ZZTEST AGENCY FORM'); expect(text).toContain('ZZTEST standard');
  });

  it('writes a staff member’s name only after they signed', async () => {
    const id = await published([...name, { key: 'staff', type: 'signature', label: 'Staff', signer: 'staff', required: false } as FormField]); await setPdf(id, await blank(), [place('story'), place('staff', { y: 0.7 })]);
    const response = await finished(id, { story: 'ZZTEST staff form' }); // The foot of the page names who made the copy, which is no signature.
    expect((await pdfOf(response)).join(' ').replace(/Exported by Ana Ortiz/g, '')).not.toContain('Ana Ortiz');
    await db.query(`update o_form_response set status = 'signed', signed_at = $2, signed_by = $3, signer_name = 'Ana Ortiz' where id = $1`, [response, clock.now(), people.ana!.id]);
    expect((await pdfOf(response))[0]).toContain('Ana Ortiz'); const copies = await filed(response); expect((await words(await bytesOf(copies[0].sha256)))[0]).toContain('Ana Ortiz');
  });

  it('refuses a member’s file, a sideways page, a page or question that does not exist, and people who do not build forms', async () => {
    const id = await published(name);
    expect((await setPdf(id, await blank(false, member.id), [place('story')])).b.message).toMatch(/belongs to a member/); expect((await setPdf(id, await blank(true), [place('story')])).b.message).toMatch(/sideways/);
    const doc = await blank(); expect((await setPdf(id, doc, [place('story', { page: 3 })])).b.message).toMatch(/has 2 pages/); expect((await setPdf(id, doc, [place('nothing')])).b.message).toMatch(/no longer on this form/); expect((await setPdf(id, doc, [place('story')], 'ana')).s).toBe(403);
    const sample = await app.inject({ method: 'POST', url: `/api/forms/${id}/pdf-sample`, headers: { cookie: people.admin!.cookie, 'x-agency-id': agencyId }, payload: { documentId: doc, fields: [place('story')] } }); expect(sample.statusCode).toBe(200); expect((await words(sample.rawPayload))[0]).toContain('Sample answer');
    const page = await app.inject({ method: 'POST', url: `/api/forms/${id}/print-sample`, headers: { cookie: people.admin!.cookie, 'x-agency-id': agencyId }, payload: { print: { heading: 'ZZTEST heading', footer: 'ZZTEST foot', pages: false } } }); const text = (await words(page.rawPayload)).join(' '); expect(text).toContain('ZZTEST heading'); expect(text).toContain('ZZTEST foot'); expect(text).not.toContain('Page 1 of');
  });

  it('gives a translator every text of a form, and publishes a language only when it is complete and a named person has read it', async () => {
    const { readTable, writeXlsx } = await import('../../src/modules/exchange/table.js'); const { translationFile, readTranslation } = await import('../../src/modules/forms/translate.js'); const { reviewRecord, wordsIn } = await import('../../src/modules/forms/governance.js');
    const id = await newForm([...name, { key: 'when', type: 'single_choice', label: 'Best time', options: [{ value: 'am', label: 'Morning' }, { value: 'pm', label: 'Evening' }] }], { languages: ['en', 'vi'] as never });
    const without = await publish(id); expect(without.s).toBe(400); expect(without.b.message).toMatch(/Vietnamese/);
    const file = await translationFile(sys, id, 'vi' as never); const t = await readTable(file.bytes, file.name); expect(t.headers).toEqual(['Do not change', 'Where', 'English', 'Vietnamese']); const english = t.rows.map((r) => String(r[2])); for (const x of ['Story', 'Best time', 'Morning', 'Evening']) expect(english).toContain(x);
    // A message that lost the place of its number is named and not taken.
    const filled = t.rows.map((r) => [r[0]!, r[1]!, r[2]!, `VI ${r[2]}`.replace(/\{n\}/g, '')]); const back = await readTranslation(await writeXlsx([{ name: 'x', rows: [t.headers, ...filled] }]));
    expect(back.lang).toBe('vi'); expect(Object.keys(back.texts)).toHaveLength(filled.filter((r) => String(r[0]).startsWith('text:')).length); expect(back.dropped.every((d) => d.includes('{n}'))).toBe(true); expect(Object.values(back.words).some((w) => w === '')).toBe(false);
    await expect(readTranslation(await writeXlsx([{ name: 'x', rows: [['Name', 'Where', 'English', 'Klingon'], ['text:1', '', 'a', 'b']] }]))).rejects.toThrow(/not a translation file/);
    // The review is for these words only: another wording needs another review.
    const def = definition(name, { title: { en: 'Form', es: 'Formulario' } as never, languages: ['en', 'es'] }); const r = reviewRecord(sys, def, 'es', 'ZZTEST Reader'); expect(r.hash).toBe(reviewRecord(sys, def, 'es', 'Somebody').hash); expect(reviewRecord(sys, { ...def, title: { en: 'Form', es: 'Otro' } as never }, 'es', 'ZZTEST Reader').hash).not.toBe(r.hash); expect(wordsIn(def, 'es')).toContain('Form=Formulario');
  });
});
