// Session limits for health records (HIPAA 45 CFR 164.312(a)(2)(iii), automatic logoff):
//  - idle: a session ends after IDLE_MINUTES without the person using the app;
//  - absolute: every session ends MAX_HOURS after sign-in, however busy it is.
// Better Auth keeps extending a session while requests arrive, and the web app polls in the
// background, so its own expiry is not enough. "Use" is the person's last keystroke, click or touch,
// which the web app sends in the x-activity-at header; requests without it (other clients) count as use.
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { registerDdl } from '../platform/ddl.js';

export const IDLE_MINUTES = 30;
export const MAX_HOURS = 12;

registerDdl(`create table if not exists session_activity (session_id text primary key, last_active_at timestamptz not null, updated_at timestamptz not null default now())`);

export type SessionVerdict = { ok: true } | { ok: false; code: 'session_idle' | 'session_expired'; message: string };

/** Decides whether a session may continue, and records the latest use. */
export async function checkSession(session: { id: string; createdAt: Date | string }, activityHeader: string | string[] | undefined): Promise<SessionVerdict> {
  const at = now();
  const created = new Date(session.createdAt);
  if (at.getTime() - created.getTime() > MAX_HOURS * 3_600_000) {
    await endSession(session.id);
    return { ok: false, code: 'session_expired', message: `For privacy you were signed out ${MAX_HOURS} hours after signing in. Please sign in again.` };
  }
  const [row] = await query<{ last_active_at: Date }>(`select last_active_at from session_activity where session_id = $1`, [session.id]);
  const last = row ? new Date(row.last_active_at) : created;
  if (at.getTime() - last.getTime() > IDLE_MINUTES * 60_000) {
    await endSession(session.id);
    return { ok: false, code: 'session_idle', message: `For privacy you were signed out after ${IDLE_MINUTES} minutes without activity. Please sign in again.` };
  }
  const raw = Array.isArray(activityHeader) ? activityHeader[0] : activityHeader;
  const reported = raw ? new Date(raw) : at;
  // A reported time can only move activity forward, and never into the future.
  const active = Number.isNaN(reported.getTime()) ? at : new Date(Math.min(reported.getTime(), at.getTime()));
  if (active.getTime() > last.getTime() + 15_000 || !row) {
    await query(`insert into session_activity (session_id, last_active_at, updated_at) values ($1, $2, $3)
                 on conflict (session_id) do update set last_active_at = greatest(session_activity.last_active_at, excluded.last_active_at), updated_at = excluded.updated_at`, [session.id, active > last ? active : last, at]);
  }
  return { ok: true };
}

async function endSession(id: string) {
  await query(`delete from session where id = $1`, [id]);
  await query(`delete from session_activity where session_id = $1`, [id]);
}
