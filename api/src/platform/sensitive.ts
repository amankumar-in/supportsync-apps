// Sensitive tags: which there are, who may open them, and what is open for a request. One tagging system for three rule sets: substance use treatment
// records (42 CFR Part 2), California sensitive services (Civil Code 56.05, 56.101), and what a minor consented to alone (Health and Safety Code 123115).
// The database itself keeps a tagged record back and seals its words (db/tags.ts). Everything about access is decided here, so that the contents can
// move to a store of their own later without a change in other areas. Screens and steps: modules/security/sensitive-records.ts.
// Precedent: Epic break-the-glass with a reason and a time, on top of a role that is approved for the kind of record.
import { heldIds } from './staff-roles.js';
import type { FastifyRequest } from 'fastify';
import { query } from '../db/client.js';
import { enterTags, openedFor, openedTags, openTags } from '../db/scope.js';
import { env } from '../env.js';
import { agencyToday } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import type { Ctx } from '../lib/context.js';
import { assistantScope } from '../modules/assistant/scope.js';
import { audit } from './audit.js';
import { registerDdl, tableOf } from './ddl.js';
import { definePicklist, getObject } from './registry.js';
import { grantedTags, TRAINEE_SQL } from './trainee-grants.js';
import { isTrainee } from './staff-roles.js';

export const SENSITIVE_TAGS = { sensitive_service: 'Sensitive service', abortion: 'Abortion', part2: 'Substance use treatment (Part 2)', minor_consent: 'Minor consent', hiv: 'HIV', mental_health: 'Mental health' } as const;
export type SensitiveTag = keyof typeof SENSITIVE_TAGS;
export const TAG_KEYS = Object.keys(SENSITIVE_TAGS) as SensitiveTag[];
/** Never opened from outside California, or from a place that is not known (Civil Code 56.101(c)). */
export const CALIFORNIA_ONLY: SensitiveTag[] = ['sensitive_service', 'abortion'];
definePicklist('sensitive_tag', 'Sensitive tags', TAG_KEYS.map((value) => ({ value, label: SENSITIVE_TAGS[value] })), true);

/** How long an opening lasts after its last use, and at most. Not confirmed: point for counsel. */
export const IDLE_MINUTES = 30; export const MOST_HOURS = 8;

registerDdl(
  `create table if not exists tag_approval (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, tag text not null, role_id uuid, user_id text, approved boolean not null,
     note text, decided_by text not null, decided_by_name text not null, decided_at timestamptz not null, ended_at timestamptz, check ((role_id is null) <> (user_id is null)))`,
  `create unique index if not exists tag_approval_now on tag_approval (agency_id, tag, coalesce(role_id::text, user_id)) where ended_at is null`,
  `create table if not exists tag_opening (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, user_id text not null, user_name text not null, tags text[] not null,
     reason text not null, details text not null, opened_at timestamptz not null, used_at timestamptz not null, ended_at timestamptz)`,
  `alter table tag_opening add column if not exists outside_at timestamptz`,
  `alter table tag_opening add column if not exists basis text`,
  `alter table tag_approval add column if not exists ends_on date`,
  // One record can be opened by itself: a referral has tags before anybody made a member of the person.
  `alter table tag_opening alter column member_id drop not null`, `alter table tag_opening add column if not exists object text`, `alter table tag_opening add column if not exists record_id uuid`,
  `create index if not exists tag_opening_person on tag_opening (agency_id, user_id, used_at desc)`,
);

/** The tags this person may open: approved by the privacy officer for them or for their role. A refusal for the person counts before the role. An approval counts through its end date;
 *  the daily check then ends it and tells the person (security/sensitive-records.ts). */
export async function approvedTags(ctx: Ctx, /** Whom it is about: a trainee is let in to one member at a time, by their supervisor. */ memberId?: string | null): Promise<SensitiveTag[]> {
  if (assistantScope()) return []; if (ctx.support) return ctx.support.tags;
  if (isTrainee(ctx)) { const has = memberId ? await grantedTags(ctx.agency.id, ctx.user.id, memberId, agencyToday(ctx)) : []; return TAG_KEYS.filter((t) => has.includes(t)); }
  const rows = await query<{ tag: SensitiveTag; approved: boolean; user_id: string | null }>(`select tag, approved, user_id from tag_approval where agency_id = $1 and ended_at is null and (ends_on is null or ends_on >= $4::date) and (user_id = $2 or role_id = any($3::uuid[]))`, [ctx.agency.id, ctx.user.id, heldIds(ctx), agencyToday(ctx)]);
  // Substance use treatment records need the confirmation of a lawyer besides (modules/compliance/auditors.ts).
  return TAG_KEYS.filter((t) => { if (t === 'part2' && ctx.auditor && !ctx.auditor.part2) return false; const own = rows.find((r) => r.tag === t && r.user_id); return own ? own.approved === true : rows.some((r) => r.tag === t && r.approved === true); });
}

/** The staff who may open a record with all these tags, by the same rules as `approvedTags`. For choosing who works on it and who hears of it, never for showing. */
export async function approvedStaff(agencyId: string, tags: readonly string[], today: string): Promise<Set<string>> {
  const rows = tags.length ? await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and not exists (select 1 from role r where r.id = m.role_id and ${TRAINEE_SQL}) and not exists (select 1 from unnest($2::text[]) t where coalesce(
      (select a.approved from tag_approval a where a.agency_id = $1 and a.ended_at is null and (a.ends_on is null or a.ends_on >= $3::date) and a.tag = t and a.user_id = m.user_id),
      (select bool_or(a.approved) from tag_approval a where a.agency_id = $1 and a.ended_at is null and (a.ends_on is null or a.ends_on >= $3::date) and a.tag = t and (a.role_id = m.role_id or a.role_id in (select s.role_id from staff_role s where s.agency_id = $1 and s.user_id = m.user_id and (s.starts_on is null or s.starts_on <= $3::date) and (s.ends_on is null or s.ends_on >= $3::date)))), false) is false)`, [agencyId, tags, today]) : [];
  return new Set(rows.map((r) => r.user_id));
}

/** Where the request comes from, as the network in front of the server says it. Development counts as California. */
export type Place = 'california' | 'elsewhere' | 'unknown';
export function placeOf(request: Pick<FastifyRequest, 'headers'>): Place {
  const one = (h: string) => { const v = request.headers[h]; return (Array.isArray(v) ? v[0] : v)?.trim().toUpperCase() ?? ''; };
  const country = one('cf-ipcountry'); const region = one('cf-region-code');
  if (country && country !== 'US' && country !== 'XX') return 'elsewhere'; if (country === 'US' && region) return region === 'CA' ? 'california' : 'elsewhere';
  return env.NODE_ENV === 'production' ? 'unknown' : 'california';
}
export const openFrom = (tags: SensitiveTag[], place: Place): SensitiveTag[] => (place === 'california' ? tags : tags.filter((t) => !CALIFORNIA_ONLY.includes(t)));

/** Whether this person may open a record with these tags at all: every tag on it must be approved for them. It is still opened with a reason. */
export async function mayOpenTags(ctx: Ctx, tags: readonly string[]): Promise<boolean> { const may = await approvedTags(ctx); return tags.every((t) => may.includes(t as SensitiveTag)); }
/** For SQL written by hand that runs while a named way has the tags open and whose answer a person sees: leaves tagged rows out, unless the person opened them. */
export const tagsSql = (alias: string): string => (openedTags() && !assistantScope() ? 'true' : `${alias}.sensitive_tags is null`);

/** For a question written by hand that leaves restricted rows out for people without that access: adds what this person opened. The database shows nothing else of it. */
export const orOpened = (alias: string): string => (openedTags() && !assistantScope() ? ` or ${alias}.sensitive_tags is not null` : '');
/** The same for a row that was read: a tagged one is only at hand when this person opened it. */
export const isOpened = (row: Record<string, unknown> | null | undefined): boolean => Boolean(row?.sensitive_tags && openedTags() && !assistantScope());

/** Whether this person opened this very row. For rows that a named way read, where a tagged one is at hand without anybody having opened it. */
export const rowOpened = (row: Record<string, unknown>): boolean => { const tags = row.sensitive_tags as string[] | null | undefined; if (!tags?.length) return true;
  return !assistantScope() && [row.member_id, row.id].some((id) => { const open = typeof id === 'string' ? openedFor(id) : []; return tags.every((t) => open.includes(t)); }); };

/** The kinds of tag a member has on file. For deciding, never for showing. */
export const tagsOfMember = (agencyId: string, memberId: string, tables: string[]): Promise<SensitiveTag[]> => openTags('opening', async () => (await query<{ tag: SensitiveTag }>(
  `select distinct unnest(tags) as tag from (${tables.map((t) => `select sensitive_tags as tags from ${t} where agency_id = $1 and member_id = $2 and sensitive_tags is not null and deleted_at is null`).join(' union all ')}) x`, [agencyId, memberId])).map((r) => r.tag));

export interface TagOpening { id: string; /** Of one member, or of one record by itself (`object`, `record_id`). */ member_id: string | null; object: string | null; record_id: string | null; user_id: string; user_name: string; tags: SensitiveTag[]; reason: string; details: string; opened_at: Date; used_at: Date; ended_at: Date | null }
export const endsAt = (o: Pick<TagOpening, 'opened_at' | 'used_at'>): Date => new Date(Math.min(new Date(o.used_at).getTime() + IDLE_MINUTES * 60_000, new Date(o.opened_at).getTime() + MOST_HOURS * 3_600_000));

/** Addresses that answer for many members, or for more than the screen in front of the person. An opening never counts there. */
const NEVER = /^\/api\/(search|assistant|ai|reports|dashboards|home|exports?|imports|notifications|meta)\b|\/(lookup|export|print-list)(\/|\?|$)/;
/** With a lead go its appointments, requests, eligibility checks and conversations: nobody is a member yet through whom they could be opened. */
const LEAD_PARTS = ['o_calendar_event', 'o_crm_request', 'o_eligibility_check'].map((t) => ` union all select id from ${t} where agency_id = $1 and lead_id = $3`).join('') + ` union all select id from o_conversation where agency_id = $1 and linked_object = 'lead' and linked_id = $3::text`;
/** A request may name an opening (the page a person opened with a reason). Its tags are open for this request, if it is theirs, still runs, still is approved, and comes from a place where these may be read. */
export async function useOpening(ctx: Ctx, request: FastifyRequest): Promise<void> {
  // A picture or a file that the browser opens by its address names the opening in the address. It is no secret: it counts only for the person who opened.
  const id = request.headers['x-restricted-open'] ?? (request.method === 'GET' ? (request.query as Record<string, unknown> | undefined)?.restricted_open : undefined); if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || assistantScope() || NEVER.test(request.url)) return;
  const [o] = await query<TagOpening>(`select * from tag_opening where id = $1 and agency_id = $2 and user_id = $3 and ended_at is null`, [id, ctx.agency.id, ctx.user.id]); const at = now();
  if (!o || endsAt(o) <= at) return;
  const [about] = o.member_id || !o.record_id || !isTrainee(ctx) ? [] : await openTags('opening', () => query<{ member_id: string | null }>(`select to_jsonb(t) ->> 'member_id' as member_id from ${tableOf(getObject(o.object!)!)} t where t.id = $1 and t.agency_id = $2`, [o.record_id, ctx.agency.id]));
  const may = await approvedTags(ctx, o.member_id ?? about?.member_id); const mine = o.tags.filter((t) => may.includes(t)); const tags = openFrom(mine, placeOf(request));
  if (tags.length < mine.length && (await query(`update tag_opening set outside_at = $2 where id = $1 and outside_at is null returning 1`, [o.id, at])).length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'restricted_refused', object: o.object ?? 'member', recordId: o.record_id ?? o.member_id!, summary: 'Refused: restricted records kept closed outside California', ip: ctx.ip, userAgent: ctx.userAgent });
  if (!tags.length) return;
  // Used means that a person did something: a page that refreshes by itself does not keep the records open.
  const said = Date.parse(String(request.headers['x-activity-at'] ?? '')); const used = Number.isFinite(said) ? new Date(Math.min(at.getTime(), said)) : at;
  if (used.getTime() - new Date(o.used_at).getTime() > 60_000) await query(`update tag_opening set used_at = $2 where id = $1`, [o.id, used]);
  // With a record go the files that hang on it, with a referral its plan forms, also after they became a member's, and with a group session the other dates of its series.
  const files = o.record_id ? (await openTags('opening', () => query<{ id: string }>(`select document_id as id from doc_link where agency_id = $1 and object = $2 and record_id = $3 union all select id from o_plan_form where agency_id = $1 and $2 = 'referral' and referral_id = $3 union all select e.id from o_calendar_event e join o_calendar_event o on o.id = $3 and o.agency_id = $1 where $2 = 'calendar_event' and e.agency_id = $1 and coalesce(e.series_id, e.id) = coalesce(o.series_id, o.id)${o.object === 'lead' ? LEAD_PARTS : ''}`, [ctx.agency.id, o.object, o.record_id]))).map((f) => f.id) : [];
  enterTags(o.record_id ? [o.record_id, ...files] : o.member_id!, tags);
}
