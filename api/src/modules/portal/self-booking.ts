// A signed-in member books their own visit: what for, with whom or the first available, where, and when. The times and the
// booking itself are the booking page's own (scheduling/booking.ts), opened with a one-time link that names the member, so the
// same rules, buffers and limits apply. Precedent: MyChart scheduling, with favorites and "schedule again".
import { randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { changeRoster } from '../scheduling/actions.js';
import { expandRows, instanceId, loadEventRow, loadRows, parseInstanceId, type EventRow } from '../scheduling/events.js';
import { memberPage, type PageRow } from '../scheduling/booking.js';
import { systemCtxFor } from '../workflow/store.js';
import { assertAllowed, logEvent, noPreview, type View, portalSettings } from './service.js';
import { appointmentFor } from './wired.js';

registerDdl(`create table if not exists portal_favorite_staff (agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, staff_id text not null, created_at timestamptz not null, primary key (agency_id, member_id, staff_id))`);

const pagesFor = (view: View) => query<PageRow>(`select * from o_booking_page where agency_id = $1 and deleted_at is null and active is true and access in ('portal', 'both') order by name`, [view.agency.id]);
/** Appointments must be open to this person: a helper only with the grant for them. */
const allowed = (view: View) => assertAllowed(view, { scope: 'appointments' }, 'appointments');
interface Choice { page_id: string; slug: string; title: string; description: string | null; types: Array<{ id: string; name: string; description: string | null; minutes: number }>; staff: Array<{ id: string; name: string; favorite: boolean }>; site: string | null }

/** What this member may book, and their favorite staff first. Helpers book for the member only when they were given appointments. */
export async function bookingChoices(view: View): Promise<{ on: boolean; pages: Choice[]; groups: Awaited<ReturnType<typeof openGroups>> }> {
  await allowed(view);
  if (portalSettings(view.agency).hidden.includes('booking')) return { on: false, pages: [], groups: [] };
  const favorites = new Set((await query<{ staff_id: string }>(`select staff_id from portal_favorite_staff where agency_id = $1 and member_id = $2`, [view.agency.id, view.member.id])).map((f) => f.staff_id));
  const pages: Choice[] = [];
  for (const raw of await pagesFor(view)) {
    const page = memberPage(raw);
    const types = page.appointment_type_ids?.length ? await query<{ id: string; name: string; description: string | null; minutes: number; name_es: string | null }>(`select id, name, name_es, description, default_duration::int as minutes from o_appointment_type where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and coalesce(status, 'active') = 'active' order by position nulls last, name`, [view.agency.id, page.appointment_type_ids]) : [];
    if (!types.length || !page.staff_ids?.length) continue;
    const staff = page.show_staff_names ? await query<{ id: string; name: string }>(`select u.id, u.name from "user" u where u.id = any($1::text[]) order by u.name`, [page.staff_ids]) : [];
    const [site] = page.site_id ? await query<{ name: string }>(`select name from o_site where id = $1`, [page.site_id]) : [];
    const words = view.lang === 'es' ? (page.translations as { es?: { title?: string; description?: string; types?: Record<string, string>; type_descriptions?: Record<string, string> } } | null)?.es : undefined;
    pages.push({ page_id: page.id, slug: page.slug, title: words?.title || page.name, description: words?.description || page.description, site: site?.name ?? null,
      types: types.map(({ name_es, ...t }) => ({ ...t, name: words?.types?.[t.id] || (view.lang === 'es' && name_es) || t.name, description: words?.type_descriptions?.[t.id] || t.description })), staff: staff.map((s) => ({ ...s, favorite: favorites.has(s.id) })).sort((a, b) => Number(b.favorite) - Number(a.favorite)) });
  }
  return { on: pages.length > 0, pages, groups: await openGroups(view) };
}

/** Opens a page for this member: a link that works once, within the hour. */
export async function startBooking(view: View, input: { page_id: string; appointment_type_id: string; staff_id?: string | null }) {
  noPreview(view); await allowed(view);
  if (portalSettings(view.agency).hidden.includes('booking')) throw notFound('Booking page');
  const page = (await pagesFor(view)).map(memberPage).find((p) => p.id === input.page_id);
  if (!page || !page.appointment_type_ids?.includes(input.appointment_type_id)) throw notFound('Booking page');
  if (input.staff_id && !page.staff_ids?.includes(input.staff_id)) throw conflict('This person can’t be booked online. Choose someone else.');
  const token = randomBytes(18).toString('base64url'); const at = now();
  await query(`insert into calendar_booking_link (token, agency_id, booking_page_id, member_id, preset, expires_at, created_by, created_at) values ($1,$2,$3,$4,$5,$6,null,$7)`,
    [token, view.agency.id, page.id, view.member.id, JSON.stringify({ appointment_type_id: input.appointment_type_id, ...(input.staff_id ? { staff_id: input.staff_id } : {}), portal: true }), new Date(at.getTime() + 3_600_000), at]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'booking_started', detail: { page: page.id } });
  return { agency: view.agency.slug, slug: page.slug, link: token, type_id: input.appointment_type_id };
}

/** "Book again": the same kind of visit with the same person, where a page still offers it. */
export async function bookAgain(view: View, id: string) {
  const { row } = await appointmentFor(view, id);
  const page = (await pagesFor(view)).map(memberPage).find((p) => row.appointment_type_id && p.appointment_type_ids?.includes(row.appointment_type_id));
  if (!page) throw conflict('This visit can’t be booked online. Request an appointment instead.');
  return startBooking(view, { page_id: page.id, appointment_type_id: row.appointment_type_id!, staff_id: row.staff_id && page.staff_ids?.includes(row.staff_id) ? row.staff_id : null });
}
/** Which past visits offer "Book again". */
export async function againFor(view: View): Promise<Set<string>> {
  return new Set((await pagesFor(view)).flatMap((p) => memberPage(p).appointment_type_ids ?? []));
}

export async function setFavorite(view: View, staffId: string, on: boolean) {
  noPreview(view); await allowed(view);
  const known = (await pagesFor(view)).some((p) => p.show_staff_names && p.staff_ids?.includes(staffId));
  if (!known) throw notFound('Staff member');
  if (on) await query(`insert into portal_favorite_staff (agency_id, member_id, staff_id, created_at) values ($1,$2,$3,$4) on conflict do nothing`, [view.agency.id, view.member.id, staffId, now()]);
  else await query(`delete from portal_favorite_staff where agency_id = $1 and member_id = $2 and staff_id = $3`, [view.agency.id, view.member.id, staffId]);
  return { ok: true };
}

/** Group sessions of the next eight weeks that staff opened for members, with the places left. Who else comes is never shown. */
async function openGroups(view: View) {
  const at = now(); const to = new Date(at.getTime() + 56 * 86_400_000);
  const rows = await loadRows(view.agency.id, at, to, { where: `t.kind = 'appointment' and t.is_group is true and t.open_registration is true and t.status in ('scheduled', 'confirmed')` });
  const { instances } = await expandRows(view.agency.id, rows, at, to, view.agency.timezone, { perSeriesLimit: 8 });
  return instances.filter((i) => i.start > at).sort((a, b) => a.start.getTime() - b.start.getTime()).slice(0, 30).map((i) => {
    const roster = i.row.roster ?? []; const enrolled = roster.filter((r) => r.status === 'enrolled').length; const mine = roster.find((r) => r.member_id === view.member.id && r.status !== 'removed');
    const left = i.row.capacity ? Math.max(0, Number(i.row.capacity) - enrolled) : null;
    return { id: instanceId(i), title: i.row.title, topic: (i.row.class_topic as string | null) ?? null, start: i.start.toISOString(), end: i.end.toISOString(), left, mine: mine ? mine.status : null };
  });
}
async function groupOf(view: View, id: string): Promise<{ row: EventRow; occurrence: string | null }> {
  const { id: rowId, occurrence } = parseInstanceId(id);
  const row = /^[0-9a-f-]{36}$/i.test(rowId) ? await loadEventRow(view.agency.id, rowId) : null;
  if (!row || !row.is_group || row.open_registration !== true || !['scheduled', 'confirmed'].includes(row.status)) throw notFound('Group');
  return { row, occurrence };
}
export async function registerForGroup(view: View, id: string, on: boolean) {
  noPreview(view); await allowed(view);
  const { row, occurrence } = await groupOf(view, id);
  const result = await changeRoster(systemCtxFor(view.agency), row.id, { occurrence, scope: 'this', ...(on ? { add: [view.member.id] } : { remove: [view.member.id] }) });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: on ? 'group_joined' : 'group_left', detail: { event: row.id } });
  return { ok: true, waitlisted: on && ((result.waitlisted as string[] | undefined) ?? []).includes(view.member.id) };
}
