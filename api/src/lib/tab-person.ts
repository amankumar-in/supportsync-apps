// One browser holds one sign-in, and every tab of it sends the same cookie. A tab that was opened by one person must not go on, or save,
// after somebody else signed in from another tab. So a tab says whom it was opened for (`x-tab-person`, a mark the server gave it with its
// first answer), and a request that names somebody other than the person signed in now is refused before any route runs. The web side is
// `web/src/lib/who.ts`. Precedent: Google and Microsoft accounts, where a tab of the earlier account stops with "you signed in with another account".
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { HttpError } from './errors.js';

export const TAB_HEADER = 'x-tab-person';
export const PERSON_HEADER = 'x-person';

/** Names the signed-in person to their own browser, without being their ID. */
export const personMark = (userId: string): string => createHash('sha256').update(`tab-person:${userId}`).digest('hex').slice(0, 24);

/** Refuses a request from a tab that was opened for somebody else. Asked wherever the server learns who is signed in. */
export function refuseOtherPerson(request: FastifyRequest, userId: string): void {
  const said = request.headers[TAB_HEADER];
  if (typeof said === 'string' && said && said !== personMark(userId)) throw new HttpError(409, 'other_person', 'Somebody else has signed in on this browser since this page was opened. Nothing was saved.');
}

/** Every answer to a signed-in person says for whom it is, so that a tab notices at once when that is no longer its own person. */
export function registerTabPerson(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply) => { if (request.staff?.userId && !reply.hasHeader(PERSON_HEADER)) reply.header(PERSON_HEADER, personMark(request.staff.userId)); });
}
