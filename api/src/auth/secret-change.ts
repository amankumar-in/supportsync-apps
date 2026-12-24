// The server's sign-in secret (BETTER_AUTH_SECRET) can be replaced: the former one stands for one start in BETTER_AUTH_SECRET_OLD, and the authenticator secrets and backup codes, which are kept
// encrypted with it, are encrypted again. Everything else made with it is short-lived: everybody signs in again, and links in earlier emails stop working (docs/setup/encryption-keys.md).
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';
import { queryAs } from '../db/client.js';
import { env } from '../env.js';

const opens = async (key: string, data: string): Promise<string | null> => { try { return await symmetricDecrypt({ key, data }); } catch { return null; } };
export async function moveSignInSecrets(): Promise<number> {
  const old = env.BETTER_AUTH_SECRET_OLD; let moved = 0, lost = 0;
  for (const r of await queryAs<{ id: string; secret: string; backup_codes: string }>('sign-in', `select id, secret, backup_codes from two_factor`)) {
    if ((await opens(env.BETTER_AUTH_SECRET, r.secret)) !== null) continue;
    const [secret, codes] = old ? await Promise.all([opens(old, r.secret), opens(old, r.backup_codes)]) : [null, null]; if (secret === null || codes === null) { lost += 1; continue; }
    const [a, b] = await Promise.all([secret, codes].map((data) => symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data }))); await queryAs('sign-in', `update two_factor set secret = $2, backup_codes = $3 where id = $1`, [r.id, a, b]); moved += 1;
  }
  if (lost) throw new Error(`${lost} authenticator secrets open neither with BETTER_AUTH_SECRET nor with BETTER_AUTH_SECRET_OLD. Set the former secret as BETTER_AUTH_SECRET_OLD and start again. Nothing was changed.`);
  return moved;
}
