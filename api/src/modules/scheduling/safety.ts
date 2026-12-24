// A field worker's safety check-in for a visit (MEMB-228): when they expect to be done, and who is told if they have not
// checked out by then. The alert names the worker and the place, never the member. Precedent: the lone worker check-in of
// home visiting software.
import { z } from 'zod';
import { inAgency } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { dayRowId, readRow } from './actions.js';
import { parseInstanceId } from './events.js';
import { activeAgencies } from './jobs.js';

registerNotificationEvent({ key: 'visit.safety_overdue', group: 'Calendar', label: 'A colleague has not checked out from a visit' });

const eventId = z.string({ error: 'Appointment is required.' }).min(36, 'Appointment is required.').max(60).describe('The visit’s appointment (instance_id).');
const view = (e: RecordRow) => ({
  started_at: (e.safety_started_at as string | null) ?? null, expected_end: (e.safety_expected_end as string | null) ?? null, ended_at: (e.safety_ended_at as string | null) ?? null,
  alerted_at: (e.safety_alerted_at as string | null) ?? null, contact_id: (e.safety_contact_id as string | null) ?? null, mine: false,
});

async function supervisorOfStaff(agencyId: string, userId: string): Promise<string | null> {
  const [row] = await query<{ supervisor_id: string | null }>(`select supervisor_id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null limit 1`, [agencyId, userId]);
  return row?.supervisor_id ?? null;
}

defineAction({
  name: 'get_safety_checkin', title: 'Read a visit’s safety check-in', effect: 'read', permission: ['calendar_event.view'],
  description: 'Whether a safety check-in runs for this visit and who is alerted.',
  input: z.object({ event_id: eventId }),
  run: async (ctx, i) => {
    const at = parseInstanceId(i.event_id); const day = await readRow(ctx, at.id, at.occurrence);
    // A date of a series that has no row of its own has had no check-in, whatever another day had.
    const e = day.own ? await getRecord(ctx, 'calendar_event', day.row.id) : null;
    return { ...view(e ?? ({} as RecordRow)), mine: e?.safety_user_id === ctx.user.id, supervisor_id: await supervisorOfStaff(ctx.agency.id, ctx.user.id) };
  },
});

defineAction({
  name: 'start_safety_checkin', title: 'Start a safety check-in', effect: 'change', permission: ['calendar_event.view'],
  description: 'Starts your safety check-in for a visit. If you have not checked out by the expected time, your supervisor and the backup you name are alerted.',
  input: z.object({
    event_id: eventId, minutes: z.number().int().min(5).max(720).describe('Minutes until you expect to be done.'),
    backup_id: z.string().nullable().optional().describe('A second person to alert.'),
  }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'calendar_event', await dayRowId(ctx, i.event_id));
    if (e.safety_started_at && !e.safety_ended_at) throw badRequest('A safety check-in is already active for this visit.');
    const supervisor = await supervisorOfStaff(ctx.agency.id, ctx.user.id);
    if (!supervisor && !i.backup_id) throw badRequest('Name who should be alerted. You have no supervisor on your staff profile.');
    if (i.backup_id === ctx.user.id) throw badRequest('Name someone other than yourself.');
    const at = now();
    await updateRecord(ctx, 'calendar_event', e.id, {
      safety_user_id: ctx.user.id, safety_started_at: at.toISOString(), safety_expected_end: new Date(at.getTime() + i.minutes * 60_000).toISOString(),
      safety_contact_id: i.backup_id ?? null, safety_ended_at: null, safety_alerted_at: null,
    }, { system: true, reason: 'Safety check-in started' });
    return { started: true };
  },
});

defineAction({
  name: 'end_safety_checkin', title: 'Check out safely', effect: 'change', permission: ['calendar_event.view'],
  description: 'Ends your safety check-in for a visit.',
  input: z.object({ event_id: eventId }),
  run: async (ctx: Ctx, i) => {
    const e = await getRecord(ctx, 'calendar_event', await dayRowId(ctx, i.event_id));
    if (!e.safety_started_at || e.safety_ended_at) throw badRequest('This visit has no active safety check-in.');
    if (e.safety_user_id !== ctx.user.id) throw forbidden('Only the person who started the check-in can check out.');
    await updateRecord(ctx, 'calendar_event', e.id, { safety_ended_at: now().toISOString() }, { system: true, reason: 'Checked out safely' });
    return { ended: true };
  },
});

/** Every agency's check-ins that ran out: the supervisor and the named backup are told, once. Run each minute. */
export async function alertOverdueCheckins(): Promise<number> {
  let sent = 0;
  for (const agency of await activeAgencies()) await inAgency(agency.id, async () => {
    const late = await query<{ id: string; user_id: string; contact_id: string | null; place: string | null; name: string }>(
      `update o_calendar_event e set safety_alerted_at = $2 from "user" u where u.id = e.safety_user_id and e.agency_id = $1 and e.deleted_at is null and e.safety_ended_at is null
          and e.safety_alerted_at is null and e.safety_expected_end < $2 returning e.id, e.safety_user_id as user_id, e.safety_contact_id as contact_id, coalesce(e.address, e.location_notes) as place, u.name`, [agency.id, now()]);
    for (const l of late) {
      const people = new Set([await supervisorOfStaff(agency.id, l.user_id), l.contact_id].filter((x): x is string => Boolean(x) && x !== l.user_id));
      for (const to of people) {
        await notify(agency.id, to, { event: 'visit.safety_overdue', kind: 'warning', title: `${l.name} has not checked out from a visit`, body: l.place ? `Place: ${l.place}. Call them now.` : 'Call them now.', link: `/calendar?event=${l.id}` });
        sent++;
      }
    }
  });
  return sent;
}
