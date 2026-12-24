// The console's side of the guidance library: add an edition, read what changed, put it in use, record a check.
import { markPlanForReview } from '../platform-console/readiness/review.js';
import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';
import { extractText, getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';
import { replacedBy, tellReaders } from './changed.js';
import { badRequest } from '../../lib/errors.js';
import { assertClean, discard, receive } from '../documents/storage.js';
import { consoleAudit, requireOperator } from '../platform-console/access.js';
import { answerReport, consoleReports } from './reports.js';
import { activateSource, allSources, cancelStart, LABELS, markChecked, ensureLaws, retireSource, sourcePages, stageLink, stageSource, type Label } from './library.js';

const day = z.iso.date(); const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const Meta = z.object({ key: z.string().trim().min(2, 'Key is required.').max(60).regex(/^[A-Za-z0-9._-]+$/, 'Use letters, digits, periods and hyphens.'), title: z.string().trim().min(3, 'Title is required.').max(300), issuer: z.string().trim().min(2, 'Issuer is required.').max(120), label: z.enum(Object.keys(LABELS) as [Label, ...Label[]]), number: text(60), edition: z.string().trim().min(1, 'Edition is required.').max(160), language: z.string().trim().max(40).default('English'), plan: text(80), programs: z.array(z.string().max(40)).max(10).default([]), url: z.url('Enter a web address.').nullish(), checked_on: day.nullish(), check_due: day.nullish(), restricted: z.boolean().default(false), notes: text(1000), landing_page: z.url('Enter a web address.').nullish(), method: text(80) });
const id = z.object({ id: z.uuid() });

export async function guidanceConsoleRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => { await ensureLaws().catch((error: unknown) => app.log.warn({ err: String(error) }, 'The laws of the guidance library could not be listed')); });
  app.get('/api/console/guidance', async (request) => { await requireOperator(request); return { sources: await allSources(), labels: LABELS }; });
  app.get('/api/console/guidance/:id/pages', async (request) => { await requireOperator(request); const q = z.object({ page: z.coerce.number().int().min(1).default(1) }).parse(request.query); return sourcePages(id.parse(request.params).id, q.page, 3, dayIn(null)); });
  app.get('/api/console/guidance/reports', async (request) => { await requireOperator(request); return { reports: await consoleReports() }; });
  app.post('/api/console/guidance/reports/:id', async (request) => { const o = await requireOperator(request, 'readiness.manage'); const b = z.object({ reply: z.string().trim().min(1, 'Answer is required.').max(1000) }).parse(request.body); await answerReport(id.parse(request.params).id, b.reply, o.user.name); await consoleAudit(o, { action: 'guidance.report', area: 'guidance', summary: 'Answered a report about the guidance library' }); return { ok: true }; });
  app.post('/api/console/guidance', async (request, reply) => {
    const o = await requireOperator(request, 'readiness.manage'); const part = await request.file(); if (!part) throw badRequest('Choose the document.');
    const received = await receive(part.file);
    try {
      if (received.truncated) throw badRequest('The file is too large.'); if (received.head.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('Choose a PDF file.'); await assertClean(received);
      const field = (part.fields.meta as { value?: string } | undefined)?.value; let raw: unknown; try { raw = JSON.parse(field ?? '{}'); } catch { throw badRequest('The details could not be read.'); } const meta = Meta.parse(raw);
      const pdf = await getDocumentProxy(new Uint8Array(await readFile(received.tmpPath))).catch(() => { throw badRequest('This PDF could not be opened.'); }); let pages: string[]; let boxes = 0; try { boxes = Object.keys((await pdf.getFieldObjects().catch(() => null)) ?? {}).length; pages = (await extractText(pdf, { mergePages: false })).text; } finally { await pdf.loadingTask.destroy(); }
      const made = await stageSource(meta, { sha256: received.sha256, pages, size: received.size, boxes }, o.user.name); await consoleAudit(o, { action: 'guidance.add', area: 'guidance', summary: `Added ${meta.title}, ${meta.edition}, to the guidance library` }); return reply.code(201).send(made);
    } finally { await discard(received); }
  });
  app.post('/api/console/guidance/links', async (request, reply) => {
    const o = await requireOperator(request, 'readiness.manage'); const meta = Meta.extend({ url: z.url('Enter a web address.') }).parse(request.body); const made = await stageLink(meta, o.user.name); await consoleAudit(o, { action: 'guidance.add', area: 'guidance', summary: `Added the link to ${meta.title} to the guidance library` }); return reply.code(201).send(made);
  });
  app.post('/api/console/guidance/:id/activate', async (request) => { const o = await requireOperator(request, 'readiness.manage'); const { from } = z.object({ from: day.nullish() }).parse(request.body ?? {}); const replaced = await replacedBy(id.parse(request.params).id); const s = await activateSource(id.parse(request.params).id, o.user.name, from); await tellReaders(replaced, s.title, s.starts_on ?? dayIn(DEFAULT_ZONE)); const marked = s.plan ? await markPlanForReview(s.plan, `New edition in use: ${s.title}, ${s.edition}`) : []; await consoleAudit(o, { action: 'guidance.activate', area: 'guidance', summary: `${s.status === 'active' ? 'Put' : `Set to start ${s.starts_on}:`} ${s.title}, ${s.edition}${s.status === 'active' ? ', in use' : ''}${marked.length ? `. Forms to review for ${marked.join(', ')}` : ''}` }); return { source: s, review: marked }; });
  app.post('/api/console/guidance/:id/cancel-start', async (request) => { const o = await requireOperator(request, 'readiness.manage'); await cancelStart(id.parse(request.params).id); await consoleAudit(o, { action: 'guidance.cancel_start', area: 'guidance', summary: 'Took back the start date of a guidance edition' }); return { ok: true }; });
  app.post('/api/console/guidance/:id/retire', async (request) => { const o = await requireOperator(request, 'readiness.manage'); await retireSource(id.parse(request.params).id); await consoleAudit(o, { action: 'guidance.retire', area: 'guidance', summary: 'Took a document out of the guidance library' }); return { ok: true }; });
  app.post('/api/console/guidance/:id/checked', async (request) => { const o = await requireOperator(request, 'readiness.manage'); const b = z.object({ checked_on: day, check_due: day.nullish() }).parse(request.body); await markChecked(id.parse(request.params).id, b.checked_on, b.check_due ?? null); await consoleAudit(o, { action: 'guidance.checked', area: 'guidance', summary: `Checked a guidance document against its publisher on ${b.checked_on}` }); return { ok: true }; });
}
