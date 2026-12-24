// Routes of the library that carry bytes or serve people outside: uploads in parts, scans, thumbnails, previews,
// redaction, cover sheets, the test intake door, and the public pages. User tasks without bytes are actions.
import { assertProvenLately } from '../security/signing.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, requireMember, type Ctx } from '../../lib/context.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import './admin.js';
import './vault.js';
import './suggest.js';
import { getDocument, logAccess } from './files.js';
import { disposition } from './http-files.js';
import { coverSheet, markUnfiled, receiveFile, saveScan } from './intake.js';
import { redact } from './library.js';
import { keepThumbnail, officeView, thumbnailOf } from './preview.js';
import { answerFromLink, askedFor, fileAnswer } from './ask-member.js';
import { tellWatchers } from './folder-watch.js';
import { countIntake, openIntakeKey } from './intake-keys.js';
import { checkGuest, checkGuestCode, checkPassword, openLink, sendGuestCode, recordOpen, sharedDocument, watermarked } from './public-files.js';
import { moveFolderLimits } from './sharing.js';
import { librarySettings } from './library-settings.js';
import { assertClean, cleanName, discard, keepBlob, MAX_FILE_BYTES, readBlob, receive, type Received } from './storage.js';
import { addPart, assertAllowedType, cancelUpload, finishUpload, PART_BYTES, startUpload, uploadState } from './uploads.js';

const id = z.object({ id: z.string().uuid() });

/** Every file of a multipart request in memory, by field name. Used for small pictures (pages, photos). */
async function pictures(request: FastifyRequest): Promise<{ fields: Record<string, string>; files: Map<string, Buffer> }> {
  if (!request.isMultipart()) throw badRequest('Choose a file to upload.');
  const fields: Record<string, string> = {}; const files = new Map<string, Buffer>(); let total = 0;
  for await (const part of request.parts({ limits: { files: 80, fileSize: MAX_FILE_BYTES } })) {
    if (part.type === 'file') { const data = await part.toBuffer(); total += data.length; if (total > MAX_FILE_BYTES * 3) throw badRequest('These pictures are too large together. Save fewer pages at a time.'); await assertClean(data); files.set(part.fieldname, data); }
    else if (typeof part.value === 'string') fields[part.fieldname] = part.value;
  }
  return { fields, files };
}
const numbered = (files: Map<string, Buffer>, prefix: string) => [...files.keys()].filter((k) => k.startsWith(prefix)).map((k) => Number(k.slice(prefix.length))).sort((a, b) => a - b).map((n) => files.get(`${prefix}${n}`)!);

const calls = new Map<string, { n: number; from: number }>();
function throttle(request: FastifyRequest) {
  const at = now().getTime();
  const seen = calls.get(request.ip);
  if (!seen || at - seen.from > 60_000) { calls.set(request.ip, { n: 1, from: at }); if (calls.size > 5000) calls.clear(); return; }
  if (++seen.n > 60) throw Object.assign(new Error('Too many requests. Wait a minute and try again.'), { statusCode: 429 });
}

export async function libraryRoutes(app: FastifyInstance) {
  // Folder limits of the earlier kind move into sharing before anyone is served.
  app.addHook('onReady', async () => { await moveFolderLimits().catch((error: unknown) => app.log.warn({ err: String(error) }, 'Folder limits were not moved')); });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PART_BYTES + 1024 }, (_request, body, done) => done(null, body));

  // ----- Uploads in parts -----
  app.post('/api/documents/uploads', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().min(1).max(200), size: z.number().int(), fields: z.record(z.string(), z.string()).default({}) }).parse(request.body);
    reply.code(201);
    return startUpload(ctx, body.name, body.size, body.fields);
  });
  app.get('/api/documents/uploads/:id', async (request) => uploadState(await requireMember(request), id.parse(request.params).id));
  app.put('/api/documents/uploads/:id', async (request) => {
    const ctx = await requireMember(request);
    if (!Buffer.isBuffer(request.body)) throw badRequest('Send the part of the file.');
    return addPart(ctx, id.parse(request.params).id, z.coerce.number().int().min(0).parse((request.query as { offset?: string }).offset), request.body);
  });
  app.post('/api/documents/uploads/:id/finish', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ on_duplicate: z.enum(['ask', 'keep_both', 'new_version', 'skip']).optional() }).parse(request.body ?? {});
    const result = await finishUpload(ctx, id.parse(request.params).id, body.on_duplicate);
    if (result.document && (request.body as { unfiled?: boolean } | undefined)?.unfiled) await markUnfiled(ctx, result.document.id, 'upload');
    return { results: [result] };
  });
  app.delete('/api/documents/uploads/:id', async (request, reply) => { await cancelUpload(await requireMember(request), id.parse(request.params).id); return reply.code(204).send(); });

  // ----- Scan -----
  app.post('/api/documents/scan', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.create');
    const { fields, files } = await pictures(request);
    const document = await saveScan(ctx, { name: fields.name ?? 'Scan', pages: numbered(files, 'page'), originals: numbered(files, 'original'), fields });
    reply.code(201);
    return document;
  });

  // ----- Thumbnails and previews -----
  app.get('/api/documents/:id/thumbnail', async (request, reply) => {
    const ctx = await requireMember(request);
    const { image, wanted } = await thumbnailOf(ctx, id.parse(request.params).id);
    if (!image) return reply.code(204).header('x-thumbnail-wanted', wanted ? '1' : '0').send();
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=3600').send(image);
  });
  app.put('/api/documents/:id/thumbnail', async (request, reply) => {
    const ctx = await requireMember(request);
    const { files } = await pictures(request);
    const picture = files.get('picture');
    if (!picture || picture.length > 2_000_000) throw badRequest('Send one small picture.');
    await keepThumbnail(ctx, id.parse(request.params).id, picture);
    return reply.code(204).send();
  });
  app.get('/api/documents/:id/view', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ reason: z.string().max(300).optional() }).parse(request.query);
    const doc = await getDocument(ctx, id.parse(request.params).id);
    if (doc.sensitive && !q.reason?.trim()) throw Object.assign(new Error('Enter why you’re opening this sensitive document. Your reason is recorded.'), { statusCode: 428 });
    if (doc.sensitive) await assertProvenLately(request);
    const html = await officeView(doc.mime, await readBlob(ctx.agency.id, doc.sha256));
    await logAccess(ctx, doc, 'view', 'Opened as a preview', q.reason?.trim());
    return { html };
  });

  // ----- Redaction: one picture per redacted page, drawn by the person's browser -----
  app.post('/api/documents/:id/redact', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.create');
    const { files } = await pictures(request);
    const pages = new Map<number, Buffer>([...files].filter(([k]) => /^page\d+$/.test(k)).map(([k, v]) => [Number(k.slice(4)), v]));
    reply.code(201);
    return redact(ctx, id.parse(request.params).id, pages);
  });

  // ----- Unfiled -----
  app.get('/api/documents/cover-sheet', async (request, reply) => {
    const ctx = await requireMember(request);
    const q = z.object({ member: z.string().uuid(), category: z.string().max(60) }).parse(request.query);
    const pdf = await coverSheet(ctx, q.member, q.category);
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition('Cover sheet.pdf', true)).header('cache-control', 'no-store').send(Buffer.from(pdf));
  });
  // Stands in for a fax service and a mail gateway while neither is connected. Never open on the production server.
  app.post('/api/documents/intake/test', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    if (env.NODE_ENV === 'production') throw notFound('Page');
    const { fields, files } = await pictures(request);
    const [name, data] = [...files][0] ?? [];
    if (!name || !data) throw badRequest('Choose a file.');
    reply.code(201);
    const source = z.enum(['fax', 'email', 'dictation']).parse(fields.source ?? 'fax');
    return receiveFile(ctx, { name: fields.name ?? 'Received.pdf', data, source, sender: fields.sender ?? null });
  });

  // ----- Outside people. No account, no names, rate limited. -----
  const opening = z.object({ password: z.string().max(200).optional(), guest: z.string().max(200).optional() });
  app.post<{ Params: { token: string } }>('/api/public/files/:token/code', async (request) => {
    throttle(request);
    return sendGuestCode(await openLink(request.params.token, 'view'), z.object({ email: z.string().trim().email('Type your complete email address.').max(200) }).parse(request.body).email);
  });
  app.post<{ Params: { token: string } }>('/api/public/files/:token/confirm', async (request) => {
    throttle(request);
    const body = z.object({ email: z.string().trim().email('Type your complete email address.').max(200), code: z.string().trim().min(1, 'Code is required.').max(12) }).parse(request.body);
    return checkGuestCode(await openLink(request.params.token, 'view'), body.email, body.code);
  });
  app.post<{ Params: { token: string } }>('/api/public/files/:token', async (request) => {
    throttle(request);
    const link = await openLink(request.params.token, 'view');
    const { guest, password } = opening.parse(request.body ?? {});
    const who = await checkGuest(link, guest);
    checkPassword(link, password);
    const doc = await sharedDocument(link);
    return { agency: link.agency_name, name: doc.name, mime: doc.mime, can_download: !link.no_download, expires_at: link.expires_at, for: who?.email ?? null };
  });
  app.post<{ Params: { token: string } }>('/api/public/files/:token/content', async (request, reply) => {
    throttle(request);
    const link = await openLink(request.params.token, 'view');
    const { guest, password } = opening.parse(request.body ?? {});
    const who = await checkGuest(link, guest);
    checkPassword(link, password);
    const doc = await sharedDocument(link);
    let data = await readBlob(link.agency_id, doc.sha256);
    if (link.watermark) data = await watermarked(data, doc.mime, `${who?.email ?? `${link.agency_name} · shared copy`} · ${dayIn(link.timezone, now())}`);
    await recordOpen(link, request.ip, who);
    return reply.header('content-type', doc.mime).header('content-disposition', disposition(doc.name, true)).header('cache-control', 'private, no-store').send(data);
  });
  // A scanner's folder, or a fax or mail service, with its own key.
  app.post('/api/public/scans', { bodyLimit: MAX_FILE_BYTES }, async (request, reply) => {
    throttle(request);
    const { ctx, keyId, source, name } = await openIntakeKey(request.headers.authorization);
    if (!request.isMultipart()) throw badRequest('Send the file as a form upload.');
    let sender: string | null = null; const documents: Array<{ id: string; number: string | null; filed: boolean }> = [];
    for await (const part of request.parts({ limits: { files: 10, fileSize: MAX_FILE_BYTES } })) {
      if (part.type !== 'file') { if (part.fieldname === 'sender') sender = String(part.value).slice(0, 120); continue; }
      const data = await part.toBuffer();
      const { document, filed } = await receiveFile(ctx, { name: cleanName(part.filename || 'Scan.pdf'), data, source, sender: sender ?? name });
      documents.push({ id: document.id, number: document.number, filed });
    }
    if (!documents.length) throw badRequest('Send at least one file.');
    await countIntake(keyId, documents.length);
    reply.code(201);
    return { received: documents.length, documents };
  });
  app.get<{ Params: { token: string } }>('/api/public/uploads/:token', async (request) => {
    throttle(request);
    const link = await openLink(request.params.token, 'request');
    return { agency: link.agency_name, title: link.title, expires_at: link.expires_at, max_bytes: librarySettings(link).max_file_mb * 1024 * 1024 };
  });
  app.post<{ Params: { token: string } }>('/api/public/uploads/:token', async (request, reply) => {
    throttle(request);
    const link = await openLink(request.params.token, 'request');
    if (!request.isMultipart()) throw badRequest('Choose a file to upload.');
    const received: Array<{ name: string; received: Received }> = [];
    try {
      for await (const part of request.parts({ limits: { files: 10, fileSize: MAX_FILE_BYTES } })) if (part.type === 'file') received.push({ name: part.filename || 'Upload', received: await receive(part.file) });
      if (!received.length) throw badRequest('Choose a file to upload.');
      const { ctxForUser } = await import('../reports/store.js');
      const ctx: Ctx | null = await ctxForUser(link.agency_id, link.created_by);
      if (!ctx) throw badRequest('This link is not valid anymore. Ask the person who sent it for a new one.');
      const asked = link.todo_id ? await askedFor(ctx, link.todo_id) : null;
      let answer: { name: string; mime: string; size: number; sha256: string; document_id: string } | null = null;
      for (const file of received) {
        const type = assertAllowedType(ctx, file.name, file.received.head);
        const kept = await keepBlob(link.agency_id, file.received, type.mime, file.name);
        const { createDocument } = await import('./files.js');
        // Filed where the link points, as supplied by the other person; it waits there for staff to check it.
        const document = asked ? await fileAnswer(ctx, asked, { ...kept, name: file.name, mime: type.mime }) : await createDocument(ctx, {
          ...kept, name: file.name, mime: type.mime, source: link.member_id ? 'member_supplied' : 'file_request', description: `Sent in for: ${link.title}`, tags: link.member_id ? ['member reported'] : [],
          ...(link.member_id ? { memberId: link.member_id, links: [{ object: 'member', recordId: link.member_id }] } : { folderId: link.target_id }),
        });
        answer ??= { name: document.name, mime: type.mime, size: kept.size, sha256: kept.sha256, document_id: document.id };
        await audit(link, document.id, request.ip);
        await tellWatchers(link.agency_id, document.id, 'upload', null).catch(logFailure('Folder notices'));
      }
      await query(`update doc_public_link set uploads = uploads + $2, last_used_at = $3 where id = $1`, [link.id, received.length, now()]);
      if (link.todo_id && answer) await answerFromLink(ctx, link.todo_id, answer);
      const { notifyUsers } = await import('../scheduling/notify.js');
      await notifyUsers(link.agency_id, [link.created_by], { kind: 'action', title: 'A requested document was uploaded', link: link.member_id ? `/o/member/${link.member_id}` : `/documents?folder=${link.target_id}` });
      reply.code(201);
      return { received: received.length };
    } finally {
      for (const file of received) await discard(file.received);
    }
  });
}

async function audit(link: { agency_id: string }, documentId: string, ip: string) {
  const { audit: write } = await import('../../platform/audit.js');
  await write({ agencyId: link.agency_id, userId: null, userName: 'Upload link', action: 'document_upload', object: 'document', recordId: documentId, summary: 'Uploaded through an upload link', ip });
}
