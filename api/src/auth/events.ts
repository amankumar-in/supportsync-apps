// Sign-in history: every attempt with its outcome, method, address and browser, for Admin › Security.
// Failed attempts are recorded by email even when no such person exists, so probing is visible too.
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { logFailure } from '../lib/errors.js';
import { registerDdl } from '../platform/ddl.js';

registerDdl(
  `create table if not exists auth_event (id uuid primary key default gen_random_uuid(), at timestamptz not null, email text, user_id text, outcome text not null, method text not null, ip text, user_agent text)`,
  `alter table auth_event add column if not exists country text`,
  `alter table auth_event add column if not exists place text`,
  `alter table auth_event add column if not exists detail text`,
  // The agency whose identity provider answered: it sees a refused try also when nobody here has that email.
  `alter table auth_event add column if not exists through_agency uuid references agency(id) on delete cascade`,
  `create index if not exists auth_event_user_idx on auth_event (user_id, at desc)`,
  `create index if not exists auth_event_email_idx on auth_event (lower(email), at desc)`,
);

/** The country of a visitor, as the network in front of the server names it (two letters; T1 is the Tor network). Null when it is not known. */
export const countryOf = (header: string | null | undefined): string | null => (header && /^[A-Z][A-Z0-9]$/.test(header) && header !== 'XX' ? header : null);

/** Roughly where a visitor is, as the network in front of the server says it: city, region and country. Null when it says nothing. */
export function placeOf(headers: { get(name: string): string | null } | undefined): string | null {
  const one = (name: string) => { const v = headers?.get(name); if (!v) return null; try { return decodeURIComponent(escape(v)).slice(0, 80); } catch { return v.slice(0, 80); } };
  const country = countryOf(headers?.get('cf-ipcountry')); const named = country ? new Intl.DisplayNames(['en'], { type: 'region' }).of(country === 'T1' ? 'ZZ' : country) ?? country : null;
  return [one('cf-ipcity'), one('cf-region'), country === 'US' && one('cf-region') ? null : country === 'T1' ? 'Tor network' : named].filter(Boolean).join(', ') || null;
}

/** Told when a person signs in from a country they never signed in from before, while earlier ones are known. */
let newCountry: ((userId: string, country: string, before: string[]) => Promise<void>) | null = null;
/** Told when a sign-in is locked after too many wrong entries. */
let lockedOut: ((userId: string) => Promise<void>) | null = null;
export const onLockedOut = (listener: NonNullable<typeof lockedOut>) => { lockedOut = listener; };
export const onNewCountry = (listener: NonNullable<typeof newCountry>) => { newCountry = listener; };

/** Whether the country came with a sign-in of the agency's staff in the last 30 days. Null: nobody signed in. */
export async function countryKnown(agencyId: string): Promise<boolean | null> {
  const [r] = await queryAs<{ known: boolean | null }>('sign-in', `select bool_or(e.country is not null) as known from auth_event e join membership m on m.user_id = e.user_id and m.agency_id = $1 where e.outcome = 'success' and e.at >= $2`, [agencyId, new Date(now().getTime() - 30 * 86_400_000)]);
  return r?.known ?? null;
}

export async function recordSignIn(e: { email: string | null; userId: string | null; ip: string | null; userAgent: string | null; outcome: 'success' | 'failed' | 'second_step' | 'locked' | 'unlocked' | 'signed_out'; method: string; country?: string | null; place?: string | null; /** Why it was refused, in words. */ detail?: string | null; agencyId?: string | null }): Promise<void> {
  let userId = e.userId;
  if (!userId && e.email) userId = (await query<{ id: string }>(`select id from "user" where lower(email) = lower($1)`, [e.email]))[0]?.id ?? null;
  const before = newCountry && e.outcome === 'success' && userId && e.country ? (await queryAs<{ country: string }>('sign-in', `select distinct country from auth_event where user_id = $1 and outcome = 'success' and country is not null`, [userId])).map((r) => r.country) : [];
  await queryAs('sign-in', `insert into auth_event (at, email, user_id, outcome, method, ip, user_agent, country, place, detail, through_agency) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [now(), e.email?.toLowerCase() ?? null, userId, e.outcome, e.method, e.ip, e.userAgent?.slice(0, 400) ?? null, e.country ?? null, e.place ?? null, e.detail?.slice(0, 400) ?? null, e.agencyId ?? null]);
  if (e.outcome === 'locked' && userId && lockedOut) await lockedOut(userId).catch(logFailure('A signal for failed sign-ins could not be made'));
  if (before.length && !before.includes(e.country!)) await newCountry!(userId!, e.country!, before).catch(logFailure('A signal for a new country could not be made'));
}
