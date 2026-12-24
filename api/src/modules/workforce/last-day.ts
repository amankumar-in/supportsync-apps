// After a person's last day (WORK-012, WORK-147): sign-in is turned off, their sessions end, their open tasks go to their
// supervisor and whatever else is open is one task for the supervisor (handover.ts). The last day is the end date on the staff
// profile; a trainee's placement ends with its last supervisor-of-record date when that is earlier.
import { queryAs, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { endAllSessions } from '../../auth/sessions.js';
import { moduleOn } from '../platform-console/holdings.js';
import { afterLeaving } from './handover.js';

export async function endAccessAfterLastDay(options: { agencyIds?: string[] } = {}): Promise<number> {
  let ended = 0;
  const agencies = await query<{ id: string; timezone: string | null }>(`select id, timezone from agency where ${moduleOn('id', 'workforce')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null]);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    try {
      const today = dayIn(agency.timezone || 'America/Los_Angeles', now());
      const gone = await query<{ user_id: string; supervisor_id: string | null }>(
        `select m.user_id, p.supervisor_id from membership m join role r on r.id = m.role_id join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
          where m.agency_id = $1 and m.status = 'active' and (p.end_date < $2::date or (r.key = 'trainee'
            and exists (select 1 from o_supervision_assignment s where s.agency_id = m.agency_id and s.supervisee_id = m.user_id and s.deleted_at is null)
            and not exists (select 1 from o_supervision_assignment s where s.agency_id = m.agency_id and s.supervisee_id = m.user_id and s.deleted_at is null and (s.end_date is null or s.end_date >= $2::date))))`, [agency.id, today]);
      for (const person of gone) {
        await query(`update membership set status = 'deactivated', updated_at = $3 where agency_id = $1 and user_id = $2`, [agency.id, person.user_id, now()]);
        // Sign-in is shared between agencies, so sessions end only for somebody who works nowhere else.
        const [elsewhere] = await queryAs<{ n: number }>('sign-in', `select count(*)::int as n from membership where user_id = $1 and status = 'active'`, [person.user_id]);
        if (!elsewhere?.n) await endAllSessions(person.user_id);
        if (person.supervisor_id) await query(`update o_task set assignee_id = $3, updated_at = $4 where agency_id = $1 and assignee_id = $2 and deleted_at is null and status in ('open', 'in_progress')`, [agency.id, person.user_id, person.supervisor_id, now()]);
        await afterLeaving(agency.id, person.user_id, person.supervisor_id);
        ended += 1;
      }
    } catch (error) { console.error('Access after the last day could not be ended', agency.id, (error as Error).message); }
  });
  return ended;
}
