// Sign-in history: every attempt with its outcome, method, address and browser, for Admin › Security.
// Failed attempts are recorded by email even when no such person exists, so probing is visible too.
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { registerDdl } from '../platform/ddl.js';

registerDdl(
  `create table if not exists auth_event (id uuid primary key default gen_random_uuid(), at timestamptz not null, email text, user_id text, outcome text not null, method text not null, ip text, user_agent text)`,
  `create index if not exists auth_event_user_idx on auth_event (user_id, at desc)`,
  `create index if not exists auth_event_email_idx on auth_event (lower(email), at desc)`,
);

export async function recordSignIn(e: { email: string | null; userId: string | null; ip: string | null; userAgent: string | null; outcome: 'success' | 'failed' | 'second_step' | 'locked' | 'unlocked'; method: string }): Promise<void> {
  let userId = e.userId;
  if (!userId && e.email) userId = (await query<{ id: string }>(`select id from "user" where lower(email) = lower($1)`, [e.email]))[0]?.id ?? null;
  await queryAs('sign-in', `insert into auth_event (at, email, user_id, outcome, method, ip, user_agent) values ($1,$2,$3,$4,$5,$6,$7)`, [now(), e.email?.toLowerCase() ?? null, userId, e.outcome, e.method, e.ip, e.userAgent?.slice(0, 400) ?? null]);
}
