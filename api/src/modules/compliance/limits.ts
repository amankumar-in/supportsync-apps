// A member's limit on sharing (45 CFR 164.522(a)): whom the agency agreed not to tell, and what about. This is the one place that says whether a limit stands in the way.
// The sharing check (canDisclose) asks here, and so does every way out that does not go through it: claims, authorization requests, eligibility checks, plan files, data exports, helpers and partners.
// Law, read on 2026-12-29 at law.cornell.edu and hhs.gov: an agency may decline, except when the member paid in full and the health plan is not to be told (a)(1)(vi); an agreed limit binds (a)(1)(iii);
// it does not stop what the law requires or public health reporting (a)(1)(v), nor emergency treatment, whose provider is asked not to share further (a)(1)(iv); the member can end it (a)(2).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';

export type LimitWho = 'organization' | 'contact' | 'person' | 'health_plan';
export interface SharingLimit {
  id: string; number: string; member_id: string; who: LimitWho; organization_id: string | null; contact_id: string | null; payer_id: string | null; /** Every name the person or place goes by here. */ names: string[];
  /** Empty: everything. */ kinds: string[]; /** For a health plan: the care the limit is about. Empty: all care. */ care_from: string | null; care_to: string | null; since: string; lifted_until: Date | null; lifted_reason: string | null;
}
export interface Recipient { name?: string | null; organizationId?: string | null; contactId?: string | null; payerId?: string | null }

const COLUMNS = `r.id, r.number, r.member_id, r.limit_who as who, r.limit_organization_id as organization_id, r.limit_contact_id as contact_id, r.limit_payer_id as payer_id, coalesce(r.limit_kinds, '{}') as kinds, r.limit_care_from::text as care_from, r.limit_care_to::text as care_to,
  r.limit_since::text as since, r.limit_lifted_until as lifted_until, r.limit_lifted_reason as lifted_reason, array_remove(array[r.limit_name, o.name, nullif(trim(concat_ws(' ', h.first_name, h.last_name)), ''), p.name, p.short_name], null) as names`;
const FROM = `o_records_request r left join o_organization o on o.id = r.limit_organization_id and o.agency_id = r.agency_id left join o_member_contact h on h.id = r.limit_contact_id and h.agency_id = r.agency_id left join o_payer p on p.id = r.limit_payer_id and p.agency_id = r.agency_id`;
const AGREED = `r.kind = 'limit' and r.limit_decision = 'agreed' and r.deleted_at is null`;

/** The limits in force on a day. Without a day: today, where an ended one no longer counts. */
export const limitsOf = (agencyId: string, memberId: string, on?: string | null) => query<SharingLimit>(
  `select ${COLUMNS} from ${FROM} where r.agency_id = $1 and r.member_id = $2 and ${AGREED} and ($3::date is null and r.limit_ended_on is null or r.limit_since <= $3::date and (r.limit_ended_on is null or r.limit_ended_on > $3::date)) order by r.limit_since, r.number`, [agencyId, memberId, on ?? null]);
/** Everybody whose limit is about one recipient: for files that hold many members. */
export const limitsAbout = async (agencyId: string, to: Recipient) => (await query<SharingLimit>(`select ${COLUMNS} from ${FROM} where r.agency_id = $1 and ${AGREED} and r.limit_ended_on is null`, [agencyId])).filter((l) => isAbout(l, to));

/** A limit that covers everything a helper could be told, as SQL about the helper's own record. */
export const helperLimitedSql = (h: string): string => `exists (select 1 from o_records_request lr where lr.agency_id = ${h}.agency_id and lr.limit_contact_id = ${h}.id and lr.kind = 'limit' and lr.limit_decision = 'agreed' and lr.limit_ended_on is null and lr.deleted_at is null and (coalesce(cardinality(lr.limit_kinds), 0) = 0 or 'general_medical' = any(lr.limit_kinds)))`;

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(the|inc|incorporated|llc|llp|corp|corporation|co|company|pc|dr|md|rn|lcsw)\b/g, ' ').replace(/\s+/g, ' ').trim();
/** Names are typed by hand in several places, so “Mercy Clinic, Inc.” and “Mercy Clinic (records office)” count as “Mercy Clinic”. One word alone has to be the whole name. */
export function sameName(a: string, b: string): boolean {
  const [x, y] = [plain(a), plain(b)].sort((p, q) => p.length - q.length) as [string, string]; if (!x) return false;
  return x === y || (x.includes(' ') && ` ${y} `.includes(` ${x} `));
}
export function isAbout(l: Pick<SharingLimit, 'who' | 'organization_id' | 'contact_id' | 'payer_id' | 'names'>, to: Recipient): boolean {
  if (l.who === 'organization' && l.organization_id && to.organizationId) return l.organization_id === to.organizationId;
  if (l.who === 'contact' && l.contact_id && to.contactId) return l.contact_id === to.contactId;
  if (l.who === 'health_plan' && l.payer_id && to.payerId) return l.payer_id === to.payerId;
  return Boolean(to.name?.trim()) && l.names.some((n) => sameName(n, to.name!));
}
const ofKind = (l: SharingLimit, kind?: string | null) => !kind || !l.kinds.length || l.kinds.includes(kind);
export const setAside = (l: Pick<SharingLimit, 'lifted_until'>): boolean => Boolean(l.lifted_until && new Date(l.lifted_until) > now());

/** Why this may not be shared, in words for staff. The kind is not named: the person who asked chose it. */
export const limitWords = (l: SharingLimit, to?: string | null): string => `The member asked us not to share ${l.kinds.length ? 'this kind of information' : 'their information'} with ${to?.trim() || l.names[0] || 'this recipient'}, and we agreed on ${usDay(l.since)} (${l.number}).`;
/** What the sharing check adds: the limit that forbids it, or a remark on a share that stays allowed. A recipient nobody named can be the very one. */
export async function limitOnSharing(agencyId: string, memberId: string, to: Recipient, kind: string, on?: string | null): Promise<{ limit: SharingLimit; stops: boolean; words: string } | null> {
  const all = (await limitsOf(agencyId, memberId, on)).filter((l) => ofKind(l, kind)); if (!all.length) return null;
  if (!to.name?.trim() && !to.organizationId && !to.contactId && !to.payerId) return { limit: all[0]!, stops: true, words: 'The member limited who may get this. Say who receives it first.' };
  const mine = all.filter((l) => isAbout(l, to)); const l = mine.find((x) => !setAside(x) && !x.care_from && !x.care_to) ?? mine[0]; if (!l) return null;
  if (setAside(l)) return { limit: l, stops: false, words: `Emergency treatment: the limit ${l.number} is set aside until its time runs out. Ask them not to share it further.` };
  if (l.care_from || l.care_to) return { limit: l, stops: false, words: `Leave out the care ${careWords(l)}: the member asked us not to tell ${l.names[0]} about it (${l.number}).` };
  return { limit: l, stops: true, words: limitWords(l, to.name) };
}
const careWords = (l: SharingLimit) => (l.care_from && l.care_to ? (l.care_from === l.care_to ? `on ${usDay(l.care_from)}` : `from ${usDay(l.care_from)} to ${usDay(l.care_to)}`) : l.care_from ? `from ${usDay(l.care_from)} on` : `until ${usDay(l.care_to!)}`);

/** A limit that keeps care on these days from a health plan. Without days only a limit on all care counts. */
export async function planLimit(agencyId: string, memberId: string, payerId: string, care?: { from: string; to?: string | null } | null): Promise<SharingLimit | null> {
  return (await limitsOf(agencyId, memberId)).find((l) => l.who === 'health_plan' && isAbout(l, { payerId }) && (!l.care_from && !l.care_to ? true : Boolean(care && (!l.care_to || care.from <= l.care_to) && (!l.care_from || (care.to ?? care.from) >= l.care_from)))) ?? null;
}
export const planLimitWords = (l: SharingLimit): string => `The member asked us not to tell ${l.names[0]} about this care, and we agreed on ${usDay(l.since)} (${l.number}).`;
/** Stops what would tell the plan: a claim, an authorization request, an eligibility check. */
export async function assertPlanMayKnow(ctx: Ctx, memberId: string, payerId: string, care?: { from: string; to?: string | null } | null): Promise<void> {
  const l = await planLimit(ctx.agency.id, memberId, payerId, care); if (l) throw conflict(`Nothing was sent. ${planLimitWords(l)}`);
}
/** Stops a share of any kind with one recipient, where the kinds are not chosen: a referral, a status, an export. */
export async function anyLimit(agencyId: string, memberId: string, to: Recipient): Promise<SharingLimit | null> {
  return (await limitsOf(agencyId, memberId)).find((l) => (!l.kinds.length || l.kinds.includes('general_medical')) && !setAside(l) && !l.care_from && !l.care_to && isAbout(l, to)) ?? null;
}
