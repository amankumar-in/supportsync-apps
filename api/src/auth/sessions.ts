// Session limits for health records (HIPAA 45 CFR 164.312(a)(2)(iii), automatic logoff):
//  - idle: a member's session ends after IDLE_MINUTES without the person using the app, and the screen of staff locks after 15;
//  - absolute: every session ends MAX_HOURS after sign-in, however busy it is.
// Better Auth keeps extending a session while requests arrive, and the web app polls in the
// background, so its own expiry is not enough. "Use" is the person's last keystroke, click or touch,
// which the web app sends in the x-activity-at header; requests without it (other clients) count as use.
import { count } from '../lib/words.js';
import { query, queryAs } from '../db/client.js';
import { clockStatus, now } from '../lib/clock.js';
import { registerDdl } from '../platform/ddl.js';
import { idleOn, sessionLimitsFor } from './policy.js';

export const IDLE_MINUTES = 30;
export const MAX_HOURS = 12;

registerDdl(`create table if not exists session_activity (session_id text primary key, last_active_at timestamptz not null, updated_at timestamptz not null default now())`, `alter table session_activity add column if not exists locked_at timestamptz`);

export type SessionVerdict = { ok: true } | { ok: false; code: 'session_idle' | 'session_expired' | 'session_locked'; message: string };

/**
 * Decides whether a session may continue, and records the latest use. A member's session ends after a while without use. The screen of staff locks instead (PLAT-099): the session
 * goes on, nothing is answered until the person proves who they are (`unlockSession`), and what they had not saved is still on the page. Every session ends after the longest time.
 */
export async function checkSession(session: { id: string; createdAt: Date | string; userId?: string }, activityHeader: string | string[] | undefined, agent?: string | string[]): Promise<SessionVerdict> {
  const at = now();
  // The agency can only shorten these limits (Admin › Security).
  const limits = session.userId ? await sessionLimitsFor(session.userId) : { idleMinutes: IDLE_MINUTES, idlePhone: IDLE_MINUTES, warnSeconds: 0, maxHours: MAX_HOURS, staff: false }; const idle = idleOn(limits, agent);
  // Better Auth stamps sessions with the server's own clock; move that onto the corrected clock before comparing.
  const created = fromServerClock(session.createdAt);
  if (at.getTime() - created.getTime() > limits.maxHours * 3_600_000) {
    await endSession(session.id);
    return { ok: false, code: 'session_expired', message: `For privacy you were signed out ${count(limits.maxHours, 'hour')} after signing in. Please sign in again.` };
  }
  const [row] = await queryAs<{ last_active_at: Date; locked_at: Date | null }>('sign-in', `select last_active_at, locked_at from session_activity where session_id = $1`, [session.id]);
  const last = row ? new Date(row.last_active_at) : created;
  if (row?.locked_at) return LOCKED;
  if (at.getTime() - last.getTime() > idle * 60_000) {
    if (limits.staff) { await lockSession(session.id, last); return LOCKED; }
    await endSession(session.id);
    return { ok: false, code: 'session_idle', message: `For privacy you were signed out after ${count(idle, 'minute')} without activity. Please sign in again.` };
  }
  const raw = Array.isArray(activityHeader) ? activityHeader[0] : activityHeader;
  const reported = raw ? new Date(raw) : at;
  // A reported time can only move activity forward, and never into the future.
  const active = Number.isNaN(reported.getTime()) ? at : new Date(Math.min(reported.getTime(), at.getTime()));
  if (active.getTime() > last.getTime() + 15_000 || !row) {
    await queryAs('sign-in', `insert into session_activity (session_id, last_active_at, updated_at) values ($1, $2, $3)
                 on conflict (session_id) do update set last_active_at = greatest(session_activity.last_active_at, excluded.last_active_at), updated_at = excluded.updated_at`, [session.id, active > last ? active : last, at]);
  }
  return { ok: true };
}
const LOCKED: SessionVerdict = { ok: false, code: 'session_locked', message: 'SupportSync is locked. Unlock it to go on.' };
/** Locks a session: every request is refused until the person unlocks it. */
export async function lockSession(id: string, last: Date = now()): Promise<void> {
  await queryAs('sign-in', `insert into session_activity (session_id, last_active_at, updated_at, locked_at) values ($1, $2, $3, $3) on conflict (session_id) do update set locked_at = coalesce(session_activity.locked_at, excluded.locked_at)`, [id, last, now()]);
}
export async function unlockSession(id: string): Promise<void> { await queryAs('sign-in', `update session_activity set locked_at = null, last_active_at = $2, updated_at = $2 where session_id = $1`, [id, now()]); }

/** A time the auth library recorded with the server's raw clock, on the corrected clock (see lib/clock.ts). */
export const fromServerClock = (value: Date | string) => new Date(new Date(value).getTime() + clockStatus().offsetMs);

/** The person's sessions that are still usable (not expired, not idle, inside the absolute limit), newest first.
 *  Dead ones are deleted on the way, so the list and the database agree. Times are on the corrected clock. */
export async function liveSessions(userId: string): Promise<Array<{ id: string; token: string; ipAddress: string | null; userAgent: string | null; createdAt: string; lastActiveAt: string; expiresAt: string }>> {
  const rows = await queryAs<{ id: string; token: string; ip_address: string | null; user_agent: string | null; created_at: Date; expires_at: Date; last_active_at: Date | null }>('sign-in', 
    `select s.id, s.token, s.ip_address, s.user_agent, s.created_at, s.expires_at, a.last_active_at from session s left join session_activity a on a.session_id = s.id where s.user_id = $1`, [userId]);
  const at = now().getTime(); const limits = await sessionLimitsFor(userId);
  const live = [];
  for (const r of rows) {
    const created = fromServerClock(r.created_at).getTime();
    const expires = fromServerClock(r.expires_at).getTime();
    const last = r.last_active_at ? new Date(r.last_active_at).getTime() : created;
    if (expires <= at || at - created > limits.maxHours * 3_600_000 || (!limits.staff && at - last > limits.idleMinutes * 60_000)) { await endSession(r.id); continue; }
    live.push({ id: r.id, token: r.token, ipAddress: r.ip_address, userAgent: r.user_agent, createdAt: new Date(created).toISOString(), lastActiveAt: new Date(last).toISOString(), expiresAt: new Date(expires).toISOString() });
  }
  return live.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
}

/** Ends every session a person has (Admin › Users › Sign out everywhere). Returns how many were ended. */
export async function endAllSessions(userId: string): Promise<number> {
  const ended = await queryAs<{ id: string }>('sign-in', `delete from session where user_id = $1 returning id`, [userId]);
  if (ended.length) await queryAs('sign-in', `delete from session_activity where session_id = any($1::text[])`, [ended.map((r) => r.id)]);
  return ended.length;
}

/** Removes every way a person signs in beside the password: passkeys, authenticator app, backup codes and the link to an account at an identity provider. They set up a new one at the next sign-in. */
export async function resetTwoStep(userId: string): Promise<void> {
  await queryAs('sign-in', `delete from two_factor where user_id = $1`, [userId]); await queryAs('sign-in', `delete from passkey where user_id = $1`, [userId]); await queryAs('sign-in', `delete from sso_link where user_id = $1`, [userId]);
  await query(`update "user" set two_factor_enabled = false where id = $1`, [userId]);
}

async function endSession(id: string) {
  await queryAs('sign-in', `delete from session where id = $1`, [id]);
  await queryAs('sign-in', `delete from session_activity where session_id = $1`, [id]);
}
