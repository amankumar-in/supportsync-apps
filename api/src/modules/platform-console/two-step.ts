// Operators sign in with a second step (CONS-002). It is required unless the server is told OPERATOR_TWO_STEP=off, which is for
// a test console only: while it is off the console says so on every page, and as soon as the console holds a real agency the
// setting is ignored. Precedent: AWS and Google Cloud require a second factor of everyone who administers other accounts.
import { factOf, onlyFor, signInLacks, usedPasskey, waysOf } from '../../auth/devices.js';
import { DEFAULT_POLICY } from '../../auth/policy.js';
import { query } from '../../db/client.js';

export interface TwoStepRule { needed: boolean; off: boolean }

export async function twoStepRule(): Promise<TwoStepRule> {
  if (process.env.OPERATOR_TWO_STEP !== 'off') return { needed: true, off: false };
  const [r] = await query<{ real: boolean }>(`select exists (select 1 from agency where settings->'platform'->>'kind' = 'production') as real`);
  return r?.real ? { needed: true, off: false } : { needed: false, off: true };
}

/** What this sign-in still lacks, or null: a passkey, or the password with the authenticator app. The same rule as for staff of a real agency, and stricter in one point:
 *  an Operator who has a passkey uses the console only on a sign-in made with it, because a password and a code can be phished (CONS-002). Another Operator removes the passkeys of a lost device. */
export async function secondStepLacks(userId: string, sessionId: string | undefined): Promise<string | null> {
  const fact = sessionId ? await factOf(sessionId) : { method: null, device_id: null, key_bound: null };
  // An agency's identity provider never opens the console.
  if (onlyFor(fact)) return 'Sign in with your passkey to use the console.';
  if (!usedPasskey(fact) && (await waysOf(userId)).passkeys) return 'Sign in with your passkey to use the console.';
  if (!(await twoStepRule()).needed) return null;
  const [u] = await query<{ on: boolean | null }>(`select two_factor_enabled as on from "user" where id = $1`, [userId]);
  const lacks = await signInLacks({ ...DEFAULT_POLICY, requireTwoStep: 'everyone', passwordSignIn: true }, false, userId, fact, u?.on === true);
  return !lacks ? null : lacks.code === 'passkey_needed' ? 'Sign in with your passkey to use the console.' : 'Add a passkey or set up two-step verification to use the console.';
}
