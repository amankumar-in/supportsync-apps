// The assistant's own routes: conversations, asking (answered as a stream), the person's click on a card, stop.
import { fileReport, knowledgeRelease, myReports } from '../modules/guidance/reports.js';
import '../modules/ai/index.js';
import { assertPace } from '../modules/ai/log.js';
import '../platform/rules-why.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { AGENCY_HEADER, requireMember } from '../lib/context.js';
import { now } from '../lib/clock.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { getRecord } from '../platform/engine.js';
import '../modules/assistant/activity.js';
import '../modules/assistant/filled.js';
import { decide, isRunning, publicStep, reportCard, say, stopRun, takeCard, type Event } from '../modules/assistant/run.js';
import { aiText } from '../modules/ai/texts.js';
import { isAway } from '../modules/assistant/away.js';
import { assertAssistant, assistantProblem } from '../modules/assistant/settings.js';
import { SpeechBusy, transcribeLive } from '../modules/visits/speech.js';
import { visitSettings } from '../modules/visits/settings.js';
import { voiceProblem } from '../modules/visits/voice.js';
import { conversationOf, shownOf, type Conversation, type Step } from '../modules/assistant/store.js';
import { audit } from '../platform/audit.js';

/** What of the person's request goes along with the assistant's own requests: who they are and which agency. */
const passed = (request: FastifyRequest): Record<string, string> => Object.fromEntries(['cookie', 'authorization', AGENCY_HEADER, 'x-activity-at', 'x-window', 'user-agent', 'x-forwarded-for'].flatMap((k) => (typeof request.headers[k] === 'string' ? [[k, request.headers[k] as string]] : [])));
const id = z.object({ id: z.uuid() });

/** Checks that fail before the first word are ordinary errors; after that, everything is an event. */
async function stream(request: FastifyRequest, reply: FastifyReply, work: (emit: (e: Event) => void) => Promise<void>): Promise<unknown> {
  let open = false; const emit = (e: Event) => { if (reply.raw.writableEnded || reply.raw.destroyed) return; if (!open) { open = true; reply.hijack(); reply.raw.writeHead(200, { ...Object.fromEntries(Object.entries(reply.getHeaders()).filter(([, v]) => v !== undefined)) as Record<string, string>, 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); } reply.raw.write(`data: ${JSON.stringify(e)}\n\n`); };
  const beat = setInterval(() => { if (open && !reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.write(': \n\n'); }, 15_000);
  try { await work(emit); } catch (error) { if (!open) throw error; request.log.error(error); emit({ type: 'shown', item: { kind: 'error', text: 'Something went wrong. Please try again.' } }); emit({ type: 'done', status: 'failed' }); } finally { clearInterval(beat); }
  if (open) { reply.raw.end(); return reply; } return { ok: true };
}

export async function assistantRoutes(app: FastifyInstance) {
  app.get('/api/assistant', async (request) => {
    const ctx = await requireMember(request); const problem = await assistantProblem(ctx);
    // Sound is turned into words only by the agency's own speech service. No outside service hears it.
    return { problem, /** The AI service does not answer now: the buttons stay and say so. */ away: isAway() ? aiText('away') : null, /** Support access: questions about rules, without files, pages or sound. */ library_only: Boolean(ctx.support), dictation: !problem && !ctx.support && !(await voiceProblem(ctx.agency)), conversations: await query(`select id, title, updated_at from assistant_conversation where agency_id = $1 and user_id = $2 and deleted_at is null order by updated_at desc limit 60`, [ctx.agency.id, ctx.user.id]) };
  });
  app.get('/api/assistant/conversations/:id', async (request) => {
    const ctx = await requireMember(request); const c = await conversationOf(ctx, id.parse(request.params).id); const steps = await query<Step>(`select * from assistant_step where conversation_id = $1 and (effect = 'final' or card is not null) order by created_at`, [c.id]);
    return { id: c.id, title: c.title, running: isRunning(c.id), items: await shownOf(c.id), steps: steps.map(publicStep) };
  });
  app.get('/api/assistant/reports', async (request) => { const ctx = await requireMember(request); return { reports: await myReports(ctx, z.object({ conversation_id: z.uuid() }).parse(request.query).conversation_id), released: await knowledgeRelease() }; });
  app.post('/api/assistant/reports', async (request) => { const ctx = await requireMember(request); const b = z.object({ conversation_id: z.uuid(), kind: z.enum(['wrong', 'gap', 'helpful']), answer: z.string().max(20_000), note: z.string().trim().max(500).default('') }).refine((b) => b.kind === 'helpful' || b.note.length > 0, { message: 'Write what is wrong or missing.', path: ['note'] }).parse(request.body); return fileReport(ctx, { conversationId: b.conversation_id, kind: b.kind, answer: b.answer, note: b.note }); });
  app.post('/api/assistant/say', async (request, reply) => {
    const ctx = await requireMember(request); const b = z.object({ conversation_id: z.uuid().nullish(), text: z.string().trim().min(1, 'Write something first.').max(20_000, 'Use 20,000 characters or fewer.'), about: z.object({ plan: z.string().max(80).nullish(), program: z.string().max(40).nullish() }).nullish(), page: z.object({ path: z.string().max(500).nullish(), title: z.string().max(200).nullish(), /** Marks of the part in use: names and ids only. */ focus: z.string().max(200).regex(/^[a-z_]+=[\w-]+(;[a-z_]+=[\w-]+)*$/).nullish().catch(null) }).nullish(), documents: z.array(z.uuid()).max(5, 'Attach up to 5 files.').optional() }).parse(request.body);
    // Only files the person may open are passed on.
    const files = await Promise.all((ctx.support ? [] : b.documents ?? []).map(async (d) => { const r = await getRecord(ctx, 'document', d); return { id: r.id, name: String(r.name ?? r._name ?? 'File') }; }));
    await assertAssistant(ctx); await assertPace(ctx.agency.id, ctx.user.id); let cid = b.conversation_id ?? null;
    if (!cid) cid = (await query<Conversation>(`insert into assistant_conversation (agency_id, user_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4) returning id`, [ctx.agency.id, ctx.user.id, b.text.replace(/\s+/g, ' ').slice(0, 80), now()]))[0]!.id;
    // Each use during a support access stands in the agency's audit trail, with the number of the access.
    if (ctx.support) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'assistant', summary: 'Asked the assistant about a rule during support access', ip: ctx.ip, userAgent: ctx.userAgent });
    reply.header('x-conversation', cid);
    return stream(request, reply, (emit) => say({ app, headers: passed(request), ctx }, cid, b.text, ctx.support ? null : b.page ?? null, emit, files, b.about ?? null));
  });
  app.addContentTypeParser('audio/l16', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_request, body, done) => done(null, body));
  // Dictation in any text field, and in the assistant's message box: one stretch of speech into words. Neither the sound nor the words are kept.
  app.get('/api/dictation', async (request) => ({ problem: await voiceProblem((await requireMember(request)).agency) }));
  app.post('/api/dictation', async (request) => {
    const ctx = await requireMember(request); const problem = await voiceProblem(ctx.agency); if (problem) throw new HttpError(503, 'speech_off', problem); if (!Buffer.isBuffer(request.body) || request.body.length < 2) throw badRequest('Nothing was recorded.');
    try { return { text: (await transcribeLive(request.body, 'auto', visitSettings(ctx.agency).capture.vocabulary))?.text ?? '' }; } catch (e) { throw new HttpError(503, 'speech_off', e instanceof SpeechBusy ? 'Dictation is busy. Try again in a moment.' : 'Dictation is not connected. Type instead.'); }
  });
  app.post('/api/assistant/steps/:id', async (request, reply) => {
    const ctx = await requireMember(request); const b = z.object({ confirm: z.boolean() }).parse(request.body); const step = id.parse(request.params).id;
    return stream(request, reply, (emit) => decide({ app, headers: passed(request), ctx }, step, b.confirm, emit));
  });
  // A card that the person's own browser runs: it takes the request here, sends it itself, and tells how it ended (run.ts).
  app.post('/api/assistant/steps/:id/take', async (request) => { const ctx = await requireMember(request); const b = z.object({ again: z.boolean().default(false) }).parse(request.body ?? {}); return takeCard(ctx, id.parse(request.params).id, b.again); });
  app.post('/api/assistant/steps/:id/report', async (request, reply) => {
    const ctx = await requireMember(request); const b = z.object({ ok: z.boolean(), told: z.record(z.string().max(60), z.unknown()).default({}) }).parse(request.body); const step = id.parse(request.params).id;
    return stream(request, reply, (emit) => reportCard({ app, headers: passed(request), ctx }, step, b.ok, b.told, emit));
  });
  app.post('/api/assistant/conversations/:id/stop', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); return { stopped: stopRun(c.id) }; });
  app.patch('/api/assistant/conversations/:id', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); const b = z.object({ title: z.string().trim().min(1, 'Name is required.').max(120) }).parse(request.body); await query(`update assistant_conversation set title = $2 where id = $1`, [c.id, b.title]); return { ok: true }; });
  // The person no longer sees it; the record of what was done stays for the audit.
  app.delete('/api/assistant/conversations/:id', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); stopRun(c.id); await query(`update assistant_conversation set deleted_at = $2 where id = $1`, [c.id, now()]); return { ok: true }; });
}
