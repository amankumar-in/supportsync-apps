// The room board ("where members are"): one box per room, waiting area or other place the agency lists, with the
// members who have arrived and are there now. A member is on the board from check-in until the visit is completed,
// cancelled or marked a no-show, or until someone takes them off. Only a member with a place appears in a box: the
// room booked with the appointment, or the place chosen at check-in or on the board. Members who have arrived with no
// place yet are listed beside the board so they can be placed. Moving and clearing are saved on the appointment with
// who did it and when, so they show in its history.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { updateRecord, visibleIds } from '../../platform/engine.js';
import { canManageOthers, isScheduler } from './access.js';
import { TABLE } from './events.js';

const HERE = ['checked_in', 'in_session'];
export interface BoardMember { event_id: string; member_id: string | null; name: string; start_at: string; end_at: string; type: string | null; status: string; agency_status: string | null; staff: string | null; arrived_at: string | null; placed_at: string | null; booked_room_id: string | null; updated_at: string }
export interface BoardLocation { id: string; name: string; type: string; site_id: string | null; site: string | null; capacity: number | null; color: string | null; members: BoardMember[] }

const dayBounds = (ctx: Ctx): [string, string] => {
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const today = dayIn(tz);
  return [today, tz];
};

/** The board for today: the places, who is in each, and who has arrived without a place. */
export async function roomBoard(ctx: Ctx, input: { siteId?: string | null } = {}) {
  if (!ctx.can('calendar_event.view')) throw forbidden('Your role does not include the calendar.');
  const [today, tz] = dayBounds(ctx);
  const locations = await query<{ id: string; name: string; type: string; site_id: string | null; site: string | null; capacity: number | null; color: string | null }>(
    `select r.id, r.name, r.type, r.site_id, s.name as site, r.capacity, r.color from o_schedule_resource r left join o_site s on s.id = r.site_id
      where r.agency_id = $1 and r.deleted_at is null and coalesce(r.status, 'active') = 'active' and r.type in ('room', 'waiting_area', 'location') and coalesce(r.on_board, true)
        and ($2::uuid is null or r.site_id = $2 or r.site_id is null)
      order by r.board_position nulls last, case r.type when 'waiting_area' then 0 when 'room' then 1 else 2 end, r.name`, [ctx.agency.id, input.siteId ?? null]);
  const rows = await query<{ id: string; member_id: string | null; first_name: string | null; last_name: string | null; title: string; start_at: Date; end_at: Date; type: string | null; status: string; agency_status: string | null; staff_id: string | null; staff: string | null; checked_in_at: Date | null; placed_at: Date | null; placed_location_id: string | null; room_id: string | null; site_id: string | null; updated_at: Date }>(
    `select e.id, e.member_id, m.first_name, m.last_name, e.title, e.start_at, e.end_at, t.name as type, e.status, e.agency_status, e.staff_id, u.name as staff, e.checked_in_at, e.placed_at, e.placed_location_id, e.room_id, e.site_id, e.updated_at
       from ${TABLE} e left join o_member m on m.id = e.member_id left join o_appointment_type t on t.id = e.appointment_type_id left join "user" u on u.id = e.staff_id
      where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.rrule is null and e.status = any($2::text[]) and e.board_cleared_at is null
        and (e.start_at at time zone $4)::date = $3::date and ($5::uuid is null or e.site_id = $5 or e.site_id is null)
      order by e.checked_in_at nulls last, e.start_at`, [ctx.agency.id, HERE, today, tz, input.siteId ?? null]);
  // The front desk sees who is here by name. Others see the names of members they may open, or whose appointment is theirs.
  const desk = isScheduler(ctx) || canManageOthers(ctx); const mine = desk ? null : await visibleIds(ctx, 'member', rows.map((r) => r.member_id).filter((id): id is string => Boolean(id)));
  const seeNames = (r: (typeof rows)[number]) => ctx.can('member.view') && (desk || r.staff_id === ctx.user.id || !r.member_id || mine!.has(r.member_id));
  const member = (r: (typeof rows)[number]): BoardMember => ({
    event_id: r.id, member_id: r.member_id, name: seeNames(r) && (r.first_name || r.last_name) ? `${r.first_name ?? ''} ${r.last_name ?? ''}`.trim() : r.member_id ? 'Member' : r.title,
    start_at: r.start_at.toISOString(), end_at: r.end_at.toISOString(), type: r.type, status: r.status, agency_status: r.agency_status, staff: r.staff, arrived_at: r.checked_in_at?.toISOString() ?? null, placed_at: r.placed_at?.toISOString() ?? null, booked_room_id: r.room_id, updated_at: r.updated_at.toISOString(),
  });
  const known = new Set(locations.map((l) => l.id));
  const board: BoardLocation[] = locations.map((l) => ({ ...l, members: [] }));
  const unplaced: BoardMember[] = [];
  for (const r of rows) {
    const where = r.placed_location_id ?? r.room_id;
    const box = where && known.has(where) ? board.find((l) => l.id === where) : null;
    if (box) box.members.push(member(r)); else unplaced.push(member(r));
  }
  return { date: today, time_zone: tz, locations: board, unplaced, can_move: ctx.can('calendar_event.edit'), can_set_up: ctx.can('schedule_resource.create') };
}

async function hereToday(ctx: Ctx, eventId: string) {
  const [row] = await query<{ id: string; status: string; title: string; placed_location_id: string | null; room_id: string | null; board_cleared_at: Date | null }>(
    `select id, status, title, placed_location_id, room_id, board_cleared_at from ${TABLE} where id = $1 and agency_id = $2 and deleted_at is null and kind = 'appointment'`, [eventId, ctx.agency.id]);
  if (!row) throw notFound('Appointment');
  return row;
}

/** Puts a member in a place, or moves them to another one. A member who has not been checked in is checked in by this. */
export async function placeMember(ctx: Ctx, eventId: string, locationId: string) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to move members on the room board.');
  const row = await hereToday(ctx, eventId);
  if (!HERE.includes(row.status)) throw conflict('Check the member in before assigning a room.');
  const [location] = await query<{ id: string; name: string; capacity: number | null }>(
    `select id, name, capacity from o_schedule_resource where id = $1 and agency_id = $2 and deleted_at is null and coalesce(status, 'active') = 'active' and type in ('room', 'waiting_area', 'location')`, [locationId, ctx.agency.id]);
  if (!location) throw badRequest('Choose a room or place from the board.');
  const from = row.placed_location_id ?? row.room_id;
  if (from === location.id && !row.board_cleared_at) return { moved: false, location: location.name };
  const [fromRow] = from ? await query<{ name: string }>(`select name from o_schedule_resource where id = $1 and agency_id = $2`, [from, ctx.agency.id]) : [];
  await updateRecord(ctx, 'calendar_event', eventId, { placed_location_id: location.id, placed_at: now().toISOString(), placed_by: ctx.user.id, board_cleared_at: null }, { system: true, reason: fromRow ? `Room board: moved from ${fromRow.name} to ${location.name}` : `Room board: placed in ${location.name}` });
  return { moved: true, location: location.name };
}

/** Takes a member off the board (they have left, or were put on it by mistake). The appointment itself is not changed. */
export async function clearMember(ctx: Ctx, eventId: string, reason?: string | null) {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change the room board.');
  const row = await hereToday(ctx, eventId);
  if (row.board_cleared_at) return { cleared: false };
  await updateRecord(ctx, 'calendar_event', eventId, { board_cleared_at: now().toISOString() }, { system: true, reason: `Room board: removed from the board${reason?.trim() ? ` (${reason.trim().slice(0, 150)})` : ''}` });
  return { cleared: true };
}
