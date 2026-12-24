// The calendar trash. Entries about a member are part of the record and are never erased; other entries can be, and are after 30 days.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { TABLE } from './events.js';
import { trash } from './queries.js';

export const TRASH_DAYS = 30;
const len = (column: string) => `coalesce(case when jsonb_typeof(${column}) = 'array' then jsonb_array_length(${column}) end, 0)`;
/** True for a row that must be kept: an appointment, or anything with a member, prospect, note or online booking on it. */
const KEPT = `(kind = 'appointment' or member_id is not null or lead_id is not null or opportunity_id is not null or contact_id is not null or organization_id is not null or note_id is not null or booking_page_id is not null or ${len('to_jsonb(member_ids)')} > 0 or ${len('roster')} > 0)`;

/** The trash as shown, each entry marked with whether it may be deleted forever. */
export async function trashList(ctx: Ctx) {
  const events = await trash(ctx);
  const kept = new Set((await query<{ id: string }>(`select id from ${TABLE} where agency_id = $1 and id = any($2::uuid[]) and ${KEPT}`, [ctx.agency.id, events.map((e) => e.id)])).map((r) => r.id));
  return events.map((e) => ({ ...e, can_purge: !kept.has(String(e.id)) && ctx.can('calendar_event.delete') }));
}

export async function purgeEntry(ctx: Ctx, id: string): Promise<{ deleted: true }> {
  const entry = (await trashList(ctx)).find((e) => (e as { id?: unknown }).id === id) as { title?: unknown; can_purge: boolean } | undefined;
  if (!entry) throw notFound('Deleted entry');
  if (!entry.can_purge) throw conflict('This entry is part of a member’s record, so it can’t be deleted forever. You can restore it.');
  await query(`delete from ${TABLE} where agency_id = $1 and id = $2 and deleted_at is not null`, [ctx.agency.id, id]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'calendar_event', recordId: id, recordLabel: String(entry.title ?? ''), summary: 'Permanently deleted from the calendar trash', ip: ctx.ip });
  return { deleted: true };
}

/** Called by the background job: entries nobody restored within 30 days, except those that must be kept. */
export async function emptyOldTrash(at: Date = now()): Promise<number> {
  const rows = await query<{ agency_id: string; n: number }>(`with gone as (delete from ${TABLE} where deleted_at < $1 and not ${KEPT} returning agency_id) select agency_id, count(*)::int as n from gone group by agency_id`, [new Date(at.getTime() - TRASH_DAYS * 86_400_000)]);
  for (const r of rows) await inAgency(r.agency_id, async () => { await audit({ agencyId: r.agency_id, action: 'delete', object: 'calendar_event', summary: `Emptied from the calendar trash after ${TRASH_DAYS} days: ${r.n}` }); });
  return rows.reduce((sum, r) => sum + r.n, 0);
}
