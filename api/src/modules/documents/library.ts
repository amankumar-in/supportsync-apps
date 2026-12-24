// What can be done with a file in the library beyond uploading it, as in Drive, Box and a PDF editor: copy, shortcut,
// lock and check out, delete a version, delete permanently, combine, take out and arrange pages, mark up, redact, and
// comment. A finished copy is never changed: every page tool makes a new file.
import { keepTags, saveTagged } from '../../lib/tagged-pdf.js';
import { PDFDocument, PDFName, StandardFonts, degrees, rgb, type PDFPage } from '@cantoo/pdf-lib';
import { unlink } from 'node:fs/promises';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, logFailure, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';

import { notifyUsers } from '../scheduling/notify.js';
import { assertAdds } from './access.js';
import { tellWatchers } from './folder-watch.js';
import { allFolders, assertChangeable, assertFileLevel, createDocument, createDocumentFromBuffer, freeName, getDocument, logAccess, assertTakesAway, type DocumentRow } from './files.js';
import { refuseKept } from '../compliance/keeping.js';
import { librarySettings } from './library-settings.js';
import { blobPath, readBlob } from './storage.js';
import { openTags } from '../../db/scope.js';

const need = (ctx: Ctx, permission: string, words: string) => { if (!ctx.can(permission)) throw forbidden(`Your role does not allow you to ${words}.`); };
const linksOf = async (ctx: Ctx, id: string) => (await query<{ object: string; record_id: string }>(`select object, record_id from doc_link where agency_id = $1 and document_id = $2`, [ctx.agency.id, id])).map((l) => ({ object: l.object, recordId: l.record_id }));

async function assertFolder(ctx: Ctx, folderId: string | null | undefined) {
  if (!folderId) return;
  const folders = await allFolders(ctx.agency.id);
  if (!folders.some((f) => f.id === folderId)) throw badRequest('Choose a folder you can open.');
  assertAdds(ctx, folders, folderId);
}

/** A second document with the same contents. The bytes are stored once. */
export async function copyDocument(ctx: Ctx, id: string, folderId?: string | null): Promise<DocumentRow> {
  need(ctx, 'document.create', 'add documents');
  const doc = await getDocument(ctx, id);
  await assertTakesAway(ctx, doc);
  const folder = folderId === undefined ? doc.folder_id : folderId;
  await assertFolder(ctx, folder);
  const links = await linksOf(ctx, id);
  const copy = await createDocument(ctx, {
    name: await freeName(ctx, doc.name, folder, links[0]), sha256: doc.sha256, size: Number(doc.size), mime: doc.mime, folderId: folder, category: doc.category, description: doc.description, tags: doc.tags ?? [], sensitive: Boolean(doc.sensitive),
    expiresOn: doc.expires_on, documentDate: doc.document_date, memberId: doc.member_id, links, source: 'copy',
  });
  await logAccess(ctx, doc, 'share', `Copied as ${copy.number}`);
  return copy;
}

/** A second way to one file from another folder. The file keeps its own folder and rules. */
export async function setShortcut(ctx: Ctx, id: string, folderId: string, on: boolean): Promise<void> {
  need(ctx, 'document.edit', 'change documents');
  const doc = await getDocument(ctx, id);
  await assertFolder(ctx, folderId);
  if (!on) await query(`delete from doc_shortcut where agency_id = $1 and document_id = $2 and folder_id = $3`, [ctx.agency.id, id, folderId]);
  else {
    if (doc.folder_id === folderId) throw badRequest('This document is already in that folder.');
    await query(`insert into doc_shortcut (agency_id, document_id, folder_id, created_by, created_at) values ($1,$2,$3,$4,$5) on conflict do nothing`, [ctx.agency.id, id, folderId, ctx.user.id, now()]);
  }
}

// ---------- Locks ----------

export async function lockDocument(ctx: Ctx, id: string, kind: 'lock' | 'checkout', hours: number | null, note: string | null): Promise<void> {
  need(ctx, 'document.edit', 'lock documents');
  const doc = await getDocument(ctx, id);
  await assertChangeable(ctx, doc, 'lock');
  await assertFileLevel(ctx, doc, 'editor');
  await query(`insert into doc_lock (document_id, agency_id, kind, user_id, until, note, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (document_id) do update set kind = excluded.kind, user_id = excluded.user_id, until = excluded.until, note = excluded.note, created_at = excluded.created_at`,
    [id, ctx.agency.id, kind, ctx.user.id, hours ? new Date(now().getTime() + hours * 3600_000) : null, note, now()]);
  await logAccess(ctx, doc, 'share', kind === 'checkout' ? 'Checked out' : 'Locked');
}

export async function unlockDocument(ctx: Ctx, id: string): Promise<void> {
  const doc = await getDocument(ctx, id);
  const [held] = await query<{ user_id: string; kind: string }>(`select user_id, kind from doc_lock where agency_id = $1 and document_id = $2`, [ctx.agency.id, id]);
  if (!held) return;
  if (held.user_id !== ctx.user.id && !ctx.can('setup.customize')) throw forbidden('Only the person who locked it, or an administrator, can unlock it.');
  await query(`delete from doc_lock where agency_id = $1 and document_id = $2`, [ctx.agency.id, id]);
  await logAccess(ctx, doc, 'share', held.kind === 'checkout' ? 'Checked in' : 'Unlocked');
}

export async function lockOf(ctx: Ctx, id: string) {
  const [row] = await query<{ kind: 'lock' | 'checkout'; user_id: string; until: string | null; note: string | null; name: string | null }>(
    `select k.kind, k.user_id, k.until, k.note, u.name from doc_lock k left join "user" u on u.id = k.user_id where k.agency_id = $1 and k.document_id = $2 and (k.until is null or k.until > $3)`, [ctx.agency.id, id, now()]);
  return row ?? null;
}

// ---------- Removing for good ----------

/** Removes the stored bytes only when no document or version of the agency still uses them. */
async function dropUnused(ctx: Ctx, sha256: string): Promise<void> {
  const used = await query(`select 1 from o_document where agency_id = $1 and sha256 = $2 union all select 1 from doc_version where agency_id = $1 and sha256 = $2 union all select 1 from doc_draft where agency_id = $1 and blank_sha256 = $2 limit 1`, [ctx.agency.id, sha256]);
  if (used.length) return;
  await unlink(blobPath(ctx.agency.id, sha256)).catch(() => undefined);
  await query(`delete from doc_blob where agency_id = $1 and sha256 = $2`, [ctx.agency.id, sha256]);
  await query(`delete from doc_thumb where agency_id = $1 and sha256 = $2`, [ctx.agency.id, sha256]);
}

export async function deleteVersion(ctx: Ctx, id: string, version: number): Promise<void> {
  need(ctx, 'document.delete', 'delete versions');
  const doc = await getDocument(ctx, id);
  await assertChangeable(ctx, doc, 'delete a version of');
  await assertFileLevel(ctx, doc, 'editor');
  if (version === doc.version) throw badRequest('The current version cannot be deleted. Restore an earlier one first.');
  await refuseKept(ctx, 'document', id);
  const [old] = await query<{ sha256: string }>(`select sha256 from doc_version where agency_id = $1 and document_id = $2 and version = $3`, [ctx.agency.id, id, version]);
  if (!old) throw notFound('Version');
  await query(`delete from doc_version where agency_id = $1 and document_id = $2 and version = $3`, [ctx.agency.id, id, version]);
  await dropUnused(ctx, old.sha256);
  await logAccess(ctx, doc, 'trash', `Deleted version ${version} permanently`);
}

/** Deletes a document from Trash for good. Refused for finished copies, under a legal hold, inside the Trash period, and for anything that was sent or signed. */
export async function purgeDocument(ctx: Ctx, id: string): Promise<void> {
  need(ctx, 'document.purge', 'delete documents permanently');
  const doc = await getDocument(ctx, id, { deleted: true });
  if (!doc.deleted_at) throw badRequest('Move the document to Trash first.');
  if (doc.locked) throw badRequest('Signed copies and finished forms are never deleted.');
  await refuseKept(ctx, 'document', id);
  const days = librarySettings(ctx.agency).trash_days;
  const free = new Date(new Date(doc.deleted_at).getTime() + days * 86400_000);
  if (free > now()) throw badRequest(`This document stays in Trash for ${days} days. It can be deleted permanently from ${free.toLocaleDateString('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium' })}.`);
  const used = await openTags('keeping', () => query(`select 1 from o_signature_request where agency_id = $1 and (document_id = $2 or signed_document_id = $2) union all select 1 from o_document_send where agency_id = $1 and document_id = $2 limit 1`, [ctx.agency.id, id]));
  if (used.length) throw badRequest('This document was sent or signed, so it stays on file.');
  const hashes = await query<{ sha256: string }>(`select sha256 from doc_version where agency_id = $1 and document_id = $2 union select sha256 from o_document where id = $2 and agency_id = $1`, [ctx.agency.id, id]);
  for (const table of ['doc_version', 'doc_link', 'doc_text', 'doc_shortcut', 'doc_lock', 'doc_comment', 'doc_intake', 'doc_ocr']) await query(`delete from ${table} where agency_id = $1 and document_id = $2`, [ctx.agency.id, id]);
  for (const table of ['doc_grant', 'doc_public_link', 'doc_access_request']) await query(`delete from ${table} where agency_id = $1 and target_type = 'file' and target_id = $2`, [ctx.agency.id, id]);
  await query(`delete from o_document where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  for (const { sha256 } of hashes) await dropUnused(ctx, sha256);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'document', recordId: id, recordLabel: doc.number, summary: 'Deleted permanently', ip: ctx.ip, userAgent: ctx.userAgent });
}

// ---------- Pages ----------

export async function loadPdf(ctx: Ctx, doc: DocumentRow): Promise<PDFDocument> {
  await assertTakesAway(ctx, doc);
  if (doc.mime !== 'application/pdf') throw badRequest('This works on PDF documents.');
  try {
    const pdf = await PDFDocument.load(await readBlob(ctx.agency.id, doc.sha256), { updateMetadata: false });
    // Filled boxes become part of the page, so that taking a page elsewhere keeps what it shows.
    if (pdf.getForm().getFields().length) pdf.getForm().flatten();
    return pdf;
  } catch (error) { if ((error as { statusCode?: number }).statusCode) throw error; throw badRequest('This PDF is password-protected or damaged, so you can’t edit its pages.'); }
}

/** Page numbers from 1; a link or note on a page can carry another page with it, so copied pages lose their annotations. */
async function addPages(into: PDFDocument, from: PDFDocument, pages: Array<{ page: number; rotate?: number }>) {
  for (const { page } of pages) if (!Number.isInteger(page) || page < 1 || page > from.getPageCount()) throw badRequest(`There is no page ${page}. The document has ${from.getPageCount()}.`);
  for (const p of from.getPages()) p.node.delete(PDFName.of('Annots'));
  keepTags(from); const copied = await into.copyPages(from, pages.map((p) => p.page - 1));
  copied.forEach((page, i) => { if (pages[i]!.rotate) page.setRotation(degrees((page.getRotation().angle + pages[i]!.rotate!) % 360)); into.addPage(page); });
}

/** A new document from page work, filed where its source is. */
async function filed(ctx: Ctx, source: DocumentRow, bytes: Uint8Array, name: string, description: string): Promise<DocumentRow> {
  need(ctx, 'document.create', 'add documents');
  const links = await linksOf(ctx, source.id);
  const stem = name.replace(/\.[a-z0-9]{1,8}$/i, '');
  const clean = `${stem}.pdf`;
  const document = await createDocumentFromBuffer(ctx, bytes, {
    name: clean, mime: 'application/pdf', folderId: source.folder_id, category: source.category, sensitive: Boolean(source.sensitive), memberId: source.member_id, links, source: 'pages', documentDate: source.document_date, description,
    pages: (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount(),
  });
  await logAccess(ctx, document, 'upload', description);
  return document;
}

const stemOf = (name: string) => name.replace(/\.[a-z0-9]{1,8}$/i, '');

export async function extractPages(ctx: Ctx, id: string, pages: Array<{ page: number; rotate?: number }>, name?: string | null): Promise<DocumentRow> {
  const doc = await getDocument(ctx, id);
  const out = await PDFDocument.create();
  await addPages(out, await loadPdf(ctx, doc), pages);
  return filed(ctx, doc, await saveTagged(out), name?.trim() || `${stemOf(doc.name)} (pages)`, `Pages ${pages.map((p) => p.page).join(', ')} of ${doc.number}`);
}

/** PDFs and pictures, in the order chosen, as one PDF. */
export async function combineDocuments(ctx: Ctx, ids: string[], name: string): Promise<DocumentRow> {
  if (ids.length < 2) throw badRequest('Choose at least two documents.');
  const docs: DocumentRow[] = [];
  for (const id of ids) docs.push(await getDocument(ctx, id));
  if (new Set(docs.map((d) => d.member_id).filter(Boolean)).size > 1) throw badRequest('You can’t combine documents that belong to different members.');
  const out = await PDFDocument.create();
  for (const doc of docs) {
    if (doc.mime === 'application/pdf') { const from = await loadPdf(ctx, doc); await addPages(out, from, from.getPageIndices().map((i) => ({ page: i + 1 }))); }
    else if (doc.mime.startsWith('image/')) { await assertTakesAway(ctx, doc); await addImage(out, await readBlob(ctx.agency.id, doc.sha256)); }
    else throw badRequest(`${doc.name} is not a PDF or a picture.`);
  }
  // The most guarded source decides how the result is guarded.
  const source = docs.find((d) => d.member_id) ?? docs[0]!;
  return filed(ctx, { ...source, sensitive: docs.some((d) => d.sensitive) }, await saveTagged(out), name, `Combined from ${docs.map((d) => d.number).join(', ')}`);
}

/** One picture as a page the size of its paper (Letter, turned to fit). */
export async function addImage(pdf: PDFDocument, data: Buffer): Promise<void> {
  const sharp = (await import('sharp')).default;
  const picture = await sharp(data, { limitInputPixels: 80_000_000 }).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();
  const image = await pdf.embedJpg(picture);
  const [w, h] = image.width > image.height ? [792, 612] : [612, 792];
  const scale = Math.min(w / image.width, h / image.height);
  const page = pdf.addPage([w, h]);
  page.drawImage(image, { x: (w - image.width * scale) / 2, y: (h - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
}

// ---------- Mark up and redact ----------

/** Positions are parts of the page as it is shown, from its top left, 0 to 1. */
export const markSchema = z.object({
  page: z.number().int().min(1), type: z.enum(['highlight', 'box', 'ink', 'text', 'stamp']), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1).default(0), h: z.number().min(0).max(1).default(0),
  text: z.string().max(500).optional(), points: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).max(2000).optional(),
});
export type Mark = z.infer<typeof markSchema>;

/** Where a point of the shown page lies in the page's own coordinates, whatever its rotation. */
function place(page: PDFPage, x: number, y: number): [number, number] {
  const { x: left, y: bottom, width, height } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  if (turn === 90) return [left + y * width, bottom + x * height];
  if (turn === 180) return [left + (1 - x) * width, bottom + y * height];
  if (turn === 270) return [left + (1 - y) * width, bottom + (1 - x) * height];
  return [left + x * width, bottom + (1 - y) * height];
}

export async function annotate(ctx: Ctx, id: string, marks: Mark[]): Promise<DocumentRow> {
  if (!marks.length) throw badRequest('Add a mark first.');
  const doc = await getDocument(ctx, id);
  const pdf = await loadPdf(ctx, doc);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  for (const mark of marks) {
    const page = pdf.getPages()[mark.page - 1];
    if (!page) throw badRequest(`There is no page ${mark.page}.`);
    const [ax, ay] = place(page, mark.x, mark.y); const [bx, by] = place(page, Math.min(1, mark.x + mark.w), Math.min(1, mark.y + mark.h));
    const rect = { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
    const turn = page.getRotation().angle;
    // The standard font draws Latin text only; a letter outside it is shown as "?" rather than stopping the save.
    const words = (mark.text ?? '').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
    if (mark.type === 'highlight') page.drawRectangle({ ...rect, color: rgb(1, 0.9, 0.2), opacity: 0.4 });
    else if (mark.type === 'box') page.drawRectangle({ ...rect, borderColor: rgb(0.8, 0.1, 0.1), borderWidth: 1.5, opacity: 0, borderOpacity: 1 });
    else if (mark.type === 'ink') { const pts = mark.points ?? []; for (let i = 1; i < pts.length; i++) { const [sx, sy] = place(page, ...pts[i - 1]!); const [ex, ey] = place(page, ...pts[i]!); page.drawLine({ start: { x: sx, y: sy }, end: { x: ex, y: ey }, thickness: 1.5, color: rgb(0.8, 0.1, 0.1) }); } }
    else if (words) {
      const size = mark.type === 'stamp' ? 18 : 11;
      const at = { x: ax, y: ay, size, font, rotate: degrees(turn), color: mark.type === 'stamp' ? rgb(0.8, 0.1, 0.1) : rgb(0, 0, 0) };
      page.drawText(mark.type === 'stamp' ? words.toUpperCase() : words, at);
    }
  }
  return filed(ctx, doc, await pdf.save(), `${stemOf(doc.name)} (marked)`, `Marked-up copy of ${doc.number}`);
}

/**
 * A new file in which the redacted pages are pictures with the boxes burned in, so what was under a box is gone, not
 * covered. The other pages are copied as they are; the original is unchanged. The person's browser draws the picture of
 * each redacted page and the server builds a new document from it, never from the old page's contents.
 */
export async function redact(ctx: Ctx, id: string, pictures: Map<number, Buffer>): Promise<DocumentRow> {
  if (!pictures.size) throw badRequest('Draw a box over what to remove first.');
  const doc = await getDocument(ctx, id);
  const from = await loadPdf(ctx, doc);
  const count = from.getPageCount();
  for (const page of pictures.keys()) if (page < 1 || page > count) throw badRequest(`There is no page ${page}.`);
  const out = await PDFDocument.create();
  for (const p of from.getPages()) p.node.delete(PDFName.of('Annots'));
  const sharp = (await import('sharp')).default;
  for (let n = 1; n <= count; n++) {
    const picture = pictures.get(n);
    if (!picture) { const [page] = await out.copyPages(from, [n - 1]); out.addPage(page!); continue; }
    const { width, height } = from.getPage(n - 1).getCropBox();
    const turned = from.getPage(n - 1).getRotation().angle % 180 !== 0;
    const image = await out.embedJpg(await sharp(picture, { limitInputPixels: 40_000_000 }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer());
    const [w, h] = turned ? [height, width] : [width, height];
    out.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
  }
  const made = await filed(ctx, doc, await out.save(), `${stemOf(doc.name)} (redacted)`, `Redacted copy of ${doc.number}`);
  await logAccess(ctx, doc, 'share', `Redacted copy made: ${made.number}`);
  return made;
}

// ---------- Comments ----------

export const listComments = async (ctx: Ctx, id: string) => {
  await getDocument(ctx, id);
  return query(`select c.id, c.parent_id, c.body, c.page, c.created_by, u.name as by_name, c.created_at, c.resolved_at from doc_comment c left join "user" u on u.id = c.created_by where c.agency_id = $1 and c.document_id = $2 order by c.created_at`, [ctx.agency.id, id]);
};

export async function addComment(ctx: Ctx, id: string, body: string, parentId: string | null, mentions: string[], page: number | null) {
  const doc = await getDocument(ctx, id);
  await assertFileLevel(ctx, doc, 'commenter');
  if (parentId && !(await query(`select 1 from doc_comment where id = $1 and agency_id = $2 and document_id = $3 and parent_id is null`, [parentId, ctx.agency.id, id])).length) throw badRequest('Reply to a comment on this document.');
  // A mention reaches only staff of this agency, and tells them nothing the link's own rules would not.
  const people = mentions.length ? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [ctx.agency.id, mentions])).map((m) => m.user_id) : [];
  await query(`insert into doc_comment (agency_id, document_id, parent_id, body, mentions, page, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [ctx.agency.id, id, parentId, body, people, page, ctx.user.id, now()]);
  await tellWatchers(ctx.agency.id, id, 'comment', { id: ctx.user.id, name: ctx.user.name }).catch(logFailure('Folder notices'));
  const thread = parentId ? (await query<{ created_by: string }>(`select created_by from doc_comment where agency_id = $1 and (id = $2 or parent_id = $2)`, [ctx.agency.id, parentId])).map((c) => c.created_by) : [doc.owner_id ?? doc.created_by ?? ''];
  const link = `/documents?doc=${id}&tab=comments`;
  const told = new Set(people.filter((p) => p !== ctx.user.id));
  await notifyUsers(ctx.agency.id, [...told], { kind: 'action', title: `${ctx.user.name} mentioned you on a document`, link });
  await notifyUsers(ctx.agency.id, [...new Set(thread)].filter((p) => p && p !== ctx.user.id && !told.has(p)), { kind: 'action', title: `${ctx.user.name} commented on a document`, link });
  return listComments(ctx, id);
}

export async function resolveComment(ctx: Ctx, id: string, commentId: string, resolved: boolean) {
  const doc = await getDocument(ctx, id);
  await assertFileLevel(ctx, doc, 'commenter');
  await query(`update doc_comment set resolved_at = $4, resolved_by = $5 where id = $1 and agency_id = $2 and document_id = $3 and parent_id is null`, [commentId, ctx.agency.id, id, resolved ? now() : null, resolved ? ctx.user.id : null]);
  return listComments(ctx, id);
}

// ---------- Actions ----------

const documentId = z.string().uuid().describe('The document.');
const pageList = z.array(z.object({ page: z.number().int().min(1), rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional() })).min(1).max(500);

defineAction({ name: 'copy_document', title: 'Copy a document', effect: 'change', permission: ['document.create'], description: 'Makes a second document with the same contents.', input: z.object({ document_id: documentId, folder_id: z.string().uuid().nullable().optional().describe('Folder for the copy.') }), run: (ctx, i) => copyDocument(ctx, i.document_id, i.folder_id) });
defineAction({ name: 'set_document_shortcut', title: 'Add or remove a shortcut', effect: 'change', permission: ['document.edit'], description: 'Shows one document in a second folder without copying it.', input: z.object({ document_id: documentId, folder_id: z.string().uuid().describe('The folder.'), on: z.boolean().describe('False removes it.') }), run: async (ctx, i) => { await setShortcut(ctx, i.document_id, i.folder_id, i.on); return { done: true }; } });
defineAction({ name: 'lock_document', title: 'Lock or check out a document', effect: 'change', permission: ['document.edit'], description: 'Keeps others from changing it. A lock can end by itself; a check-out lasts until check-in.', input: z.object({ document_id: documentId, kind: z.enum(['lock', 'checkout']).describe('Lock or check out.'), hours: z.number().int().min(1).max(720).nullable().optional().describe('Hours until a lock ends.'), note: z.string().max(300).optional().describe('Why.') }), run: async (ctx, i) => { await lockDocument(ctx, i.document_id, i.kind, i.hours ?? null, i.note?.trim() || null); return { done: true }; } });
defineAction({ name: 'unlock_document', title: 'Unlock or check in a document', effect: 'change', permission: ['document.view'], description: 'Ends a lock or check-out.', input: z.object({ document_id: documentId }), run: async (ctx, i) => { await unlockDocument(ctx, i.document_id); return { done: true }; } });
defineAction({ name: 'delete_document_version', title: 'Delete an earlier version', effect: 'final', permission: ['document.delete'], description: 'Deletes one earlier version of an ordinary document for good.', input: z.object({ document_id: documentId, version: z.number().int().min(1).describe('Version number.') }), run: async (ctx, i) => { await deleteVersion(ctx, i.document_id, i.version); return { done: true }; } });
defineAction({ name: 'delete_document_permanently', title: 'Delete a document permanently', effect: 'final', permission: ['document.purge'], description: 'Removes a document in Trash for good.', input: z.object({ document_id: documentId }), run: async (ctx, i) => { await purgeDocument(ctx, i.document_id); return { done: true }; } });
defineAction({ name: 'combine_documents', title: 'Combine documents into one PDF', effect: 'draft', permission: ['document.create'], description: 'Makes one PDF from PDFs and pictures, in the order given.', input: z.object({ document_ids: z.array(z.string().uuid()).min(2).max(50).describe('The documents, in order.'), name: z.string().trim().min(1, 'Name is required.').max(160).describe('Name of the new document.') }), run: (ctx, i) => combineDocuments(ctx, i.document_ids, i.name) });
defineAction({ name: 'extract_document_pages', title: 'Save pages as a new document', effect: 'draft', permission: ['document.create'], description: 'Takes pages out of a PDF into a new document, in the order given, each turned if asked.', input: z.object({ document_id: documentId, pages: pageList.describe('Pages from 1, with rotation.'), name: z.string().max(160).optional().describe('Name of the new document.') }), run: (ctx, i) => extractPages(ctx, i.document_id, i.pages, i.name) });
defineAction({ name: 'mark_up_document', title: 'Mark up a PDF', effect: 'draft', permission: ['document.create'], description: 'Draws highlights, boxes, lines, text, or stamps on a new copy of a PDF.', input: z.object({ document_id: documentId, marks: z.array(markSchema).min(1).max(300).describe('The marks.') }), run: (ctx, i) => annotate(ctx, i.document_id, i.marks) });
defineAction({ name: 'list_document_comments', title: 'See comments on a document', effect: 'read', permission: ['document.view'], description: 'Comments, replies, and whether each is resolved.', input: z.object({ document_id: documentId }), run: (ctx, i) => listComments(ctx, i.document_id) });
defineAction({ name: 'add_document_comment', title: 'Comment on a document', effect: 'change', permission: ['document.view'], description: 'Adds a comment or a reply and tells the people mentioned.', input: z.object({ document_id: documentId, body: z.string().trim().min(1, 'Comment is required.').max(4000).describe('The comment.'), parent_id: z.string().uuid().nullable().optional().describe('The comment replied to.'), mentions: z.array(z.string()).max(20).optional().describe('User IDs mentioned.'), page: z.number().int().min(1).nullable().optional().describe('Page it is about.') }), run: (ctx, i) => addComment(ctx, i.document_id, i.body, i.parent_id ?? null, i.mentions ?? [], i.page ?? null) });
defineAction({ name: 'resolve_document_comment', title: 'Resolve a comment', effect: 'change', permission: ['document.view'], description: 'Marks a comment resolved, or opens it again.', input: z.object({ document_id: documentId, comment_id: z.string().uuid().describe('The comment.'), resolved: z.boolean().describe('False opens it again.') }), run: (ctx, i) => resolveComment(ctx, i.document_id, i.comment_id, i.resolved) });

export { assertFolder };
