// Whether the AI service answers. An answer that cannot get better by asking again (no credit, a refused key) stops every call at once, several failures in a row do the same,
// and from then on only one small question of our own asks now and then whether it is back. The state is kept in pc_check, so that a new server knows it and System health tells an Operator why.
// Precedent: the circuit breaker of Stripe and Netflix (Hystrix): closed, open, and one try before it closes again.
import { queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { logFailure } from '../../lib/errors.js';

export type AwayWhy = 'credit' | 'key' | 'down';
export interface Away { why: AwayWhy; since: Date; /** When it is asked again. */ next: Date; tries: number }
/** For Operators only. An agency reads no more than that AI is unavailable. */
export const AWAY_WORDS: Record<AwayWhy, string> = { credit: 'The AI service refuses every request: our account has no credit left', key: 'The AI service refuses our key', down: 'The AI service does not answer' };
const IN_A_ROW = 4; const MINUTE = 60_000;
let away: Away | null = null; let failures = 0; let known = false;
export const aiAway = (): Away | null => away;
export const isAway = (): boolean => away !== null;
/** Tests begin with a service that answers. */
export const forgetAway = (): void => { away = null; failures = 0; known = true; };

const pauseOf = (why: AwayWhy, tries: number) => (why === 'down' ? Math.min(1 + tries, 5) : tries ? 10 : 5) * MINUTE;
const keep = () => queryAs('controls', `insert into pc_check (name, agency_id, ok, n, detail, at) values ('ai_service', null, $1, null, $2, $3) on conflict (name, coalesce(agency_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set ok = excluded.ok, detail = excluded.detail, at = excluded.at`, [!away, away?.why ?? null, away?.since ?? now()]).catch(logFailure('State of the AI service'));
/** The service answered. */
export function answered(): void { failures = 0; if (!away) return; away = null; console.log('AI service: it answers again.'); void keep(); }
/** A request failed for good. `status` is null when no answer came at all. A request that was wrong by itself (400) says nothing about the service. */
export function failed(status: number | null): void {
  const why: AwayWhy | null = status === 402 ? 'credit' : status === 401 || status === 403 ? 'key' : status === null || status === 429 || status >= 500 ? 'down' : null; if (!why) return; failures += 1;
  if (why === 'down' && !away && failures < IN_A_ROW) return; const at = now(); const tries = away ? away.tries + 1 : 0; const news = away?.why !== why;
  away = { why, since: away?.since ?? at, next: new Date(at.getTime() + pauseOf(why, tries)), tries }; if (news) { console.error(`AI service: ${AWAY_WORDS[why]}. Calls are stopped until it answers again.`); void keep(); }
}
/** What the last server knew. */
async function remember(): Promise<void> {
  if (known) return; const [r] = await queryAs<{ ok: boolean; detail: string | null; at: Date }>('controls', `select ok, detail, at from pc_check where name = 'ai_service'`); known = true;
  if (r && !r.ok && !away && r.detail && r.detail in AWAY_WORDS) away = { why: r.detail as AwayWhy, since: r.at, next: now(), tries: 1 };
}
/** Each minute: asks whether the service is back when it is time. Only this asks while it is away. */
export async function lookAgain(probe: () => Promise<void>): Promise<void> { await remember(); if (!away || away.next > now()) return; await probe().catch(() => undefined); }
