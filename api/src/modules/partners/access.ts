// How somebody at another organization gets in: through the secure link of one referral, or as a partner user on the agency's partner page. Both prove themselves with a six-digit code sent to the
// address on record, and both get a session that sees this one referral, or the referrals to and from this one organization, and nothing else. Precedents: Unite Us (referral by secure link, partner users), Box (one-time code).
import { mailIn, small } from '../messaging/mail.js';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { queueOutbox } from '../scheduling/tables.js';

registerDdl(
  `create table if not exists partner_link (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_out_id uuid not null, organization_id uuid not null, route_id uuid not null, to_address text not null,
     basis text not null, token_hash text not null unique, expires_at timestamptz not null, created_by text not null, created_at timestamptz not null, revoked_at timestamptz, revoked_by text)`,
  `create index if not exists partner_link_referral_idx on partner_link (agency_id, referral_out_id, created_at)`,
  `create table if not exists partner_code (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, for_key text not null, code_hash text not null, attempts integer not null default 0,
     expires_at timestamptz not null, used_at timestamptz, created_at timestamptz not null)`,
  `create index if not exists partner_code_key_idx on partner_code (agency_id, for_key, created_at)`,
  `create table if not exists partner_session (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, token_hash text not null unique, link_id uuid, partner_user_id uuid, organization_id uuid not null,
     name text not null, email text not null, created_at timestamptz not null, used_at timestamptz not null, ended_at timestamptz)`,
  `create table if not exists partner_opening (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_out_id uuid not null, session_id uuid not null, by_name text not null, by_email text not null, opened_at timestamptz not null, shown boolean not null)`,
  `create index if not exists partner_opening_referral_idx on partner_opening (agency_id, referral_out_id, opened_at)`,
);

export const hashOf = (v: string) => createHash('sha256').update(v).digest('hex');
export const newToken = () => randomBytes(24).toString('base64url');
const CODE_MINUTES = 10; const IDLE_MINUTES = 30; const LONGEST_HOURS = 8;
export const gone = () => new HttpError(404, 'link_ended', 'This link does not work anymore. Ask the agency for a new one.');
export const masked = (email: string) => email.replace(/^(.).*(@.*)$/, '$1…$2');

export interface LinkRow { id: string; agency_id: string; referral_out_id: string; organization_id: string; route_id: string; to_address: string; basis: 'agreement' | 'consent'; expires_at: Date; revoked_at: Date | null }
/** An active organization: one that was set inactive, deleted or merged has no access of any kind. */
const ACTIVE_ORG = `exists (select 1 from o_organization o where o.id = x.organization_id and o.agency_id = x.agency_id and o.deleted_at is null and coalesce(o.status, 'active') <> 'inactive')`;
/** The link while it is good: not revoked, not over, its organization active and its address still a confirmed route. A wrong, ended and revoked link answer the same. */
export async function linkByToken(token: string): Promise<{ link: LinkRow; agency: AgencyRow }> {
  const [link] = await query<LinkRow>(`select x.* from partner_link x where x.token_hash = $1 and x.revoked_at is null and x.expires_at > $2 and ${ACTIVE_ORG}
     and exists (select 1 from o_partner_route r where r.id = x.route_id and r.deleted_at is null and r.status = 'active' and lower(r.value) = lower(x.to_address))`, [hashOf(token), now()]);
  if (!link) throw gone(); return { link, agency: await activeAgency(link.agency_id) };
}
async function activeAgency(id: string): Promise<AgencyRow> { const [a] = await query<AgencyRow>(`select * from agency where id = $1 and status = 'active'`, [id]); if (!a) throw gone(); enterAgency(a.id); return a; }
export async function agencyOfPage(slug: string): Promise<AgencyRow> { const [a] = await query<AgencyRow>(`select * from agency where slug = $1 and status = 'active'`, [slug]); if (!a) throw new HttpError(404, 'not_found', 'This page was not found.'); enterAgency(a.id); return a; }

export interface PartnerUser { id: string; organization_id: string; name: string; email: string }
export async function userByEmail(agencyId: string, email: string): Promise<PartnerUser | null> {
  const [u] = await query<PartnerUser>(`select x.id, x.organization_id, x.name, x.email from o_partner_user x where x.agency_id = $1 and lower(x.email) = lower($2) and x.deleted_at is null and x.status = 'active' and ${ACTIVE_ORG}`, [agencyId, email.trim()]); return u ?? null;
}

/** Sends a code to the address on record, at most five an hour. The message names the agency and nothing about anybody. */
export async function sendCode(agency: AgencyRow, key: string, to: string): Promise<void> {
  const at = now(); const [recent] = await query<{ n: number }>(`select count(*)::int as n from partner_code where agency_id = $1 and for_key = $2 and created_at > $3`, [agency.id, key, new Date(at.getTime() - 3_600_000)]);
  if (recent!.n >= 5) throw new HttpError(429, 'too_many', 'Too many codes were sent. Wait an hour, or call the agency.');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query(`insert into partner_code (agency_id, for_key, code_hash, expires_at, created_at) values ($1, $2, $3, $4, $5)`, [agency.id, key, hashOf(`${key}:${code}`), new Date(at.getTime() + CODE_MINUTES * 60_000), at]);
  await queueOutbox({ agencyId: agency.id, channel: 'email', to, kind: 'partner_code', at, meta: { secret: true }, subject: `Your code for ${agency.name}`, body: mailIn('en', 'Your sign-in code', `Enter this code to continue to ${agency.name}.`, { kind: 'code', code }, small(`The code works for ${CODE_MINUTES} minutes. If you didn’t ask for it, you can ignore this email.`)) });
}
/** The try is counted before the answer is known, and a code is used up in one step, so that guesses made at the same moment cannot share it. */
export async function useCode(agencyId: string, key: string, code: string): Promise<void> {
  const at = now(); const wrong = () => badRequest('That code is wrong or has expired. Send a new code.');
  const [row] = await query<{ id: string }>(`select id from partner_code where agency_id = $1 and for_key = $2 and used_at is null and expires_at > $3 order by created_at desc limit 1`, [agencyId, key, at]); if (!row) throw wrong();
  const [tried] = await query<{ code_hash: string }>(`update partner_code set attempts = attempts + 1 where id = $1 and attempts < 5 and used_at is null returning code_hash`, [row.id]);
  if (!tried || tried.code_hash !== hashOf(`${key}:${code.replace(/\s/g, '')}`)) throw wrong();
  if (!(await query(`update partner_code set used_at = $2 where id = $1 and used_at is null returning id`, [row.id, at])).length) throw wrong();
}

export interface Session { id: string; agency_id: string; link_id: string | null; partner_user_id: string | null; organization_id: string; name: string; email: string; link: LinkRow | null }
export async function startSession(agency: AgencyRow, who: { link?: LinkRow; user?: PartnerUser; name: string; email: string }, ip: string): Promise<string> {
  const token = newToken(); const at = now();
  await query(`insert into partner_session (agency_id, token_hash, link_id, partner_user_id, organization_id, name, email, created_at, used_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $8)`, [agency.id, hashOf(token), who.link?.id ?? null, who.user?.id ?? null, who.link?.organization_id ?? who.user!.organization_id, who.name, who.email, at]);
  await audit({ agencyId: agency.id, userId: null, userName: `${who.name} (partner)`, action: 'login', object: 'organization', recordId: who.link?.organization_id ?? who.user!.organization_id, summary: who.user ? 'A partner user signed in to the partner page' : 'Opened a secure referral link with a code', ip });
  if (who.user) await query(`update o_partner_user set last_sign_in_at = $2 where id = $1`, [who.user.id, at]);
  return token;
}
/** Asked with every request: the link, the partner user and the organization must still be good at that moment. */
export async function sessionOf(token: string): Promise<{ session: Session; agency: AgencyRow }> {
  const at = now(); const over = () => new HttpError(401, 'session_over', 'You were signed out. Enter a new code to go on.');
  const [s] = await query<Session & { link_ok: LinkRow | null }>(
    `update partner_session x set used_at = $2 where x.token_hash = $1 and x.ended_at is null and x.used_at > $3 and x.created_at > $4 and ${ACTIVE_ORG}
       and (x.partner_user_id is null or exists (select 1 from o_partner_user u where u.id = x.partner_user_id and u.organization_id = x.organization_id and u.deleted_at is null and u.status = 'active'))
       and (x.link_id is null or exists (select 1 from partner_link l where l.id = x.link_id and l.revoked_at is null and l.expires_at > $2)) returning x.*`, [hashOf(token), at, new Date(at.getTime() - IDLE_MINUTES * 60_000), new Date(at.getTime() - LONGEST_HOURS * 3_600_000)]);
  if (!s) throw over(); const agency = await activeAgency(s.agency_id); const [link] = s.link_id ? await query<LinkRow>(`select * from partner_link where id = $1`, [s.link_id]) : [];
  return { session: { ...s, link: link ?? null }, agency };
}
export const endSession = (token: string) => query(`update partner_session set ended_at = $2 where token_hash = $1 and ended_at is null`, [hashOf(token), now()]);
