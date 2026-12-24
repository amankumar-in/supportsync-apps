// Appointments that somebody moved or deleted in their outside calendar. SupportSync keeps the appointment as it is and asks:
// the staff member, or anyone who schedules for others, accepts the change (which moves or cancels it here, with the usual
// conflict checks and messages) or declines it (which puts the outside entry back).
// Precedent: "Propose a new time" in Google Calendar, answered by the organizer.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { fieldError } from '../../platform/actions.js';
import { cancelEvent, materialize, UndoLog, updateEvent, type ActionResult } from './actions.js';
import { expandRows, findOccurrence, loadEventRow, presentAll, TABLE, type EventRow } from './events.js';
import { providerName } from './sync/engine.js';
import { ensureSchedulingTables } from './tables.js';

interface ChangeRow { id: string; connection_id: string; event_id: string; kind: 'moved' | 'deleted'; occurrence: string; start_at: Date | null; end_at: Date | null; created_at: Date; provider: string }

/** Open proposals on appointments this person may change. */
export async function outsideChanges(ctx: Ctx, only?: string) {
  await ensureSchedulingTables();
  // A change of a restricted appointment is told to whoever may open it, by its time only; it is answered after opening.
  const rows = await openTags('calendar', () => query<ChangeRow>(
    `select x.id, x.connection_id, x.event_id, x.kind, x.occurrence, x.start_at, x.end_at, x.created_at, c.provider from calendar_outside_change x join calendar_connection c on c.id = x.connection_id
       join ${TABLE} e on e.id = x.event_id and e.deleted_at is null and e.status in ('requested', 'scheduled', 'confirmed') and (e.end_at > $2 or e.rrule is not null)
      where x.agency_id = $1 and x.status = 'open' ${only ? 'and x.id = $3' : ''} order by e.start_at limit 200`, only ? [ctx.agency.id, now(), only] : [ctx.agency.id, now()]));
  if (!rows.length) return [];
  const events = new Map((await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, rows.map((r) => r.event_id)]))).map((e) => [e.id, e]));
  const kept = rows.flatMap((change) => {
    const row = events.get(change.event_id)!;
    // One visit of a series is shown with that visit's own time.
    const visit = change.occurrence ? findOccurrence(row, change.occurrence, ctx.agency.timezone) : null;
    if (change.occurrence && (!visit || visit.end < now() || (row.exdates ?? []).includes(change.occurrence))) return [];
    return [{ change, instance: { row, start: visit?.start ?? row.start_at, end: visit?.end ?? row.end_at, key: change.occurrence || null, seriesId: row.rrule ? row.id : row.series_id, exception: Boolean(row.original_start) } }];
  });
  kept.sort((x, y) => x.instance.start.getTime() - y.instance.start.getTime());
  const shown = await presentAll(ctx, kept.map((k) => k.instance));
  return kept.flatMap(({ change: r, instance }) => {
    const event = shown.find((e) => String(e.id) === r.event_id && new Date(String(e.start_at)).getTime() === instance.start.getTime());
    return event?.can_edit || event?.open_with ? [{ id: r.id, kind: r.kind, whole_series: Boolean(instance.row.rrule) && !r.occurrence, occurrence: r.occurrence, provider: providerName(r.provider), start_at: r.start_at, end_at: r.end_at, seen_at: r.created_at, event }] : [];
  });
}

export interface OutsideAnswer { id: string; accept: boolean; override_reason?: string | null; cancel_reason?: string | null; notify?: boolean }

async function nextOccurrence(ctx: Ctx, id: string): Promise<string | null> {
  const row = await loadEventRow(ctx.agency.id, id);
  const { instances } = await expandRows(ctx.agency.id, row ? [row] : [], now(), new Date(now().getTime() + 366 * 86_400_000), ctx.agency.timezone);
  return instances[0]?.key ?? null;
}

export async function answerOutsideChange(ctx: Ctx, input: OutsideAnswer): Promise<Partial<ActionResult>> {
  const [change] = await outsideChanges(ctx, input.id);
  if (!change || !change.event.can_edit) throw notFound('Outside change');
  const eventId = String(change.event.id);
  let result: Partial<ActionResult> = { undo_id: null };
  const occurrence = change.occurrence || null;
  if (input.accept && change.kind === 'moved') result = await updateEvent(ctx, eventId, { start_at: change.start_at!.toISOString(), end_at: change.end_at!.toISOString() }, { occurrence, scope: change.whole_series ? 'all' : 'this', override_reason: input.override_reason ?? undefined, notify: input.notify });
  if (input.accept && change.kind === 'deleted') {
    if (!input.cancel_reason) throw fieldError('cancel_reason', 'Reason is required.');
    // A whole series deleted outside: the visits still to come are cancelled, the past ones stay.
    const next = change.whole_series ? await nextOccurrence(ctx, eventId) : occurrence;
    result = await cancelEvent(ctx, eventId, { reason: input.cancel_reason, cancelled_by: 'agency', notify: input.notify, occurrence: next, scope: change.whole_series ? 'following' : 'this' });
  }
  // Declined for one visit of a series: that visit gets its own row, which the next sync writes back outside.
  if (!input.accept && occurrence) await materialize(ctx, (await loadEventRow(ctx.agency.id, eventId))!, occurrence, new UndoLog(ctx));
  const [closed] = await query(`update calendar_outside_change set status = $2, answered_by = $3, answered_at = $4 where id = $1 and status = 'open' returning id`, [change.id, input.accept ? 'accepted' : 'declined', ctx.user.id, now()]);
  if (!closed && !input.accept) throw conflict('Someone else has already answered this.');
  // The next sync writes what SupportSync holds over the outside entry, or puts it back when it was deleted there.
  if (occurrence) { /* The visit has its own row now. */ }
  else if (change.kind === 'deleted') await query(`delete from calendar_sync_link where event_id = $1 and connection_id = (select connection_id from calendar_outside_change where id = $2)`, [eventId, change.id]);
  else await query(`update calendar_sync_link set waiting = false, synced_at = 'epoch', sent = null where event_id = $1 and connection_id = (select connection_id from calendar_outside_change where id = $2)`, [eventId, change.id]);
  await query(`update calendar_connection set retry_at = null where id = (select connection_id from calendar_outside_change where id = $1)`, [change.id]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: input.accept ? 'calendar.outside_accepted' : 'calendar.outside_declined', object: 'calendar_event', recordId: eventId, recordLabel: String(change.event.title ?? ''), summary: `${change.kind === 'moved' ? 'Moved' : 'Deleted'} in ${change.provider}: ${input.accept ? 'accepted' : 'declined'}`, ip: ctx.ip });
  return result;
}
