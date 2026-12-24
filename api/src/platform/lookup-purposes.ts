// Choosing a member from outside the caseload. A picker shows a person only the members they may open. Four kinds of work must find somebody else's member, and each is named here with who may do it,
// what they must type and on which records the choice may be saved. The answer holds a name, a record number and a date of birth, enough to tell two people apart. Every such search is in the audit log.
// Work that is not here needs no exception: assigning staff picks staff, and moving a caseload, merging duplicates and moving a charge are done by roles that see all members.
import { matchKey } from '../db/tags.js';
import { reachOf } from './staff-roles.js';
import { query } from '../db/client.js';
import type { Ctx } from '../lib/context.js';
import { audit } from './audit.js';
import { getRecord, lookupSearch, visibleIds, type LookupOption } from './engine.js';

interface Purpose {
  /** For the audit log. */
  what: string;
  may: (ctx: Ctx) => boolean;
  /** Finds by part of a name. Otherwise the person must already know the member: the last name with the date of birth, or a whole member number or CIN. */
  byName?: true;
  /** Record types on which a member from outside the caseload may be saved. */
  saves: string[];
}
const PURPOSES = {
  booking: { what: 'to book an appointment', may: (ctx) => ctx.can('scheduling.manage_others') && ctx.can('calendar_event.edit'), byName: true, saves: ['calendar_event', 'waitlist_entry', 'appointment_request', 'recall'] },
  intake: { what: 'to match a referral', may: (ctx) => ctx.can('referral.edit'), saves: ['referral'] },
  filing: { what: 'to file a document', may: (ctx) => ctx.can('document.edit'), saves: ['document'] },
  reporting: { what: 'to file a grievance or an incident', may: (ctx) => ctx.can('grievance.create') || ctx.can('incident_report.create'), saves: ['grievance', 'incident_report'] },
} satisfies Record<string, Purpose> as Record<'booking' | 'intake' | 'filing' | 'reporting', Purpose>;
export type PurposeKey = keyof typeof PURPOSES;
export const PURPOSE_KEYS = Object.keys(PURPOSES) as [PurposeKey, ...PurposeKey[]];

const limited = (ctx: Ctx) => reachOf(ctx, 'member') !== 'all';
export const maySaveBeyond = (ctx: Ctx, object: string): boolean => Object.values(PURPOSES).some((p) => p.saves.includes(object) && p.may(ctx));
/** Writes down that a member from outside the person's caseload was put on a record. Being shown as a possible match is not logged by itself; using it is. */
export const logChosen = (ctx: Ctx, memberId: string, object: string, recordId: string | null, q: typeof query = query): Promise<void> => audit({
  agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'chosen_outside', object: 'member', recordId: memberId, ip: ctx.ip, userAgent: ctx.userAgent,
  summary: `Chose a member outside the caseload ${Object.values(PURPOSES).find((p) => p.saves.includes(object) && p.may(ctx))?.what ?? ''}`.trim(), changes: { [object]: { from: null, to: recordId } },
}, q);
/** The member a person chose for one of these kinds of work, when the step saves it itself. Not found for a member they may not choose. */
export async function chosenMember(ctx: Ctx, memberId: string, object: string, recordId: string): Promise<void> {
  const beyond = limited(ctx) && maySaveBeyond(ctx, object); await getRecord(ctx, 'member', memberId, { system: beyond });
  if (beyond && !(await visibleIds(ctx, 'member', [memberId])).has(memberId)) await logChosen(ctx, memberId, object, recordId);
}
/** For the forms: which purpose the member field of a record type has for this person. */
export const purposeFor = (ctx: Ctx, object: string): PurposeKey | undefined => (limited(ctx) ? PURPOSE_KEYS.find((k) => PURPOSES[k].saves.includes(object) && PURPOSES[k].may(ctx)) : undefined);
/** What the picker tells a person to type. Null when they see all members anyway, or have no such exception. */
export const beyondHint = (ctx: Ctx, key: PurposeKey): 'name' | 'details' | null => (!limited(ctx) || !ctx.can('member.view') || !PURPOSES[key].may(ctx) ? null : PURPOSES[key].byName ? 'name' : 'details');

const like = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
/** "Lopez 4/9/1980", "1980-04-09 lopez". */
function details(q: string): { born: string; last: string } | null {
  const m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(q); const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(q); const hit = iso ?? m; if (!hit) return null;
  const [y, mo, d] = iso ? [iso[1]!, iso[2]!, iso[3]!] : [m![3]!, m![1]!, m![2]!]; const born = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const last = q.replace(hit[0], ' ').replace(/[\s,]+/g, ' ').trim(); return last.length > 1 && !Number.isNaN(Date.parse(born)) && new Date(born).toISOString().startsWith(born) ? { born, last } : null;
}

/** Members outside the caseload for one purpose, marked as such. Nothing when the words are too few. */
export async function findBeyond(ctx: Ctx, key: PurposeKey, q: string, not: Set<string>): Promise<LookupOption[]> {
  if (!beyondHint(ctx, key)) return [];
  const text = q.trim(); const known = details(text); const name = PURPOSES[key].byName && text.replace(/[^\p{L}]/gu, '').length >= 3 ? text.split(/[\s,]+/).filter(Boolean).slice(0, 6) : null; if (text.length < 3) return [];
  const found = (await lookupSearch(ctx, 'member', '', 10, [], false, { where: (p) => {
    const ways = [`upper(t.number) = upper(${p(text)})`, `t.cin__match = ${p(matchKey(ctx.agency.id, 'cin', text))}`];
    if (known) ways.push(`(t.date_of_birth = ${p(known.born)}::date and lower(${p(known.last)}) in (lower(t.last_name), lower(t.first_name || ' ' || t.last_name), lower(t.last_name || ' ' || t.first_name)))`);
    if (name) ways.push(`(${name.map((w) => { const v = p(`%${like(w)}%`); return `(t.first_name ilike ${v} or t.last_name ilike ${v} or t.preferred_name ilike ${v})`; }).join(' and ')})`);
    return `(${ways.join(' or ')})`;
  } })).filter((o) => !not.has(o.id));
  if (found.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'search', object: 'member', summary: `Searched outside the caseload ${PURPOSES[key].what}: ${found.length} found`, changes: { found: { from: null, to: found.map((o) => o.id) } }, ip: ctx.ip, userAgent: ctx.userAgent }, query);
  return found.map((o) => ({ ...o, subtitle: [o.subtitle, 'Outside your caseload'].filter(Boolean).join(' · ') }));
}
