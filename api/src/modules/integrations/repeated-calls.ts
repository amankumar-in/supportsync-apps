// Another system calls us with a signature. Somebody who recorded such a call could send it once more: a call that was taken already is refused (PLAT-225). A provider that got an error
// sends the same call again with the same signature, so a call counts as taken only after it worked. Precedents: Stripe and Svix (one ID per event), Twilio (one CallSid per call).
import { createHash } from 'node:crypto';
import { queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists outside_call (key text primary key, at timestamptz not null)`);
const hash = (parts: string[]) => createHash('sha256').update(parts.join('\n')).digest('hex');
export const takenBefore = async (...parts: string[]): Promise<boolean> => (await queryAs('public', `select 1 from outside_call where key = $1`, [hash(parts)])).length > 0;
export const markTaken = async (...parts: string[]): Promise<void> => { await queryAs('public', `insert into outside_call (key, at) values ($1, $2) on conflict do nothing`, [hash(parts), now()]); };
/** A phone call asks us several times while it lasts, and may well send the same digits twice. Its first question starts the clock; when no call can last that long, it is a repeat. */
export const LONGEST_CALL_MS = 4 * 60 * 60_000;
export async function callIsOver(callSid: string | undefined): Promise<boolean> {
  if (!callSid) return true; const key = hash(['call', callSid]); const at = now();
  await queryAs('public', `insert into outside_call (key, at) values ($1, $2) on conflict do nothing`, [key, at]);
  const [first] = await queryAs<{ at: Date }>('public', `select at from outside_call where key = $1`, [key]); return at.getTime() - new Date(first!.at).getTime() > LONGEST_CALL_MS;
}
/** Texts and calls have no time in their signature, so they are remembered long; 400 days is more than any provider keeps them. */
export const forgetOldCalls = () => queryAs('public', `delete from outside_call where at < $1`, [new Date(now().getTime() - 400 * 86_400_000)]);
export const REPEATED = { code: 'repeated_call', message: 'This call was taken already.' };
