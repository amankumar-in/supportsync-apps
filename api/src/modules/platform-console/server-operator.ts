// The way back when no Operator can sign in: whoever runs the server names one account and the exact permissions in the server's own configuration,
//   OPERATOR_GRANT="person@example.org=readiness.manage,audit.view"
// and it is read when the server starts. There is no route, action or screen for it. It adds an Operator and never changes one: the account must exist, "administrator" cannot
// be given this way, and the same setting works once, so an Operator who is removed on the Operators page stays removed after a restart. It sets no password and signs nobody in.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { env } from '../../env.js';
import { consoleAudit, OPERATOR_KEYS } from './access.js';

export type GrantResult = 'none' | 'added' | 'done_before' | 'is_operator' | 'no_account' | 'not_valid';
const ACTION = 'operator.server_setting';

/** "email=key,key" as an account and its permissions, or null when any part of it is not right. Nothing is guessed or left out. */
export function readGrant(setting: string): { email: string; keys: string[] } | null {
  const [email = '', list = '', ...more] = setting.split('=').map((x) => x.trim()); const keys = [...new Set(list.split(',').map((k) => k.trim()).filter(Boolean))].sort();
  return !more.length && /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(email) && keys.length > 0 && keys.every((k) => Object.hasOwn(OPERATOR_KEYS, k)) ? { email: email.toLowerCase(), keys } : null;
}

export async function grantFromServer(setting = env.OPERATOR_GRANT): Promise<GrantResult> {
  if (!setting?.trim()) return 'none';
  const grant = readGrant(setting); if (!grant) { console.error('OPERATOR_GRANT is invalid. Use "account email=permission,permission" with permissions from the Operators page. No one was added.'); return 'not_valid'; }
  const [user] = await query<{ id: string }>(`select id from "user" where lower(email) = $1`, [grant.email]); if (!user) { console.error('OPERATOR_GRANT names an account that does not exist. No one was added.'); return 'no_account'; }
  if ((await query(`select 1 from pc_audit where action = $1 and target = $2 and after -> 'keys' = $3::jsonb limit 1`, [ACTION, user.id, JSON.stringify(grant.keys)])).length) return 'done_before';
  // One statement, so two servers that start together add one Operator. An Operator who is there already keeps what the Operators page says.
  const made = await query(`with a as (insert into platform_admin (user_id, role) values ($1, 'operator') on conflict (user_id) do nothing returning user_id)
    insert into pc_operator (user_id, title, keys, created_at, updated_at) select user_id, 'Added from the server', $2, $3, $3 from a on conflict (user_id) do update set title = excluded.title, keys = excluded.keys, scope_agency_id = null, ends_on = null, updated_at = excluded.updated_at returning user_id`, [user.id, grant.keys, now()]);
  if (!made.length) return 'is_operator';
  await consoleAudit(null, { action: ACTION, area: 'operators', target: user.id, summary: `Operator ${grant.email} was added from the server’s configuration, with: ${grant.keys.map((k) => OPERATOR_KEYS[k]).join('; ')}.`, after: { keys: grant.keys } });
  return 'added';
}
