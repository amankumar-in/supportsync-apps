// Routes for templates: the merge-field picker, live preview, making a letter, PDF form mappings,
// and the drafts a person checks before a filled form is finished.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { assertCan, requireMember, type Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { updateRecord } from '../../platform/engine.js';
import { assertSubject } from './files.js';
import './letter-starters.js';
import './template-drafts.js';
import { disposition } from './http-files.js';
import { fieldNames, mergeCatalog } from './merge.js';
import { TRANSFORMS } from './pdf.js';
import { FILTERS } from './template.js';
import { createDraft, createStarterContent, draftDetail, finalizeDraft, formControls, generateLetter, getTemplate, listDrafts, previewText, rejectDraft, renderLetter, reviseDraft, saveMapping } from './templates.js';

const subject = z.object({ member_id: z.string().uuid().nullable().optional(), episode_id: z.string().uuid().nullable().optional(), object: z.string().nullable().optional(), record_id: z.string().uuid().nullable().optional() });
async function toSubject(ctx: Ctx, s: z.infer<typeof subject>) {
  const about = { memberId: s.member_id ?? null, episodeId: s.episode_id ?? null, object: s.object ?? null, recordId: s.record_id ?? null }; await assertSubject(ctx, about); return about;
}

export async function templateRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { object?: string } }>('/api/documents/merge-fields', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_template.view');
    return { groups: await mergeCatalog(ctx, request.query.object), formats: Object.keys(FILTERS), transforms: [...TRANSFORMS] };
  });

  app.post('/api/documents/templates/preview', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_template.view');
    const body = subject.extend({ body: z.string().max(200_000), sample: z.boolean().optional(), marked: z.boolean().optional(), language: z.string().max(40).nullable().optional() }).parse(request.body);
    const p = await previewText(ctx, body.body, { ...await toSubject(ctx, body), language: body.language ?? null }, body.sample, body.marked);
    // A gap is marked with the name of what belongs there.
    let text = p.text; for (const path of new Set([...p.text.matchAll(/\[\[([^\]]+)\]\]/g)].map((m) => m[1]!))) text = text.replaceAll(`[[${path}]]`, `[${(await fieldNames(ctx, [path]))[0]}]`);
    return { ...p, text, missing: await fieldNames(ctx, p.missing), held: await Promise.all(p.held.map(async (h) => ({ ...h, field: (await fieldNames(ctx, [h.field]))[0]! }))) };
  });

  app.post('/api/documents/templates/preview-pdf', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_template.view');
    const body = subject.extend({ body: z.string().max(200_000), name: z.string().max(200).optional(), font_size: z.number().min(9).max(18).optional(), sample: z.boolean().optional() }).parse(request.body);
    const { pdf } = await renderLetter(ctx, { name: body.name || 'Preview', body: body.body, font_size: body.font_size ?? null, version: 0 }, await toSubject(ctx, body), true, body.sample);
    return reply.header('content-type', 'application/pdf').header('content-disposition', disposition('Preview.pdf', true)).header('cache-control', 'no-store').send(Buffer.from(pdf));
  });

  app.get<{ Params: { id: string } }>('/api/documents/templates/:id/versions', async (request) => {
    const ctx = await requireMember(request);
    const template = await getTemplate(ctx, request.params.id);
    const versions = await query(`select v.version, v.created_at, v.created_by, u.name as created_by_name, v.snapshot from doc_template_version v left join "user" u on u.id = v.created_by where v.agency_id = $1 and v.template_id = $2 order by v.version desc`, [ctx.agency.id, template.id]);
    return { versions };
  });

  /** Brings back an earlier version's wording. That is itself a new version; nothing is lost. */
  app.post<{ Params: { id: string; version: string } }>('/api/documents/templates/:id/versions/:version/restore', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_template.edit');
    const template = await getTemplate(ctx, request.params.id);
    const [old] = await query<{ snapshot: Record<string, unknown> }>(`select snapshot from doc_template_version where agency_id = $1 and template_id = $2 and version = $3`, [ctx.agency.id, template.id, Number(request.params.version)]);
    if (!old) throw notFound('Version');
    const { blank_sha256: _a, mapping_version: _b, name: _c, kind: _d, ...values } = old.snapshot;
    return updateRecord(ctx, 'document_template', template.id, values);
  });

  app.post<{ Params: { id: string } }>('/api/documents/templates/:id/generate', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = subject.extend({ folder_id: z.string().uuid().nullable().optional(), name: z.string().max(160).optional(), sensitive: z.boolean().optional(), without_held: z.boolean().optional(), text: z.string().max(200_000).optional() }).parse(request.body ?? {});
    reply.code(201);
    return generateLetter(ctx, request.params.id, { ...await toSubject(ctx, body), folderId: body.folder_id ?? null, name: body.name, sensitive: body.sensitive, withoutHeld: body.without_held, text: body.text });
  });

  // ----- PDF forms -----
  app.get<{ Params: { id: string } }>('/api/documents/forms/:id/controls', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'document_template.view');
    return formControls(ctx, request.params.id);
  });

  app.put<{ Params: { id: string } }>('/api/documents/templates/:id/mapping', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ mapping: z.array(z.record(z.string(), z.unknown())) }).parse(request.body);
    return saveMapping(ctx, request.params.id, body.mapping);
  });

  app.post<{ Params: { id: string } }>('/api/documents/templates/:id/drafts', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = subject.extend({ folder_id: z.string().uuid().nullable().optional() }).parse(request.body ?? {});
    if (!body.member_id && !body.record_id && !body.episode_id) throw badRequest('Choose the member this form is for.');
    reply.code(201);
    return createDraft(ctx, request.params.id, { ...await toSubject(ctx, body), folderId: body.folder_id ?? null });
  });

  app.get<{ Querystring: { status?: string; member?: string; template?: string } }>('/api/documents/drafts', async (request) => {
    const ctx = await requireMember(request);
    return { drafts: await listDrafts(ctx, { status: request.query.status, memberId: request.query.member, templateId: request.query.template }) };
  });

  app.get<{ Params: { id: string } }>('/api/documents/drafts/:id', async (request) => {
    const ctx = await requireMember(request);
    return draftDetail(ctx, request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/documents/drafts/:id/revise', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ entries: z.record(z.string(), z.union([z.string().max(4000), z.boolean()])).optional(), attest: z.array(z.string()).optional(), unattest: z.array(z.string()).optional() }).parse(request.body);
    reply.code(201);
    return reviseDraft(ctx, request.params.id, body);
  });

  app.post<{ Params: { id: string } }>('/api/documents/drafts/:id/finalize', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ note: z.string().max(1000).optional(), accept_blanks: z.boolean().optional(), reviewed: z.literal(true, { error: 'Confirm that you checked every page of the draft.' }) }).parse(request.body);
    return finalizeDraft(ctx, request.params.id, { note: body.note, acceptBlanks: body.accept_blanks });
  });

  app.post<{ Params: { id: string } }>('/api/documents/drafts/:id/reject', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ reason: z.string().max(1000) }).parse(request.body);
    return rejectDraft(ctx, request.params.id, body.reason);
  });

  app.post('/api/documents/starter', async (request) => {
    const ctx = await requireMember(request);
    return createStarterContent(ctx);
  });
}
