// Group sessions given under a county referral. The service on the session (`group_service`) decides who may be on its roster, who may see it and what a message about it says.
// Domestic violence groups: their own permission, survivor and accountability participants never together, a safe-contact check before every message, neutral words (PROG-227).
// Group counseling: the size per facilitator is a program rule, and going past it opens a review (PROG-228).
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import type { HookContext } from '../../platform/types.js';
import { dvContactProblem, dvGroupProblem } from './county.js';
import { ruleFor, ruleNumber } from './rules.js';
import { DV, isDvService } from './services-list.js';

type Row = Record<string, unknown>;
type Line = { member_id: string; status?: string | null };
/** Everyone who is or may come to be in the room: enrolled, waiting for a place, or named on the entry. */
const peopleOf = (r: Row | null | undefined): string[] => (r ? [...new Set([
  ...(Array.isArray(r.roster) ? (r.roster as Line[]).filter((e) => e.status !== 'removed').map((e) => String(e.member_id)) : []),
  ...(Array.isArray(r.member_ids) ? (r.member_ids as string[]).map(String) : []), ...(r.member_id ? [String(r.member_id)] : [])])] : []);
// People who may not see the county referral also meet this sentence, so it does not say why.
const REFUSED = 'This participant can’t be added to this group. Check their county referral first.';

/** Asked on every save of a calendar entry, so that no way onto a roster goes around it. Marking attendance is never refused: a referral may have ended since. */
export async function checkGroup(ctx: HookContext, next: Row, existing: Row | null): Promise<void> {
  const v = { ...(existing ?? {}), ...next }; const service = (v.group_service as string | null | undefined) ?? null;
  if (isDvService(service) && v.is_group !== true) throw badRequest('This service is given in a group session.');
  if (isDvService(service) && v.open_registration === true) throw badRequest('Members can’t sign up for this group themselves.');
  if (!['roster', 'member_ids', 'member_id', 'group_service', 'program_id'].some((k) => next[k] !== undefined)) return;
  const people = peopleOf(v); if (!people.length) return;
  // One date taken out of a series, or its second half, brings along people who were already checked.
  let before = peopleOf(existing); const from = v.series_id ?? v.split_from_id;
  if (!existing && from) { const [origin] = await ctx.query<Row>(`select roster, member_ids, member_id, group_service from o_calendar_event where agency_id = $1 and id = $2`, [ctx.agencyId, from]); if (origin && (origin.group_service ?? null) === service) before = peopleOf(origin); }
  const added = existing && (existing.group_service ?? null) !== service ? people : people.filter((x) => !before.includes(x)); if (!added.length) return;
  if (isDvService(service)) {
    const mixed = await dvGroupProblem(ctx.query, ctx.agencyId, people, service, 'mixed'); if (mixed) throw badRequest(mixed);
    const missing = await dvGroupProblem(ctx.query, ctx.agencyId, added, service, 'missing'); if (missing) throw badRequest(missing); return;
  }
  const dv = await ctx.query<{ member_id: string; service: string; program_id: string; only: boolean }>(
    `select c.member_id, c.service, c.program_id, not exists (select 1 from o_county_authorization o where o.agency_id = c.agency_id and o.member_id = c.member_id and o.program_id = c.program_id and o.status = 'active' and o.deleted_at is null and o.service <> all($3::text[])) as only
       from o_county_authorization c where c.agency_id = $1 and c.member_id = any($2::uuid[]) and c.service = any($3::text[]) and c.status = 'active' and c.deleted_at is null`, [ctx.agencyId, people, DV]);
  if (new Set(dv.map((x) => x.service)).size > 1) throw badRequest(REFUSED);
  // A domestic violence group that nobody marked as one would be open to everybody and named in its messages.
  if (v.is_group === true && v.program_id && dv.some((x) => x.only && x.program_id === v.program_id && added.includes(x.member_id))) throw badRequest(REFUSED);
}

/** Only people with the permission may make a session a domestic violence group, or change it into something else. */
export function assertGroupService(ctx: Ctx, next: unknown, before?: unknown): void {
  if (next !== undefined && (next ?? null) !== (before ?? null) && (isDvService(next) || isDvService(before)) && !ctx.can('dv.roster')) throw forbidden('Your role does not include these groups.');
}

/** Why a message may not go to a member now, in words that give nothing away to people outside the group. Every message to a member asks this first. */
export async function safeContactProblem(agencyId: string, memberId: string, today: string): Promise<string | null> {
  return (await dvContactProblem(query, agencyId, memberId, today)) ? 'Contact details need a safety check first.' : null;
}
/** The same at the moment a message leaves: only for a number or address of the member or of their helpers, so that mail about the member to a plan or partner goes on. */
export async function unsafeAddress(agencyId: string, memberId: string, address: string): Promise<string | null> {
  const [agency] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]); const problem = agency ? await safeContactProblem(agencyId, memberId, dayIn(agency.timezone, now())) : null; if (!problem) return null;
  const theirs = await query<{ a: string | null }>(`select unnest(array[phone, phone_alt, email]) as a from o_member where agency_id = $1 and id = $2 union all select unnest(array[phone, email]) from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId]);
  const same = (x: string) => (x.includes('@') ? x.trim().toLowerCase() : x.replace(/\D/g, '').slice(-10)); return theirs.some((r) => r.a && same(r.a) === same(address)) ? problem : null;
}
/** Asks the person who holds the referral to make that check. One task per referral, closed by the check. */
export async function askSafeContact(ctx: Ctx, memberId: string, fallback: string | null): Promise<void> {
  const [r] = await query<{ id: string; owner_id: string | null; episode_id: string | null }>(`select id, owner_id, episode_id from o_county_authorization where agency_id = $1 and member_id = $2 and service = any($3::text[]) and status = 'active' and deleted_at is null order by received_at desc limit 1`, [ctx.agency.id, memberId, DV]); if (!r) return;
  const { createTask } = await import('../clinical/common.js');
  await createTask(ctx, { subject: 'Check how to reach the participant safely', description: 'A message was not sent because the contact details were not checked in the last 30 days.', assignee_id: r.owner_id ?? fallback, member_id: memberId, episode_id: r.episode_id, due_date: agencyToday(ctx), source: 'County referral', source_key: `county:${r.id}:safe_contact` });
}
/** When each person's contact was last checked, for the roster of a domestic violence group. */
export async function safeContacts(ctx: Ctx, memberIds: string[]): Promise<Map<string, { referral_id: string; ok: boolean; on: string | null }>> {
  const today = agencyToday(ctx); const rows = memberIds.length ? await query<{ id: string; member_id: string; ok: boolean | null; on: string | null }>(`select distinct on (member_id) id, member_id, safe_contact_confirmed as ok, to_char(safe_contact_on, 'YYYY-MM-DD') as on from o_county_authorization where agency_id = $1 and member_id = any($2::uuid[]) and service = any($3::text[]) and status = 'active' and deleted_at is null order by member_id, received_at desc`, [ctx.agency.id, memberIds, DV]) : [];
  return new Map(rows.map((r) => [r.member_id, { referral_id: r.id, ok: Boolean(r.ok === true && r.on && r.on >= addDays(today, -30)), on: r.on }]));
}

/** Who may be served in a session on its day: an approved authorization of the plan, or an active county referral, which is what authorizes a county's services. Null: not judged. */
export async function authorizedFor(ctx: Ctx, row: Row, memberIds: string[], day: string): Promise<Map<string, boolean | null>> {
  const plan = ctx.can('authorization.view'); const county = ctx.can('county_authorization.view'); const judged = Boolean(row.program_id) && memberIds.length > 0 && (plan || county);
  const rows = judged ? await query<{ member_id: string }>(
    `select member_id from o_authorization where $5 and agency_id = $1 and deleted_at is null and member_id = any($2::uuid[]) and program_id = $3 and status in ('approved', 'partial') and (start_date is null or start_date <= $4::date) and (end_date is null or end_date >= $4::date)
     union select member_id from o_county_authorization where $6 and agency_id = $1 and deleted_at is null and member_id = any($2::uuid[]) and program_id = $3 and status = 'active' and ($7::text is null or service = $7) and start_date <= $4::date and end_date >= $4::date`,
    [ctx.agency.id, memberIds, row.program_id, day, plan, county, row.group_service ?? null]) : [];
  const yes = new Set(rows.map((r) => r.member_id)); return new Map(memberIds.map((x) => [x, yes.has(x) ? true : judged && plan && county ? false : null]));
}

export interface GroupLimit { limit: number; from: 'class' | 'rule' | 'agency'; confirmed: boolean }
/** How many people a session holds. The size of a counseling group is the program's rule, whatever the entry says, and a second helper does not raise it. */
export async function groupLimit(ctx: Ctx, row: Row, agencyDefault: number | null): Promise<GroupLimit | null> {
  const own = Number(row.capacity ?? 0) || null; const service = String(row.group_service ?? '');
  if (service === 'county_counseling' || service.startsWith('bh_')) {
    const rule = await ruleFor(query, ctx.agency.id, { program_id: row.program_id, payer_id: row.payer_id }, 'group_size', agencyToday(ctx)); const size = ruleNumber(rule);
    if (size && (!own || size < own)) return { limit: size, from: 'rule', confirmed: Boolean(rule?.confirmed) };
  }
  return own ? { limit: own, from: 'class', confirmed: true } : agencyDefault ? { limit: agencyDefault, from: 'agency', confirmed: false } : null;
}
