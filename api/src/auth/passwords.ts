// What a new password must meet, and when repeated failures lock a sign-in. Follows NIST SP 800-63B: length first, a
// check against passwords known from breaches, no composition rules. History and expiry are off unless the agency asks for them.
import { createHash } from 'node:crypto';
import { verifyPassword } from 'better-auth/crypto';
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { count } from '../lib/words.js';
import { registerDdl } from '../platform/ddl.js';
import { DEFAULT_POLICY, policyOf, type SecurityPolicy } from './policy.js';
import { fromServerClock } from './sessions.js';

registerDdl(`create table if not exists password_history (user_id text not null, hash text not null, replaced_at timestamptz not null, primary key (user_id, hash))`);

/** The strictest rules among the agencies a person belongs to. A password belongs to the person, not to one agency. */
export async function strictestPolicy(who: { userId: string } | { email: string }): Promise<SecurityPolicy & { expirySince: string | null }> {
  const rows = await queryAs<{ settings: Record<string, unknown> | null }>('sign-in',
    `select a.settings from membership m join agency a on a.id = m.agency_id join "user" u on u.id = m.user_id where m.status = 'active' and ${'userId' in who ? 'u.id = $1' : 'lower(u.email) = lower($1)'}`, ['userId' in who ? who.userId : who.email]);
  return rows.map((r) => policyOf(r)).reduce<SecurityPolicy & { expirySince: string | null }>((a, p) => ({
    ...a, minPasswordLength: Math.max(a.minPasswordLength, p.minPasswordLength), passwordHistory: Math.max(a.passwordHistory, p.passwordHistory),
    ...(p.passwordExpiryDays !== null && (a.passwordExpiryDays === null || p.passwordExpiryDays < a.passwordExpiryDays) ? { passwordExpiryDays: p.passwordExpiryDays, expirySince: p.passwordExpirySince } : {}),
    lockoutAttempts: Math.min(a.lockoutAttempts, p.lockoutAttempts), lockoutMinutes: Math.max(a.lockoutMinutes, p.lockoutMinutes),
  }), { ...DEFAULT_POLICY, expirySince: null });
}

/** Whether the password is on the public list of breached passwords. Only the first five characters of its SHA-1 leave the server. */
export async function isBreached(password: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase();
  try {
    const res = await fetcher(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(2500) });
    if (!res.ok) return false;
    return (await res.text()).split('\n').some((line) => { const [suffix, n] = line.trim().split(':'); return suffix === hash.slice(5) && Number(n) > 0; });
  } catch { return false; } // The list being unreachable must not stop someone from choosing a password.
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** Why this password cannot be used, in one sentence, or null. */
export async function passwordProblem(password: string, who: { userId?: string | null; name?: string | null; email?: string | null; /** The agency somebody joins with this password. */ agencyId?: string | null }, options: { fetcher?: typeof fetch; skipBreachCheck?: boolean } = {}): Promise<string | null> {
  const [user] = who.userId ? await query<{ name: string; email: string }>(`select name, email from "user" where id = $1`, [who.userId]) : [];
  const policy = who.userId ? await strictestPolicy({ userId: who.userId }) : who.agencyId ? policyOf((await queryAs<{ settings: Record<string, unknown> | null }>('sign-in', `select settings from agency where id = $1`, [who.agencyId]))[0] ?? {}) : DEFAULT_POLICY;
  if (password.length < policy.minPasswordLength) return `Use at least ${count(policy.minPasswordLength, 'character')}.`;
  const text = plain(password);
  const own = [...String(who.name ?? user?.name ?? '').split(/\s+/), String(who.email ?? user?.email ?? '').split('@')[0]!].map(plain).filter((w) => w.length >= 4);
  if (own.some((w) => text.includes(w))) return 'Choose a password without your name or email address in it.';
  if (who.userId) {
    const [account] = await queryAs<{ password: string | null }>('sign-in', `select password from account where user_id = $1 and provider_id = 'credential'`, [who.userId]);
    if (account?.password && (await verifyPassword({ hash: account.password, password }))) return 'Choose a password that is different from your current one.';
    const past = policy.passwordHistory ? await queryAs<{ hash: string }>('sign-in', `select hash from password_history where user_id = $1 order by replaced_at desc limit $2`, [who.userId, policy.passwordHistory]) : [];
    for (const p of past) if (await verifyPassword({ hash: p.hash, password })) return `Choose a password you have not used for your last ${count(policy.passwordHistory, 'password')}.`;
  }
  const check = options.fetcher !== undefined || (!options.skipBreachCheck && !process.env.VITEST);
  if (check && (await isBreached(password, options.fetcher))) return 'This password has appeared in a data breach. Choose a different one.';
  return null;
}

/** Keeps the password about to be replaced, so it cannot be chosen again. */
export async function rememberPassword(userId: string): Promise<void> {
  await queryAs('sign-in', `insert into password_history (user_id, hash, replaced_at) select user_id, password, $2 from account where user_id = $1 and provider_id = 'credential' and password is not null on conflict (user_id, hash) do update set replaced_at = excluded.replaced_at`, [userId, now()]);
  await queryAs('sign-in', `delete from password_history where user_id = $1 and hash not in (select hash from password_history where user_id = $1 order by replaced_at desc limit 24)`, [userId]);
}

const DAY = 86_400_000;
export const EXPIRY_WARNING_DAYS = 14;
const expiry = new Map<string, { at: number; value: Date | null }>();
export const forgetPasswordExpiry = (userId?: string) => (userId ? void expiry.delete(userId) : expiry.clear());
/** When the person's password must be changed, or null. Turning expiry on gives everyone at least two weeks. */
export async function passwordExpires(userId: string): Promise<Date | null> {
  const hit = expiry.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const policy = await strictestPolicy({ userId });
  let value: Date | null = null;
  if (policy.passwordExpiryDays !== null) {
    const [account] = await queryAs<{ updated_at: Date }>('sign-in', `select updated_at from account where user_id = $1 and provider_id = 'credential' and password is not null`, [userId]);
    if (account) value = new Date(Math.max(fromServerClock(account.updated_at).getTime() + policy.passwordExpiryDays * DAY, policy.expirySince ? Date.parse(policy.expirySince) + EXPIRY_WARNING_DAYS * DAY : 0));
  }
  expiry.set(userId, { at: Date.now(), value });
  return value;
}

/** Until when sign-in with this email is locked, or null. Works the same for an email nobody has, so it tells an outsider nothing. */
export async function lockedUntil(email: string): Promise<Date | null> {
  const policy = await strictestPolicy({ email });
  const at = now();
  const [account] = await queryAs<{ updated_at: Date }>('sign-in', `select a.updated_at from account a join "user" u on u.id = a.user_id where lower(u.email) = lower($1) and a.provider_id = 'credential'`, [email]);
  const changed = account ? fromServerClock(account.updated_at) : new Date(0);
  const failures = await queryAs<{ at: Date }>('sign-in', 
    `select at from auth_event where lower(email) = lower($1) and outcome = 'failed' and method = 'password' and at > $2 and at > $3
        and at > coalesce((select max(at) from auth_event where lower(email) = lower($1) and outcome in ('success', 'second_step', 'unlocked')), '-infinity') order by at desc limit $4`,
    [email, new Date(at.getTime() - policy.lockoutMinutes * 60_000), changed, policy.lockoutAttempts]);
  if (failures.length < policy.lockoutAttempts) return null;
  return new Date(new Date(failures[0]!.at).getTime() + policy.lockoutMinutes * 60_000);
}
export const lockMessage = (until: Date) => `Too many failed attempts. Try again in ${count(Math.max(1, Math.ceil((until.getTime() - now().getTime()) / 60_000)), 'minute')}, or reset your password.`;
