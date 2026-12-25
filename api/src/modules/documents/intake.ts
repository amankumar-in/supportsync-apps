// The unfiled queue, as in a scanning station: scans, faxes, email, dictation text and uploads without a home land
// here; a person splits, turns, and reorders pages and files each result. A scanned cover sheet of ours files its packet
// by itself, inside its own agency only, and is marked for a person to check.
import { refuseSigned, whoIs } from './signed-papers.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { keepTags, saveTagged } from '../../lib/tagged-pdf.js';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, getRecord } from '../../platform/engine.js';
import { addVersion, createDocument, getDocument, linkDocument, listDocuments, logAccess, updateDocument, type DocumentRow } from './files.js';
import { addImage, combineDocuments, extractPages, loadPdf } from './library.js';
import { checkFileType, keepBuffer, keepUpload, sha256Of } from './storage.js';
import { assertAllowedType } from './uploads.js';

export type Source = 'scan' | 'fax' | 'email' | 'upload' | 'dictation';

/** Who works the queue: it holds documents nobody has placed yet, which may be about any member. */
export const mayFile = (ctx: Ctx) => ctx.can('document.create') && ctx.can('member.view');
const assertFiler = (ctx: Ctx) => { if (!mayFile(ctx)) throw forbidden('The unfiled queue is for staff who add documents and open members.'); };

// ---------- Cover sheets ----------

const signature = (words: string) => createHmac('sha256', env.BETTER_AUTH_SECRET).update(words).digest('base64url').slice(0, 16);
export const coverCode = (agencyId: string, memberId: string, category: string) => { const words = `SSC1:${agencyId}:${memberId}:${category}`; return `${words}:${signature(words)}`; };

/** The member and category a code names, when this agency made it. */
export function readCoverCode(agencyId: string, code: string): { memberId: string; category: string } | null {
  const [mark, agency, memberId, category, given] = code.split(':');
  if (mark !== 'SSC1' || agency !== agencyId || !isUuid(memberId) || !category || !given) return null;
  const wanted = Buffer.from(signature(`SSC1:${agency}:${memberId}:${category}`));
  return Buffer.from(given).length === wanted.length && timingSafeEqual(Buffer.from(given), wanted) ? { memberId: memberId!, category } : null;
}

const categoryLabel = async (ctx: Ctx, category: string) => (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'document_category')?.options.find((o) => o.value === category)?.label;

let writer: Promise<typeof import('zxing-wasm/writer')> | null = null;
function zxingWriter() {
  writer ??= (async () => {
    const lib = await import('zxing-wasm/writer');
    // The library would fetch its engine from the internet; ours is the copy installed with it.
    const wasm = await readFile(createRequire(import.meta.url).resolve('zxing-wasm/writer/zxing_writer.wasm'));
    lib.prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
    return lib;
  })();
  return writer;
}

/** A page to put on top of papers before they are scanned. It shows the member's name for the person holding it; the code holds no name. */
export async function coverSheet(ctx: Ctx, memberId: string, category: string): Promise<Uint8Array> {
  assertFiler(ctx);
  const member = await getRecord(ctx, 'member', memberId);
  const label = await categoryLabel(ctx, category);
  if (!label) throw fieldError('category', 'Category is required.');
  const made = await (await zxingWriter()).writeBarcode(coverCode(ctx.agency.id, memberId, category), { format: 'QRCode', scale: 8 });
  if (!made.image) throw new Error(made.error || 'The cover sheet code could not be drawn.');
  const sharp = (await import('sharp')).default;
  const png = await sharp(Buffer.from(await made.image.arrayBuffer())).flatten({ background: '#ffffff' }).png().toBuffer();
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const image = await pdf.embedPng(png);
  page.drawImage(image, { x: 186, y: 330, width: 240, height: 240 });
  const plain = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
  page.drawText('Cover sheet', { x: 72, y: 700, size: 28, font, color: rgb(0, 0, 0) });
  page.drawText(plain(String(member._name ?? '')), { x: 72, y: 660, size: 18, font });
  page.drawText(plain(label), { x: 72, y: 636, size: 14, font });
  page.drawText('Scan this page first, then the papers that belong to it.', { x: 72, y: 290, size: 12, font });
  return pdf.save();
}

/** The cover-sheet code on the first page of a scan or picture, or null. */
export async function findCoverCode(data: Buffer, mime: string): Promise<string | null> {
  let picture: Buffer | null = mime.startsWith('image/') ? data : null;
  const sharp = (await import('sharp')).default;
  if (mime === 'application/pdf') {
    const { extractImages, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(data)).catch(() => null);
    if (!pdf) return null;
    try {
      const images = await extractImages(pdf, 1, { format: 'png' });
      const big = images.sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (big) picture = Buffer.from(big.data);
    } catch { return null; } finally { await pdf.loadingTask.destroy(); }
  }
  if (!picture) return null;
  const { prepareZXingModule, readBarcodes } = await import('zxing-wasm/reader');
  const wasm = await readFile(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer } });
  try {
    // A white margin around the page: a code photographed to its edge still reads.
    const png = await sharp(picture, { limitInputPixels: 80_000_000 }).rotate().flatten({ background: '#ffffff' }).resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).extend({ top: 40, bottom: 40, left: 40, right: 40, background: '#ffffff' }).png().toBuffer();
    const found = await readBarcodes(new Uint8Array(png), { formats: ['QRCode'], tryHarder: true, tryRotate: true, maxNumberOfSymbols: 1, textMode: 'Plain' });
    return found.find((r) => r.isValid && r.text.startsWith('SSC1:'))?.text ?? null;
  } catch { return null; }
}

// ---------- Receiving ----------

export interface Incoming { name: string; data: Buffer; source: Source; sender?: string | null; folderId?: string | null }

/**
 * The one door for what arrives without a home. A fax service or a mail gateway calls this once connected; a person's
 * upload and scan use it too. A cover sheet of this agency files the packet to the member and category it names.
 */
export async function receiveFile(ctx: Ctx, input: Incoming): Promise<{ document: DocumentRow; filed: boolean }> {
  assertFiler(ctx);
  const type = assertAllowedType(ctx, input.name, input.data.subarray(0, 2048));
  const kept = await keepUpload(ctx.agency.id, input.data, type.mime, input.name);
  const code = await findCoverCode(input.data, type.mime);
  const named = code ? readCoverCode(ctx.agency.id, code) : null;
  const member = named ? await getRecord(ctx, 'member', named.memberId).catch(ifMissing(null)) : null;
  const filed = Boolean(named && member && await categoryLabel(ctx, named.category));
  const document = await createDocument(ctx, {
    ...kept, name: input.name, mime: type.mime, folderId: input.folderId ?? null, source: input.source,
    ...(filed ? { memberId: named!.memberId, category: named!.category, links: [{ object: 'member', recordId: named!.memberId }] } : {}),
  });
  await query(`insert into doc_intake (document_id, agency_id, source, sender, cover, received_at, filed_at, needs_check) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [document.id, ctx.agency.id, input.source, input.sender ?? null, filed ? JSON.stringify(named) : null, now(), filed ? now() : null, filed]);
  await logAccess(ctx, document, 'upload', filed ? 'Filed by cover sheet' : `Received by ${input.source}`);
  return { document, filed };
}

/** Marks an uploaded document as waiting to be filed. */
export async function markUnfiled(ctx: Ctx, documentId: string, source: Source) {
  await query(`insert into doc_intake (document_id, agency_id, source, received_at) values ($1,$2,$3,$4) on conflict (document_id) do nothing`, [documentId, ctx.agency.id, source, now()]);
}

/** Waiting to be filed, and filed by a cover sheet but not yet checked. */
export async function unfiledQueue(ctx: Ctx) {
  assertFiler(ctx);
  const rows = await query<{ document_id: string; source: Source; sender: string | null; received_at: string; needs_check: boolean }>(
    `select document_id, source, sender, received_at, needs_check from doc_intake where agency_id = $1 and (filed_at is null or needs_check) order by received_at`, [ctx.agency.id]);
  if (!rows.length) return { items: [] };
  const { documents } = await listDocuments(ctx, { ids: rows.map((r) => r.document_id), pageSize: 500 });
  const byId = new Map(documents.map((d) => [d.id, d]));
  return { items: rows.filter((r) => byId.has(r.document_id)).map((r) => ({ ...r, document: byId.get(r.document_id)! })) };
}

export interface Filing { memberId?: string | null; category?: string | null; folderId?: string | null; record?: { object: string; recordId: string } | null; name?: string | null }

export async function fileUnfiled(ctx: Ctx, documentId: string, to: Filing): Promise<DocumentRow> {
  assertFiler(ctx);
  await getDocument(ctx, documentId);
  if (!to.memberId && !to.folderId && !to.record) throw fieldError('member_id', 'Member or folder is required.');
  if (to.memberId && !to.category) throw fieldError('category', 'Category is required.');
  if (to.memberId) await linkDocument(ctx, documentId, 'member', to.memberId);
  if (to.record) await linkDocument(ctx, documentId, to.record.object, to.record.recordId);
  const saved = await updateDocument(ctx, documentId, { ...(to.category ? { category: to.category } : {}), ...(to.folderId ? { folder_id: to.folderId } : {}), ...(to.name?.trim() ? { name: to.name.trim() } : {}) });
  await query(`update doc_intake set filed_at = $3, filed_by = $4, needs_check = false where agency_id = $1 and document_id = $2`, [ctx.agency.id, documentId, now(), ctx.user.id]);
  return saved;
}

/** Turns, reorders, or drops pages of a waiting PDF: a new version, so nothing is lost. */
export async function arrangeUnfiled(ctx: Ctx, documentId: string, pages: Array<{ page: number; rotate?: number }>): Promise<DocumentRow> {
  assertFiler(ctx);
  const doc = await getDocument(ctx, documentId);
  const from = await loadPdf(ctx, doc);
  for (const p of pages) if (p.page > from.getPageCount()) throw badRequest(`There is no page ${p.page}.`);
  const { degrees } = await import('@cantoo/pdf-lib');
  const out = await PDFDocument.create();
  keepTags(from); const copied = await out.copyPages(from, pages.map((p) => p.page - 1));
  copied.forEach((page, i) => { if (pages[i]!.rotate) page.setRotation(degrees((page.getRotation().angle + pages[i]!.rotate!) % 360)); out.addPage(page); });
  const bytes = await saveTagged(out);
  const kept = await keepBuffer(ctx.agency.id, bytes, 'application/pdf');
  return addVersion(ctx, documentId, { ...kept, mime: 'application/pdf', name: doc.name }, 'Pages arranged');
}

/** One packet into several documents, each filed to its own place. The whole packet goes to Trash. */
export async function splitUnfiled(ctx: Ctx, documentId: string, parts: Array<Filing & { pages: number[] }>): Promise<DocumentRow[]> {
  assertFiler(ctx);
  const doc = await getDocument(ctx, documentId);
  const made: DocumentRow[] = [];
  await refuseSigned(whoIs(ctx), documentId, 'split');
  for (const [index, part] of parts.entries()) if (!part.pages.length) throw badRequest(`Part ${index + 1} has no pages.`);
  for (const [index, part] of parts.entries()) {
    const piece = await extractPages(ctx, documentId, part.pages.map((page) => ({ page })), part.name?.trim() || `${doc.name.replace(/\.pdf$/i, '')} ${index + 1}`);
    await markUnfiled(ctx, piece.id, 'scan');
    made.push(part.memberId || part.folderId || part.record ? await fileUnfiled(ctx, piece.id, { ...part, name: null }) : piece);
  }
  await query(`update doc_intake set filed_at = $3, filed_by = $4, needs_check = false where agency_id = $1 and document_id = $2`, [ctx.agency.id, documentId, now(), ctx.user.id]);
  // Filing is not deleting: the packet goes to Trash, restorable, even for a filer who may not delete documents.
  await query(`update o_document set deleted_at = $3, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [documentId, ctx.agency.id, now(), ctx.user.id]);
  await logAccess(ctx, doc, 'trash', 'Split into separate documents');
  return made;
}

/** Several waiting documents that belong together into one PDF, in the order given. It waits in their place; they go to Trash. */
export async function mergeUnfiled(ctx: Ctx, ids: string[], name: string): Promise<DocumentRow> {
  assertFiler(ctx);
  const rows = await query<{ document_id: string; source: Source; sender: string | null; received_at: string }>(`select document_id, source, sender, received_at from doc_intake where agency_id = $1 and document_id = any($2::uuid[]) and filed_at is null order by received_at`, [ctx.agency.id, ids]);
  if (rows.length !== new Set(ids).size) throw badRequest('One of these documents was filed in the meantime. Choose again.');
  if (rows.length < 2) throw badRequest('Choose at least two documents.');
  for (const id of ids) await refuseSigned(whoIs(ctx), id, 'merge');
  const merged = await combineDocuments(ctx, ids, name);
  await query(`insert into doc_intake (document_id, agency_id, source, sender, received_at) values ($1,$2,$3,$4,$5)`, [merged.id, ctx.agency.id, rows[0]!.source, rows.find((r) => r.sender)?.sender ?? null, rows[0]!.received_at]);
  for (const id of ids) {
    const doc = await getDocument(ctx, id);
    await query(`update doc_intake set filed_at = $3, filed_by = $4, needs_check = false where agency_id = $1 and document_id = $2`, [ctx.agency.id, id, now(), ctx.user.id]);
    await query(`update o_document set deleted_at = $3, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.id]);
    await logAccess(ctx, doc, 'trash', 'Merged into one document');
  }
  return merged;
}

/** Phone photos into one PDF. The photos as taken are kept as version 1; the cropped pages are version 2. */
export async function saveScan(ctx: Ctx, input: { name: string; pages: Buffer[]; originals: Buffer[]; fields: Record<string, string> }): Promise<DocumentRow> {
  if (!ctx.can('document.create')) throw forbidden('Your role does not allow you to add documents.');
  if (!input.pages.length) throw badRequest('Add at least one page.');
  // The pictures as the camera made them travel inside the first version, byte for byte, and the history names the hash of each.
  const taken = (input.originals.length ? input.originals : input.pages).map((data, i) => { const { extension, mime } = checkFileType(`photo-${i + 1}.jpg`, data.subarray(0, 2048)); return { data, mime, name: `photo-${i + 1}.${extension}`, hash: sha256Of(data) }; });
  const pdfOf = async (pictures: Buffer[], keep: typeof taken = []) => { const pdf = await PDFDocument.create(); for (const p of pictures) await addImage(pdf, p); for (const k of keep) await pdf.attach(k.data, k.name, { mimeType: k.mime, description: `SHA-256 ${k.hash}` }); return pdf.save(); };
  const { uploadHome } = await import('./uploads.js');
  const { folderId, link } = await uploadHome(ctx, input.fields);
  const originals = input.originals.length ? input.originals : input.pages;
  const first = await keepUpload(ctx.agency.id, Buffer.from(await pdfOf(originals, taken)), 'application/pdf');
  const name = `${input.name.replace(/\.pdf$/i, '').trim() || 'Scan'}.pdf`;
  const document = await createDocument(ctx, { ...first, name, mime: 'application/pdf', folderId, links: link ? [link] : [], category: input.fields.category || null, source: 'scan', pages: originals.length, note: 'Photos as taken' });
  await logAccess(ctx, document, 'upload', `Original photos kept: ${taken.map((k) => `${k.name} (SHA-256 ${k.hash})`).join(', ')}`);
  const cropped = await keepUpload(ctx.agency.id, Buffer.from(await pdfOf(input.pages)), 'application/pdf');
  // The current version never carries the camera's files: they can hold the place where the photo was taken.
  const saved = await addVersion(ctx, document.id, { ...cropped, mime: 'application/pdf', name }, input.originals.length ? 'Cropped pages' : 'Pages without the photo files');
  if (input.fields.unfiled === 'true') await markUnfiled(ctx, saved.id, 'scan');
  return saved;
}

// ---------- Actions ----------

const filing = {
  member_id: z.string().uuid().nullable().optional().describe('The member.'), category: z.string().max(60).nullable().optional().describe('Document category.'), folder_id: z.string().uuid().nullable().optional().describe('Folder.'),
  object: z.string().max(60).optional().describe('Other record type to link, for example calendar_event or note.'), record_id: z.string().uuid().optional().describe('That record.'), name: z.string().max(160).optional().describe('New name.'),
};
type FilingInput = { member_id?: string | null; category?: string | null; folder_id?: string | null; object?: string; record_id?: string; name?: string };
const toFiling = (i: FilingInput): Filing => ({ memberId: i.member_id, category: i.category, folderId: i.folder_id, record: i.object && i.record_id ? { object: i.object, recordId: i.record_id } : null, name: i.name });

defineAction({ name: 'list_unfiled_documents', title: 'See unfiled documents', effect: 'read', permission: ['document.create', 'member.view'], description: 'Scans, faxes, email, dictation, and uploads waiting to be filed.', input: z.object({}), run: (ctx) => unfiledQueue(ctx) });
defineAction({ name: 'file_document', title: 'File an unfiled document', effect: 'change', permission: ['document.create', 'document.edit', 'member.view'], description: 'Files a waiting document to a member and category, a folder, or a record.', input: z.object({ document_id: z.string().uuid().describe('The document.'), ...filing }), run: (ctx, i) => fileUnfiled(ctx, i.document_id, toFiling(i)) });
defineAction({ name: 'arrange_unfiled_pages', title: 'Arrange pages of an unfiled document', effect: 'change', permission: ['document.edit', 'member.view'], description: 'Turns, reorders, or drops pages, as a new version.', input: z.object({ document_id: z.string().uuid().describe('The document.'), pages: z.array(z.object({ page: z.number().int().min(1), rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional() })).min(1).max(500).describe('Pages in the new order.') }), run: (ctx, i) => arrangeUnfiled(ctx, i.document_id, i.pages) });
defineAction({ name: 'merge_unfiled_documents', title: 'Merge unfiled documents', effect: 'change', permission: ['document.create', 'document.edit', 'member.view'], description: 'Makes one PDF from several waiting documents, in the order given; they go to Trash.', input: z.object({ document_ids: z.array(z.string().uuid()).min(2).max(50).describe('The documents, in order.'), name: z.string().trim().min(1, 'Name is required.').max(160).describe('Name.') }), run: (ctx, i) => mergeUnfiled(ctx, i.document_ids, i.name) });
defineAction({ name: 'split_unfiled_document', title: 'Split an unfiled document', effect: 'change', permission: ['document.create', 'document.edit', 'member.view'], description: 'Makes several documents from one packet, each filed to its own place; the packet goes to Trash.', input: z.object({ document_id: z.string().uuid().describe('The document.'), parts: z.array(z.object({ pages: z.array(z.number().int().min(1)).min(1).max(500), ...filing })).min(2).max(30).describe('The parts.') }), run: (ctx, i) => splitUnfiled(ctx, i.document_id, i.parts.map((p) => ({ ...toFiling(p), pages: p.pages }))) });

