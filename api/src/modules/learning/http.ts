// The server side of the learning site (supportsync.co/learning). Signed-in staff of any agency and SupportSync's own people may use it;
// members of the member website may not. Only a SupportSync administrator changes anything that others see.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { queryAs } from '../../db/client.js';
import { requireUserLocked } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { requireOperator } from '../platform-console/access.js';
import { presign } from './r2.js';
import * as store from './store.js';

// The staff app's screen lock hides member records, and there are none here: a locked sign-in still watches and keeps its progress.
// A signed-out or ended sign-in does not. Changing content (below) needs an unlocked one.
async function learner(request: FastifyRequest) {
  const user = await requireUserLocked(request);
  const [is] = await queryAs<{ operator: string | null; staff: boolean }>('learning',
    `select (select a.role from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1 and (o.ends_on is null or o.ends_on >= current_date)) as operator,
            exists (select 1 from membership m join agency a on a.id = m.agency_id where m.user_id = $1 and m.status = 'active' and a.status <> 'closed' and (m.access_ends_on is null or m.access_ends_on >= current_date)) as staff`, [user.id]);
  if (!is?.operator && !is?.staff) throw forbidden('Learning is for agency staff.');
  return { user, editor: is.operator === 'admin' };
}
/** Changing what everybody sees takes the same checks as the Operator console, the second step included. */
async function editor(request: FastifyRequest) {
  const operator = await requireOperator(request);
  if (operator.role !== 'admin') throw forbidden('Only a SupportSync administrator changes the learning content.');
  return operator;
}

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,60}$/i, 'Use letters, numbers and dashes.');
const words = z.record(z.string(), z.array(z.string().max(1000)).max(40)).nullable();
const key = z.string().regex(/^(videos|uploads)\/[\w./-]{1,200}$/);
const video = z.object({
  title: z.string().trim().min(1, 'Title is required.').max(160), description: z.string().max(600).default(''), section: z.string().max(120).default(''), roles: z.array(z.string().max(10)).max(20).default([]),
  version: z.number().int().min(1).max(999), hidden: z.boolean(), seconds: z.number().min(1, 'The video has no length.').max(14_400), extraFor: id.nullable().default(null), welcome: z.boolean().default(false),
  video: key, poster: key.or(z.literal('')), captions: z.string().max(200_000).default(''), outcomes: words.default(null), steps: words.default(null),
  practice: z.array(z.unknown()).max(20).default([]),
  questions: z.array(z.object({ q: z.record(z.string(), z.string().max(600)), a: z.array(z.object({ ok: z.union([z.boolean(), z.number()]).optional(), t: z.record(z.string(), z.string().max(600)), why: z.record(z.string(), z.string().max(600)).optional() })).min(2).max(8) })).max(20).default([]),
});
const set = z.object({
  kind: z.enum(['course', 'path']), title: z.string().trim().min(1, 'Title is required.').max(160), description: z.string().max(600).default(''), roles: z.array(z.string().max(10)).max(20).default([]),
  lessons: z.array(id).max(200).optional(), steps: z.array(z.object({ title: z.string().max(160), lessons: z.array(id).max(200) })).max(40).optional(),
});
const UPLOADS: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function learningRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/learning/library', async (request) => {
    const who = await learner(request);
    return { me: { name: who.user.name, editor: who.editor }, ...(await store.library(who.user.id, who.editor)) };
  });
  app.get('/api/learning/videos/:id/play', async (request) => {
    const who = await learner(request);
    return store.playAddress(z.object({ id }).parse(request.params).id, who.editor);
  });
  app.put('/api/learning/videos/:id/progress', async (request) => {
    const who = await learner(request);
    const b = z.object({ position: z.number().min(0), played: z.array(z.tuple([z.number(), z.number()])).max(500) }).parse(request.body);
    return store.saveProgress(who.user.id, z.object({ id }).parse(request.params).id, b.position, b.played);
  });
  app.post('/api/learning/videos/:id/quiz', async (request) => {
    const who = await learner(request);
    const b = z.object({ answers: z.array(z.number().int().min(0).max(10)).max(20) }).parse(request.body);
    return store.answerQuiz(who.user.id, z.object({ id }).parse(request.params).id, b.answers);
  });

  app.put('/api/learning/admin/videos/:id', async (request) => {
    const o = await editor(request);
    await store.saveVideo(z.object({ id }).parse(request.params).id, video.parse(request.body), o.user.name);
    return { ok: true };
  });
  app.delete('/api/learning/admin/videos/:id', async (request) => { await editor(request); await store.removeVideo(z.object({ id }).parse(request.params).id); return { ok: true }; });
  app.put('/api/learning/admin/sets/:id', async (request) => {
    const o = await editor(request);
    const { kind, ...data } = set.parse(request.body);
    await store.saveSet(z.object({ id }).parse(request.params).id, kind, data, o.user.name);
    return { ok: true };
  });
  app.delete('/api/learning/admin/sets/:id', async (request) => { await editor(request); await store.removeSet(z.object({ id }).parse(request.params).id); return { ok: true }; });
  app.put('/api/learning/admin/order', async (request) => { await editor(request); await store.orderSets(z.object({ ids: z.array(id).max(200) }).parse(request.body).ids); return { ok: true }; });
  // A new file goes from the browser straight into the bucket, under a new name, so the old one stays.
  app.post('/api/learning/admin/upload', async (request) => {
    await editor(request);
    const b = z.object({ type: z.string() }).parse(request.body);
    const ext = UPLOADS[b.type];
    if (!ext) throw forbidden('Choose an MP4 or WebM video, or a JPG, PNG or WebP picture.');
    const name = `uploads/${randomUUID()}.${ext}`;
    return { key: name, url: presign('PUT', name, 3600) };
  });
  app.get('/api/learning/admin/people', async (request) => { await editor(request); return { people: await store.people() }; });
}
