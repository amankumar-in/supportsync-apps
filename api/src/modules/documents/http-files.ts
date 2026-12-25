// Routes for files: browsing, upload, preview and download, versions, links to records, folders,
// trash, bulk actions, the required-document checklist, storage use and settings.
import { getObject } from '../../platform/registry.js';
import { auditorClause } from '../../platform/auditor-scope.js';
import { marked, markLine } from '../../platform/print-marks.js';
import { settingWords } from '../../lib/words.js';
import { placeOf } from '../../platform/sensitive.js';
import { assertProvenLately } from '../security/signing.js';
import { publicFormat } from '../export/export-format.js';
import { lockedFile, startExportJobs } from '../export/agency-export.js';
import '../export/closing-agency.js';
import { env } from '../../env.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { listViews } from '../../platform/saved-views.js';
import { now } from '../../lib/clock.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, notFound, ifMissing } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, deleteRecord, labelsOf, RESTRICTED, updateRecord } from '../../platform/engine.js';
import { DEFAULT_SETTINGS, documentSettings } from './esign.js';
import { faxAdapter } from './fax.js';
import {
  addVersion, allFolders, assertRecordAccess, assertTakesAway, blockedFolderIds, documentActivity, documentLinks, getDocument, linkDocument, listDocuments, listVersions, logAccess,
  memberChecklist, restoreDocument, restoreVersion, storageUsage, trashDocument, unlinkDocument, updateDocument, type DocumentRow, type ListQuery, CURRENT_COPY, searchableText } from './files.js';
import { ALLOWED_TYPES, cleanName, discard, keepBlob, MAX_FILE_BYTES, readBlob, receive, tooLarge, virusScanner, type Received } from './storage.js';
import { canReadPdfText } from './text.js';
import { assertLevel, atLeast, folderAccess, hiddenFolderIds } from './access.js';
import { markUnfiled, mayFile } from './intake.js';
import { librarySettings } from './library-settings.js';
import { lockOf } from './library.js';
import { openTarget } from './sharing.js';
import { refuseLeaving } from '../../platform/holds.js';
import { watermarked } from './public-files.js';
import { assertAllowedType, storeUpload, uploadHome } from './uploads.js';
import { agencyAudience, proposeOwners } from './owner.js';
import { buildZip, uniqueNames } from './zip.js';

const flag = z.enum(['1', 'true', '0', 'false']).optional().transform((v) => v === '1' || v === 'true');
const listSchema = z.object({ within: z.string().uuid().optional(),
  folder: z.string().optional(), q: z.string().max(200).optional(), category: z.string().optional(), tag: z.string().optional(), kind: z.string().optional(), member: z.string().uuid().optional(),
  object: z.string().optional(), record: z.string().uuid().optional(), view: z.enum(['folder', 'all', 'recent', 'starred', 'mine', 'shared', 'expiring', 'trash']).optional(), owner: z.string().max(80).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), type: z.string().optional(), signature: z.string().optional(),
  sensitive: flag, sort: z.string().optional(), dir: z.enum(['asc', 'desc']).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(500).optional(),
});

const patchSchema = z.strictObject({
  name: z.string().min(1, 'Give the file a name.').max(200).optional(), folder_id: z.string().uuid().nullable().optional(), category: z.string().max(60).nullable().optional(), description: z.string().max(4000).nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(30).optional(), sensitive: z.boolean().optional(), expires_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), document_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  starred: z.boolean().optional(), member_id: z.string().uuid().nullable().optional(), owner_id: z.string().nullable().optional(), custom: z.record(z.string(), z.unknown()).optional(),
});

/** RFC 5987 download name, so names with accents or spaces arrive intact. */
export function disposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

interface Upload { fields: Record<string, string>; files: Array<{ name: string; received: Received }> }

/** Reads a multipart request: text fields into a map, each file into a temporary file with its hash. */
async function readUpload(request: FastifyRequest): Promise<Upload> {
  if (!request.isMultipart()) throw badRequest('Choose a file to upload.');
  const upload: Upload = { fields: {}, files: [] };
  try {
    for await (const part of request.parts()) {
      if (part.type === 'file') upload.files.push({ name: part.filename || 'Untitled', received: await receive(part.file) });
      else if (typeof part.value === 'string') upload.fields[part.fieldname] = part.value;
    }
  } catch (error) {
    for (const file of upload.files) await discard(file.received);
    const code = (error as { code?: string }).code;
    if (code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge(MAX_FILE_BYTES / 1024 / 1024);
    if (code === 'FST_FILES_LIMIT') throw badRequest('Upload up to 10 files at a time.');
    throw error;
  }
  return upload;
}

const dateField = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

/** The copies a document took the place of, or the one that took its place, as far as this person may see them. */
async function copies(ctx: Ctx, of: string | null, id: string | null) {
  const ids = id ? [id] : of ? (await query<{ id: string }>(`select id from o_document where agency_id = $1 and superseded_by_id = $2 and deleted_at is null limit 50`, [ctx.agency.id, of])).map((r) => r.id) : [];
  return ids.length ? (await listDocuments(ctx, { ids, sort: 'created_at' })).documents.map((d) => ({ id: d.id, number: d.number, name: d.name, created_at: d.created_at })) : [];
}

export async function fileRoutes(app: FastifyInstance) {
  // ----- Overview: folders, counts, limits -----
  app.get('/api/documents/overview', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.view');
    const folders = await allFolders(ctx.agency.id);
    const blocked = blockedFolderIds(ctx, folders); const hidden = hiddenFolderIds(ctx, folders);
    // An outside auditor is told of no file outside the approval, also not as a number or a tag.
    const audited = (values: unknown[]) => (ctx.auditor ? ` and ${auditorClause(getObject('document')!, ctx.auditor, (v) => `$${values.push(v)}`, 'd')}` : '');
    const counted: unknown[] = [ctx.agency.id];
    const counts = await query<{ folder_id: string | null; count: number }>(`select folder_id, count(*)::int as count from o_document d where agency_id = $1 and deleted_at is null and ${CURRENT_COPY} ${ctx.can('phi.sensitive') ? '' : 'and coalesce(sensitive, false) = false'}${audited(counted)} group by folder_id`, counted);
    const byFolder = new Map(counts.map((c) => [c.folder_id, c.count]));
    const roles = await query<{ id: string; name: string }>(`select id, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]);
    const teams = await query<{ id: string; name: string }>(`select id, name from team where agency_id = $1 order by name`, [ctx.agency.id]);
    const [unfiled] = mayFile(ctx) ? await query<{ n: number }>(`select count(*)::int as n from doc_intake i join o_document d on d.id = i.document_id and d.deleted_at is null where i.agency_id = $1 and (i.filed_at is null or i.needs_check)${ctx.can('phi.sensitive') ? '' : ' and coalesce(d.sensitive, false) = false'}`, [ctx.agency.id]) : [];
    const colors = await query<{ tag: string; color: string }>(`select tag, color from doc_tag_color where agency_id = $1`, [ctx.agency.id]);
    const tagged: unknown[] = [ctx.agency.id];
    const tags = await query<{ tag: string; count: number }>(`select tag, count(*)::int as count from o_document d, unnest(coalesce(d.tags, '{}')) tag where d.agency_id = $1 and d.deleted_at is null ${ctx.can('phi.sensitive') ? '' : 'and coalesce(d.sensitive, false) = false'}${audited(tagged)} group by tag order by 2 desc limit 60`, tagged);
    const scanner = virusScanner();
    return {
      // An outside auditor gets no figure, folder or tag of the agency's own files.
      folders: (ctx.auditor ? [] : folders).filter((f) => !hidden.has(f.id)).map(({ grants, ...f }) => ({ ...f, shared: grants.length > 0, level: folderAccess(ctx, folders, f.id).level, adds: folderAccess(ctx, folders, f.id).adds, count: blocked.has(f.id) ? 0 : byFolder.get(f.id) ?? 0 })),
      usage: ctx.auditor ? null : await storageUsage(ctx), roles, teams: ctx.auditor ? [] : teams, tags: ctx.auditor ? [] : tags, tag_colors: ctx.auditor ? [] : colors, unfiled: mayFile(ctx) ? unfiled?.n ?? 0 : null, library: librarySettings(ctx.agency),
      limits: { maxBytes: librarySettings(ctx.agency).max_file_mb * 1024 * 1024, maxFiles: 10, types: Object.keys(ALLOWED_TYPES).filter((t) => !librarySettings(ctx.agency).blocked_types.includes(t)), scanner: { connected: scanner.connected, label: scanner.connected ? `Files are checked by ${scanner.name}` : 'No virus scanner is connected. Files are not checked for viruses.' }, pdfText: await canReadPdfText() },
      settings: documentSettings(ctx.agency), fax: faxAdapter().status(),
    };
  });

  app.get('/api/documents', async (request) => {
    const ctx = await requireMember(request);
    const q = listSchema.parse(request.query);
    if (q.object && q.record) await assertRecordAccess(ctx, q.object, q.record);
    if (q.member) await assertRecordAccess(ctx, 'member', q.member);
    if (q.view === 'trash' && !ctx.can('document.delete') && !ctx.can('data.restore')) throw forbidden('Your role does not allow you to open the trash.');
    const view = q.view ?? (q.q || q.category || q.tag || q.kind || q.type || q.signature || q.sensitive || q.object || q.member || q.owner || q.within || q.from || q.to ? 'all' : 'folder');
    const input: ListQuery = {
      q: q.q, category: q.category, tag: q.tag, kind: q.kind, memberId: q.member, object: q.object, recordId: q.record, fileType: q.type, signature: q.signature, sensitive: q.sensitive || undefined,
      sort: q.sort, dir: q.dir, page: q.page, pageSize: q.pageSize, viaRecord: Boolean((q.object && q.record) || q.member),
      shared: view === 'shared', ownerId: q.owner, within: q.within, from: q.from, to: q.to, inFolder: view === 'folder', folderId: q.folder && isUuid(q.folder) ? q.folder : null, trash: view === 'trash', recent: view === 'recent', starred: view === 'starred', mine: view === 'mine', expiring: view === 'expiring',
    };
    if (view === 'folder' && input.folderId && hiddenFolderIds(ctx, await allFolders(ctx.agency.id)).has(input.folderId)) throw forbidden('Your role cannot open this folder.');
    return listDocuments(ctx, input);
  });

  // ----- Upload -----
  app.post('/api/documents/upload', async (request, reply) => {
    const ctx = await requireMember(request);
    // Who may add what is decided by `uploadHome`: a proof on a record one may change needs no right to add documents.
    const { fields, files } = await readUpload(request);
    try {
      if (!files.length) throw badRequest('Choose a file to upload.');
      await uploadHome(ctx, fields);
      const results = [];
      for (const file of files) {
        const result = await storeUpload(ctx, file, fields);
        if (fields.unfiled === 'true' && result.document) await markUnfiled(ctx, result.document.id, 'upload');
        results.push(result);
      }
      reply.code(results.some((r) => r.status === 'uploaded' || r.status === 'new_version') ? 201 : 200);
      return { results };
    } catch (error) {
      for (const file of files) await discard(file.received);
      throw error;
    }
  });

  /** Asked before files are added: the member each one points to, and who can open it as the agency's own. Nothing is kept. */
  app.post('/api/documents/owner', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.create');
    const { fields, files } = await readUpload(request);
    try {
      const folderId = z.string().uuid().safeParse(fields.folder_id).data ?? null;
      return { agency: await agencyAudience(ctx, folderId), files: await proposeOwners(ctx, files) };
    } finally {
      for (const file of files) await discard(file.received);
    }
  });

  /** Tells whether a file someone holds is the same as one on file (by fingerprint), without storing it. */
  app.post('/api/documents/verify', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.view');
    const { files } = await readUpload(request);
    for (const file of files) await discard(file.received);
    if (!files.length) throw badRequest('Choose a file to check.');
    const sha256 = files[0]!.received.sha256;
    const versions = await query<{ document_id: string; version: number }>(`select document_id, version from doc_version where agency_id = $1 and sha256 = $2`, [ctx.agency.id, sha256]);
    const matches = [];
    for (const version of versions) {
      const doc = await getDocument(ctx, version.document_id, { deleted: true }).catch(ifMissing(null));
      if (doc) matches.push({ id: doc.id, name: doc.name, number: doc.number, version: version.version, current: doc.version === version.version, kind: doc.kind, locked: Boolean(doc.locked) });
    }
    return { sha256, matches };
  });

  // ----- One document -----
  app.get<{ Params: { id: string } }>('/api/documents/:id', async (request) => {
    const ctx = await requireMember(request);
    const document = await getDocument(ctx, request.params.id, { deleted: true });
    const [versions, links, requests, sends, drafts, earlier, newer] = await Promise.all([
      listVersions(ctx, document.id), documentLinks(ctx, document.id),
      ctx.can('signature_request.view') ? query(`select id, number, title, status, progress, sent_at, completed_at, signed_document_id from o_signature_request where agency_id = $1 and deleted_at is null and (document_id = $2 or signed_document_id = $2) order by created_at desc`, [ctx.agency.id, document.id]) : [],
      ctx.can('document_send.view') ? query(`select id, number, destination, route, status, sent_at, sent_by, ack_reference, proof_document_id, document_version from o_document_send where agency_id = $1 and deleted_at is null and document_id = $2 order by sent_at desc`, [ctx.agency.id, document.id]) : [],
      query(`select id, version, status, template_id from doc_draft where agency_id = $1 and (document_id = $2 or final_document_id = $2) order by created_at desc limit 5`, [ctx.agency.id, document.id]),
copies(ctx, document.id, null), copies(ctx, null, document.superseded_by_id),
    ]);
    const [member] = document.member_id && ctx.can('member.view') ? await query<{ name: string }>(`select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) as name from o_member where id = $1 and agency_id = $2`, [document.member_id, ctx.agency.id]) : [];
    const level = document.deleted_at ? 'viewer' : (await openTarget(ctx, { type: 'file', id: document.id })).level;
    // The final copy of a plan form says which edition it is and leads to that form, where a correction is made (FORM-147, FORM-148).
    const [planForm] = ctx.can('plan_form.view') ? await query<{ id: string; edition: string | null; version: number; status: string; by_hand: boolean }>(`select id, nullif(form_number, '') as edition, coalesce(version, 1)::int as version, status, form_set = 'by_hand' as by_hand from o_plan_form where agency_id = $1 and final_document_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, document.id]) : [];
    return { document: { ...document, member_name: member?.name ?? null }, versions, links, requests, sends, drafts, earlier, newer: newer[0] ?? null, lock: await lockOf(ctx, document.id), level, planForm: planForm ?? null };
  });

  app.patch<{ Params: { id: string } }>('/api/documents/:id', async (request) => {
    const ctx = await requireMember(request);
    return updateDocument(ctx, request.params.id, patchSchema.parse(request.body));
  });

  app.delete<{ Params: { id: string } }>('/api/documents/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ reason: z.string().max(500).optional() }).parse(request.body ?? {});
    await trashDocument(ctx, request.params.id, body.reason);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/documents/:id/restore', async (request) => {
    const ctx = await requireMember(request);
    return restoreDocument(ctx, request.params.id);
  });

  const sendContent = async (ctx: Ctx, request: FastifyRequest<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>, reply: FastifyReply) => {
    const q = z.object({ version: z.coerce.number().int().min(1).optional(), download: flag, neutral: flag, reason: z.string().max(300).optional(), print: flag }).parse(request.query);
    const doc = await getDocument(ctx, request.params.id, { deleted: true });
    const looksOnly = !doc.deleted_at && !atLeast((await openTarget(ctx, { type: 'file', id: doc.id })).level, 'viewer');
    if (looksOnly && (q.download || q.print)) await assertTakesAway(ctx, doc);
    // Sensitive files are opened only with a stated reason, which is kept in the audit trail.
    if (doc.sensitive && !q.reason?.trim()) throw new HttpError(428, 'reason_required', 'Enter why you’re opening this sensitive document. Your reason is recorded.');
    if (doc.sensitive) await assertProvenLately(request);
    let file = { sha256: doc.sha256, mime: doc.mime, name: doc.name, version: doc.version };
    if (q.version && q.version !== doc.version) {
      const [old] = await query<{ sha256: string; mime: string; name: string; version: number }>(`select sha256, mime, name, version from doc_version where agency_id = $1 and document_id = $2 and version = $3`, [ctx.agency.id, doc.id, q.version]);
      if (!old) throw notFound('Version');
      file = old;
    }
    if (q.download && !ctx.can('document.view')) throw forbidden();
    let data = await readBlob(ctx.agency.id, file.sha256);
    // What a previewer sees carries their name, so that a picture of the screen says whose it was.
    if (looksOnly && (file.mime === 'application/pdf' || file.mime.startsWith('image/'))) data = await watermarked(data, file.mime, `${ctx.user.name} · ${agencyToday(ctx)}`);
    if (q.print && !looksOnly && file.mime === 'application/pdf') data = await marked(data, markLine(ctx, 'Printed'), Boolean(doc.kind === 'signed'));
    await logAccess(ctx, doc, q.print ? 'print' : q.download ? 'download' : 'view', `${q.print ? 'Printed' : q.download ? 'Downloaded' : 'Opened'} version ${file.version}`, q.reason?.trim());
    // "Neutral" names carry no member's name, for files that will be uploaded to a plan's portal.
    const name = q.neutral ? `${doc.number}${doc.extension ? `.${doc.extension}` : ''}` : file.name;
    return reply.header('content-type', file.mime).header('content-disposition', disposition(name, !q.download)).header('cache-control', 'private, no-store').header('x-document-sha256', file.sha256).header('x-document-access', looksOnly ? 'preview' : 'full').send(data);
  };
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/api/documents/:id/text', async (request) => { const ctx = await requireMember(request); const text = await searchableText(ctx, request.params.id, z.string().max(300).optional().parse(request.query.reason)); if ((await getDocument(ctx, request.params.id, { deleted: true })).sensitive) await assertProvenLately(request); return { text }; });
  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>('/api/documents/:id/content', async (request, reply) => sendContent(await requireMember(request), request, reply));

  app.post<{ Params: { id: string } }>('/api/documents/:id/versions', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.edit');
    const { fields, files } = await readUpload(request);
    try {
      const file = files[0];
      if (!file) throw badRequest('Choose the new version of the file.');
      const doc = await getDocument(ctx, request.params.id);
      const type = assertAllowedType(ctx, file.name, file.received.head);
      if (type.mime !== doc.mime && !(fields.allow_type_change === 'true')) throw badRequest(`The new version is a different file type (${type.extension.toUpperCase()}) from the current one (${(doc.extension ?? '').toUpperCase()}). Upload it as a new document, or confirm the change.`);
      const kept = await keepBlob(ctx.agency.id, file.received, type.mime, file.name);
      files.shift();
      reply.code(201);
      return await addVersion(ctx, doc.id, { ...kept, mime: type.mime, name: type.mime === doc.mime ? doc.name : cleanName(file.name) }, fields.note?.trim() || null);
    } finally {
      for (const file of files) await discard(file.received);
    }
  });

  app.post<{ Params: { id: string; version: string } }>('/api/documents/:id/versions/:version/restore', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ note: z.string().max(300).optional() }).parse(request.body ?? {});
    return restoreVersion(ctx, request.params.id, Number(request.params.version), body.note?.trim() || null);
  });

  app.get<{ Params: { id: string } }>('/api/documents/:id/activity', async (request) => {
    const ctx = await requireMember(request);
    const doc = await getDocument(ctx, request.params.id, { deleted: true });
    // The access log is for those who audit, and for the person the file belongs to.
    if (!ctx.can('audit.view') && (doc.owner_id ?? doc.created_by) !== ctx.user.id) throw forbidden('Only people with audit trail access can see the access log.');
    return { activity: await documentActivity(ctx, request.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/documents/:id/links', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ object: z.string(), record_id: z.string().uuid() }).parse(request.body);
    await linkDocument(ctx, request.params.id, body.object, body.record_id);
    return { links: await documentLinks(ctx, request.params.id) };
  });

  app.delete<{ Params: { id: string; object: string; record: string } }>('/api/documents/:id/links/:object/:record', async (request) => {
    const ctx = await requireMember(request);
    await unlinkDocument(ctx, request.params.id, request.params.object, request.params.record);
    return { links: await documentLinks(ctx, request.params.id) };
  });

  // ----- Many at once -----
  app.post('/api/documents/bulk', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      ids: z.array(z.string().uuid()).min(1).max(200), action: z.enum(['move', 'tag', 'untag', 'category', 'trash', 'restore', 'star', 'unstar']),
      folder_id: z.string().uuid().nullable().optional(), tag: z.string().min(1).max(40).optional(), category: z.string().max(60).nullable().optional(),
    }).parse(request.body);
    const results: Array<{ id: string; ok: boolean; message?: string }> = [];
    for (const id of body.ids) {
      try {
        if (body.action === 'trash') await trashDocument(ctx, id);
        else if (body.action === 'restore') await restoreDocument(ctx, id);
        else if (body.action === 'move') await updateDocument(ctx, id, { folder_id: body.folder_id ?? null });
        else if (body.action === 'category') await updateDocument(ctx, id, { category: body.category ?? null });
        else if (body.action === 'star' || body.action === 'unstar') await updateDocument(ctx, id, { starred: body.action === 'star' });
        else {
          if (!body.tag) throw badRequest('Type a tag.');
          const doc = await getDocument(ctx, id);
          const tags = new Set(doc.tags ?? []);
          if (body.action === 'tag') tags.add(body.tag); else tags.delete(body.tag);
          await updateDocument(ctx, id, { tags: [...tags] });
        }
        results.push({ id, ok: true });
      } catch (error) {
        results.push({ id, ok: false, message: error instanceof HttpError ? error.message : 'Something went wrong.' });
      }
    }
    return { results };
  });

  app.post('/api/documents/zip', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document.view');
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), reason: z.string().max(300).optional() }).parse(request.body);
    const docs: DocumentRow[] = [];
    for (const id of body.ids) docs.push(await getDocument(ctx, id));
    if (docs.some((d) => d.sensitive) && !body.reason?.trim()) throw new HttpError(428, 'reason_required', 'Some of these documents are sensitive. Enter why you’re downloading them. Your reason is recorded.');
    if (docs.reduce((sum, d) => sum + Number(d.size), 0) > 300 * 1024 * 1024) throw badRequest('These files are more than 300 MB together. Download fewer at a time.');
    const names = uniqueNames(docs.map((d) => d.name));
    const entries = [];
    for (const [index, doc] of docs.entries()) {
      entries.push({ name: names[index]!, data: await readBlob(ctx.agency.id, doc.sha256) });
      await assertTakesAway(ctx, doc);
      await logAccess(ctx, doc, 'download', 'Downloaded in a zip file', body.reason?.trim());
    }
    // The documents keep their bytes and their fingerprints, so who took them stands on a sheet beside them.
    entries.unshift({ name: 'about these files.txt', data: Buffer.from([ctx.agency.name, `Downloaded by ${ctx.user.name}, ${new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'long', timeStyle: 'short' }).format(now())}`, 'Confidential: contains protected health information.', ''].join('\r\n'), 'utf8') });
    const zip = buildZip(entries, now());
    return reply.header('content-type', 'application/zip').header('content-disposition', disposition(`Documents ${agencyToday(ctx)}.zip`, false)).send(zip);
  });

  // ----- Files on a record -----
  app.get<{ Params: { object: string; id: string } }>('/api/documents/record/:object/:id', async (request) => {
    const ctx = await requireMember(request);
    await assertRecordAccess(ctx, request.params.object, request.params.id);
    const list = await listDocuments(ctx, { object: request.params.object, recordId: request.params.id, viaRecord: true, pageSize: 500 });
    const checklist = request.params.object === 'member' ? await memberChecklist(ctx, request.params.id) : [];
    return { ...list, checklist };
  });

  // ----- The agency's data export -----
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') app.addHook('onReady', async () => { startExportJobs(app.log); });
  app.post<{ Params: { id: string; name: string } }>('/api/data-exports/:id/files/:name', async (request, reply) => { const { password } = z.object({ password: z.string().min(12, 'Use at least 12 characters.').max(128) }).parse(request.body ?? {}); const f = await lockedFile(await requireMember(request), z.string().uuid().parse(request.params.id), request.params.name, password, placeOf(request)); return reply.type('application/zip').header('content-disposition', `attachment; filename="${f.name}"`).header('cache-control', 'no-store').send(f.data); });
  app.get('/api/public/export-format', async (_request, reply) => reply.header('cache-control', 'public, max-age=3600').send(publicFormat()));

  // ----- Folders -----
  const folderSchema = z.object({
    name: z.string().trim().min(1, 'Name is required.').max(120), parent_id: z.string().uuid().nullable().optional(), description: z.string().max(500).nullable().optional(),
    color: z.string().max(20).nullable().optional(), starred: z.boolean().optional(),
  });
  // Adding into a folder, or changing one, needs editing access to it (see documents/access.ts).
  const editable = async (ctx: Ctx, folderId: string | null | undefined) => { if (folderId) assertLevel(folderAccess(ctx, await allFolders(ctx.agency.id), folderId).level, 'editor', 'that folder'); };
  app.post('/api/documents/folders', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_folder.create');
    const body = folderSchema.parse(request.body);
    await editable(ctx, body.parent_id);
    reply.code(201);
    return createRecord(ctx, 'document_folder', body);
  });
  app.patch<{ Params: { id: string } }>('/api/documents/folders/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_folder.edit');
    const body = folderSchema.partial().parse(request.body);
    await editable(ctx, request.params.id);
    await editable(ctx, body.parent_id);
    return updateRecord(ctx, 'document_folder', request.params.id, body);
  });
  app.delete<{ Params: { id: string } }>('/api/documents/folders/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_folder.delete');
    await editable(ctx, request.params.id);
    const inside = await query(`select 1 from o_document where agency_id = $1 and folder_id = $2 and deleted_at is null union all select 1 from o_document_folder where agency_id = $1 and parent_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, request.params.id]);
    if (inside.length) throw badRequest('This folder still has files or folders in it. Move or delete them first.');
    await refuseLeaving(ctx.agency.id, request.params.id, null);
    await query(`delete from doc_shortcut where agency_id = $1 and folder_id = $2`, [ctx.agency.id, request.params.id]);
    await deleteRecord(ctx, 'document_folder', request.params.id);
    return reply.code(204).send();
  });

  // ----- Settings -----
  app.put('/api/documents/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({
      signing_expiry_days: z.number().int().min(1).max(365).optional(), reminder_days: z.number().int().min(0).max(30).optional(),
      expiry_notice_days: z.array(z.number().int().min(1).max(365)).max(5).optional(), storage_limit_gb: z.number().min(0).max(100000).optional(),
    }).parse(request.body);
    const current = documentSettings(ctx.agency);
    const next = { ...DEFAULT_SETTINGS, ...current, ...body };
    // Verbal consent stays off until someone records where the plans' acceptance of it is written down.
    await query(`update agency set settings = jsonb_set(settings, '{documents}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed document settings: ${settingWords(Object.keys(body))}`, ip: ctx.ip });
    return next;
  });

  // ----- The generic record routes for documents -----
  // Documents carry rules the generic routes do not know (sensitive files, restricted folders, files that
  // cannot be changed), so every generic route for this record type is answered here instead.
  app.post('/api/o/document/query', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ q: z.string().optional(), page: z.number().optional(), pageSize: z.number().optional(), deleted: z.boolean().optional(), filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).optional() }).parse(request.body ?? {});
    const eq = (field: string) => { const f = body.filters?.find((x) => x.field === field && x.op === 'eq'); return typeof f?.value === 'string' ? f.value : undefined; };
    const list = await listDocuments(ctx, { q: body.q, page: body.page, pageSize: body.pageSize, trash: body.deleted, memberId: eq('member_id'), category: eq('category'), kind: eq('kind'), folderId: eq('folder_id'), inFolder: Boolean(eq('folder_id')) });
    const labels = await labelsOf(ctx, 'document', list.documents);
    return { records: list.documents.map((d, i) => ({ ...d, _name: d.name, _labels: labels[i]! })), total: list.total, page: list.page, pageSize: list.pageSize };
  });
  const lookupDocuments = async (ctx: Ctx, i: { q?: string; limit?: number; ids?: string[]; filters?: Array<{ field: string; op: string; value?: unknown }> }) => {
    if (i.ids) { const named: Array<{ id: string; name: string }> = []; for (const id of i.ids) { const d = await getDocument(ctx, id, { deleted: true }).catch(ifMissing(null)); named.push({ id, name: d?.name ?? RESTRICTED }); } return { options: named }; }
    const member = i.filters?.find((f) => f.field === 'member_id' && f.op === 'eq')?.value;
    const list = await listDocuments(ctx, { q: i.q, pageSize: i.limit ?? 20, sort: 'name', dir: 'asc', memberId: typeof member === 'string' ? member : undefined });
    return { options: list.documents.map((d) => ({ id: d.id, name: d.name })) };
  };
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/o/document/lookup', async (request) => lookupDocuments(await requireMember(request), { q: request.query.q, limit: Math.min(Number(request.query.limit ?? 20) || 20, 50) }));
  app.post('/api/o/document/lookup', async (request) => lookupDocuments(await requireMember(request), z.object({ q: z.string().max(200).optional(), limit: z.number().int().min(1).max(50).optional(), ids: z.array(z.uuid()).max(100).optional(), filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).optional() }).parse(request.body ?? {})));
  // Saved list views for documents. Declared here because "/api/o/document/:id" below would otherwise read "views" as a record.
  app.get('/api/o/document/views', async (request) => {
    const ctx = await requireMember(request);
    return { views: await listViews(ctx, 'document') };
  });
  app.get<{ Params: { id: string } }>('/api/o/document/:id', async (request) => {
    const ctx = await requireMember(request);
    const doc = await getDocument(ctx, request.params.id, { deleted: true });
    return { ...doc, _name: doc.name, _labels: (await labelsOf(ctx, 'document', [doc]))[0]! };
  });
  app.patch<{ Params: { id: string } }>('/api/o/document/:id', async (request) => {
    const ctx = await requireMember(request);
    const doc = await updateDocument(ctx, request.params.id, patchSchema.parse(request.body));
    return { ...doc, _name: doc.name, _labels: (await labelsOf(ctx, 'document', [doc]))[0]! };
  });
  app.delete<{ Params: { id: string } }>('/api/o/document/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    await trashDocument(ctx, request.params.id);
    return reply.code(204).send();
  });
  app.post('/api/o/document', async () => { throw badRequest('To add a document, upload a file on the Documents page.'); });
  app.all('/api/o/document/*', async () => { throw new HttpError(403, 'forbidden', 'Do this on the Documents page, where each file’s access rules apply.'); });
  // Records of what was sent and what was signed are never deleted, only corrected or cancelled.
  for (const object of ['document_send', 'signature_request']) {
    const refuse = async () => { throw badRequest(object === 'document_send' ? 'Records of what was sent are never deleted. Add a note or record the result instead.' : 'Signature requests are never deleted. Cancel the request instead; it stays on file.'); };
    app.delete(`/api/o/${object}/:id`, refuse);
    app.post(`/api/o/${object}/bulk`, refuse);
    app.post(`/api/o/${object}/import`, refuse);
  }
}
