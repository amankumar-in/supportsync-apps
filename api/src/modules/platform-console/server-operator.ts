// The way back when nobody can sign in to widen access: whoever runs the server names one account and the exact permissions in the server's own configuration,
//   OPERATOR_GRANT="person@example.org=readiness.manage,audit.view"
// and it is read when the server starts. There is no route, action or screen for it. It adds an Operator, or widens one who is there: it only ever adds permissions, and lifts
// an agency limit and an end date. The account must exist, "administrator" cannot be given this way, and the same setting works once, so what is later taken away on the
// Operators page stays away after a restart. It sets no password and signs nobody in.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { env } from '../../env.js';
import { consoleAudit, OPERATOR_KEYS } from './access.js';
import { endOperator } from './end-operator.js';
import { dayIn, DEFAULT_ZONE } from '../../lib/agency-date.js';

export type GrantResult = 'none' | 'added' | 'widened' | 'done_before' | 'is_operator' | 'no_account' | 'not_valid';
const ACTION = 'operator.server_setting';

/** "email=key,key" as an account and its permissions, or null when any part of it is not right. Nothing is guessed or left out. */
export function readGrant(setting: string): { email: string; keys: string[] } | null {
  const [email = '', list = '', ...more] = setting.split('=').map((x) => x.trim()); const keys = [...new Set(list.split(',').map((k) => k.trim()).filter(Boolean))].sort();
  return !more.length && /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(email) && keys.length > 0 && keys.every((k) => Object.hasOwn(OPERATOR_KEYS, k)) ? { email: email.toLowerCase(), keys } : null;
}

export async function grantFromServer(setting = env.OPERATOR_GRANT): Promise<GrantResult> {
  if (!setting?.trim()) return 'none';
  const grant = readGrant(setting); if (!grant) { console.error('OPERATOR_GRANT is not valid. Use "account email=permission,permission" with permissions of the Operators page. Nobody was added.'); return 'not_valid'; }
  const [user] = await query<{ id: string }>(`select id from "user" where lower(email) = $1`, [grant.email]); if (!user) { console.error('OPERATOR_GRANT names an account that does not exist. Nobody was added.'); return 'no_account'; }
  if ((await query(`select 1 from pc_audit where action = $1 and target = $2 and after -> 'keys' = $3::jsonb limit 1`, [ACTION, user.id, JSON.stringify(grant.keys)])).length) return 'done_before';
  const named = (keys: string[]) => keys.map((k) => OPERATOR_KEYS[k]).join('; ');
  const [there] = await query<{ role: string; keys: string[] | null; scope_agency_id: string | null; ends_on: string | null }>(`select a.role, o.keys, o.scope_agency_id, o.ends_on from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1`, [user.id]);
  if (there) {
    const added = grant.keys.filter((k) => !(there.keys ?? []).includes(k));
    // An administrator has everything already.
    if (there.role === 'admin' || (!added.length && !there.scope_agency_id && !there.ends_on)) return 'is_operator';
    const keys = [...new Set([...(there.keys ?? []), ...grant.keys])];
    await query(`insert into pc_operator (user_id, title, keys, created_at, updated_at) values ($1, 'Added from the server', $2, $3, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = null, ends_on = null, updated_at = excluded.updated_at`, [user.id, keys, now()]);
    await consoleAudit(null, { action: ACTION, area: 'operators', target: user.id, summary: `The access of Operator ${grant.email} was widened from the server’s configuration${added.length ? `, with: ${named(added)}` : ''}.`, before: { keys: there.keys ?? [] }, after: { keys: grant.keys } });
    return 'widened';
  }
  // One statement, so two servers that start together add one Operator.
  const made = await query(`with a as (insert into platform_admin (user_id, role) values ($1, 'operator') on conflict (user_id) do nothing returning user_id)
    insert into pc_operator (user_id, title, keys, created_at, updated_at) select user_id, 'Added from the server', $2, $3, $3 from a on conflict (user_id) do update set title = excluded.title, keys = excluded.keys, scope_agency_id = null, ends_on = null, updated_at = excluded.updated_at returning user_id`, [user.id, grant.keys, now()]);
  if (!made.length) return 'is_operator';
  await consoleAudit(null, { action: ACTION, area: 'operators', target: user.id, summary: `Operator ${grant.email} was added from the server’s configuration, with: ${named(grant.keys)}.`, after: { keys: grant.keys } });
  return 'added';
}

// The other direction, in the same style: OPERATOR_REMOVE="person@example.org" takes that one Operator off, once. The last administrator who can still sign in
// is never removed: the setting is then refused, and works at a later start when there is another.
export type RemovalResult = 'none' | 'removed' | 'done_before' | 'not_operator' | 'no_account' | 'last_administrator' | 'not_valid';
const REMOVAL = 'operator.server_removal';

export async function removeFromServer(setting = env.OPERATOR_REMOVE): Promise<RemovalResult> {
  if (!setting?.trim()) return 'none';
  const email = setting.trim().toLowerCase();
  if (!/^[^@\s,=;]+@[^@\s,=;]+\.[^@\s,=;]+$/.test(email)) { console.error('OPERATOR_REMOVE is not valid. Name one account email. Nobody was removed.'); return 'not_valid'; }
  const [user] = await query<{ id: string }>(`select id from "user" where lower(email) = $1`, [email]); if (!user) { console.error('OPERATOR_REMOVE names an account that does not exist. Nobody was removed.'); return 'no_account'; }
  if ((await query(`select 1 from pc_audit where action = $1 and target = $2 limit 1`, [REMOVAL, user.id])).length) return 'done_before';
  const [them] = await query<{ role: string }>(`select role from platform_admin where user_id = $1`, [user.id]); if (!them) return 'not_operator';
  if (them.role === 'admin' && !(await query(`select 1 from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.role = 'admin' and a.user_id <> $1 and (o.ends_on is null or o.ends_on >= $2)`, [user.id, dayIn(DEFAULT_ZONE)])).length) {
    console.error('OPERATOR_REMOVE names the only administrator, so nobody was removed. Give the console another administrator first.'); return 'last_administrator';
  }
  await endOperator(user.id, null);
  await consoleAudit(null, { action: REMOVAL, area: 'operators', target: user.id, summary: `Operator ${email} was removed by the server’s configuration.` });
  return 'removed';
}
