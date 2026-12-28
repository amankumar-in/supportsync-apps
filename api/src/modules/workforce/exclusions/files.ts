// The proof of exclusion checks. It shows people on a list whom HR compared, who are strangers to the agency, so it is not a document: it has no link, no folder, no search and no trash,
// nobody can change, replace or delete it, and every opening is written down. Files come in as PDF, PNG or JPEG only and are checked as every upload is.
import '@fastify/multipart';
import { readFile } from 'node:fs/promises';
import type { FastifyRequest } from 'fastify';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { registerDdl } from '../../../platform/ddl.js';
import { keepFile } from '../../../platform/kept-files.js';
import { acceptedType, assertClean, cleanName, discard, receive } from '../../documents/storage.js';

registerDdl(
  `create table if not exists exclusion_file (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, screening_id uuid not null, user_id text not null, kind text not null,
     name text not null, mime text not null, size int not null, sha256 text not null, bytes text not null, added_by text, added_by_name text not null, added_at timestamptz not null)`,
  `create index if not exists exclusion_file_screening on exclusion_file (agency_id, screening_id, added_at)`,
  `create index if not exists exclusion_file_person on exclusion_file (agency_id, user_id, added_at)`,
);
/** `record`: made by the check. `decision`: made when HR decided. `page`: the official results page somebody added. `answer`: the page HR decided by. */
export type FileKind = 'record' | 'decision' | 'page' | 'answer';
export interface ProofRow { id: string; screening_id: string; user_id: string; kind: FileKind; name: string; mime: string; added_by_name: string; added_at: string }

export interface Page { name: string; mime: string; sha256: string; bytes: Buffer }
const MOST = 15 * 1024 * 1024; const PAGES = 8;
export const PAGE_TYPES = ['application/pdf', 'image/png', 'image/jpeg'];
/** The pages and the fields of a form sent with them. The same page twice counts once. */
export async function receivePages(ctx: Ctx, request: FastifyRequest): Promise<{ pages: Page[]; fields: Record<string, string> }> {
  const pages: Page[] = []; const fields: Record<string, string> = {}; if (!request.isMultipart()) throw badRequest('Send the page as a file.');
  for await (const part of request.parts({ limits: { files: PAGES, fileSize: MOST } })) {
    if (part.type !== 'file') { if (typeof part.value === 'string' && part.value) fields[part.fieldname] = part.value; continue; }
    const got = await receive(part.file);
    try {
      if (got.truncated) throw badRequest('The page is larger than 15 MB.'); if (!got.size) throw badRequest('This file is empty.');
      const name = cleanName(part.filename || 'Page'); const { mime } = await acceptedType(ctx.agency.id, name, got.head); if (!PAGE_TYPES.includes(mime)) throw badRequest('Use a PDF or a picture (PNG or JPG).');
      await assertClean(got); if (!pages.some((p) => p.sha256 === got.sha256)) pages.push({ name, mime, sha256: got.sha256, bytes: await readFile(got.tmpPath) });
    } finally { await discard(got); }
  }
  return { pages, fields };
}

export interface NewProof { screeningId: string; userId: string; kind: FileKind; name: string; mime: string; bytes: Buffer; sha256?: string }
export async function keepProof(ctx: Ctx, f: NewProof): Promise<string> {
  const { sha256Of } = await import('../../documents/storage.js'); const system = ctx.user.id.startsWith('system');
  const [row] = await query<{ id: string }>(`insert into exclusion_file (agency_id, screening_id, user_id, kind, name, mime, size, sha256, bytes, added_by, added_by_name, added_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ctx.agency.id, f.screeningId, f.userId, f.kind, f.name, f.mime, f.bytes.length, f.sha256 ?? sha256Of(f.bytes), await keepFile(ctx.agency.id, f.bytes), system ? null : ctx.user.id, system ? 'SupportSync' : ctx.user.name, now()]);
  return row!.id;
}
export const proofsOf = (agencyId: string, userId?: string | null): Promise<ProofRow[]> => query<ProofRow>(`select id, screening_id, user_id, kind, name, mime, added_by_name, added_at from exclusion_file where agency_id = $1 and ($2::text is null or user_id = $2) order by added_at, id`, [agencyId, userId ?? null]);
/** Opens one file for a person who was already allowed to, and writes it down. */
export async function openProof(ctx: Ctx, id: string, why = 'Opened the proof of an exclusion check'): Promise<ProofRow & { bytes: Buffer }> {
  const [f] = await query<ProofRow & { bytes: Buffer }>(`select id, screening_id, user_id, kind, name, mime, added_by_name, added_at, bytes from exclusion_file where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!f) throw notFound('Proof');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'exclusion_screening', recordId: f.screening_id, summary: why, ip: ctx.ip, userAgent: ctx.userAgent }); return f;
}
