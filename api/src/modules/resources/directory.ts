// The resource directory at work: search by need, words, place and opening hours; changes staff suggest and a person verifies; listings that must be checked again; favorites.
// Precedents: findhelp (need, ZIP code and filters; "suggest an edit" that a person verifies), 211 (a listing says when it was last checked), Google Maps (a list beside the map).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, zoneOf } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { LISTING_FACTS } from '../../objects/resources.js';
import { defineAction } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { checkRecord, createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, notify, sys, sysUpdate } from '../clinical/common.js';
import { memberReach } from '../members/contact-use.js';
import { referralSettings } from '../partners/settings.js';
import { hoursWords, openAt, openEvenings, openWeekends, type Day, type Hours } from './hours.js';
import { milesBetween, placeOf, type Place } from './places.js';

registerDdl(
  `create table if not exists resource_favorite (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, resource_id uuid not null, created_at timestamptz not null, primary key (agency_id, user_id, resource_id))`,
);
const uuid = z.uuid();
export const HOW = { phone: 'By phone', website: 'On their website', visit: 'In person', email: 'By email' } as const;
const how = z.enum(['phone', 'website', 'visit', 'email']);

/** Who looks after the directory: somebody whose role names the right comes before a role that may do everything. */
export async function directoryManager(agencyId: string): Promise<string | null> {
  const [m] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and (held_permissions(m.agency_id, m.user_id) @> array['resources.manage']::text[] or held_permissions(m.agency_id, m.user_id) @> array['*']::text[]) order by (held_permissions(m.agency_id, m.user_id) @> array['resources.manage']::text[]) desc, (held_permissions(m.agency_id, m.user_id) @> array['*']::text[]), m.created_at limit 1`, [agencyId]);
  return m?.user_id ?? null;
}
const verifyDays = (ctx: Ctx) => referralSettings(ctx.agency.settings as Record<string, unknown> | null).verify_days;
/** The last day on which a verification still counts, or null when the agency set no limit. */
const oldest = (ctx: Ctx): string | null => { const days = verifyDays(ctx); return days === null ? null : addDays(agencyToday(ctx), -days); };

interface Found { id: string; name: string; organization_id: string | null; organization: string | null; needs: string[]; description: string; groups: string[] | null; hours: Hours | null; hours_note: string | null; phone: string | null; website: string | null; city: string | null; zip: string | null; county: string | null; service_area: string | null; latitude: number | null; longitude: number | null; confidential_address: boolean | null; languages: string[] | null; cost: string | null; accepting: string; verified_on: string | null; flagged: boolean | null; favorite: boolean }
export interface Near { zip: string | null; /** Where the ZIP code comes from. */ from: 'typed' | 'member' | null; /** Why the member's own address is not used. */ ask: string | null; place: Place | null }
/** Where distances start. An address marked confidential, a safety hold or no fixed address is never used: the person types a ZIP code. */
async function nearOf(ctx: Ctx, zip: string | null | undefined, memberId: string | null | undefined): Promise<Near> {
  if (zip) { const place = placeOf(zip); if (!place) throw fieldError('zip', 'This ZIP code is not in California or a state next to it.'); return { zip, from: 'typed', ask: null, place }; }
  if (!memberId) return { zip: null, from: null, ask: null, place: null };
  const m = await getRecord(ctx, 'member', memberId); const reach = memberReach(m, 'print'); const home = m.confidential_address === true ? null : reach.address; const place = home ? placeOf(home.zip) : null;
  if (home && place) return { zip: home.zip.slice(0, 5), from: 'member', ask: null, place };
  const why = m.safety_hold === true ? 'A safety hold is on this member, so the address is not used.' : m.confidential_address === true ? 'The member’s address is confidential, so it is not used.' : m.no_fixed_address === true ? 'The member has no fixed address.' : home?.zip ? 'The member’s ZIP code is not in California or a state next to it.' : 'No ZIP code is on file for the member.';
  return { zip: null, from: null, ask: why, place: null };
}
const clockIn = (zone: string): { day: Day; time: string } => { const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now()); const part = (t: string) => p.find((x) => x.type === t)!.value; return { day: part('weekday').toLowerCase() as Day, time: `${part('hour')}:${part('minute')}` }; };

const PAGE = 25;
const searchInput = z.object({
  q: z.string().trim().max(200).nullish().describe('Words to find in the name, services, eligibility, area served, city or organization.'), needs: z.array(uuid).max(50).nullish().describe('Need categories. A listing meets at least one.'),
  zip: z.string().trim().regex(/^\d{5}$/, 'Enter a 5-digit ZIP code.').nullish().describe('ZIP code distances start from.'), member_id: uuid.nullish().describe('The member the search is for: their address is used when no ZIP code is given and it is not confidential.'),
  miles: z.number().min(1).max(500).nullish().describe('At most this many miles away. Listings without an address stay in.'), languages: z.array(z.string().max(60)).max(20).nullish().describe('Languages offered.'), groups: z.array(z.string().max(60)).max(20).nullish().describe('Who the program is for.'),
  open: z.enum(['now', 'evenings', 'weekends']).nullish().describe('Opening hours.'), accepting: z.boolean().nullish().describe('Only programs that accept new clients.'), cost: z.array(z.string().max(60)).max(10).nullish().describe('Cost.'),
  list_id: uuid.nullish().describe('Only the listings of this resource list.'), favorites: z.boolean().nullish().describe('Only your favorites.'), state: z.enum(['flagged', 'verify']).nullish().describe('flagged: somebody reported a mistake. verify: needs re-verification.'),
  in_zip: z.string().regex(/^\d{5}$/).nullish().describe('Only listings in this ZIP code.'),
  page: z.number().int().min(1).max(1000).default(1).describe('Page of the results.'),
});
export async function searchDirectory(ctx: Ctx, i: z.output<typeof searchInput>) {
  const params: unknown[] = [ctx.agency.id, ctx.user.id]; const p = (v: unknown) => `$${params.push(v)}`; const where = [`r.agency_id = $1`, `r.deleted_at is null`, `r.status = 'active'`];
  for (const word of (i.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8)) { const w = p(`%${word.replace(/[\\%_]/g, '\\$&')}%`); where.push(`(concat_ws(' ', r.name, r.description, r.eligibility, r.service_area, r.city, o.name) ilike ${w} or exists (select 1 from o_need_category n where n.agency_id = $1 and r.needs ? n.id::text and concat_ws(' ', n.name, n.name_es) ilike ${w}))`); }
  if (i.needs?.length) where.push(`r.needs ?| ${p(i.needs)}::text[]`); if (i.languages?.length) where.push(`r.languages && ${p(i.languages)}::text[]`); if (i.groups?.length) where.push(`r.groups && ${p(i.groups)}::text[]`);
  if (i.accepting) where.push(`r.accepting = 'yes'`); if (i.cost?.length) where.push(`r.cost = any(${p(i.cost)}::text[])`); if (i.favorites) where.push('f.resource_id is not null'); if (i.state === 'flagged') where.push('r.flagged');
  const limit = oldest(ctx); if (i.state === 'verify') where.push(limit ? `(r.verified_on is null or r.verified_on < ${p(limit)}::date)` : 'false');
  if (i.in_zip) where.push(`left(r.zip, 5) = ${p(i.in_zip)}`);
  if (i.list_id) { const list = await getRecord(ctx, 'resource_list', i.list_id); where.push(`r.id = any(${p(Array.isArray(list.items) ? list.items : [])}::uuid[])`); }
  const [near, zone, rows, needs] = await Promise.all([nearOf(ctx, i.zip, i.member_id), zoneOf(query, ctx.agency.id),
    query<Found>(`select r.id, r.name, r.organization_id, o.name as organization, r.needs, r.description, r.groups, r.hours, r.hours_note, r.phone, r.website, r.city, r.zip, r.county, r.service_area, r.latitude::float8, r.longitude::float8, r.confidential_address, r.languages, r.cost, r.accepting, r.verified_on::text, r.flagged, f.resource_id is not null as favorite
      from o_resource r left join o_organization o on o.id = r.organization_id and o.deleted_at is null left join resource_favorite f on f.agency_id = r.agency_id and f.user_id = $2 and f.resource_id = r.id where ${where.join(' and ')} order by lower(r.name)`, params),
    query<{ id: string; name: string }>(`select id, name from o_need_category where agency_id = $1 and deleted_at is null`, [ctx.agency.id])]);
  const at = clockIn(zone); const names = new Map(needs.map((n) => [n.id, n.name]));
  let found = rows.map((r) => {
    const place = r.latitude !== null && r.longitude !== null ? { lat: r.latitude, lon: r.longitude } : null; const miles = near.place && place ? Math.round(milesBetween(near.place, place) * 10) / 10 : null;
    return { id: r.id, name: r.name, organization_id: r.organization_id, organization: r.organization, needs: r.needs.map((n) => names.get(n)).filter((n): n is string => Boolean(n)), description: r.description, hours: r.hours, hours_words: hoursWords(r.hours) ?? r.hours_note, open_now: openAt(r.hours, at.day, at.time), phone: r.phone, website: r.website, city: r.city, zip: r.zip, service_area: r.service_area,
      languages: r.languages ?? [], cost: r.cost, accepting: r.accepting, verified_on: r.verified_on, state: r.flagged ? 'flagged' as const : limit !== null && (!r.verified_on || r.verified_on < limit) ? 'verify' as const : null, favorite: r.favorite, place, miles };
  });
  if (i.open) found = found.filter((r) => (i.open === 'now' ? r.open_now === true : i.open === 'evenings' ? openEvenings(r.hours) : openWeekends(r.hours)));
  // A hotline has no place to go to. It stays in, after everything that is near.
  if (i.miles && near.place) found = found.filter((r) => r.miles === null || r.miles <= i.miles!); if (near.place) found.sort((a, b) => (a.miles ?? Infinity) - (b.miles ?? Infinity) || a.name.localeCompare(b.name));
  // The map puts a listing in the middle of its ZIP code, so those of one ZIP code are one mark with their number.
  const marks = new Map<string, { zip: string | null; lat: number; lon: number; ids: string[] }>(); for (const r of found) if (r.place) { const k = `${r.place.lat},${r.place.lon}`; const m = marks.get(k) ?? { zip: r.zip?.slice(0, 5) ?? null, ...r.place, ids: [] }; m.ids.push(r.id); marks.set(k, m); }
  const from = (i.page - 1) * PAGE; return { near: { zip: near.zip, from: near.from, ask: near.ask, place: near.place }, total: found.length, page: i.page, pageSize: PAGE, listings: found.slice(from, from + PAGE), marks: [...marks.values()], ids: found.map((r) => r.id), to_verify_after: verifyDays(ctx) };
}
defineAction({ name: 'search_resources', title: 'Search the resource directory', effect: 'read', permission: ['resource.view'], description: 'Finds community programs by need, words, distance, language, eligibility, opening hours, cost and whether they accept new clients. The nearest come first when a ZIP code or a member is given.', input: searchInput, run: searchDirectory });
defineAction({
  name: 'count_resource_work', title: 'Count listings to review', effect: 'read', permission: ['resource.view'], description: 'How many suggestions wait for a decision and how many listings must be verified again.', input: z.object({}),
  run: async (ctx) => { const [n] = await query<{ suggestions: number; verify: number }>(`select (select count(*)::int from o_resource_suggestion where agency_id = $1 and deleted_at is null and status = 'pending') as suggestions, (select count(*)::int from o_resource where agency_id = $1 and deleted_at is null and status = 'active' and $2::date is not null and (verified_on is null or verified_on < $2::date)) as verify`, [ctx.agency.id, oldest(ctx)]); return n!; },
});

export const pendingOf = (agencyId: string, resourceId: string) => query<{ id: string; kind: string; changes: Record<string, unknown> | null; note: string | null; suggested_by: string | null; suggested_name: string | null; created_at: Date }>(`select s.id, s.kind, s.changes, s.note, s.suggested_by, u.name as suggested_name, s.created_at from o_resource_suggestion s left join "user" u on u.id = s.suggested_by where s.agency_id = $1 and s.resource_id = $2 and s.deleted_at is null and s.status = 'pending' order by s.created_at`, [agencyId, resourceId]);
defineAction({
  name: 'show_resource', title: 'Open a directory listing', effect: 'read', permission: ['resource.view'], description: 'One listing: services, eligibility, documents, hours, contact, languages, cost, who verified it and when, what staff suggested, and the lists it is on.',
  input: z.object({ resource_id: uuid.describe('The listing.'), member_id: uuid.nullish().describe('The member it is looked at for, for the distance.'), zip: z.string().regex(/^\d{5}$/).nullish().describe('ZIP code the distance starts from.') }),
  run: async (ctx, i) => {
    const listing = await getRecord(ctx, 'resource', i.resource_id); const limit = oldest(ctx); const [favorite, pending, lists, needs, near] = await Promise.all([
      query(`select 1 from resource_favorite where agency_id = $1 and user_id = $2 and resource_id = $3`, [ctx.agency.id, ctx.user.id, listing.id]), pendingOf(ctx.agency.id, listing.id),
      query<{ id: string; name: string; published: boolean }>(`select id, name, published from o_resource_list where agency_id = $1 and deleted_at is null and items ? $2 and (published or $3) order by lower(name)`, [ctx.agency.id, listing.id, ctx.can('resources.manage')]),
      query<{ id: string; name: string; services: string[] | null }>(`select id, name, services from o_need_category where agency_id = $1 and deleted_at is null and id::text = any($2::text[]) order by position nulls last`, [ctx.agency.id, Array.isArray(listing.needs) ? listing.needs : []]), nearOf(ctx, i.zip, i.member_id)]);
    const at = clockIn(await zoneOf(query, ctx.agency.id)); const verified = listing.verified_on ? String(listing.verified_on).slice(0, 10) : null; const place = listing.latitude !== null && listing.latitude !== undefined ? { lat: Number(listing.latitude), lon: Number(listing.longitude) } : null;
    return { listing, favorite: favorite.length > 0, pending, lists, needs, hours: hoursWords(listing.hours as Hours | null), open_now: openAt(listing.hours as Hours | null, at.day, at.time), state: listing.flagged ? 'flagged' : limit !== null && (!verified || verified < limit) ? 'verify' : null, miles: near.place && place ? Math.round(milesBetween(near.place, place) * 10) / 10 : null, near: { zip: near.zip, from: near.from } };
  },
});
defineAction({
  name: 'set_resource_favorite', title: 'Mark a favorite listing', effect: 'change', permission: ['resource.view'], description: 'Puts a directory listing on your own list of favorites, or takes it off.', input: z.object({ resource_id: uuid.describe('The listing.'), favorite: z.boolean().describe('On or off your favorites.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'resource', i.resource_id);
    if (i.favorite) await query(`insert into resource_favorite (agency_id, user_id, resource_id, created_at) values ($1,$2,$3,$4) on conflict do nothing`, [ctx.agency.id, ctx.user.id, i.resource_id, now()]); else await query(`delete from resource_favorite where agency_id = $1 and user_id = $2 and resource_id = $3`, [ctx.agency.id, ctx.user.id, i.resource_id]);
    return { favorite: i.favorite };
  },
});

// ---------- Changes and their verification ----------
const facts = z.partialRecord(z.enum(LISTING_FACTS), z.unknown()).nullish().describe('New values by field.');
const onlyFacts = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([k]) => (LISTING_FACTS as readonly string[]).includes(k)));
const verifiedNow = (ctx: Ctx, way: keyof typeof HOW) => ({ verified_on: agencyToday(ctx), verified_by: ctx.user.id, verified_how: HOW[way] });
/** The mark on the listing follows what still waits for a decision. */
async function reflag(ctx: Ctx, id: string): Promise<void> {
  const open = (await pendingOf(ctx.agency.id, id)).length > 0; const [r] = await query<{ flagged: boolean | null }>(`select flagged from o_resource where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  if (r && Boolean(r.flagged) !== open) await sysUpdate(ctx, 'resource', id, { flagged: open }); if (!open) await closeTask(ctx, `resource:${id}:suggestion`);
}
async function decided(ctx: Ctx, s: { id: string; suggested_by: string | null }, listing: RecordRow, status: 'accepted' | 'declined', note: string | null): Promise<void> {
  await sysUpdate(ctx, 'resource_suggestion', s.id, { status, decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: note });
  await notify(ctx, s.suggested_by, `Your suggestion for ${String(listing.name)} was ${status}`, note ?? (status === 'accepted' ? 'The listing is up to date.' : ''), `/directory/${listing.id}`);
}
defineAction({
  name: 'suggest_resource_change', title: 'Suggest a change to a listing', effect: 'change', permission: ['resource.view'], description: 'Suggests new details for a directory listing, or reports it as out of date or closed. The listing is flagged until a person who manages the directory verified it.',
  input: z.object({ resource_id: uuid.describe('The listing.'), kind: z.enum(['edit', 'outdated', 'closed']).describe('edit: new values. outdated: something is wrong. closed: the program no longer exists.'), changes: facts, note: z.string().trim().max(1000).nullish().describe('What is wrong, or where the new details come from.') }),
  run: async (ctx, i) => {
    const listing = await getRecord(ctx, 'resource', i.resource_id); if (listing.status !== 'active') throw conflict('This listing is closed.'); let changes: Record<string, unknown> | null = null;
    if (i.kind === 'edit') { const seen = Object.keys(await checkRecord(ctx, 'resource', listing.id, onlyFacts(i.changes ?? {}), { system: true })); changes = Object.fromEntries(Object.entries(onlyFacts(i.changes ?? {})).filter(([k]) => seen.includes(k))); if (!Object.keys(changes).length) throw badRequest('Change at least one detail.'); }
    else if (!i.note) throw fieldError('note', 'Comments is required.');
    const s = await createRecord(ctx, 'resource_suggestion', sys({ resource_id: listing.id, kind: i.kind, changes, note: i.note ?? null, suggested_by: ctx.user.id, status: 'pending' }), { system: true });
    if (!listing.flagged) await sysUpdate(ctx, 'resource', listing.id, { flagged: true });
    await createTask(ctx, { subject: `Verify the listing ${String(listing.name)}`, short: 'Verify a listing', about: String(listing.name), assignee_id: await directoryManager(ctx.agency.id), due_date: addDays(agencyToday(ctx), 7), source: 'resource directory', source_key: `resource:${listing.id}:suggestion` });
    return { id: s.id, status: 'pending' };
  },
});
defineAction({
  name: 'decide_resource_suggestion', title: 'Decide on a suggested change', effect: 'change', permission: ['resources.manage'], description: 'Accepts a suggested change after verifying it, with corrections if needed, or declines it with a reason.',
  input: z.object({ suggestion_id: uuid.describe('The suggestion.'), decision: z.enum(['accept', 'decline']).describe('Accept or decline.'), values: facts, verified_how: how.nullish().describe('How the details were verified. Needed to accept.'), reason: z.string().trim().max(500).nullish().describe('Why it is declined.') }),
  run: async (ctx, i) => {
    const s = await getRecord(ctx, 'resource_suggestion', i.suggestion_id); if (s.status !== 'pending') throw conflict('Somebody already decided on this suggestion.'); const listing = await getRecord(ctx, 'resource', String(s.resource_id)); const by = { id: s.id, suggested_by: s.suggested_by as string | null };
    if (i.decision === 'decline') { if (!i.reason) throw fieldError('reason', 'Reason is required.'); await decided(ctx, by, listing, 'declined', i.reason); }
    else {
      if (!i.verified_how) throw fieldError('verified_how', 'How it was verified is required.');
      if (s.kind === 'closed') await updateRecord(ctx, 'resource', listing.id, { status: 'closed' }); else { const values = onlyFacts(i.values ?? (s.changes as Record<string, unknown> | null) ?? {}); if (Object.keys(values).length) await updateRecord(ctx, 'resource', listing.id, values); }
      await sysUpdate(ctx, 'resource', listing.id, verifiedNow(ctx, i.verified_how)); await decided(ctx, by, listing, 'accepted', i.reason ?? null);
    }
    await reflag(ctx, listing.id); return { status: i.decision === 'accept' ? 'accepted' : 'declined' };
  },
});
defineAction({
  name: 'save_resource', title: 'Save a directory listing', effect: 'change', permission: ['resources.manage'], description: 'Adds a listing to the resource directory or changes one. A change can be marked as verified today.',
  input: z.object({ resource_id: uuid.nullish().describe('The listing to change. Empty adds one.'), values: z.record(z.string().max(60), z.unknown()).describe('Values by field.'), verified_how: how.nullish().describe('How the details were verified today. Empty: not verified.') }),
  run: async (ctx, i) => {
    const saved = i.resource_id ? await updateRecord(ctx, 'resource', i.resource_id, i.values) : await createRecord(ctx, 'resource', i.values);
    return i.verified_how ? sysUpdate(ctx, 'resource', saved.id, verifiedNow(ctx, i.verified_how)) : saved;
  },
});
defineAction({
  name: 'verify_resource', title: 'Verify a directory listing', effect: 'change', permission: ['resources.manage'], description: 'Records that the details of a listing were checked today and are right. Reports that it is out of date are settled with it; suggested new details still need their own decision.',
  input: z.object({ resource_id: uuid.describe('The listing.'), verified_how: how.describe('How the details were verified.') }),
  run: async (ctx, i) => {
    const listing = await getRecord(ctx, 'resource', i.resource_id); const saved = await sysUpdate(ctx, 'resource', listing.id, verifiedNow(ctx, i.verified_how));
    for (const s of await pendingOf(ctx.agency.id, listing.id)) if (s.kind === 'outdated') await decided(ctx, s, listing, 'accepted', 'The details were verified.');
    await reflag(ctx, listing.id); await verifyUpkeep(ctx); return saved;
  },
});

/** One task for all listings that must be verified again, with their number, closed when none is left. */
export async function verifyUpkeep(ctx: Ctx): Promise<number> {
  const limit = oldest(ctx); const key = 'resource:verify'; const [n] = limit ? await query<{ n: number }>(`select count(*)::int as n from o_resource where agency_id = $1 and deleted_at is null and status = 'active' and (verified_on is null or verified_on < $2::date)`, [ctx.agency.id, limit]) : [{ n: 0 }];
  if (!n!.n) { await closeTask(ctx, key); return 0; }
  await createTask(ctx, { subject: `Verify ${count(n!.n, 'directory listing')} again`, short: 'Verify the listings again', about: count(n!.n, 'listing'), assignee_id: await directoryManager(ctx.agency.id), due_date: addDays(agencyToday(ctx), 14), source: 'resource directory', source_key: key }); return n!.n;
}
