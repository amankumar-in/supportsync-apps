// Day route: one staff member's in-person visits for a day, in order, with the drive between them. Precedent: the field
// visit route in home care scheduling (a stop list with travel between stops). An address shows only to people who may see it.
import { readableDay } from '../workforce/logic.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { visibleIds } from '../../platform/engine.js';
import { ownStatus, schedulingSettings } from './access.js';
import { driveLegs, driveTimeConnected, type Leg } from './drive-time.js';

import { expandRows, INACTIVE_STATUSES, loadRows, presentAll } from './events.js';
import { localDate, startOfDay } from './tz.js';
import { z } from 'zod';

const IN_PERSON = ['member_home', 'community', 'address', 'site'];
export const addressLine = (r: Record<string, unknown>) => [[r.street, r.unit].filter(Boolean).join(' '), r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null;

export interface RouteStop {
  instance_id: string; start_at: string; end_at: string; title: string; status: string; /** The agency's own name for it. */ own_status: string | null; agency_status: string | null; member_id: string | null; member_name: string | null; location_type: string;
  address: string | null; /** Why the address is not shown: no one entered it, or this person may not see it. */ address_note: 'none' | 'confidential' | null; location_notes: string | null;
  /** From the stop before: minutes between the visits, the drive, and where the drive time comes from. */
  gap_minutes: number | null; drive_minutes: number | null; drive_miles: number | null; drive_source: 'map' | 'entered' | null; short_by: number | null;
}


export async function dayRoute(ctx: Ctx, input: { date: string; staff_id?: string }, drive: typeof driveLegs = driveLegs) {
  const staffId = input.staff_id ?? ctx.user.id;
  if (staffId !== ctx.user.id && !ctx.can('calendar_event.view')) throw forbidden('Your role does not allow you to see other people’s routes.');
  const tz = ctx.agency.timezone;
  const from = startOfDay(input.date, tz); const to = new Date(from.getTime() + 26 * 3_600_000);
  const rows = await loadRows(ctx.agency.id, from, to, { staffIds: [staffId], where: `t.kind = 'appointment' and (t.location_type is null or t.location_type = any('{${IN_PERSON.join(',')}}'::text[]))` });
  const day = (await expandRows(ctx.agency.id, rows, from, to, tz)).instances.filter((i) => localDate(i.start, tz) === input.date && !INACTIVE_STATUSES.includes(i.row.status)).sort((a, b) => a.start.getTime() - b.start.getTime());
  const shown = (await presentAll(ctx, day)).filter((e) => e.access === 'details'); const events = shown.filter((e) => e.location_type);
  // Without a place nobody can say whether there is a drive, so these are named beside the route and not left out in silence.
  const unplaced = shown.filter((e) => !e.location_type).map((e) => ({ instance_id: String(e.instance_id), start_at: String(e.start_at), title: String(e.title ?? ''), member_name: ((e._labels as Record<string, unknown>)?.member_id as string | null) ?? null }));
  const memberIds = [...new Set(events.map((e) => e.member_id as string | null).filter((x): x is string => Boolean(x)))];
  const visible = await visibleIds(ctx, 'member', memberIds);
  const members = new Map((memberIds.length ? await query<Record<string, unknown> & { id: string }>(`select id, street, unit, city, state, zip, confidential_address, no_fixed_address, location_notes, care_manager_id, backup_care_manager_id from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, memberIds]) : []).map((m) => [m.id, m]));
  const siteIds = [...new Set(events.map((e) => e.site_id as string | null).filter((x): x is string => Boolean(x)))];
  const sites = new Map((siteIds.length ? await query<Record<string, unknown> & { id: string }>(`select id, street, unit, city, state, zip from o_site where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, siteIds]) : []).map((s) => [s.id, s]));

  // The real addresses are used for the drive; what this person may not see is left out of the answer.
  const real: Array<string | null> = [];
  const stops = events.map((e): RouteStop => {
    const member = e.member_id ? members.get(String(e.member_id)) : undefined;
    const place = String(e.location_type);
    const entered = (e.address as string | null)?.trim() || null;
    const address = place === 'site' ? (e.site_id ? addressLine(sites.get(String(e.site_id)) ?? {}) : null) : entered ?? (place === 'member_home' && member ? addressLine(member) : null);
    const mayMember = !e.member_id || visible.has(String(e.member_id)) || staffId === ctx.user.id;
    const hidden = place !== 'site' && Boolean(e.member_id) && (!mayMember || member?.confidential_address === true);
    real.push(hidden ? null : address);
    return {
      instance_id: String(e.instance_id), start_at: String(e.start_at), end_at: String(e.end_at), title: String(e.title ?? ''), status: String(e.status), own_status: ownStatus(ctx.agency, e.agency_status), agency_status: (e.agency_status as string | null) ?? null, member_id: (e.member_id as string | null) ?? null,
      member_name: ((e._labels as Record<string, unknown>)?.member_id as string | null) ?? null, location_type: place, address: hidden ? null : address, address_note: hidden ? 'confidential' : address ? null : 'none',
      location_notes: hidden ? null : ((e.location_notes as string | null) ?? (place === 'member_home' ? (member?.location_notes as string | null) ?? null : null)),
      gap_minutes: null, drive_minutes: null, drive_miles: null, drive_source: null, short_by: null,
    };
  });
  let legs: Array<Leg | null> = []; let problem: string | null = null;
  if (driveTimeConnected() && stops.length > 1) try { legs = await drive(ctx.agency.id, real); } catch (error) { console.error('Drive times failed', error); problem = 'The map service did not answer. Travel times entered on the appointments are shown.'; }
  for (let i = 1; i < stops.length; i++) {
    const stop = stops[i]!; const before = events[i - 1]!; const here = events[i]!;
    const entered = Number(before.travel_minutes_after ?? 0) + Number(here.travel_minutes_before ?? 0);
    const leg = legs[i - 1];
    stop.gap_minutes = Math.round((Date.parse(stop.start_at) - Date.parse(stops[i - 1]!.end_at)) / 60000);
    if (leg) Object.assign(stop, { drive_minutes: leg.minutes, drive_miles: leg.miles, drive_source: 'map' }); else if (entered) Object.assign(stop, { drive_minutes: entered, drive_source: 'entered' });
    if (stop.drive_minutes !== null && stop.drive_minutes > stop.gap_minutes) stop.short_by = stop.drive_minutes - stop.gap_minutes;
  }
  if (stops.some((s) => s.address && s.member_id)) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'calendar_event', recordId: null, summary: `Day route for ${readableDay(input.date)}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { date: input.date, staff_id: staffId, time_zone: tz, map_connected: driveTimeConnected(), map_links: schedulingSettings(ctx.agency).map_links, problem, stops, unplaced };
}

defineAction({
  name: 'show_day_route', title: 'Show day route', effect: 'read', permission: ['calendar_event.view'],
  description: 'Lists one staff member’s in-person visits for a day in order, with each address the person may see, the time between visits and the drive between them. short_by is how many minutes the drive is longer than the gap. unplaced are appointments of the day without a location.',
  input: z.object({
    date: z.iso.date('Date is required.').describe('The day, as YYYY-MM-DD.'),
    staff_id: z.string().max(80).optional().describe('Whose route. Left out: the person asking.'),
  }), run: (ctx, i) => dayRoute(ctx, i),
});
