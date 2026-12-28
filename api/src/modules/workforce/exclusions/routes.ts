// The addresses of the hiring checks: exclusion checks with saved proof, and licenses and certifications looked up on the official site. All of it answers only while the agency has the flag.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireMember, type Ctx } from '../../../lib/context.js';
import { badRequest } from '../../../lib/errors.js';
import { addProof, decideDiscipline, lookupBundle, lookupHistory, lookupList, openPage, readPage, saveLookup } from '../lookups/lookups.js';
import { assertManage, assertRead, checkEveryone, checkOne, checkWithFile, decide, handCheck, overview, personChecks, proofBundle, saveNames } from './check.js';
import { assertClean } from '../../documents/storage.js';
import { openProof, receivePages } from './files.js';
import { assertHiringChecks } from './flag.js';
import { SOURCES } from './lists.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const person = z.string().min(1).max(80); const uuid = z.string().uuid(); const source = z.enum(SOURCES as [string, ...string[]]).transform((s) => s as (typeof SOURCES)[number]);
type P = { Params: Record<string, string> }; const LISTS = 80 * 1024 * 1024;
const start = async (request: FastifyRequest): Promise<Ctx> => { const ctx = await requireMember(request); await assertHiringChecks(ctx); return ctx; };
/** For a route that takes a file: nobody sends one who may not save it. */
const brings = async (request: FastifyRequest): Promise<Ctx> => { const ctx = await start(request); assertManage(ctx); return ctx; };
const file = (reply: FastifyReply, f: { name: string; mime: string; bytes: Buffer }) => reply.header('content-type', f.mime).header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('cache-control', 'private, no-store').send(f.bytes);

export async function hiringCheckRoutes(app: FastifyInstance) {
  app.get('/api/workforce/exclusions', async (request) => overview(await start(request)));
  app.post('/api/workforce/exclusions/everyone', async (request) => checkEveryone(await start(request)));
  app.get<P>('/api/workforce/exclusions/people/:userId', async (request) => personChecks(await start(request), person.parse(request.params.userId)));
  app.post<P>('/api/workforce/exclusions/people/:userId/names', async (request) => saveNames(await start(request), person.parse(request.params.userId), z.object({ first: z.string().max(100), middle: z.string().max(100).nullish(), last: z.string().max(100), former: z.array(z.string().max(100)).max(10), birth_date: day.nullish() }).parse(request.body)));
  app.post<P>('/api/workforce/exclusions/people/:userId/check', async (request) => checkOne(await start(request), person.parse(request.params.userId)));
  app.post<P>('/api/workforce/exclusions/people/:userId/by-hand', async (request) => { const ctx = await brings(request); const { pages, fields } = await receivePages(ctx, request); return handCheck(ctx, person.parse(request.params.userId), z.object({ list: source, result: z.string().max(40) }).parse(fields), pages); });
  app.post<P>('/api/workforce/exclusions/people/:userId/medi-cal-file', async (request) => {
    const ctx = await brings(request); const part = await request.file({ limits: { files: 1, fileSize: LISTS } }); if (!part) throw badRequest('Choose the file.'); const bytes = await part.toBuffer(); await assertClean(bytes); return checkWithFile(ctx, person.parse(request.params.userId), { bytes, fileName: part.filename });
  });
  app.get<P>('/api/workforce/exclusions/people/:userId/proof', async (request, reply) => { const f = await proofBundle(await start(request), person.parse(request.params.userId)); return file(reply, { ...f, mime: 'application/pdf' }); });
  app.post<P>('/api/workforce/exclusions/checks/:id/decision', async (request) => { const ctx = await brings(request); const { pages, fields } = await receivePages(ctx, request); return decide(ctx, uuid.parse(request.params.id), z.object({ result: z.enum(['not_a_match', 'confirmed_match'], 'Choose a result.'), note: z.string('Reason is required.').max(2000) }).parse(fields), pages); });
  app.get<P>('/api/workforce/exclusions/files/:id', async (request, reply) => { const ctx = await start(request); assertRead(ctx); return file(reply, await openProof(ctx, uuid.parse(request.params.id))); });

  app.get('/api/workforce/lookups', async (request) => lookupList(await start(request)));
  app.get<P>('/api/workforce/lookups/:id/history', async (request) => lookupHistory(await start(request), uuid.parse(request.params.id)));
  app.post('/api/workforce/lookups/read', async (request) => { const ctx = await brings(request); const { pages, fields } = await receivePages(ctx, request); if (!pages[0]) throw badRequest('Choose the file.'); const i = z.object({ userId: person, item: z.string().max(20) }).parse(fields); return readPage(ctx, i.userId, i.item, pages[0]); });
  app.post('/api/workforce/lookups', async (request) => {
    const ctx = await brings(request); const { pages, fields } = await receivePages(ctx, request); const i = z.object({ userId: person, item: z.string().max(20), credentialId: uuid.optional(), answer: z.string().max(20).optional(), number: z.string().max(60).optional(), expires: day.optional(), done: day.optional(), name: z.string().max(200).optional(), clearedToStart: z.enum(['yes', 'no']).optional(), read: z.string().max(60).optional() }).parse(fields);
    return saveLookup(ctx, { ...i, clearedToStart: i.clearedToStart ? i.clearedToStart === 'yes' : null, read: i.read?.split(',') }, pages);
  });
  app.post<P>('/api/workforce/lookups/:id/proof', async (request) => { const ctx = await brings(request); const { pages } = await receivePages(ctx, request); return addProof(ctx, uuid.parse(request.params.id), pages); });
  app.post<P>('/api/workforce/lookups/:id/decision', async (request) => decideDiscipline(await start(request), uuid.parse(request.params.id), z.object({ result: z.enum(['yes', 'no'], 'Choose an answer.'), note: z.string().max(2000) }).parse(request.body)));
  app.get<P>('/api/workforce/lookups/pages/:id', async (request, reply) => file(reply, await openPage(await start(request), uuid.parse(request.params.id))));
  app.get<P>('/api/workforce/lookups/people/:userId/proof', async (request, reply) => { const f = await lookupBundle(await start(request), person.parse(request.params.userId)); return file(reply, { ...f, mime: 'application/pdf' }); });
}
