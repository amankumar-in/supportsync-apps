// While email is held, a link for a new password does not reach its owner, so whoever may send it gets it on screen and hands it over.
// Never for somebody who also signs in where email is really sent, or who works in SupportSync's console: that would be a way into their account.
import { randomBytes } from 'node:crypto';
import { queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';
import { publicBaseUrl } from '../modules/scheduling/access.js';
import { reachesOutside } from '../modules/platform-console/outside.js';
import { inAgency } from '../db/scope.js';
import { auth } from './auth.js';

export async function handOverLink(userId: string): Promise<string> {
  const operator = await queryAs('sign-in', `select 1 from platform_admin where user_id = $1`, [userId]);
  const where = await queryAs<{ id: string }>('sign-in', `select agency_id as id from membership where user_id = $1 union select agency_id from portal_account where user_id = $1`, [userId]);
  let elsewhere = false; for (const a of where) elsewhere ||= await inAgency(a.id, () => reachesOutside(a.id, 'email'));
  if (operator.length || elsewhere) throw badRequest('This person also signs in somewhere that sends real email, so the link cannot be shown. Ask them to use “Forgot password” there.');
  const token = randomBytes(24).toString('base64url');
  await (await auth.$context).internalAdapter.createVerificationValue({ identifier: `reset-password:${token}`, value: userId, expiresAt: new Date(now().getTime() + 30 * 60_000) });
  return `${publicBaseUrl()}/reset-password?token=${token}`;
}
