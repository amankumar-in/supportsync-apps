// A photo or paper sent in pieces. A phone that loses its connection asks how much arrived and sends the rest (PORT-091). The same
// file sent twice continues the first try, so nothing is filed twice. The finished file is checked and filed like any other upload.
import { keepFile } from '../../platform/kept-files.js';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { discard, receive } from '../documents/storage.js';
import type { UploadCategory } from './access.js';
import { assertCanMessage, assertCanRespond, assertCanSendFile, respondTodo, sentFileTodo, todayIn, uploadAbout, type View } from './service.js';
import { storeUpload } from './wired.js';

export const UPLOAD_PIECE = 256 * 1024;
const WHAT: Record<UploadCategory, string> = { id: 'ID', insurance: 'Insurance card', income: 'Proof of income', directive: 'Advance directive', other: 'File from member' };
/** A phone calls every photo "image.jpg". What it is and the day it came tell one from another, for the member and for staff. */
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const DIA = new Intl.DateTimeFormat('es-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const fileName = (view: View, category: UploadCategory, sent: string, day = DAY) => `${WHAT[category]} ${day.format(new Date(`${todayIn(view.agency.timezone)}T00:00:00Z`))}${/\.[a-z0-9]{1,8}$/i.exec(sent)?.[0].toLowerCase() ?? ''}`;
const MOST = 25 * 1024 * 1024;
interface UploadRow { id: string; for_message: boolean; todo_id: string | null; name: string; size: number; sha256: string; received: number }
const mine = async (view: View, id: string) => {
  const [row] = await query<UploadRow>(`select id, for_message, todo_id, name, size, sha256, received from portal_upload where agency_id = $1 and id = $2 and account_id is not distinct from $3`, [view.agency.id, id, view.account?.id ?? null]);
  if (!row) throw notFound('Upload');
  await (row.for_message ? assertCanMessage(view) : row.todo_id ? assertCanRespond(view, row.todo_id) : assertCanSendFile(view));
  return row;
};

/** With no to-do, the file was sent from Documents and becomes one when it has arrived (PORT-154), or goes with a message. */
export async function startUpload(view: View, todoId: string | null, file: { name: string; size: number; sha256: string }, forMessage = false) {
  await (forMessage ? assertCanMessage(view) : todoId ? assertCanRespond(view, todoId) : assertCanSendFile(view));
  if (file.size > MOST) throw badRequest('This file is too large. Choose one under 25 MB.');
  await query(`delete from portal_upload where agency_id = $1 and created_at < $2`, [view.agency.id, new Date(now().getTime() - 2 * 86_400_000)]);
  const [before] = await query<{ id: string; received: number }>(`select id, received from portal_upload where agency_id = $1 and todo_id is not distinct from $2 and account_id is not distinct from $3 and sha256 = $4 and size = $5 and for_message = $6`, [view.agency.id, todoId, view.account?.id ?? null, file.sha256, file.size, forMessage]);
  if (before) return { upload: before.id, received: before.received, piece: UPLOAD_PIECE };
  const [row] = await query<{ id: string }>(`insert into portal_upload (agency_id, todo_id, account_id, name, size, sha256, created_at, for_message) values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`, [view.agency.id, todoId, view.account?.id ?? null, file.name, file.size, file.sha256, now(), forMessage]);
  return { upload: row!.id, received: 0, piece: UPLOAD_PIECE };
}

/** A piece that is not the next one changes nothing: the answer says where to go on from. */
export async function addPiece(view: View, id: string, at: number, body: unknown) {
  const row = await mine(view, id);
  if (!Buffer.isBuffer(body) || !body.length || body.length > UPLOAD_PIECE || at + body.length > row.size) throw badRequest('Part of this file couldn’t be read. Send it again.');
  if (at !== row.received) return { received: row.received };
  await query(`insert into portal_upload_part (upload_id, at, bytes) values ($1, $2, $3) on conflict do nothing`, [row.id, at, await keepFile(view.agency.id, body)]);
  await query(`update portal_upload set received = $2 where id = $1 and received = $3`, [row.id, at + body.length, at]);
  return { received: at + body.length };
}

/** The whole file, once every piece is here and its fingerprint is right. */
async function whole(view: View, id: string) {
  const row = await mine(view, id);
  if (row.received !== row.size) throw badRequest('Part of the file is still missing. Send it again.');
  const parts = await query<{ bytes: Buffer }>(`select bytes from portal_upload_part where upload_id = $1 order by at`, [row.id]);
  const bytes = Buffer.concat(parts.map((p) => p.bytes));
  if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) { await query(`delete from portal_upload where id = $1`, [row.id]); throw badRequest('The file didn’t arrive completely. Send it again.'); }
  return { row, bytes };
}
const forget = (id: string) => query(`delete from portal_upload where id = $1`, [id]);

export async function finishUpload(view: View, id: string, category: UploadCategory) {
  const { row, bytes } = await whole(view, id);
  if (row.for_message) throw badRequest('This file belongs to a message.');
  const received = await receive(Readable.from([bytes]));
  try {
    const file = await storeUpload(view, fileName(view, category, row.name), received, row.todo_id ? await uploadAbout(view, row.todo_id) : {});
    const result = await respondTodo(view, row.todo_id ?? await sentFileTodo(view, category), { file, category });
    await forget(row.id);
    return result;
  } finally { await discard(received); }
}

/** A file for a message passes the same checks as any other upload, and is filed on the record as member reported (PORT-163). */
export async function takeForMessage(view: View, id: string): Promise<{ name: string; mime: string; size: number; bytes: Buffer; done: () => Promise<unknown> }> {
  const { row, bytes } = await whole(view, id);
  if (!row.for_message) throw badRequest('This file can’t be attached to a message.');
  const received = await receive(Readable.from([bytes]));
  try {
    // Named in the member's own words for it: a photo or a file, and the day.
    const word = row.name.match(/\.(png|jpe?g|heic|heif|gif|webp)$/i) ? (view.lang === 'es' ? 'Foto' : 'Photo') : view.lang === 'es' ? 'Archivo' : 'File';
    const file = await storeUpload(view, fileName(view, 'other', row.name, view.lang === 'es' ? DIA : DAY).replace(WHAT.other, word), received);
    return { name: file.name, mime: file.mime, size: file.size, bytes, done: () => forget(row.id) };
  } finally { await discard(received); }
}
