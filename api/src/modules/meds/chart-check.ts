// What a new prescription or medication order is compared with: every medication, order and open prescription on the member's chart, also what the
// person may not open. A match with something restricted is said in neutral words (no name, no kind), needs a reason, and is kept: a check never
// stays silent because something was hidden. Precedent: the break-the-glass alert Epic shows when a hidden medication interacts with a new order.
import { createHmac } from 'node:crypto';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { chartWarnings } from './rules.js';

registerDdl(
  `create table if not exists restricted_match (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, member_id uuid not null, day date not null, name_key text not null,
     matches jsonb not null, first_at timestamptz not null, last_at timestamptz not null, reason text, object text, record_id uuid)`,
  // One matching entry opened to one person for one order: in a medical emergency, or because the privacy officer said yes (security/match-access.ts).
  `create table if not exists restricted_opening (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, match_id uuid not null, user_id text not null, user_name text not null, affiliation text, kind text not null,
     need text not null, no_consent text, created_at timestamptz not null, disclosed_by text, disclosed_at timestamptz, closes_at timestamptz, decision text, decided_by text, decided_at timestamptz, note text, incident_id uuid)`,
  `create index if not exists restricted_opening_match_idx on restricted_opening (agency_id, match_id)`,
  `create unique index if not exists restricted_opening_asked_idx on restricted_opening (match_id) where kind = 'request' and decision is null`,
  `create unique index if not exists restricted_match_day_idx on restricted_match (agency_id, user_id, member_id, day, name_key)`,
  `create index if not exists restricted_match_record_idx on restricted_match (agency_id, record_id) where record_id is not null`,
);

export const RESTRICTED_MATCH = 'Restricted information on this chart affects this order. Review it before you continue.';
export interface Taking { object: 'medication' | 'med_order' | 'prescription'; id: string; name: string; number: string; medication_id: string | null; sensitive: boolean; mine: boolean; /** Carries a sensitive tag: open only to who opened it, whatever their role. */ tagged: boolean }
/** What the new order renews, replaces or comes from: it is not a second medication. */
export interface Same { medication_id?: string | null; order_id?: string | null; prescription_ids?: Array<string | null | undefined> }

/** Every medication the member takes or is about to take, restricted ones as well. Only for a check: what comes back is not shown as it is. */
async function taking(ctx: Ctx, memberId: string): Promise<Taking[]> {
  return openTags('medication check', () => query<Taking>(
    `select 'medication' as object, id, name, '' as number, id as medication_id, sensitive is true as sensitive, created_by is not distinct from $3 as mine, sensitive_tags is not null as tagged from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active','on_hold')
     union all select 'med_order', id, name, number, medication_id, sensitive is true, created_by is not distinct from $3, sensitive_tags is not null from o_med_order where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('unsigned','unchecked','active','held')
     union all select 'prescription', id, name, number, medication_id, sensitive is true, created_by is not distinct from $3, sensitive_tags is not null from o_prescription where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('draft','pending','signed','error')`, [ctx.agency.id, memberId, ctx.user.id]));
}

/** The medications with the same name that this person may see, and whether something restricted matches as well. */
export async function sameOnChart(ctx: Ctx, memberId: string, name: string, same: Same): Promise<{ shown: Taking[]; restricted: boolean; match_id: string | null }> {
  const all = await taking(ctx, memberId); const lines = new Set([same.medication_id, all.find((t) => t.object === 'med_order' && t.id === same.order_id)?.medication_id].filter(Boolean));
  const found = all.filter((t) => !(t.medication_id && lines.has(t.medication_id)) && t.id !== same.order_id && !(same.prescription_ids ?? []).includes(t.id) && chartWarnings(name, [], [t]).length);
  // An order and the line of the medication list it keeps are one medication.
  const once = found.filter((t) => t.object !== 'medication' || !found.some((o) => o.object !== 'medication' && o.medication_id === t.id && (o.sensitive || !t.sensitive)));
  const seen = found.some((t) => t.tagged) ? new Set((await query<{ id: string }>(`select id from o_medication where agency_id = $1 and id = any($2::uuid[]) union all select id from o_med_order where agency_id = $1 and id = any($2::uuid[]) union all select id from o_prescription where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, found.map((t) => t.id)])).map((r) => r.id)) : null;
  const open = (t: Taking) => (t.tagged ? seen!.has(t.id) : false) || !t.tagged && (!t.sensitive || ctx.can('phi.sensitive') || (t.mine && t.object !== 'medication'));
  const hidden = once.filter((t) => !open(t)); const match_id = hidden.length ? await keepMatch(ctx, memberId, name, hidden) : null;
  return { shown: once.filter(open), restricted: hidden.length > 0, match_id };
}

/** The name itself stays out of the log: by itself it could tell what is restricted. */
const keyOf = (name: string) => createHmac('sha256', process.env.BETTER_AUTH_SECRET ?? '').update(name.trim().toLowerCase()).digest('hex');
async function keepMatch(ctx: Ctx, memberId: string, name: string, hidden: Taking[]): Promise<string> {
  const [row] = await query<{ id: string; fresh: boolean }>(
    `insert into restricted_match (agency_id, user_id, member_id, day, name_key, matches, first_at, last_at) values ($1,$2,$3,$4,$5,$6,$7,$7)
     on conflict (agency_id, user_id, member_id, day, name_key) do update set last_at = excluded.last_at, matches = excluded.matches returning id, (xmax = 0) as fresh`,
    [ctx.agency.id, ctx.user.id, memberId, agencyToday(ctx), keyOf(name), JSON.stringify(hidden.map((t) => ({ object: t.object, id: t.id }))), now()]);
  if (row!.fresh) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restricted_match', object: 'member', recordId: memberId, summary: 'A new order matched restricted information, which wasn’t identified', ip: ctx.ip, userAgent: ctx.userAgent });
  return row!.id;
}
/** The order was saved in spite of the match: why, and which order it was. */
export async function continueMatch(ctx: Ctx, memberId: string, name: string, record: { object: string; id: string }, reason: string): Promise<void> {
  const [m] = await query<{ id: string }>(`update restricted_match set reason = $6, object = $7, record_id = $8, last_at = $9 where agency_id = $1 and user_id = $2 and member_id = $3 and day = $4 and name_key = $5 returning id`, [ctx.agency.id, ctx.user.id, memberId, agencyToday(ctx), keyOf(name), reason, record.object, record.id, now()]);
  // What was opened for this order closes with it.
  if (m) await query(`update restricted_opening set closes_at = $2 where match_id = $1 and closes_at > $2`, [m.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restricted_match', object: record.object, recordId: record.id, summary: 'Continued after a match with restricted information', reason, ip: ctx.ip, userAgent: ctx.userAgent });
}
/** For the people who order: the matches a saved order was continued with. Others are not told. */
export const continuedMatches = (agencyId: string, recordId: string): Promise<Array<{ reason: string }>> => query(`select reason from restricted_match where agency_id = $1 and record_id = $2 and reason is not null order by last_at`, [agencyId, recordId]);
