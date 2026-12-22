// The first Operator of a new installation. PLATFORM_ADMIN_EMAIL names an account that already exists; it is read only
// while there is no Operator at all, so removing or changing it later has no effect on anyone's access. The sales workspace
// and its demo page are made for that person at the same time; places the person already has in agencies stay as they are.
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { consoleAudit, OPERATOR_KEYS } from './access.js';
import { ensureCompanyWorkspace } from './sales/company.js';

export async function ensureFirstOperator(email = env.PLATFORM_ADMIN_EMAIL): Promise<boolean> {
  if (!email) return false;
  const made = await query<{ user_id: string }>(`insert into platform_admin (user_id, role) select id, 'admin' from "user" where lower(email) = lower($1) and not exists (select 1 from platform_admin) returning user_id`, [email.trim()]);
  if (!made.length) return false;
  const userId = made[0]!.user_id;
  await consoleAudit(null, { action: 'operator.first', area: 'operators', target: userId, summary: 'The first Operator was set from the server’s configuration.' });
  const [user] = await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [userId]);
  await ensureCompanyWorkspace({ user: user!, role: 'admin', title: null, keys: new Set(Object.keys(OPERATOR_KEYS)), scopeAgencyId: null, ip: '', userAgent: 'server start', can: () => true });
  return true;
}
