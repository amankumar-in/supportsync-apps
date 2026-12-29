// The one visibility check of the member website, asked by every door through which something about a member reaches the member or a helper (PORT-057):
// the website, a connected app, a notice, a guest link and a records request. `decide` and `decideContact` (access.ts) hold the rules; this file finds the facts and
// keeps each answer with its reason, once per day, person, door and part. Precedent: MyChart's proxy access audit.
import { z } from 'zod';
import { inAgency } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { sensitiveEpisodes } from '../members/episode-privacy.js';
import { helperLimitedSql } from '../compliance/limits.js';
import { decideContact, type ContactFacts, type Decision, type DenyReason, type Item, type MemberFacts } from './access.js';

registerDdl(`create table if not exists portal_visibility (agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, day date not null, person text not null, person_name text, door text not null, part text not null,
  allowed boolean not null, reason text not null, n integer not null default 0, last_at timestamptz not null, primary key (agency_id, member_id, day, person, door, part, reason))`);

export type Door = 'website' | 'app' | 'notice' | 'guest_link' | 'records_request';
export const DOORS: Record<Door, string> = { website: 'Member website', app: 'Connected app', notice: 'Text or email', guest_link: 'Invitation or guest link', records_request: 'Records request' };
/** Why something was not shown, for staff. The person who asked never reads it. */
export const WHY: Record<DenyReason | 'own_record' | 'grant' | 'on_file', string> = {
  own_record: 'The member’s own record', grant: 'Covered by the access given', on_file: 'Allowed on the helper’s record', not_this_member: 'Another member’s record', minor_consent: 'The member consents to this care alone', safety_hold: 'Safety hold', no_grant: 'No access given',
  grant_revoked: 'Access was taken back', grant_not_started: 'Access has not started', grant_expired: 'Access has ended', turned_18: 'The member turned 18', authority_ended: 'Their authority has ended', outside_scope: 'Not part of what the helper may see',
  outside_episode: 'Another episode', not_approved: 'Access is not approved yet', sensitive: 'Restricted record', not_shown: 'The agency does not show this part', member_limit: 'The member asked us not to share with them',
};
export type Tally = Map<string, { door: Door; part: string; allowed: boolean; reason: string; n: number }>;
export function count(tally: Tally, door: Door, item: Pick<Item, 'scope'>, d: Decision): Decision {
  const key = `${door}|${item.scope}|${d.reason}`; const line = tally.get(key); if (line) line.n += 1; else tally.set(key, { door, part: item.scope, allowed: d.allow, reason: d.reason, n: 1 }); return d;
}
/** Writes what was counted. A failure here is logged and never keeps the answer from the person. */
export async function keepTally(agencyId: string, memberId: string, person: { key: string; name: string | null }, tally: Tally): Promise<void> {
  if (!tally.size) return; const lines = [...tally.values()]; tally.clear();
  await inAgency(agencyId, async () => {
    const [a] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]); const at = now();
    await query(`insert into portal_visibility (agency_id, member_id, day, person, person_name, door, part, allowed, reason, n, last_at) select $1, $2, $3::date, $4, $5, l.door, l.part, l.allowed, l.reason, l.n, $6 from jsonb_to_recordset($7::jsonb) as l(door text, part text, allowed boolean, reason text, n integer)
      on conflict (agency_id, member_id, day, person, door, part, reason) do update set n = portal_visibility.n + excluded.n, last_at = excluded.last_at, person_name = excluded.person_name`, [agencyId, memberId, dayIn(a!.timezone, at), person.key, person.name, at, JSON.stringify(lines)]);
  }).catch(logFailure('Member website: what was shown could not be kept'));
}

const CONTACT = `h.id, h.member_id, concat_ws(' ', h.first_name, h.last_name) as name, coalesce(h.is_guardian, false) as is_guardian, coalesce(h.may_discuss, false) as may_discuss, coalesce(h.may_schedule, false) as may_schedule, coalesce(h.may_receive_messages, false) as may_receive_messages,
  coalesce(h.may_sign, false) as may_sign, h.valid_from::text as valid_from, h.valid_until::text as valid_until, h.revoked_on::text as revoked_on, (h.deleted_at is not null) as deleted, coalesce(h.outside_safety_hold, false) as outside_safety_hold, ${helperLimitedSql('h')} as limited`;
type OnFile = ContactFacts & { name: string; outside_safety_hold: boolean };
export interface Seen { decision: Decision; name: string; memberId: string; /** Keeps the answer with its reason. */ keep: () => Promise<void> }
/** May this helper be told, invited or given something about the member, away from the website? Without a member it is about nobody. */
export async function helperMay(agencyId: string, contactId: string, item: Omit<Item, 'episodeSensitive'>, door: Door): Promise<Seen | null> {
  const [contact] = await query<OnFile>(`select ${CONTACT} from o_member_contact h where h.agency_id = $1 and h.id = $2`, [agencyId, contactId]); if (!contact?.member_id) return null;
  const [member] = await query<MemberFacts & { timezone: string }>(`select m.id, m.date_of_birth::text as date_of_birth, coalesce(m.safety_hold, false) as safety_hold, coalesce(m.is_minor_consent, false) as is_minor_consent, a.timezone from o_member m join agency a on a.id = m.agency_id where m.agency_id = $1 and m.id = $2 and m.deleted_at is null`, [agencyId, contact.member_id]); if (!member) return null;
  const kept = item.episodeId ? (await sensitiveEpisodes(agencyId, member.id)).get(item.episodeId) : undefined;
  const decision = decideContact(contact, member, { ...item, ...(kept ? { episodeSensitive: true, minorConsent: item.minorConsent || kept.never } : {}) }, dayIn(member.timezone, now()));
  return { decision, name: contact.name, memberId: member.id, keep: () => keepTally(agencyId, member.id, { key: contact.id, name: contact.name }, new Map([['', { door, part: item.scope, allowed: decision.allow, reason: decision.reason, n: 1 }]])) };
}
/** The helper on file whose email address this is, for one of these members, when they must not hear of an appointment. */
export async function guestRefused(agencyId: string, memberIds: string[], email: string, episodeId: string | null): Promise<string | null> {
  if (!memberIds.length) return null;
  const rows = await query<{ id: string }>(`select id from o_member_contact where agency_id = $1 and member_id = any($2::uuid[]) and lower(email) = lower($3) and deleted_at is null`, [agencyId, memberIds, email]);
  for (const r of rows) { const s = await helperMay(agencyId, r.id, { scope: 'appointments', episodeId }, 'guest_link'); if (!s) continue; await s.keep(); if (!s.decision.allow) return `${s.name} is not invited: ${WHY[s.decision.reason].toLowerCase()}.`; }
  return null;
}
export const visibilityOf = (agencyId: string, memberId: string) => query<{ day: string; person_name: string | null; door: Door; part: string; allowed: boolean; reason: keyof typeof WHY; n: number; last_at: Date }>(
  `select day::text as day, person_name, door, part, allowed, reason, n, last_at from portal_visibility where agency_id = $1 and member_id = $2 order by last_at desc limit 500`, [agencyId, memberId]);
defineAction({
  name: 'list_member_website_checks', title: 'See what the member website showed', effect: 'read', permission: ['member.view'], description: 'Lists by day what was shown or refused about a member on the website, in connected apps, notices, invitations and records requests, to whom and why.',
  input: z.object({ member_id: z.string().uuid().describe('The member.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'member', i.member_id); return { entries: (await visibilityOf(ctx.agency.id, i.member_id)).map((e) => ({ ...e, door: DOORS[e.door], why: WHY[e.reason] })) }; },
});
