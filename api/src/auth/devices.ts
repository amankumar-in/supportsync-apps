// How each sign-in was made and on which device, and the ways a staff member can sign in. A passkey is the first way: it proves the device and the person in one touch,
// so it needs no second step. A password alone opens nothing where the agency asks for more. Precedent: "Your devices" of Google and the passkey policies of Okta and Entra.
import { createHash, randomBytes } from 'node:crypto';
import { query, queryAs } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { logFailure } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { registerDdl } from '../platform/ddl.js';
import type { SecurityPolicy } from './policy.js';

registerDdl(
  `create table if not exists staff_device (id uuid primary key default gen_random_uuid(), user_id text not null, mark text not null, name text not null, first_seen_at timestamptz not null, last_seen_at timestamptz not null, ip text, place text, removed_at timestamptz, removed_by text)`,
  `create index if not exists staff_device_user on staff_device (user_id, last_seen_at desc)`,
  `create table if not exists session_fact (session_id text primary key, user_id text not null, method text not null, device_id uuid, /* The passkey stays on one device. */ key_bound boolean, at timestamptz not null)`,
  // For a sign-in through an agency's identity provider: which one, what the second factor was, and whether the person proved themselves to the provider just then.
  `alter table session_fact add column if not exists sso_provider uuid`, `alter table session_fact add column if not exists second text`, `alter table session_fact add column if not exists fresh boolean`,
  `create index if not exists session_fact_sso on session_fact (sso_provider) where sso_provider is not null`,
  `create index if not exists session_fact_device on session_fact (device_id)`,
);

export const DEVICE_COOKIE = 'ss_device';
export type Method = 'password' | 'authenticator' | 'backup_code' | 'text_code' | 'passkey' | 'sso';
/** The second factor of a sign-in through an identity provider: asked for by the provider, or our own passkey after it. */
export type Second = 'provider' | 'passkey' | null;
export interface Sso { provider: string; second: Second; fresh: boolean }
export interface From { ip: string | null; userAgent: string | null; country?: string | null; place?: string | null }
const markOf = (value: string) => createHash('sha256').update(value).digest('hex');

/** A browser and system in words, for lists and notices. */
export function deviceName(agent: string | null | undefined): string {
  const a = agent ?? ''; if (!a) return 'Unknown device';
  const browser = /Edg\//.test(a) ? 'Edge' : /Chrome\//.test(a) ? 'Chrome' : /Firefox\//.test(a) ? 'Firefox' : /Safari\//.test(a) ? 'Safari' : 'Browser';
  const system = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) ? 'iPad' : /Android/.test(a) ? 'Android' : /Mac OS X/.test(a) ? 'Mac' : /Windows/.test(a) ? 'Windows' : /Linux/.test(a) ? 'Linux' : '';
  return system ? `${browser} on ${system}` : browser;
}

const agenciesOf = (userId: string) => queryAs<{ agency_id: string; name: string; email: string }>('sign-in', `select m.agency_id, u.name, u.email from membership m join "user" u on u.id = m.user_id where m.user_id = $1 and m.status = 'active' order by m.created_at`, [userId]);
export const worksHere = async (userId: string): Promise<boolean> => (await agenciesOf(userId)).length > 0;

/** Something about how a staff member signs in changed: written at each agency, and told to them once, in neutral words. */
export async function tellStaff(userId: string, summary: string, notice: string | null, from?: From, which = ''): Promise<void> {
  const { staffNotice } = await import('../modules/portal/recovery.js'); const { notifyUsers } = await import('../modules/scheduling/notify.js'); let told = false;
  for (const m of await agenciesOf(userId)) await inAgency(m.agency_id, async () => {
    await audit({ agencyId: m.agency_id, userId, userName: m.name, action: 'update', object: 'security', recordId: userId, summary, ip: from?.ip ?? null, userAgent: from?.userAgent ?? null });
    if (notice && !told) { told = true; await staffNotice(m.agency_id, m, notice); await notifyUsers(m.agency_id, [userId], { kind: 'info', title: notice, body: `${which && `${which}. `}If this wasn’t you, contact your administrator now.`, link: '/settings/security' }); }
  });
}

/** Remembers how a new session was opened and on which device. Gives the value for the device's cookie when it has none yet. */
export async function sessionOpened(s: { id: string; userId: string }, method: Method, from: From, cookie: string | null, keyBound: boolean | null = null, sso: Sso | null = null): Promise<string | null> {
  const at = now(); let device: string | null = null; let value: string | null = null;
  if (await worksHere(s.userId)) {
    const [known] = cookie ? await queryAs<{ id: string }>('sign-in', `update staff_device set last_seen_at = $3, ip = $4, place = coalesce($5, place), name = $6 where user_id = $1 and mark = $2 and removed_at is null returning id`, [s.userId, markOf(cookie), at, from.ip, from.place ?? null, deviceName(from.userAgent)]) : [];
    if (known) device = known.id;
    else {
      const before = (await queryAs('sign-in', `select 1 from staff_device where user_id = $1 limit 1`, [s.userId])).length > 0;
      // A device shared by two people keeps its cookie; one that was taken away gets a new one, so that it is seen as new.
      const taken = cookie ? (await queryAs('sign-in', `select 1 from staff_device where mark = $1 and removed_at is not null`, [markOf(cookie)])).length > 0 : true; value = taken ? randomBytes(32).toString('base64url') : cookie!;
      const [d] = await queryAs<{ id: string }>('sign-in', `insert into staff_device (user_id, mark, name, first_seen_at, last_seen_at, ip, place) values ($1,$2,$3,$4,$4,$5,$6) returning id`, [s.userId, markOf(value), deviceName(from.userAgent), at, from.ip, from.place ?? null]); device = d!.id;
      if (before) await tellStaff(s.userId, `Signed in on a new device: ${deviceName(from.userAgent)}${from.place ? `, ${from.place}` : ''}`, 'A new device was used to sign in to your account', from, `${deviceName(from.userAgent)}${from.place ? `, ${from.place}` : ''}`).catch(logFailure('A notice about a new device could not be made'));
    }
  }
  await queryAs('sign-in', `insert into session_fact (session_id, user_id, method, device_id, key_bound, at, sso_provider, second, fresh) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (session_id) do update set method = excluded.method, device_id = excluded.device_id, key_bound = excluded.key_bound, at = excluded.at, sso_provider = excluded.sso_provider, second = excluded.second, fresh = excluded.fresh`, [s.id, s.userId, method, device, keyBound, at, sso?.provider ?? null, sso?.second ?? null, sso?.fresh ?? null]);
  return value === cookie ? null : value;
}

/** Whether a passkey stays on one device, such as a security key. A synced one is copied to the person's other devices. */
export const boundKey = async (credentialId: string | undefined): Promise<boolean | null> => (credentialId ? (await queryAs<{ device_type: string }>('sign-in', `select device_type from passkey where credential_id = $1`, [credentialId]))[0]?.device_type === 'singleDevice' : null);

export interface Fact { method: Method | null; device_id: string | null; key_bound: boolean | null; sso_provider?: string | null; /** The agency whose provider opened it. */ sso_agency?: string | null; second?: Second; fresh?: boolean | null }
export const factOf = async (sessionId: string): Promise<Fact> => (await queryAs<Fact>('sign-in', `select f.method, f.device_id, f.key_bound, f.sso_provider, p.agency_id as sso_agency, f.second, f.fresh from session_fact f left join sso_provider p on p.id = f.sso_provider where f.session_id = $1`, [sessionId]))[0] ?? { method: null, device_id: null, key_bound: null };
/** The person used their own passkey in this sign-in. */
export const usedPasskey = (f: Fact): boolean => f.method === 'passkey' || f.second === 'passkey';
/** A sign-in that only an agency's provider vouches for opens that agency and nothing else: this is the agency, or null when the sign-in is the person's own. */
export const onlyFor = (f: Fact): string | null => (f.method === 'sso' && !usedPasskey(f) ? f.sso_agency ?? 'none' : null);
export const waysOf = async (userId: string) => (await queryAs<{ passkeys: number; app: boolean }>('sign-in', `select (select count(*)::int from passkey where user_id = $1) as passkeys, exists (select 1 from two_factor t join "user" u on u.id = t.user_id where t.user_id = $1 and u.two_factor_enabled) as app`, [userId]))[0]!;

/** What this sign-in still lacks for the agency, or null. The screens to set it up stay open. */
export async function signInLacks(policy: SecurityPolicy, admin: boolean, userId: string, fact: Fact, twoStepOn: boolean, agencyId: string | null = null): Promise<{ code: 'two_step_required' | 'passkey_needed' | 'sso_needed' | 'sso_elsewhere' | 'sso_confirm'; message: string } | null> {
  const only = onlyFor(fact); if (only && only !== agencyId) return { code: 'sso_elsewhere', message: 'You signed in through another agency. Sign in here with your passkey.' };
  if (policy.ssoRequired && !(fact.method === 'sso' && fact.sso_agency === agencyId) && !(fact.method === 'passkey' && policy.ssoLocalAdmins.includes(userId))) return { code: 'sso_needed', message: 'Your agency uses single sign-on. Enter your work email and continue with your agency’s account.' };
  if (policy.requireTwoStep === 'off' || (policy.requireTwoStep === 'admins' && !admin)) return null;
  if (fact.method === 'sso' && !usedPasskey(fact)) return admin && policy.adminDeviceKeys ? { code: 'sso_confirm', message: 'Your agency asks administrators for a passkey that stays on one device, such as a security key.' }
    : fact.second ? null : { code: 'sso_confirm', message: 'Your agency’s account did not ask for a second step. Confirm with your passkey.' };
  if (usedPasskey(fact)) return admin && policy.adminDeviceKeys && fact.key_bound === false
    ? { code: 'two_step_required', message: 'Your agency asks administrators for a passkey that stays on one device, such as a security key. Add one in Settings › Password and security.' } : null;
  const second = fact.method ? fact.method !== 'password' : twoStepOn; if (second && policy.passwordSignIn) return null;
  if ((await waysOf(userId)).passkeys) return { code: 'passkey_needed', message: 'Sign in with your passkey.' };
  return policy.passwordSignIn ? { code: 'two_step_required', message: 'Your agency requires a passkey or two-step verification. Set it up in Settings › Password and security to continue.' }
    : { code: 'two_step_required', message: 'Your agency signs in with passkeys. Add one in Settings › Password and security to continue.' };
}

const onlyWorksAt = async (userId: string, agencyId: string | null): Promise<boolean> => agencyId !== null && !(await queryAs('sign-in', `select 1 from membership where user_id = $1 and agency_id <> $2 and status <> 'deactivated' union all select 1 from portal_account where user_id = $1 union all select 1 from platform_admin where user_id = $1`, [userId, agencyId])).length;
/** Adding or removing a way to sign in: only from a sign-in that used one of the ways already there. A password alone adds the first one, never another. Null when it may go on. */
export async function mayChangeWays(session: { id: string; userId: string }): Promise<string | null> {
  const fact = await factOf(session.id); const ways = await waysOf(session.userId);
  // An agency's provider vouches for the person at that agency only. Whoever has more here than that work adds a passkey from a sign-in of their own.
  if (onlyFor(fact)) return !ways.passkeys && !ways.app && (await onlyWorksAt(session.userId, fact.sso_agency ?? null)) ? null : 'Sign in with your passkey or your authenticator app first, and then change how you sign in.';
  if (fact.method && fact.method !== 'password') return null;
  return ways.passkeys || (ways.app && fact.method === 'password') ? 'Sign in with your passkey or your authenticator app first, and then change how you sign in.' : null;
}

/** The United States and its territories. */
const US = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM']);
export const fromUs = (country: string | null | undefined): boolean => Boolean(country && US.has(country));
/** Staff of an agency that allows sign-in only from the United States. The administrators hear of each refused try once a day. */
export async function abroad(userId: string, from: From): Promise<boolean> {
  if (fromUs(from.country)) return false;
  const rows = await queryAs<{ agency_id: string; name: string }>('sign-in', `select m.agency_id, u.name from membership m join agency a on a.id = m.agency_id join "user" u on u.id = m.user_id where m.user_id = $1 and m.status = 'active' and (a.settings->'security'->>'usOnly')::boolean`, [userId]);
  for (const r of rows) await inAgency(r.agency_id, async () => {
    const summary = `Refused a sign-in from outside the United States${from.country ? ` (${from.country})` : ''}`;
    const [told] = await query(`select 1 from audit_log where agency_id = $1 and record_id = $2 and object = 'security' and summary = $3 and at > $4 limit 1`, [r.agency_id, userId, summary, new Date(now().getTime() - 86_400_000)]);
    await audit({ agencyId: r.agency_id, userId, userName: r.name, action: 'identity_check', object: 'security', recordId: userId, outcome: 'refused', summary, ip: from.ip, userAgent: from.userAgent });
    if (told) return; const admins = await query<{ user_id: string }>(`select user_id from membership m where agency_id = $1 and status = 'active' and 'setup.users' = any(held_permissions(m.agency_id, m.user_id))`, [r.agency_id]);
    await (await import('../modules/scheduling/notify.js')).notifyUsers(r.agency_id, admins.map((a) => a.user_id), { kind: 'info', title: `A sign-in of ${r.name} from outside the United States was refused`, link: '/admin/security?tab=history' });
  }).catch(logFailure('A refused sign-in could not be told'));
  return rows.length > 0;
}

const DISABLED_AFTER = 100;
/** Wrong tries in a row on one way to sign in. A password starts again when it is changed, an authenticator when it is set up again. */
export async function wrongInARow(userId: string, method: Method): Promise<number> {
  const [r] = await queryAs<{ n: number }>('sign-in', `select count(*)::int as n from auth_event e where e.user_id = $1 and e.method = $2 and e.outcome = 'failed' and e.at > greatest(coalesce((select max(at) from auth_event where user_id = $1 and method = $2 and outcome in ('success', 'second_step')), '-infinity'),
      case when $2 = 'password' then coalesce((select max(updated_at) from account where user_id = $1 and provider_id = 'credential'), '-infinity') else '-infinity' end)`, [userId, method]);
  return r!.n;
}
export const switchedOffByTries = async (userId: string, method: Method): Promise<boolean> => (await wrongInARow(userId, method)) >= DISABLED_AFTER;
/** Ten wrong codes in a row close the authenticator or the backup codes for 15 minutes, whatever address they come from. Passwords have the same lock in passwords.ts. */
export async function closedByTries(userId: string, method: Method): Promise<boolean> {
  if ((await wrongInARow(userId, method)) < 10) return false;
  return (await queryAs('sign-in', `select 1 from auth_event where user_id = $1 and method = $2 and outcome = 'failed' and at > $3 limit 1`, [userId, method, new Date(now().getTime() - 15 * 60_000)])).length > 0;
}
/** After a wrong try: the hundredth is told and written down once. */
export async function afterWrongTry(userId: string, method: Method, from: From): Promise<void> {
  if ((await wrongInARow(userId, method)) !== DISABLED_AFTER) return;
  const what = method === 'password' ? 'password' : method === 'backup_code' ? 'backup codes' : 'authenticator app';
  await tellStaff(userId, `The ${what} stopped working after ${DISABLED_AFTER} wrong tries in a row`, `Your ${what} stopped working after too many wrong tries`, from);
}

/** The devices a person signed in on. Two sign-ins in one browser are one device. */
export async function devicesOf(userId: string, currentSession: string | null) {
  const { liveSessions } = await import('./sessions.js'); const live = await liveSessions(userId);
  const facts = await queryAs<{ session_id: string; device_id: string | null }>('sign-in', `select session_id, device_id from session_fact where user_id = $1`, [userId]); const deviceBy = new Map(facts.map((f) => [f.session_id, f.device_id]));
  const rows = await queryAs<{ id: string; name: string; first_seen_at: Date; last_seen_at: Date; ip: string | null; place: string | null }>('sign-in', `select id, name, first_seen_at, last_seen_at, ip, place from staff_device where user_id = $1 and removed_at is null and last_seen_at > $2 order by last_seen_at desc limit 100`, [userId, new Date(now().getTime() - 90 * 86_400_000)]);
  const mine = (id: string) => live.filter((s) => deviceBy.get(s.id) === id);
  return [
    ...rows.map((d) => ({ id: d.id, name: d.name, first_seen_at: d.first_seen_at, last_seen_at: mine(d.id)[0]?.lastActiveAt ?? d.last_seen_at, ip: d.ip, place: d.place, signed_in: mine(d.id).length > 0, current: Boolean(currentSession && deviceBy.get(currentSession) === d.id) })),
    // A sign-in from before devices were kept.
    ...live.filter((s) => !rows.some((d) => d.id === deviceBy.get(s.id))).map((s) => ({ id: `session:${s.id}`, name: deviceName(s.userAgent), first_seen_at: s.createdAt, last_seen_at: s.lastActiveAt, ip: s.ipAddress, place: null, signed_in: true, current: s.id === currentSession })),
  ];
}

/** Takes a device away: its sign-ins end at once, and what it keeps for work without a connection can no longer be read. */
export async function removeDevice(userId: string, id: string, by: { id: string; name: string; ip?: string | null }): Promise<string | null> {
  if (id.startsWith('session:')) { const [s] = await queryAs<{ user_agent: string | null }>('sign-in', `delete from session where id = $1 and user_id = $2 returning user_agent`, [id.slice(8), userId]); return s ? deviceName(s.user_agent) : null; }
  const [d] = await queryAs<{ name: string }>('sign-in', `update staff_device set removed_at = $3, removed_by = $4 where id = $1 and user_id = $2 and removed_at is null returning name`, [id, userId, now(), by.id]); if (!d) return null;
  await queryAs('sign-in', `delete from session where id in (select session_id from session_fact where device_id = $1)`, [id]);
  const { removeDevices } = await import('../modules/offline/devices.js');
  for (const m of await agenciesOf(userId)) await inAgency(m.agency_id, async () => {
    for (const o of await query<{ id: string }>(`select id from offline_device where agency_id = $1 and user_id = $2 and staff_device_id = $3 and removed_at is null`, [m.agency_id, userId, id])) await removeDevices(m.agency_id, userId, by, by.id === userId ? 'Removed by the person.' : 'Removed by an administrator.', o.id);
    await audit({ agencyId: m.agency_id, userId: by.id, userName: by.name, action: 'delete', object: 'security', recordId: userId, summary: `Removed a device of ${m.name}: ${d.name}. Its sign-ins ended.`, ip: by.ip ?? null });
  });
  return d.name;
}

/** Whether the password opens a locked screen. The lock asks for what the person signed in with: after a password (with or without a code) the password opens it, after a passkey only the passkey,
 *  and after an agency's provider that provider. It gives back the same sign-in and no more: a place that asks for the passkey still asks for it. Never after too many wrong tries. */
export async function passwordUnlocks(userId: string, sessionId: string): Promise<boolean> {
  if (await switchedOffByTries(userId, 'password') || !(await queryAs('sign-in', `select 1 from account where user_id = $1 and password is not null`, [userId])).length) return false;
  const fact = await factOf(sessionId); const keys = (await waysOf(userId)).passkeys > 0;
  if (fact.method === 'sso') return !keys && !(await (await import('./sso.js')).askAgain(sessionId));
  // How a sign-in was made is known for each one; if it ever is not, the stricter way holds.
  return !keys || (fact.method !== null && !usedPasskey(fact));
}

/** The person used their own passkey after signing in another way: from now on this sign-in counts as one with it, for the lock too. */
export async function confirmedByPasskey(sessionId: string, userId: string, credentialId: string): Promise<void> {
  await queryAs('sign-in', `insert into session_fact (session_id, user_id, method, key_bound, at) values ($1, $2, 'passkey', $3, $4)
    on conflict (session_id) do update set method = case when session_fact.method = 'sso' then 'sso' else 'passkey' end, second = case when session_fact.method = 'sso' then 'passkey' else session_fact.second end, key_bound = excluded.key_bound, fresh = case when session_fact.method = 'sso' then true else session_fact.fresh end`, [sessionId, userId, await boundKey(credentialId), now()]);
}
