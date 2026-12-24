// A check that a visitor of a public page is a browser and not a script that sends by the thousand: the page works out a small sum before it may send.
// It is made and checked by our own server. No other company is asked, nothing about the visitor is kept, and there is nothing to read or click.
// Precedent: ALTCHA and Friendly Captcha (proof of work in place of picture puzzles).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { query } from '../db/client.js';
import { env } from '../env.js';
import { registerDdl } from '../platform/ddl.js';
import { now } from './clock.js';
import { HttpError } from './errors.js';

registerDdl(
  // One sum opens one door once. Kept until it would have run out anyway.
  `create table if not exists challenge_used (salt text primary key, agency_id uuid not null references agency(id) on delete cascade, expires_at timestamptz not null)`,
);

/** How many leading zero bits the answer needs: about a third of a second on an ordinary phone. */
const BITS = 17; const LIVES_MS = 60 * 60_000;
export interface Challenge { salt: string; bits: number; expires: number; seal: string }
export interface Solved extends Challenge { answer: number }
const sealOf = (scope: string, salt: string, bits: number, expires: number) => createHmac('sha256', env.BETTER_AUTH_SECRET).update(`challenge:${scope}:${salt}:${bits}:${expires}`).digest('base64url');

/** A sum for one page. `scope` names the page, so that an answer is of no use on another one. */
export function newChallenge(scope: string): Challenge {
  const salt = randomBytes(16).toString('base64url'); const expires = now().getTime() + LIVES_MS;
  return { salt, bits: BITS, expires, seal: sealOf(scope, salt, BITS, expires) };
}

export function solves(salt: string, answer: number, bits: number): boolean {
  const digest = createHash('sha256').update(`${salt}.${answer}`).digest();
  return digest.readUInt32BE(0) >>> (32 - bits) === 0;
}

/** Lets a sending through once. Runs inside the agency whose page it is. */
export async function passChallenge(agencyId: string, scope: string, given: unknown): Promise<void> {
  const c = given as Partial<Solved> | null | undefined;
  const again = new HttpError(400, 'challenge', 'The page was open for too long. Send again.');
  if (!c || typeof c.salt !== 'string' || c.salt.length > 60 || typeof c.seal !== 'string' || !Number.isSafeInteger(c.answer) || c.bits !== BITS || typeof c.expires !== 'number') throw again;
  const seal = Buffer.from(sealOf(scope, c.salt, c.bits, c.expires)); const shown = Buffer.from(c.seal);
  if (seal.length !== shown.length || !timingSafeEqual(seal, shown) || c.expires < now().getTime() || !solves(c.salt, c.answer!, c.bits)) throw again;
  await query(`delete from challenge_used where agency_id = $1 and expires_at < $2`, [agencyId, now()]);
  const first = await query(`insert into challenge_used (salt, agency_id, expires_at) values ($1,$2,$3) on conflict (salt) do nothing returning salt`, [c.salt, agencyId, new Date(c.expires)]);
  if (!first.length) throw again;
}
