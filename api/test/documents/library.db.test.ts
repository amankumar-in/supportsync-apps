// The document library: shared folders and limits, access requests, links for outside people, sends with their disclosure,
// pages and redaction, locks, Trash, the unfiled queue with cover sheets, uploads in parts, and the vault. Fictional people.
import { writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('document library', () => {
  let db: any; let engine: any; let files: any; let sharing: any; let library: any; let intake: any; let uploads: any; let vault: any; let storage: any; let preview: any;
  let admin: any; let ana: any; let cam: any; let agencyId: string; let member: any;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const pdfOf = async (...pages: string[]) => { const { PDFDocument, StandardFonts } = await import('@cantoo/pdf-lib'); const pdf = await PDFDocument.create(); const font = await pdf.embedFont(StandardFonts.Helvetica); for (const words of pages) pdf.addPage([612, 792]).drawText(words, { x: 50, y: 700, size: 14, font }); return Buffer.from(await pdf.save()); };
  const add = async (ctx: any, name: string, data: Buffer, more: Record<string, unknown> = {}) => files.createDocumentFromBuffer(ctx, data, { name, mime: 'application/pdf', ...more });
  const textOf = async (doc: any) => { const { extractText } = await import('../../src/modules/documents/text.js'); return (await extractText(await storage.readStored(agencyId, doc.sha256), 'application/pdf'))?.text ?? ''; };
  const seen = async (ctx: any, id: string) => files.getDocument(ctx, id).then(() => true, () => false);

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/routes/index.js');
    files = await import('../../src/modules/documents/files.js'); sharing = await import('../../src/modules/documents/sharing.js'); library = await import('../../src/modules/documents/library.js'); intake = await import('../../src/modules/documents/intake.js'); uploads = await import('../../src/modules/documents/uploads.js'); vault = await import('../../src/modules/documents/vault.js'); storage = await import('../../src/modules/documents/storage.js'); preview = await import('../../src/modules/documents/preview.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-library-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Library Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id;
    const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const person = async (role: string, name: string) => (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-42' })))!;
    admin = await person('agency_admin', 'Ada Admin'); ana = await person('supervisor', 'Ana Ortiz'); cam = await person('care_manager', 'Cam Reyes');
    member = await make('member', { first_name: 'ZZTEST', last_name: 'Library', date_of_birth: '1980-01-01', status: 'active' });
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('shares down folders, stops at a limited folder, and lifts "own records only" for what is shared', async () => {
    const top = await make('document_folder', { name: 'ZZ Top' }); const inner = await make('document_folder', { name: 'ZZ Inner', parent_id: top.id });
    const doc = await add(ana, 'policy.pdf', await pdfOf('Policy words'), { folderId: inner.id });
    expect(await seen(cam, doc.id)).toBe(true);
    await sharing.limitFolder(admin, top.id, true);
    expect(await seen(cam, doc.id)).toBe(false); expect((await files.listDocuments(cam, { q: 'policy' })).total).toBe(0);
    await sharing.setGrant(admin, { type: 'folder', id: top.id }, { type: 'user', id: cam.user.id }, 'viewer');
    expect(await seen(cam, doc.id)).toBe(true);
    await expect(files.updateDocument(cam, doc.id, { name: 'changed' })).rejects.toThrow(/viewer access/);
    await expect(sharing.setGrant(cam, { type: 'file', id: doc.id }, { type: 'agency', id: '' }, 'viewer')).rejects.toThrow(/access/);
    await sharing.limitFolder(admin, inner.id, true); expect(await seen(cam, doc.id)).toBe(false);
    // Sharing the one file opens it, and nothing around it.
    await sharing.setGrant(admin, { type: 'file', id: doc.id }, { type: 'user', id: cam.user.id }, 'editor');
    expect(await seen(cam, doc.id)).toBe(true); await files.updateDocument(cam, doc.id, { description: 'read' });
    expect((await files.listDocuments(cam, { shared: true })).documents.map((d: any) => d.id)).toContain(doc.id);
    await sharing.setGrant(admin, { type: 'file', id: doc.id }, { type: 'user', id: cam.user.id }, null); expect(await seen(cam, doc.id)).toBe(false);
    const list = await sharing.accessList(admin, { type: 'file', id: doc.id }); expect(list.direct).toEqual([]); expect(list.restricted).toBe(true);
    // Asking: nothing about the file is told to the person who asks, and the owner answers.
    await sharing.requestAccess(cam, { type: 'file', id: doc.id }, 'Need it');
    const [asked] = await db.query(`select id from doc_access_request where target_id = $1`, [doc.id]);
    await sharing.decideAccess(ana.user.id === doc.owner_id ? ana : admin, asked.id, 'viewer'); expect(await seen(cam, doc.id)).toBe(true);
  });

  it('shows the signed copy in place of its unsigned original, and finds what is out for signature', async () => {
    const original = await add(ana, 'visit agreement.pdf', await pdfOf('Agreement')); const signed = await add(ana, 'visit agreement (signed).pdf', await pdfOf('Agreement signed'));
    const listed = async (input: any) => (await files.listDocuments(ana, input)).documents.map((d: any) => d.id);
    await db.query(`update o_document set signature_status = 'out' where id = $1`, [original.id]); expect(await listed({ signature: 'sent' })).toEqual([original.id]);
    await db.query(`update o_document set signature_status = 'completed', superseded_by_id = $2 where id = $1`, [original.id, signed.id]);
    expect(await listed({ q: 'agreement' })).toEqual([signed.id]); expect(await listed({ ids: [original.id] })).toEqual([original.id]);
    // When the signed copy is in Trash, the original stands for itself again.
    await db.query(`update o_document set deleted_at = now() where id = $1`, [signed.id]); expect(await listed({ q: 'agreement' })).toEqual([original.id]);
  });
  it('gives the text of a file only to someone who may open it, and a sensitive one only with a reason', async () => {
    const hidden = await add(admin, 'words.pdf', await pdfOf('Words'), { sensitive: true });
    await expect(files.searchableText(admin, hidden.id)).rejects.toThrow(/why you are opening/);
    expect(typeof await files.searchableText(admin, hidden.id, 'ZZTEST checking')).toBe('string');
    const without = { ...cam, can: (key: string) => key !== 'phi.sensitive' && key !== 'compliance.manage' && cam.can(key) };
    await expect(files.searchableText(without, hidden.id, 'ZZTEST checking')).rejects.toThrow();
  });
  it('leaves protected documents out of lists that only name them', async () => {
    const open = await add(admin, 'open.pdf', await pdfOf('Open')); const hidden = await add(admin, 'hidden.pdf', await pdfOf('Hidden'), { sensitive: true });
    const named = async (ctx: any) => { const params: unknown[] = [[open.id, hidden.id]]; const rule = files.mayName(ctx, (v: unknown) => { params.push(v); return `$${params.length}`; }); return (await db.query(`select d.id from o_document d where d.id = any($1::uuid[]) and ${rule}`, params)).map((r: any) => r.id).sort(); };
    const without = { ...cam, can: (key: string) => key !== 'phi.sensitive' && key !== 'compliance.manage' && cam.can(key) };
    expect(await named(admin)).toEqual([open.id, hidden.id].sort()); expect(await named(without)).toEqual([open.id]);
    await db.query(`insert into doc_link (document_id, object, record_id, agency_id, created_at) values ($1, 'incident_report', $2, $3, now())`, [open.id, open.id, agencyId]); expect(await named(without)).toEqual([]);
  });
  it('moves the earlier folder limits into sharing', async () => {
    const folder = await make('document_folder', { name: 'ZZ Old limit' });
    await db.query(`update o_document_folder set allowed_users = $2 where id = $1`, [folder.id, JSON.stringify([ana.user.id])]);
    expect(await sharing.moveFolderLimits()).toBeGreaterThan(0);
    const folders = await files.allFolders(agencyId); const mine = folders.find((f: any) => f.id === folder.id);
    expect(mine.restricted).toBe(true); expect(mine.grants).toEqual([{ who_type: 'user', who_id: ana.user.id, level: 'editor' }]);
    expect(files.blockedFolderIds(cam, folders).has(folder.id)).toBe(true); expect(files.blockedFolderIds(ana, folders).has(folder.id)).toBe(false);
  });

  it('never gives a link for anyone to a member document, and needs purpose and authority to send one', async () => {
    const mine = await add(ana, 'member.pdf', await pdfOf('About a member'), { memberId: member.id, links: [{ object: 'member', recordId: member.id }] });
    const plain = await add(ana, 'flyer.pdf', await pdfOf('Public flyer'));
    await expect(sharing.createPublicLink(ana, { kind: 'view', target: { type: 'file', id: plain.id }, days: 7 })).rejects.toThrow(/turned off/);
    const { saveLibrarySettings } = await import('../../src/modules/documents/library-settings.js');
    await saveLibrarySettings(admin, { public_links: true });
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const anaNow = (await ctxForUser(agencyId, ana.user.id))!;
    await expect(sharing.createPublicLink(anaNow, { kind: 'view', target: { type: 'file', id: mine.id }, days: 7 })).rejects.toThrow(/can’t be shared by link/);
    const link = await sharing.createPublicLink(anaNow, { kind: 'view', target: { type: 'file', id: plain.id }, days: 7, password: 'correct horse' });
    const pub = await import('../../src/modules/documents/public-files.js');
    const opened = await pub.openLink(link.path.split('/').pop()!, 'view');
    expect(() => pub.checkPassword(opened, 'wrong one')).toThrow(); expect(() => pub.checkPassword(opened, undefined)).toThrow(/required/); pub.checkPassword(opened, 'correct horse');
    await sharing.revokePublicLink(anaNow, link.id); await expect(pub.openLink(link.path.split('/').pop()!, 'view')).rejects.toThrow(/not valid/);
    await expect(sharing.sendOutside(ana, { documentId: mine.id, recipient: 'ZZTEST Clinic', route: 'mail' })).rejects.toThrow(/Purpose/);
    await expect(make('document_send', { document_id: mine.id, destination: 'ZZTEST Clinic', route: 'mail' })).rejects.toThrow(/disclosure/);
    await expect(sharing.sendOutside(ana, { documentId: mine.id, recipient: 'ZZTEST Clinic', route: 'mail', purpose: 'treatment', categories: ['sud_part2'] })).rejects.toThrow(/cannot be shared/);
    const sent = await sharing.sendOutside(ana, { documentId: mine.id, recipient: 'ZZTEST Clinic', route: 'mail', purpose: 'treatment', categories: ['general_medical'] });
    expect(sent.disclosure_id).toBeTruthy(); expect((await db.query(`select 1 from o_disclosure where id = $1`, [sent.disclosure_id])).length).toBe(1);
  });

  it('takes out, combines, marks up, and redacts pages without touching the original', async () => {
    const doc = await add(ana, 'three.pdf', await pdfOf('ALPHA page', 'SECRETWORD page', 'GAMMA page'));
    const two = await library.extractPages(ana, doc.id, [{ page: 3 }, { page: 1, rotate: 90 }]);
    expect(two.pages).toBe(2); expect(await textOf(two)).not.toContain('SECRETWORD');
    const both = await library.combineDocuments(ana, [doc.id, two.id], 'All'); expect(both.pages).toBe(5);
    const marked = await library.annotate(ana, doc.id, [{ page: 1, type: 'stamp', x: 0.1, y: 0.2, w: 0, h: 0, text: 'Received' }, { page: 2, type: 'highlight', x: 0, y: 0, w: 0.5, h: 0.1 }]);
    expect(await textOf(marked)).toContain('RECEIVED');
    const sharp = (await import('sharp')).default;
    const picture = await sharp({ create: { width: 612, height: 792, channels: 3, background: '#ffffff' } }).png().toBuffer(); // hex is picture ink
    const redacted = await library.redact(ana, doc.id, new Map([[2, picture]]));
    const words = await textOf(redacted); expect(words).toContain('ALPHA'); expect(words).toContain('GAMMA'); expect(words).not.toContain('SECRETWORD');
    expect((await storage.readBlob(agencyId, redacted.sha256)).toString('latin1')).not.toContain('SECRETWORD');
    expect((await files.getDocument(ana, doc.id)).sha256).toBe(doc.sha256); expect(await textOf(doc)).toContain('SECRETWORD');
  });

  it('keeps a locked file from others, and deletes permanently only when nothing keeps it', async () => {
    const doc = await add(ana, 'lockme.pdf', await pdfOf('One'));
    await library.lockDocument(ana, doc.id, 'checkout', null, null);
    await expect(files.updateDocument(cam, doc.id, { description: 'x' })).rejects.toThrow(/checked out/);
    await expect(library.unlockDocument(cam, doc.id)).rejects.toThrow(); await library.unlockDocument(ana, doc.id);
    const copy = await library.copyDocument(ana, doc.id); expect(copy.sha256).toBe(doc.sha256); expect(copy.name).toBe('lockme (2).pdf');
    const next = await pdfOf('Two'); await files.addVersion(ana, doc.id, { ...(await storage.keepBuffer(agencyId, next, 'application/pdf')), mime: 'application/pdf', name: doc.name }, null);
    await expect(library.deleteVersion(ana, doc.id, 1)).rejects.toThrow(/does not allow/); await library.deleteVersion(admin, doc.id, 1); expect((await files.listVersions(ana, doc.id)).length).toBe(1);
    // The copy still uses the first version's bytes, so they stay.
    expect((await storage.readBlob(agencyId, copy.sha256)).length).toBeGreaterThan(0);
    await files.trashDocument(admin, copy.id);
    await expect(library.purgeDocument(ana, copy.id)).rejects.toThrow(/does not allow/);
    await expect(library.purgeDocument(admin, copy.id)).rejects.toThrow(/stays in Trash for 30 days/);
    await db.query(`update o_document set deleted_at = now() - interval '40 days' where id = $1`, [copy.id]);
    const held = await make('legal_hold', { title: 'ZZTEST hold', reason: 'Test', placed_on: '2026-01-01' }).catch(() => null);
    if (held) { await expect(library.purgeDocument(admin, copy.id)).rejects.toThrow(/legal hold/); await db.query(`update o_legal_hold set released_on = '2026-01-02' where id = $1`, [held.id]); }
    await library.purgeDocument(admin, copy.id);
    expect(await db.query(`select 1 from o_document where id = $1`, [copy.id])).toEqual([]);
  });

  it('holds what arrives in the unfiled queue, files by our cover sheet, and splits a packet', async () => {
    const sheet = Buffer.from(await intake.coverSheet(ana, member.id, 'consent'));
    // As a scanner sends it: one picture per page.
    const code = intake.coverCode(agencyId, member.id, 'consent');
    expect(intake.readCoverCode(agencyId, code)).toEqual({ memberId: member.id, category: 'consent' });
    expect(intake.readCoverCode('00000000-0000-0000-0000-000000000000', code)).toBeNull();
    expect(intake.readCoverCode(agencyId, code.replace(':consent:', ':id:'))).toBeNull();
    const { extractImages, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(sheet)); const [img] = await extractImages(pdf, 1, { format: 'png' }); await pdf.loadingTask.destroy();
    const sharp = (await import('sharp')).default;
    const photo = await sharp(Buffer.from(img!.data)).flatten({ background: '#ffffff' }).png().toBuffer(); // hex is picture ink
    const filed = await intake.receiveFile(ana, { name: 'scan.png', data: photo, source: 'fax' });
    expect(filed.filed).toBe(true); expect((await files.getDocument(ana, filed.document.id)).member_id).toBe(member.id);
    const packet = await intake.receiveFile(ana, { name: 'packet.pdf', data: await pdfOf('First letter', 'Second letter'), source: 'fax' });
    expect(packet.filed).toBe(false);
    const queue = await intake.unfiledQueue(ana); expect(queue.items.map((i: any) => i.document_id)).toEqual(expect.arrayContaining([packet.document.id, filed.document.id]));
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const billing = { ...(await ctxForUser(agencyId, cam.user.id))!, can: (p: string) => p !== 'member.view' && cam.can(p) };
    expect(await seen(billing, packet.document.id)).toBe(false);
    await intake.arrangeUnfiled(ana, packet.document.id, [{ page: 2 }, { page: 1 }]);
    const made = await intake.splitUnfiled(ana, packet.document.id, [{ pages: [1], memberId: member.id, category: 'referral' }, { pages: [2] }]);
    expect(await textOf(made[0])).toContain('Second'); expect(made[0].member_id).toBe(member.id);
    expect((await intake.unfiledQueue(ana)).items.map((i: any) => i.document_id)).toContain(made[1].id);
    await expect(intake.fileUnfiled(ana, made[1].id, {})).rejects.toThrow(/Member or folder/);
    const chart = await (await import('../../src/modules/documents/admin.js')).chartFolders(ana, 'member', member.id);
    expect(chart.folders.length).toBeGreaterThan(1);
  });

  it('names the member in a list of files, and says Restricted to whoever may not open the member', async () => {
    const { labelsOf } = await import('../../src/platform/engine.js'); const mine = await add(ana, 'named.pdf', await pdfOf('Named'), { memberId: member.id }); const doc = await files.getDocument(ana, mine.id);
    const [seen] = await labelsOf(admin, 'document', [doc]); expect(seen!.member_id).toContain('Library'); expect(seen!.owner_id ?? seen!.created_by).toBeTruthy();
    const [closed] = await labelsOf({ ...ana, can: (x: string) => x !== 'member.view' && ana.can(x) }, 'document', [doc]); expect(closed!.member_id).toBe('Restricted');
  });
  it('takes a file in parts and asks about a repeat name without losing the parts', async () => {
    const data = await pdfOf('In parts');
    const send = async () => { const up = await uploads.startUpload(ana, 'parts.pdf', data.length, {}); await uploads.addPart(ana, up.id, 0, data.subarray(0, 100)); expect((await uploads.addPart(ana, up.id, 0, data.subarray(0, 100))).received).toBe(100); await uploads.addPart(ana, up.id, 100, data.subarray(100)); return up; };
    const first = await send(); await expect(uploads.uploadState(cam, first.id)).rejects.toThrow();
    expect((await uploads.finishUpload(ana, first.id, undefined)).status).toBe('uploaded');
    const second = await send(); expect((await uploads.finishUpload(ana, second.id, undefined)).status).toBe('duplicate');
    expect((await uploads.finishUpload(ana, second.id, 'keep_both')).status).toBe('uploaded');
  });

  it('records a stored file that no longer matches, naming only its number', async () => {
    const doc = await add(ana, 'vault.pdf', await pdfOf('Vault words'), { locked: true });
    expect((await vault.verifyDocument(ana, doc.id)).ok).toBe(true);
    await writeFile(storage.blobPath(agencyId, doc.sha256), Buffer.from('tampered'));
    expect((await vault.rehashVault(1_000_000)).failed).toBeGreaterThan(0);
    const [event] = await db.query(`select summary from audit_log where agency_id = $1 and action = 'security_event' and record_id::text = $2`, [agencyId, doc.id]);
    expect(event.summary).toContain(doc.number); expect(event.summary).not.toContain('vault.pdf');
  });

  it('shows Word and CSV files as safe text', async () => {
    const { buildZip } = await import('../../src/modules/documents/zip.js');
    const docx = buildZip([{ name: 'word/document.xml', data: Buffer.from('<?xml version="1.0"?><w:document xmlns:w="x"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>&lt;script&gt;</w:t></w:r></w:p></w:body></w:document>') }], new Date());
    expect(preview.docxHtml(docx)).toBe('<h2>Title</h2><p><strong>&lt;script&gt;</strong></p>');
    expect(preview.csvHtml('a,"b,<i>"\n1,2\n')).toBe('<table><tbody><tr><td>a</td><td>b,&lt;i&gt;</td></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
  });
});
