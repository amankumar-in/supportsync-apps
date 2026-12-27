// A short question after a visit: how it went, from 1 to 5, and room for a comment. The link names nobody and shows no detail.
import { z } from 'zod';
import { wroteHere } from '../crisis/door.js';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, visibleIds } from '../../platform/engine.js';
import { systemCtxFor } from '../workflow/store.js';
import { publicBaseUrl, schedulingSettings } from './access.js';
import { TABLE, type EventRow } from './events.js';
import { messageMember } from './notify.js';

export const feedbackUrl = (row: { confirm_token: string | null }) => `${publicBaseUrl()}/feedback/${row.confirm_token}`;
async function visitOf(token: string): Promise<{ row: EventRow; agency: AgencyRow }> {
  enterTagsBy('own link');
  const [row] = /^[A-Za-z0-9_-]{20,100}$/.test(token) ? await query<EventRow>(`select * from ${TABLE} where confirm_token = $1 and deleted_at is null and kind = 'appointment' and (status = 'completed' or (status = 'in_session' and session_state = 'ended'))`, [token]) : [];
  const [agency] = row ? await query<AgencyRow>(`select * from agency where id = $1`, [row.agency_id]) : [];
  if (!row || !agency || now().getTime() - row.end_at.getTime() > 30 * 86_400_000) throw notFound('Feedback page');
  enterAgency(agency.id);
  return { row, agency };
}
const given = async (row: EventRow) => (await query(`select 1 from o_visit_feedback where agency_id = $1 and event_id = $2 and deleted_at is null`, [row.agency_id, row.id])).length > 0;

export async function feedbackPage(token: string) {
  const { row, agency } = await visitOf(token);
  return { agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} }, done: await given(row) };
}
export async function giveFeedback(token: string, input: { rating: number; comment: string | null; language: 'en' | 'es' }) {
  const { row, agency } = await visitOf(token);
  wroteHere({ memberId: row.member_id, where: 'Feedback after a visit', link: { open: 'Open the member’s record', to: `/o/member/${row.member_id}` }, staffId: row.staff_id });
  if (await given(row)) throw conflict('You already answered. Thank you.');
  await createRecord(systemCtxFor(agency), 'visit_feedback', { event_id: row.id, member_id: row.member_id, staff_id: row.staff_id, appointment_type_id: row.appointment_type_id, booking_page_id: row.booking_page_id ?? null, rating: input.rating, comment: input.comment, language: input.language === 'es' ? 'spanish' : 'english', given_at: now().toISOString() }, { system: true });
  return { ok: true };
}

/** Asks members once, two hours after a completed visit, where the agency switched it on. Contact choices and hours apply. */
export async function askMembersForFeedback(agency: AgencyRow): Promise<number> {
  if (!schedulingSettings(agency).feedback_after_visit) return 0;
  const at = now();
  const rows = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and kind = 'appointment' and status = 'completed' and member_id is not null and rrule is null and end_at < $2 and end_at > $3
     and not exists (select 1 from calendar_reminder_log l where l.event_id = ${TABLE}.id and l.reminder = 'feedback') limit 200`, [agency.id, new Date(at.getTime() - 2 * 3_600_000), new Date(at.getTime() - 3 * 86_400_000)]);
  let sent = 0;
  for (const row of rows) {
    const [first] = await query(`insert into calendar_reminder_log (agency_id, event_id, occurrence, reminder, recipient, outcome, created_at) values ($1,$2,'single','feedback',$3,'handled',$4) on conflict do nothing returning 1`, [agency.id, row.id, `member:${row.member_id}`, at]);
    if (first && (await messageMember(agency, row, row.member_id!, 'feedback', { link: feedbackUrl(row) })).queued) sent++;
  }
  return sent;
}

defineAction({
  name: 'list_visit_feedback', title: 'List visit feedback', effect: 'read', permission: ['visit_feedback.view'], description: 'Lists what people said about their visits, newest first, with the average rating.',
  input: z.object({ days: z.number().int().min(1).max(365).default(90).describe('How many days back.'), staff_id: z.string().max(80).optional().describe('Only visits with this staff member.'), max_rating: z.number().int().min(1).max(5).optional().describe('Only ratings up to this, to find what went badly.') }),
  run: async (ctx, i) => {
    const rows = await query<{ id: string; event_id: string; member_id: string | null; rating: number; comment: string | null; given_at: Date; staff: string | null; type: string | null; visit_at: Date }>(
      `select f.id, f.event_id, f.member_id, f.rating::int as rating, f.comment, f.given_at, u.name as staff, t.name as type, e.start_at as visit_at from o_visit_feedback f join ${TABLE} e on e.id = f.event_id left join "user" u on u.id = f.staff_id left join o_appointment_type t on t.id = f.appointment_type_id
        where f.agency_id = $1 and f.deleted_at is null and f.given_at > $2 and ($3::text is null or f.staff_id = $3) and ($4::int is null or f.rating <= $4) order by f.given_at desc limit 500`, [ctx.agency.id, new Date(now().getTime() - i.days * 86_400_000), i.staff_id ?? null, i.max_rating ?? null]);
    const seen = await visibleIds(ctx, 'member', [...new Set(rows.map((r) => r.member_id).filter((x): x is string => Boolean(x)))]);
    const list = rows.filter((r) => !r.member_id || seen.has(r.member_id));
    return { average: list.length ? Math.round((list.reduce((s, r) => s + r.rating, 0) / list.length) * 10) / 10 : null, feedback: list };
  },
});
