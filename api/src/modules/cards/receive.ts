// Takes in the front and back photo of a card from an upload.
import '@fastify/multipart';
import type { FastifyRequest } from 'fastify';
import { badRequest } from '../../lib/errors.js';
import { checkFileType, discard, keepBlob, receive } from '../documents/storage.js';
import type { Photo } from './scans.js';

const MAX_PHOTO = 15 * 1024 * 1024;

export async function receiveCard(request: FastifyRequest, agencyId: string): Promise<{ front: Photo; back: Photo | null; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw badRequest('Add a photo of the front of the card.');
  const photos: Partial<Record<'front' | 'back', Photo>> = {}; const fields: Record<string, string> = {};
  for await (const part of request.parts({ limits: { files: 2, fileSize: MAX_PHOTO } })) {
    if (part.type !== 'file') { if (typeof part.value === 'string' && part.value) fields[part.fieldname] = part.value; continue; }
    const side = part.fieldname === 'back' ? 'back' : 'front';
    const got = await receive(part.file);
    try {
      if (got.truncated) throw badRequest('The photo is larger than 15 MB. Take it again at a lower resolution.');
      const { mime } = checkFileType(part.filename || `${side}.jpg`, got.head);
      if (mime !== 'image/jpeg' && mime !== 'image/png') throw badRequest('Use a JPG or PNG photo of the card.');
      const kept = await keepBlob(agencyId, got, mime);
      if (!kept.scan.clean) throw badRequest('This file did not pass the safety check, so it was not saved.');
      photos[side] = { sha256: kept.sha256, size: kept.size, mime };
    } finally { await discard(got); }
  }
  if (!photos.front) throw badRequest('Add a photo of the front of the card.');
  return { front: photos.front, back: photos.back ?? null, fields };
}
