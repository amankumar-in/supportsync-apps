// Files attached to messages, sent to whoever may open them. The caller has already checked that this person may.
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply } from 'fastify';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { keepSealed, readSealed } from '../../platform/kept-files.js';
import { now } from '../../lib/clock.js';
import { notFound } from '../../lib/errors.js';

/** messaging/<agency>/<file> */
const agencyOf = (key: string) => key.split(/[\\/]/)[1] ?? '';
export async function sendUpload(reply: FastifyReply, row: { name: string; mime: string; storage_key: string }) {
  const full = path.resolve(env.UPLOAD_DIR, row.storage_key);
  if (!full.startsWith(path.resolve(env.UPLOAD_DIR)) || !(await stat(full).catch(() => null))) throw notFound('File');
  const inline = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(row.mime);
  reply.header('content-type', inline ? row.mime : 'application/octet-stream').header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename="${row.name.replace(/[^\w. -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.name)}`).header('x-content-type-options', 'nosniff');
  return reply.send(await readSealed(agencyOf(row.storage_key), full));
}

export interface MessageFile { id: string; name: string; mime?: string; size?: number }
/** A mail server refuses more than this in one email. */
export const EMAIL_FILES_LIMIT = 25 * 1024 * 1024;
export const refusedFile = (name: string) => /\.(exe|bat|cmd|com|scr|js|vbs|ps1|msi|jar|sh|app|dmg|hta|lnk|iso)$/i.test(name.trim());

/** Keeps a file of a message or chat. One store for all of them: what staff attach, what comes from Documents, and what arrives by email. */
export async function keepFile(agencyId: string, file: { name: string; mime: string; data: Buffer; object: 'conversation' | 'chat_channel'; recordId: string | null; uploadedBy: string | null; description?: string | null }): Promise<MessageFile> {
  const name = path.basename(file.name).slice(0, 200) || 'File';
  const [row] = await query<{ id: string }>(`insert into attachment (agency_id, object, record_id, name, mime, size, storage_key, category, uploaded_by, description, created_at) values ($1,$2,$3,$4,$5,$6,'pending','message',$7,$8,$9) returning id`,
    [agencyId, file.object, file.recordId, name, file.mime || 'application/octet-stream', file.data.length, file.uploadedBy, file.description ?? null, now()]);
  const key = path.join('messaging', agencyId, row!.id); const full = path.resolve(env.UPLOAD_DIR, key);
  await keepSealed(agencyId, full, file.data);
  await query(`update attachment set storage_key = $2 where id = $1`, [row!.id, key]);
  return { id: row!.id, name, mime: file.mime || 'application/octet-stream', size: file.data.length };
}

export interface KeptFile { id: string; name: string; mime: string; size: number; storage_key: string; object: string | null; record_id: string | null; uploaded_by: string | null; description: string | null }
export const filesById = (agencyId: string, ids: string[]) => (ids.length
  ? query<KeptFile>(`select id, name, mime, size, storage_key, object, record_id, uploaded_by, description from attachment where agency_id = $1 and id = any($2::uuid[]) and category = 'message' and deleted_at is null`, [agencyId, ids]) : Promise.resolve([] as KeptFile[]));
/** The bytes of a kept file. A missing one is an error: an email never leaves without the file it speaks of. */
export async function fileBytes(row: Pick<KeptFile, 'name' | 'storage_key'>): Promise<Buffer> {
  const full = path.resolve(env.UPLOAD_DIR, row.storage_key);
  if (!full.startsWith(path.resolve(env.UPLOAD_DIR))) throw notFound('File');
  return readSealed(agencyOf(row.storage_key), full);
}
