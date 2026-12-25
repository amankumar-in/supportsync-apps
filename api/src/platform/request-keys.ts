// A change is made once, however often its request arrives: a button pressed twice, or sent again after the connection broke before the answer came.
// The browser gives each change a key of its own (web/src/lib/api.ts) and sends the same key when it sends the same change again. The first request does the work and its
// answer is kept for two hours, sealed; a second one with the same key gets that answer and changes nothing. A refused request (400 to 499) saved nothing, so its key is free again.
// Precedent: idempotency keys of the Stripe API.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { queryAs } from '../db/client.js';
import { looksLikeFile, textFile } from '../db/files.js';
import { NOBODY } from '../db/keyring.js';
import { now } from '../lib/clock.js';
import { HttpError, logFailure } from '../lib/errors.js';
import { openText, sealText } from '../lib/seal.js';
import { onlyAsks } from './actions.js';
import { registerDdl } from './ddl.js';

registerDdl(`create table if not exists request_key (key text primary key, state text not null default 'running', status integer, answer text, kind text, at timestamptz not null)`, `create index if not exists request_key_at on request_key (at)`);

export const REQUEST_KEY = 'x-request-key';
const KEEP_HOURS = 2;
/** How long a second request waits for the first one to finish, and after how long an unfinished one counts as lost. */
const WAIT_MS = 25_000; const LOST_MS = 90_000;
const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Sign-in, and what a page sends by itself, need no key. */
const NOT_THESE = /^\/api\/(auth\/|client-errors|session\b|public\/visits?\/.*signal)/;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** The key belongs to one sign-in, agency, address and content. Somebody else who learned it gets nothing with it. */
const ownerOf = (r: FastifyRequest, key: string) => sha([key, r.method, r.url, String(r.headers.cookie ?? '').match(/session_token=([^;]+)/)?.[1] ?? '', r.headers['x-agency-id'] ?? '', typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null)].join('\n'));

interface Kept { state: string; status: number | null; answer: string | null; kind: string | null; at: Date }
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
let swept = 0;

export function registerRequestKeys(app: FastifyInstance, mayRead: (request: FastifyRequest) => Promise<void>): void {
  const mine = new WeakMap<object, string>();
  app.addHook('preHandler', async (request, reply) => {
    const key = request.headers[REQUEST_KEY]; if (!CHANGES.has(request.method) || typeof key !== 'string' || !/^[\w-]{16,64}$/.test(key) || NOT_THESE.test(request.url)) return undefined;
    // A file on its way is read by the route itself; uploads have their own way to go on (documents/files).
    if (request.isMultipart?.()) return undefined;
    const action = /^\/api\/actions\/([\w]+)/.exec(request.url)?.[1]; if (action && onlyAsks(action)) return undefined;
    const id = ownerOf(request, key); const at = now();
    if (at.getTime() - swept > 600_000) { swept = at.getTime(); void queryAs('controls', `delete from request_key where at < $1`, [new Date(at.getTime() - KEEP_HOURS * 3_600_000)]).catch(logFailure('Old request keys could not be removed')); }
    for (const until = Date.now() + WAIT_MS; ;) {
      const [first] = await queryAs<{ key: string }>('controls', `insert into request_key (key, at) values ($1, $2) on conflict (key) do nothing returning key`, [id, at]);
      if (first) { mine.set(request, id); return undefined; }
      const [had] = await queryAs<Kept>('controls', `select state, status, answer, kind, at from request_key where key = $1`, [id]);
      if (!had) continue; // The first one was refused in this moment, so this one does the work.
      if (had.state === 'done') {
        await mayRead(request); const text = had.answer === null ? '' : openText('request-answer', id, had.answer); if (text === null) throw unclear();
        reply.code(had.status!).header('x-repeated', '1'); if (had.kind) reply.header('content-type', had.kind); return reply.send(text || undefined);
      }
      if (had.state === 'unkept' || at.getTime() - new Date(had.at).getTime() > LOST_MS || Date.now() > until) throw unclear();
      await pause(250);
    }
  });
  app.addHook('onSend', async (request, reply, payload) => {
    const id = mine.get(request); if (!id) return payload; mine.delete(request);
    if (reply.statusCode >= 400) { await queryAs('controls', `delete from request_key where key = $1`, [id]).catch(logFailure('A request key could not be freed')); return payload; }
    const text = payload === undefined || payload === null ? '' : typeof payload === 'string' ? payload : null; const kind = reply.getHeader('content-type');
    // A stream is not kept: only that the work was done. An answer that is a file, or holds one, waits in the file store (platform/file-columns.ts).
    const keep = (answer: string) => (looksLikeFile(answer) || !/json/.test(String(kind ?? '')) ? textFile(NOBODY, sealText('request-answer', id, answer)) : sealText('request-answer', id, answer));
    let answer: string | null = null; let done = text !== null && text.length <= 2_000_000; try { if (done && text) answer = keep(text); } catch (error) { done = false; console.error('The answer to a request could not be kept', error); }
    await queryAs('controls', `update request_key set state = $2, status = $3, answer = $4, kind = $5 where key = $1`, [id, done ? 'done' : 'unkept', reply.statusCode, answer, kind ? String(kind) : null]).catch(logFailure('The answer to a request could not be kept'));
    return payload;
  });
}
const unclear = () => new HttpError(409, 'request_unclear', 'This was already sent, but its answer was lost. Reload the page to see whether it was saved.');
