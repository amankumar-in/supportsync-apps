// The assistant's own routes: conversations, asking (answered as a stream), the person's click on a card, stop.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { AGENCY_HEADER, requireMember } from '../lib/context.js';
import { now } from '../lib/clock.js';
import '../modules/assistant/activity.js';
import '../modules/assistant/filled.js';
import { decide, isRunning, publicStep, say, stopRun, type Event } from '../modules/assistant/run.js';
import { assertAssistant, assistantProblem } from '../modules/assistant/settings.js';
import { conversationOf, shownOf, type Conversation, type Step } from '../modules/assistant/store.js';

/** What of the person's request goes along with the assistant's own requests: who they are and which agency. */
const passed = (request: FastifyRequest): Record<string, string> => Object.fromEntries(['cookie', 'authorization', AGENCY_HEADER, 'x-activity-at', 'user-agent', 'x-forwarded-for'].flatMap((k) => (typeof request.headers[k] === 'string' ? [[k, request.headers[k] as string]] : [])));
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
    return { problem, conversations: await query(`select id, title, updated_at from assistant_conversation where agency_id = $1 and user_id = $2 and deleted_at is null order by updated_at desc limit 60`, [ctx.agency.id, ctx.user.id]) };
  });
  app.get('/api/assistant/conversations/:id', async (request) => {
    const ctx = await requireMember(request); const c = await conversationOf(ctx, id.parse(request.params).id); const steps = await query<Step>(`select * from assistant_step where conversation_id = $1 and effect = 'final' order by created_at`, [c.id]);
    return { id: c.id, title: c.title, running: isRunning(c.id), items: await shownOf(c.id), steps: steps.map(publicStep) };
  });
  app.post('/api/assistant/say', async (request, reply) => {
    const ctx = await requireMember(request); const b = z.object({ conversation_id: z.uuid().nullish(), text: z.string().trim().min(1, 'Write something first.').max(20_000, 'Use 20,000 characters or fewer.'), page: z.object({ path: z.string().max(500).nullish(), title: z.string().max(200).nullish() }).nullish() }).parse(request.body);
    await assertAssistant(ctx); let cid = b.conversation_id ?? null;
    if (!cid) cid = (await query<Conversation>(`insert into assistant_conversation (agency_id, user_id, title, created_at, updated_at) values ($1, $2, $3, $4, $4) returning id`, [ctx.agency.id, ctx.user.id, b.text.replace(/\s+/g, ' ').slice(0, 80), now()]))[0]!.id;
    reply.header('x-conversation', cid).header('access-control-expose-headers', 'x-conversation');
    return stream(request, reply, (emit) => say({ app, headers: passed(request), ctx }, cid, b.text, b.page ?? null, emit));
  });
  app.post('/api/assistant/steps/:id', async (request, reply) => {
    const ctx = await requireMember(request); const b = z.object({ confirm: z.boolean() }).parse(request.body); const step = id.parse(request.params).id;
    return stream(request, reply, (emit) => decide({ app, headers: passed(request), ctx }, step, b.confirm, emit));
  });
  app.post('/api/assistant/conversations/:id/stop', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); return { stopped: stopRun(c.id) }; });
  app.patch('/api/assistant/conversations/:id', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); const b = z.object({ title: z.string().trim().min(1, 'Name is required.').max(120) }).parse(request.body); await query(`update assistant_conversation set title = $2 where id = $1`, [c.id, b.title]); return { ok: true }; });
  // The person no longer sees it; the record of what was done stays for the audit.
  app.delete('/api/assistant/conversations/:id', async (request) => { const c = await conversationOf(await requireMember(request), id.parse(request.params).id); stopRun(c.id); await query(`update assistant_conversation set deleted_at = $2 where id = $1`, [c.id, now()]); return { ok: true }; });
}
