// The member asks that somebody else looks at a note that was held from them on the member website (45 CFR 164.524(a)(4), 171.201(e)). It is the same second review as for records that were left out of a request, so it
// becomes a records request about that one note, already withheld, with the review asked for. Staff assign a reviewer who did not hold it, the decision goes out in writing, and a release ends the hold.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, sysCreate } from '../clinical/common.js';
import { giveTask, tell } from './flow.js';
import { officerFor } from './settings.js';

/** The ground of the hold as a ground of a denial. A hold because of a helper is about a representative's request. */
const GROUND: Record<string, string> = { danger: 'danger', names_another: 'other_person', harm_by_helper: 'representative_harm' };
interface Asked { memberId: string; noteId: string; self: boolean; name: string; contactId: string | null; accountId: string | null }

/** Opens the review once per hold. Asking again changes nothing. */
export async function openNoteReview(ctx: Ctx, a: Asked): Promise<string | null> {
  const [hold] = await query<{ id: string; reason: string; detail: string | null; held_by: string; held_by_name: string; held_by_license: string | null; held_at: Date }>(`select id, reason, detail, held_by, held_by_name, held_by_license, held_at from portal_note_hold where agency_id = $1 and note_id = $2 and member_id = $3 and ended_at is null`, [ctx.agency.id, a.noteId, a.memberId]); if (!hold) return null;
  const [had] = await query<{ id: string }>(`select r.id from o_records_request r join records_request_item i on i.request_id = r.id and i.agency_id = r.agency_id where r.agency_id = $1 and r.deleted_at is null and r.second_review_on is not null and i.object = 'note' and i.record_id = $2 and i.state = 'withheld' and i.decided_at >= $3 limit 1`, [ctx.agency.id, a.noteId, hold.held_at]); if (had) return had.id;
  const today = agencyToday(ctx); const note = await getRecord(ctx, 'note', a.noteId, { system: true, audit: false }); const tags = (note.sensitive_tags as string[] | null) ?? null;
  const r = await sysCreate(ctx, 'records_request', {
    member_id: a.memberId, kind: 'copies', format: 'electronic', requester: a.self ? 'member' : 'representative', ...(a.self ? {} : { requester_name: a.name, contact_id: a.contactId }), received_on: today, method: a.self ? 'member_app' : 'through_a_helper', request_note: 'Review of a note held from the member website',
    source: 'Member website', portal_account_id: a.accountId, status: 'denied', some_withheld: true, second_review_on: today, assigned_to: await officerFor(ctx.agency.id),
  });
  await query(`insert into records_request_item (agency_id, request_id, object, record_id, section, label, item_date, sensitive, state, tags, reviewer_id, reviewer_name, reviewer_license, ground, ground_code, decided_at) values ($1,$2,'note',$3,'note',$4,$5,$6,'withheld',$7,$8,$9,$10,$11,$12,$13)`,
    [ctx.agency.id, r.id, a.noteId, 'Note', note.service_date ?? null, Boolean(tags?.length), tags, hold.held_by, hold.held_by_name, hold.held_by_license, hold.detail, GROUND[hold.reason] ?? 'danger', hold.held_at]);
  await giveTask(ctx, 'records_request', r, 'second_ask', ['Assign the second review of a records request', 'Assign the second review'], r.assigned_to as string | null, today, 'high'); await tell(ctx, r.assigned_to as string | null, 'records_request', r.id); return r.id;
}

/** The reviewer gave the records: a note among them is no longer held on the member website. */
export async function endHoldsOf(ctx: Ctx, requestId: string): Promise<void> {
  const ended = await query<{ id: string; note_id: string }>(`update portal_note_hold h set ended_at = $3, ended_by_name = $4 from records_request_item i where i.agency_id = $1 and i.request_id = $2 and i.object = 'note' and i.second_decision = 'released' and h.agency_id = $1 and h.note_id = i.record_id and h.ended_at is null returning h.id, h.note_id`, [ctx.agency.id, requestId, now(), ctx.user.name]);
  for (const h of ended) { await closeTask(ctx, `note_hold:${h.id}:review`); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'note_hold_ended', object: 'note', recordId: h.note_id, reason: 'Second review', ip: ctx.ip }); }
}
