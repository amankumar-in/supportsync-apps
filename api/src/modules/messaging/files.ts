// Files attached to messages, sent to whoever may open them. The caller has already checked that this person may.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply } from 'fastify';
import { env } from '../../env.js';
import { notFound } from '../../lib/errors.js';

export async function sendUpload(reply: FastifyReply, row: { name: string; mime: string; storage_key: string }) {
  const full = path.resolve(env.UPLOAD_DIR, row.storage_key);
  if (!full.startsWith(path.resolve(env.UPLOAD_DIR)) || !(await stat(full).catch(() => null))) throw notFound('File');
  const inline = /^(image\/(png|jpeg|gif|webp)|application\/pdf)$/.test(row.mime);
  reply.header('content-type', inline ? row.mime : 'application/octet-stream').header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename="${row.name.replace(/[^\w. -]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(row.name)}`).header('x-content-type-options', 'nosniff');
  return reply.send(createReadStream(full));
}
