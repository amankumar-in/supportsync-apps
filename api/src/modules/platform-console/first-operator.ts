// The first Operator of a new installation. PLATFORM_ADMIN_EMAIL names an account that already exists; it is read only
// while there is no Operator at all, so removing or changing it later has no effect on anyone's access.
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { consoleAudit } from './access.js';

export async function ensureFirstOperator(email = env.PLATFORM_ADMIN_EMAIL): Promise<boolean> {
  if (!email) return false;
  const made = await query<{ user_id: string }>(`insert into platform_admin (user_id, role) select id, 'admin' from "user" where lower(email) = lower($1) and not exists (select 1 from platform_admin) returning user_id`, [email.trim()]);
  if (made.length) await consoleAudit(null, { action: 'operator.first', area: 'operators', target: made[0]!.user_id, summary: 'The first Operator was set from the server’s configuration.' });
  return made.length > 0;
}
