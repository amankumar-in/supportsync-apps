// An Operator with a passkey uses the console only on a sign-in made with it: a phishing-resistant factor that a password and a
// code cannot stand in for (CONS-002). A lost device is handled by another Operator, who removes its passkeys. Precedent: Google
// Advanced Protection and GitHub's passkey sign-in.
import { queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists pc_passkey_session (session_id text primary key, at timestamptz not null)`);
export const passkeySession = async (sessionId: string): Promise<void> => { await queryAs('sign-in', `insert into pc_passkey_session (session_id, at) values ($1, $2) on conflict (session_id) do nothing`, [sessionId, now()]); };
export const passkeysOf = async (userId: string): Promise<number> => (await queryAs<{ n: number }>('sign-in', `select count(*)::int as n from passkey where user_id = $1`, [userId]))[0]!.n;
export const madeWithPasskey = async (sessionId: string): Promise<boolean> => (await queryAs('sign-in', `select 1 from pc_passkey_session where session_id = $1`, [sessionId])).length > 0;
export async function passwordJustGiven(userId: string, sessionId: string): Promise<boolean> {
  const [c] = await queryAs<{ at: Date | null }>('sign-in', `select at from pc_confirm where user_id = $1 and session_id = $2`, [userId, sessionId]);
  return Boolean(c?.at) && now().getTime() - new Date(c!.at!).getTime() <= 10 * 60_000;
}
