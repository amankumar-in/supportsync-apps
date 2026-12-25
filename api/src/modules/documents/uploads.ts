// One way a file comes in: from the upload button, from parts of a large upload, from a scan, and from the unfiled
// sources. The type is checked, the agency's refused types apply, the bytes are scanned, and a repeat name is asked about.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { appendFile, mkdir, open, readFile, stat, unlink } from 'node:fs/promises';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { checkRecord } from '../../platform/engine.js';
import { assertAdds, atLeast, folderAccess } from './access.js';
import { addVersion, allFolders, assertRecordAccess, assertWhose, createDocument, findSameName, freeName, logAccess, memberOfRecord, type DocumentRow } from './files.js';
import { librarySettings } from './library-settings.js';
import { checkFileType, cleanName, discard, keepBlob, tooLarge, type Received } from './storage.js';

export interface UploadOutcome { name: string; status: 'uploaded' | 'new_version' | 'duplicate' | 'skipped' | 'failed'; message?: string; document?: DocumentRow; existing?: { id: string; name: string; version: number } }

/** Everything an upload may say. A word that is not here is refused: left out without a word, it could have decided who may open the file. */
const UPLOAD_FIELDS = ['folder_id', 'object', 'record_id', 'member_id', 'sensitive', 'unfiled', 'on_duplicate', 'category', 'description', 'tags', 'expires_on', 'document_date', 'source', 'note', 'kind', 'name'];

/** Whose file it is, as the upload says it: a member, another record, or nobody (the agency's own). A half-said owner is refused, never read as "the agency". */
function ownerOf(fields: Record<string, string>): { object: string; recordId: string } | undefined {
  const extra = Object.keys(fields).find((key) => !UPLOAD_FIELDS.includes(key));
  if (extra) throw badRequest(`An upload has no “${extra.slice(0, 40)}”. Nothing was saved.`);
  for (const key of ['folder_id', 'record_id', 'member_id'] as const) if (fields[key] && !isUuid(fields[key])) throw badRequest(`“${key}” does not name anything. Nothing was saved.`);
  for (const key of ['sensitive', 'unfiled'] as const) if (fields[key] && !['true', 'false'].includes(fields[key]!)) throw badRequest(`“${key}” is true or false. Nothing was saved.`);
  if (Boolean(fields.object) !== Boolean(fields.record_id)) throw badRequest('Name both the record and its type. Nothing was saved.');
  // A record with its member says more than the member alone: the file hangs on the record, once the two are seen to belong together.
  if (fields.object) return { object: fields.object, recordId: fields.record_id! };
  return fields.member_id ? { object: 'member', recordId: fields.member_id } : undefined;
}

/** Checked once before any file of an upload is read into the store: the folder, the record, and the marks asked for. */
export async function uploadHome(ctx: Ctx, fields: Record<string, string>) {
  const link = ownerOf(fields); const folderId = fields.folder_id || null;
  // Without the right to add documents, a person may still attach a file, such as a proof, to a record they may change: never to a folder or to the unfiled list.
  const proof = !ctx.can('document.create');
  if (proof && !(link && !folderId && fields.unfiled !== 'true' && ctx.can(`${link.object}.edit`))) throw forbidden('Your role does not allow you to add documents.');
  if (!link && fields.unfiled !== 'true') assertWhose(fields.category);
  if (folderId) {
    const folders = await allFolders(ctx.agency.id);
    if (!folders.some((f) => f.id === folderId)) throw badRequest('Choose a folder you can open.');
    assertAdds(ctx, folders, folderId);
  }
  if (link) await assertRecordAccess(ctx, link.object, link.recordId);
  // Attaching a proof asks what saving that record asks: whose it is and who may change it, not only the right to its type.
  if (proof) await checkRecord(ctx, link!.object, link!.recordId, {});
  // The record is opened first, so that nobody learns whose a record is that they may not see.
  if (link && fields.member_id && (await memberOfRecord(ctx, link.object, link.recordId)) !== fields.member_id) throw badRequest('That record is not about that member. Nothing was saved.');
  if (fields.sensitive === 'true' && !ctx.can('phi.sensitive')) throw forbidden('Only people allowed to see sensitive information can mark a document as sensitive.');
  return { folderId, link };
}

/** Whether a repeat name may be named: an uploader who sees nothing in the folder is not told what is there. */
const seesFolder = async (ctx: Ctx, folderId: string | null) => !folderId || atLeast(folderAccess(ctx, await allFolders(ctx.agency.id), folderId).level, 'previewer');

export function assertAllowedType(ctx: Ctx, name: string, head: Buffer) {
  return checkFileType(name, head, librarySettings(ctx.agency).blocked_types);
}

const dateField = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

export async function storeUpload(ctx: Ctx, file: { name: string; received: Received }, fields: Record<string, string>): Promise<UploadOutcome> {
  const { folderId, link } = await uploadHome(ctx, fields);
  // A proof is added beside what is there: it replaces nothing.
  const onDuplicate = ctx.can('document.create') ? z.enum(['ask', 'keep_both', 'new_version', 'skip']).catch('ask').parse(fields.on_duplicate) : 'keep_both';
  const name = cleanName(file.name);
  try {
    const type = assertAllowedType(ctx, name, file.received.head);
    const existing = fields.unfiled === 'true' || !(await seesFolder(ctx, folderId)) ? null : await findSameName(ctx, name, folderId, link);
    if (existing && onDuplicate === 'ask') {
      await discard(file.received);
      return { name, status: 'duplicate', message: `A file named “${name}” is already here.`, existing: { id: existing.id, name: existing.name, version: existing.version } };
    }
    if (existing && onDuplicate === 'skip') { await discard(file.received); return { name, status: 'skipped' }; }
    const kept = await keepBlob(ctx.agency.id, file.received, type.mime, name);
    if (existing && onDuplicate === 'new_version') return { name, status: 'new_version', document: await addVersion(ctx, existing.id, { ...kept, mime: type.mime, name }, fields.note?.trim() || null) };
    const document = await createDocument(ctx, {
      ...kept, name: existing ? await freeName(ctx, name, folderId, link) : name, mime: type.mime, folderId, category: fields.category || null, description: fields.description?.trim() || null,
      tags: fields.tags ? fields.tags.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 30) : [], sensitive: fields.sensitive === 'true',
      expiresOn: dateField(fields.expires_on), documentDate: dateField(fields.document_date), links: link ? [link] : [], source: fields.source === 'scan' ? 'scan' : 'upload', ...(fields.kind === 'evidence' ? { kind: 'evidence' } : {}),
      // A lab's report, attached on the result form: it holds the values, so it is closed like the results from the upload on (`copyClause`).
      ...(fields.kind === 'lab_report' && link?.object === 'clinical_order' ? { kind: 'lab_report' } : {}),
    });
    await logAccess(ctx, document, 'upload', 'Uploaded');
    return { name, status: 'uploaded', document };
  } catch (error) {
    await discard(file.received);
    if (!(error instanceof HttpError)) console.error('Upload', error);
    return { name, status: 'failed', message: error instanceof HttpError ? error.message : 'This file could not be saved. Please try again.' };
  }
}

// ---------- Uploads in parts ----------

export const PART_BYTES = 4 * 1024 * 1024;
const partPath = (id: string) => path.join(path.resolve(env.UPLOAD_DIR), 'tmp', `up-${id}`);

export async function startUpload(ctx: Ctx, name: string, size: number, fields: Record<string, string>) {
  // A file on its way to another part of the app (chat, data import, migration) is only held here; that part checks who may add it and how large it may be.
  const held = fields.purpose === 'transfer';
  if (!held) await uploadHome(ctx, fields);
  const most = held ? MAX_HELD_BYTES / 1024 / 1024 : librarySettings(ctx.agency).max_file_mb; if (size > most * 1024 * 1024) throw tooLarge(most);
  if (size < 1) throw badRequest('This file is empty.');
  const [row] = await query<{ id: string }>(`insert into doc_upload (agency_id, user_id, name, size, fields, created_at) values ($1,$2,$3,$4,$5,$6) returning id`, [ctx.agency.id, ctx.user.id, cleanName(name), size, JSON.stringify(fields), now()]);
  await mkdir(path.dirname(partPath(row!.id)), { recursive: true });
  await (await open(partPath(row!.id), 'w', 0o600)).close();
  return { id: row!.id, received: 0, part: PART_BYTES };
}

/** A person's own upload only. What is on disk is the truth about how far it got. */
async function ownUpload(ctx: Ctx, id: string) {
  const [row] = await query<{ id: string; name: string; size: string; fields: Record<string, string> }>(`select id, name, size, fields from doc_upload where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Upload');
  const received = await stat(partPath(id)).then((s) => s.size, () => 0);
  return { ...row, size: Number(row.size), received };
}
export const uploadState = async (ctx: Ctx, id: string) => { const u = await ownUpload(ctx, id); return { id, name: u.name, size: u.size, received: u.received, part: PART_BYTES }; };

export async function addPart(ctx: Ctx, id: string, offset: number, data: Buffer) {
  const upload = await ownUpload(ctx, id);
  // A part sent again after a lost answer, or out of order, is told where to go on from.
  if (offset !== upload.received) return { id, received: upload.received };
  if (offset + data.length > upload.size) throw badRequest('The upload failed. Cancel and upload the file again.');
  await appendFile(partPath(id), data);
  return { id, received: offset + data.length };
}

export async function finishUpload(ctx: Ctx, id: string, onDuplicate: string | undefined): Promise<UploadOutcome> {
  const upload = await ownUpload(ctx, id);
  if (upload.received !== upload.size) throw badRequest('The upload is not complete yet.');
  if (upload.fields.purpose === 'transfer') throw badRequest('This file is not meant for the documents.');
  const hash = createHash('sha256');
  let head: Buffer = Buffer.alloc(0);
  for await (const chunk of createReadStream(partPath(id))) { hash.update(chunk as Buffer); if (head.length < 2048) head = Buffer.concat([head, (chunk as Buffer).subarray(0, 2048 - head.length)]); }
  const sha256 = hash.digest('hex');
  // A question about a repeat name keeps the parts, so that the answer does not mean sending the file again.
  const { folderId, link } = await uploadHome(ctx, upload.fields);
  if ((!onDuplicate || onDuplicate === 'ask') && upload.fields.unfiled !== 'true' && await seesFolder(ctx, folderId)) {
    const existing = await findSameName(ctx, upload.name, folderId, link);
    if (existing) return { name: upload.name, status: 'duplicate', message: `A file named “${upload.name}” is already here.`, existing: { id: existing.id, name: existing.name, version: existing.version } };
  }
  const outcome = await storeUpload(ctx, { name: upload.name, received: { tmpPath: partPath(id), sha256, size: upload.size, head, truncated: false } }, { ...upload.fields, on_duplicate: onDuplicate ?? 'ask' });
  await query(`delete from doc_upload where id = $1`, [id]);
  return outcome;
}

const MAX_HELD_BYTES = 512 * 1024 * 1024;
export interface Incoming { filename: string; mimetype: string; fields: Record<string, { value?: string } | undefined>; file: { truncated: boolean }; toBuffer: () => Promise<Buffer> }
/** The file of a request: sent with it, or sent before in parts, so that a dropped connection did not mean starting again (NFR-145). */
export async function incomingFile(ctx: Ctx, request: FastifyRequest, limit: number, fields: Record<string, string> = {}): Promise<Incoming | undefined> {
  if (request.isMultipart()) return (await request.file({ limits: { fileSize: limit } })) as MultipartFile as unknown as Incoming | undefined;
  const id = (request.body as { upload_id?: unknown } | null | undefined)?.upload_id; if (!isUuid(id)) return undefined;
  const upload = await ownUpload(ctx, id);
  if (upload.received !== upload.size || upload.fields.purpose !== 'transfer') throw badRequest('The upload is not complete yet.');
  const sent = request.body as Record<string, unknown>;
  for (const [key, value] of Object.entries(sent)) if (key !== 'upload_id' && typeof value === 'string') fields[key] = value;
  const data = await readFile(partPath(id)); await unlink(partPath(id)).catch(() => undefined); await query(`delete from doc_upload where id = $1`, [id]);
  return { filename: upload.name, mimetype: upload.fields.mime || 'application/octet-stream', fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { value: v }])), file: { truncated: data.length > limit }, toBuffer: async () => data };
}

export async function cancelUpload(ctx: Ctx, id: string) {
  await ownUpload(ctx, id);
  await unlink(partPath(id)).catch(() => undefined);
  await query(`delete from doc_upload where id = $1`, [id]);
}

/** Parts left for a day are removed. */
export async function sweepUploads(): Promise<number> {
  const old = await query<{ id: string }>(`delete from doc_upload where created_at < $1 returning id`, [new Date(now().getTime() - 86400_000)]);
  for (const { id } of old) await unlink(partPath(id)).catch(() => undefined);
  return old.length;
}
