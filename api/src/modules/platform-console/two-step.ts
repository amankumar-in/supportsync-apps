// Operators sign in with a second step (CONS-002). It is required unless the server is told OPERATOR_TWO_STEP=off, which is for
// a test console only: while it is off the console says so on every page, and as soon as the console holds a real agency the
// setting is ignored. Precedent: AWS and Google Cloud require a second factor of everyone who administers other accounts.
import { query } from '../../db/client.js';

export interface TwoStepRule { needed: boolean; off: boolean }

export async function twoStepRule(): Promise<TwoStepRule> {
  if (process.env.OPERATOR_TWO_STEP !== 'off') return { needed: true, off: false };
  const [r] = await query<{ real: boolean }>(`select exists (select 1 from agency where settings->'platform'->>'kind' = 'production') as real`);
  return r?.real ? { needed: true, off: false } : { needed: false, off: true };
}

export const hasTwoStep = async (userId: string): Promise<boolean> => Boolean((await query<{ on: boolean | null }>(`select two_factor_enabled as on from "user" where id = $1`, [userId]))[0]?.on);
