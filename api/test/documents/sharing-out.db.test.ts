// Who may do what with a document: the levels that only look or only add, invited people outside with their code, the agency's
// domains, notices about a folder, files that a scanner hands in, the virus check, and a document a member is asked for. Fictional people.
import { createServer, type Server } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('documents shared and arriving', () => {
  let db: any; let engine: any; let files: any; let sharing: any; let app: any; let settings: any; let storage: any; let clamav: any;
  let admin: any; let ana: any; let cam: any; let agencyId: string; let member: any; let scanner: Server; let port = 0; const got: Buffer[] = [];
  const again = async (ctx: any) => (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, ctx.user.id))!;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const act = async (ctx: any, name: string, input: unknown) => { const { runAction } = await import('../../src/platform/actions.js'); return runAction(ctx, name, input) as Promise<any>; };
  const pdf = async (words: string) => { const { PDFDocument } = await import('@cantoo/pdf-lib'); const p = await PDFDocument.create(); p.addPage([300, 300]).drawText(words, { x: 20, y: 200, size: 12 }); return Buffer.from(await p.save()); };
  const add = async (ctx: any, name: string, more: Record<string, unknown> = {}) => files.createDocumentFromBuffer(ctx, await pdf(name), { name, mime: 'application/pdf', ...more });
  const post = (path: string, body: unknown) => app.inject({ method: 'POST', url: path, payload: body });
  const upload = (path: string, name: string, data: Buffer, headers: Record<string, string> = {}, mime = 'application/pdf') => app.inject({ method: 'POST', url: path, headers: { 'content-type': 'multipart/form-data; boundary=zz', ...headers }, payload: Buffer.concat([Buffer.from(`--zz\r\ncontent-disposition: form-data; name="file"; filename="${name}"\r\ncontent-type: ${mime}\r\n\r\n`), data, Buffer.from('\r\n--zz--\r\n')]) });
  const save = async (patch: Record<string, unknown>) => { await settings.saveLibrarySettings(await again(admin), patch); admin = await again(admin); ana = await again(ana); cam = await again(cam); };

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    app = await (await import('../../src/app.js')).buildApp(); await app.ready();
    files = await import('../../src/modules/documents/files.js'); sharing = await import('../../src/modules/documents/sharing.js'); settings = await import('../../src/modules/documents/library-settings.js'); storage = await import('../../src/modules/documents/storage.js'); clamav = await import('../../src/modules/documents/clamav.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-share-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Sharing Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const person = async (role: string, name: string) => (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-42' })))!;
    admin = await person('agency_admin', 'Ada Admin'); ana = await person('supervisor', 'Ana Ortiz'); cam = await person('care_manager', 'Cam Reyes');
    member = await make('member', { first_name: 'ZZTEST', last_name: 'Sharing', date_of_birth: '1980-01-01', status: 'active', care_manager_id: cam.user.id });
    // Stands in for ClamAV and speaks its protocol: a command, then the file in counted parts, then an answer.
    scanner = createServer((s) => { let all: Buffer = Buffer.alloc(0); s.on('error', () => undefined); s.on('data', (d: Buffer) => {
      all = Buffer.concat([all, d]);
      if (all.toString('latin1', 0, 6) === 'zPING\0') { s.end('PONG\0'); return; }
      const parts: Buffer[] = []; let at = all.indexOf(0) + 1;
      while (at + 4 <= all.length) { const n = all.readUInt32BE(at); at += 4; if (!n) { const file = Buffer.concat(parts); got.push(file); s.end(file.includes('ZZVIRUS') ? 'stream: Eicar-Test-Signature FOUND\0' : file.includes('ZZBROKEN') ? 'stream: Can\'t allocate memory ERROR\0' : 'stream: OK\0'); return; } if (at + n > all.length) return; parts.push(all.subarray(at, at + n)); at += n; }
    }); });
    await new Promise<void>((r) => scanner.listen(0, '127.0.0.1', r)); port = (scanner.address() as AddressInfo).port;
  }, 120_000);
  afterAll(async () => { storage?.setVirusScanner?.(storage.noScanner); scanner?.close(); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('lets a previewer read and not take away, and an uploader add and not see', async () => {
    const folder = await make('document_folder', { name: 'ZZ Levels' }); const doc = await add(admin, 'plan.pdf', { folderId: folder.id });
    await sharing.limitFolder(admin, folder.id, true);
    await sharing.setGrant(admin, { type: 'folder', id: folder.id }, { type: 'user', id: cam.user.id }, 'previewer');
    const seen = await files.getDocument(cam, doc.id); expect(seen.id).toBe(doc.id);
    await expect(files.assertTakesAway(cam, seen)).rejects.toThrow(/previewer/);
    await expect(act(cam, 'copy_document', { document_id: doc.id })).rejects.toThrow(/previewer/);
    await sharing.setGrant(admin, { type: 'folder', id: folder.id }, { type: 'user', id: cam.user.id }, 'uploader');
    await expect(files.getDocument(cam, doc.id)).rejects.toThrow(); expect((await files.listDocuments(cam, { q: 'plan' })).total).toBe(0);
    const { storeUpload } = await import('../../src/modules/documents/uploads.js'); const { Readable } = await import('node:stream');
    const up = async (name: string) => storeUpload(cam, { name, received: await storage.receive(Readable.from([await pdf(`${name}${Math.random()}`)])) }, { folder_id: folder.id });
    // A file of the same name is there. The uploader is not told so.
    expect((await up('plan.pdf')).status).toBe('uploaded');
    // A level that only a folder can give is refused for one document.
    await expect(sharing.setGrant(admin, { type: 'file', id: doc.id }, { type: 'user', id: cam.user.id }, 'uploader')).rejects.toThrow();
    await sharing.setGrant(admin, { type: 'folder', id: folder.id }, { type: 'user', id: cam.user.id }, null); await expect(up('later.pdf')).rejects.toThrow(/no access/);
  });

  it('opens an invited link only to an invited address with its code, and only while the agency allows it', async () => {
    const doc = await add(ana, 'flyer.pdf');
    await expect(act(ana, 'invite_to_document', { document_id: doc.id, emails: ['pat@partner.example.org'], days: 7 })).rejects.toThrow(/turned off/);
    await save({ guest_links: true, share_domains: ['partner.example.org'] });
    await expect(act(ana, 'invite_to_document', { document_id: doc.id, emails: ['pat@elsewhere.example.org'], days: 7 })).rejects.toThrow(/domain/);
    await expect(act(ana, 'invite_to_document', { document_id: doc.id, emails: ['pat@notpartner.example.org'], days: 7 })).rejects.toThrow(/domain/);
    const about = await add(ana, 'about.pdf', { memberId: member.id });
    await expect(act(ana, 'invite_to_document', { document_id: about.id, emails: ['pat@partner.example.org'], days: 7 })).rejects.toThrow(/Member and sensitive documents/);
    const { path } = await act(ana, 'invite_to_document', { document_id: doc.id, emails: ['Pat@Partner.example.org'], days: 7 }); const token = path.split('/').pop();
    const at = `/api/public/files/${token}`;
    const closed = await post(at, {}); expect(closed.statusCode).toBe(401); expect(closed.json().code).toBe('email_needed'); expect(closed.body).not.toContain('flyer');
    // Whoever is not invited gets the same answer, and no email leaves.
    expect((await post(`${at}/code`, { email: 'eve@partner.example.org' })).json()).toEqual({ sent: true });
    expect((await post(`${at}/code`, { email: 'pat@partner.example.org' })).json()).toEqual({ sent: true });
    const mails = await db.query(`select to_address, body, meta from outbox_message where agency_id = $1 and kind = 'document_code'`, [agencyId]);
    expect(mails).toHaveLength(1); expect(mails[0].meta.secret).toBe(true); const code = /is (\d{6})\./.exec(mails[0].body)![1]!;
    expect((await post(`${at}/confirm`, { email: 'eve@partner.example.org', code })).statusCode).toBe(401);
    expect((await post(`${at}/confirm`, { email: 'pat@partner.example.org', code: code === '000000' ? '000001' : '000000' })).statusCode).toBe(401);
    const { guest } = (await post(`${at}/confirm`, { email: 'pat@partner.example.org', code })).json(); expect(guest).toBeTruthy();
    // The code worked once.
    expect((await post(`${at}/confirm`, { email: 'pat@partner.example.org', code })).statusCode).toBe(401);
    expect((await post(at, { guest })).json()).toMatchObject({ name: 'flyer.pdf', for: 'pat@partner.example.org' });
    expect((await post(`${at}/content`, { guest })).statusCode).toBe(200); expect((await post(`${at}/content`, { guest: 'made-up' })).statusCode).toBe(401);
    await save({ share_domains: ['other.example.org'] }); expect((await post(at, { guest })).statusCode).toBe(401);
    await save({ guest_links: false, share_domains: [] }); expect((await post(at, { guest })).statusCode).toBe(404);
  });

  it('stops guessing after five tries', async () => {
    await save({ guest_links: true }); const doc = await add(ana, 'second.pdf');
    const { path } = await act(ana, 'invite_to_document', { document_id: doc.id, emails: ['lee@partner.example.org'], days: 7 }); const at = `/api/public/files/${path.split('/').pop()}`;
    await post(`${at}/code`, { email: 'lee@partner.example.org' });
    const [mail] = await db.query(`select body from outbox_message where agency_id = $1 and kind = 'document_code' and to_address = 'lee@partner.example.org'`, [agencyId]); const code = /is (\d{6})\./.exec(mail.body)![1]!;
    for (let i = 0; i < 5; i++) expect((await post(`${at}/confirm`, { email: 'lee@partner.example.org', code: String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0') })).statusCode).toBe(401);
    expect((await post(`${at}/confirm`, { email: 'lee@partner.example.org', code })).statusCode).toBe(401);
  });

  it('tells whoever follows a folder, once, and nobody who may not open the document', async () => {
    const folder = await make('document_folder', { name: 'ZZ Follow' }); const inner = await make('document_folder', { name: 'ZZ Follow inner', parent_id: folder.id }); const doc = await add(admin, 'followed.pdf', { folderId: inner.id });
    await act(ana, 'set_folder_notices', { folder_id: folder.id, events: ['view', 'comment'] }); await act(cam, 'set_folder_notices', { folder_id: folder.id, events: ['view'] });
    const told = async (ctx: any) => (await db.query(`select title from notification where agency_id = $1 and user_id = $2 and link like $3 order by created_at`, [agencyId, ctx.user.id, `%${doc.id}%`])).map((n: any) => n.title);
    await files.logAccess(admin, doc, 'view'); await files.logAccess(admin, doc, 'view'); await files.logAccess(ana, doc, 'view'); await files.logAccess(admin, doc, 'download');
    expect(await told(ana)).toEqual(['Ada Admin opened a document in a folder you follow']); expect(await told(cam)).toHaveLength(2);
    await sharing.limitFolder(admin, inner.id, true); await files.logAccess(admin, doc, 'comment'); await files.logAccess(ana, doc, 'view');
    expect(await told(cam)).toHaveLength(2);
  });

  it('takes files from a scanner with its own key, and refuses the key once it is disconnected', async () => {
    const { id, key } = await act(admin, 'make_intake_key', { name: 'ZZ Front desk', source: 'scan' });
    const auth = { authorization: `Bearer ${key}` };
    expect((await upload('/api/public/scans', 'one.pdf', await pdf('one'))).statusCode).toBe(401);
    const sent = await upload('/api/public/scans', 'one.pdf', await pdf('one'), auth); expect(sent.statusCode).toBe(201); expect(sent.json()).toMatchObject({ received: 1, documents: [{ filed: false }] });
    expect((await upload('/api/public/scans', 'two.pdf', await pdf('two'), auth)).statusCode).toBe(201);
    const { items } = await act(ana, 'list_unfiled_documents', {}); const mine = items.filter((i: any) => i.sender === 'ZZ Front desk'); expect(mine).toHaveLength(2);
    // A fax or scan comes from outside: it is never on record as made by the product.
    expect((await db.query(`select scan_status from doc_blob where agency_id = $1 and sha256 = $2`, [agencyId, mine[0].document.sha256]))[0].scan_status).toBe('not_scanned');
    const merged = await act(ana, 'merge_unfiled_documents', { document_ids: mine.map((i: any) => i.document_id), name: 'Both pages' });
    const left = (await act(ana, 'list_unfiled_documents', {})).items.filter((i: any) => i.sender === 'ZZ Front desk'); expect(left.map((i: any) => i.document_id)).toEqual([merged.id]);
    await act(admin, 'revoke_intake_key', { id }); expect((await upload('/api/public/scans', 'three.pdf', await pdf('three'), auth)).statusCode).toBe(401);
  });

  it('keeps a file only when the scanner says it is clean', async () => {
    const before = await add(ana, 'older.pdf'); await db.query(`update doc_blob set scan_status = 'not_scanned' where agency_id = $1 and sha256 = $2`, [agencyId, before.sha256]);
    storage.setVirusScanner(clamav.clamav(`tcp://127.0.0.1:${port}`));
    const { Readable } = await import('node:stream'); const receive = (text: string) => storage.receive(Readable.from([Buffer.from(text)]));
    const big = 'x'.repeat(300_000); const kept = await storage.keepBlob(agencyId, await receive(big), 'text/plain'); expect(kept.scan.clean).toBe(true); expect(got.at(-1)!.toString()).toBe(big);
    await expect(storage.keepBlob(agencyId, await receive('ZZVIRUS one'), 'text/plain', 'invoice.txt')).rejects.toThrow(/virus check/);
    // An answer that says neither clean nor infected keeps nothing.
    await expect(storage.keepBlob(agencyId, await receive('ZZBROKEN'), 'text/plain')).rejects.toThrow(/virus check is not working/);
    // The administrator has one task for the file and one for the check, which the next checked file closes.
    const tasks = () => db.query(`select source_key, status, assignee_id from o_task where agency_id = $1 and source_key like 'virus%' order by source_key`, [agencyId]);
    expect(await tasks()).toMatchObject([{ source_key: 'virus_check:failing', status: 'open' }, { source_key: expect.stringMatching(/^virus_file:/), status: 'open' }]);
    await storage.keepBlob(agencyId, await receive('again'), 'text/plain'); expect((await tasks())[0].status).toBe('done');
    // Nothing that nobody checked: a real agency on the production server without a scanner takes no file.
    const was = (await db.query(`select settings from agency where id = $1`, [agencyId]))[0].settings; const env = process.env.ENVIRONMENT;
    storage.setVirusScanner(storage.noScanner); process.env.ENVIRONMENT = 'production'; await db.query(`update agency set settings = coalesce(settings, '{}') || '{"platform": {"kind": "production"}}' where id = $1`, [agencyId]);
    await expect(storage.keepBlob(agencyId, await receive('unchecked'), 'text/plain')).rejects.toThrow(/could not accept/);
    if (env === undefined) delete process.env.ENVIRONMENT; else process.env.ENVIRONMENT = env; await db.query(`update agency set settings = $2 where id = $1`, [agencyId, was]); storage.setVirusScanner(clamav.clamav(`tcp://127.0.0.1:${port}`));
    // The agency's own size limit.
    await save({ max_file_mb: 1 }); await expect(storage.keepBlob(agencyId, await receive('x'.repeat(1_100_000)), 'text/plain')).rejects.toThrow(/larger than 1 MB/); await save({ max_file_mb: 25 });
    const list = await act(admin, 'list_stopped_files', {}); expect(list.files).toHaveLength(3); const stopped = list.files.find((f: any) => f.name === 'invoice.txt'); expect(stopped).toMatchObject({ found: 'Eicar-Test-Signature', removed_at: null, unchecked: false }); expect(list.files.filter((f: any) => f.unchecked)).toHaveLength(2);
    await act(admin, 'delete_stopped_file', { id: stopped.id }); expect((await act(admin, 'list_stopped_files', {})).files.find((f: any) => f.id === stopped.id).removed_at).not.toBeNull(); expect((await tasks()).every((t: any) => t.status === 'done' || t.source_key === 'virus_check:failing')).toBe(true);
    // What was on file before is checked too, and a file found infected later opens for nobody.
    while ((await storage.scanWaiting()).checked); expect((await db.query(`select scan_status from doc_blob where agency_id = $1 and sha256 = $2`, [agencyId, before.sha256]))[0].scan_status).toBe('clean');
    await db.query(`update doc_blob set scan_status = 'infected' where agency_id = $1 and sha256 = $2`, [agencyId, before.sha256]); await expect(storage.readBlob(agencyId, before.sha256)).rejects.toThrow(/virus/);
    storage.setVirusScanner(storage.noScanner);
  });

  it('keeps the photos of a scan as the camera made them, each with its hash, and not in the current version', async () => {
    const { default: sharp } = await import('sharp'); const { PDFDocument, PDFName, PDFDict } = await import('pdf-lib'); const { saveScan } = await import('../../src/modules/documents/intake.js');
    const photo = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#abc' } }).jpeg().toBuffer(); const doc = await saveScan(ana, { name: 'Lease', pages: [photo], originals: [], fields: {} });
    const versions = await db.query(`select version, sha256 from doc_version where document_id = $1 order by version`, [doc.id]); expect(versions).toHaveLength(2);
    const names = async (sha: string) => { const pdf = await PDFDocument.load(await storage.readBlob(agencyId, sha)); return pdf.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.has(PDFName.of('EmbeddedFiles')) ?? false; };
    expect(await names(versions[0].sha256)).toBe(true); expect(await names(versions[1].sha256)).toBe(false); expect(doc.sha256).toBe(versions[1].sha256);
    expect((await db.query(`select summary from audit_log where agency_id = $1 and record_id = $2 and summary like 'Original photos%'`, [agencyId, doc.id]))[0].summary).toContain(storage.sha256Of(photo));
  });

  it('asks a member for a document, and the file from the link answers the same to-do', async () => {
    const asked = await act(ana, 'request_member_document', { member_id: member.id, title: 'Send a photo of your ID', send_link: 'show' }); expect(asked.path).toMatch(/^\/upload\//);
    const sent = await upload(`/api/public/uploads/${asked.path.split('/').pop()}`, 'id.pdf', await pdf('ID')); expect(sent.statusCode).toBe(201);
    const [todo] = await db.query(`select status, response from portal_todo where id = $1`, [asked.todo_id]); expect(todo.status).toBe('reported');
    const doc = await files.getDocument(admin, todo.response.file.document_id); expect(doc).toMatchObject({ member_id: member.id, source: 'member_supplied', tags: ['member reported'] }); expect(doc.description).toContain('Send a photo of your ID');
    const tasks = await db.query(`select subject, status from o_task where agency_id = $1 and source_key = $2`, [agencyId, `todo:${asked.todo_id}:check`]); expect(tasks).toHaveLength(1);
  });

  it('suggests only what the person may open', async () => {
    const folder = await make('document_folder', { name: 'ZZ Hidden' }); const doc = await add(admin, 'secret.pdf', { folderId: folder.id });
    await sharing.setGrant(admin, { type: 'file', id: doc.id }, { type: 'user', id: cam.user.id }, 'viewer');
    const mine = async () => (await act(cam, 'list_suggested_documents', {})).documents; expect((await mine()).find((d: any) => d.id === doc.id)?.reason).toBe('Shared by Ada Admin');
    await db.query(`update o_document set sensitive = true where id = $1`, [doc.id]); expect((await mine()).some((d: any) => d.id === doc.id)).toBe(cam.can('phi.sensitive'));
    await db.query(`update o_document set sensitive = false where id = $1`, [doc.id]); await sharing.setGrant(admin, { type: 'file', id: doc.id }, { type: 'user', id: cam.user.id }, null); await sharing.limitFolder(admin, folder.id, true);
    expect((await mine()).some((d: any) => d.id === doc.id)).toBe(false);
  });
});
