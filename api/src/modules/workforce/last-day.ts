// After a person's last day (WORK-012, WORK-147) their access ends (leaving.ts), and their work goes to whoever takes it over. The last day is the end date on the staff
// profile; a trainee's placement ends with its last supervisor-of-record date when that is earlier.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { moduleOn } from '../platform-console/holdings.js';
import { audit } from '../../platform/audit.js';
import { endAccess } from './leaving.js';

/** Every agency, once an hour: access with a last day that has passed ends, and people are told a week before. It runs as the agency itself, never inside somebody's request. */
let asked = 0;
export async function endAccessOnItsDay(): Promise<void> {
  if (now().getTime() - asked < 60 * 60_000) return; asked = now().getTime();
  const { endDatedAccess } = await import('./leaving.js');
  for (const agency of await query<{ id: string; timezone: string | null }>(`select id, timezone from agency where status <> 'closed'`)) {
    try { await inAgency(agency.id, () => endDatedAccess(agency.id, dayIn(agency.timezone || 'America/Los_Angeles', now()))); } catch (error) { console.error('Access with a last day could not be ended', agency.id, error); }
  }
}

export async function endAccessAfterLastDay(options: { agencyIds?: string[] } = {}): Promise<number> {
  let ended = 0;
  const agencies = await query<{ id: string; timezone: string | null }>(`select id, timezone from agency where ${moduleOn('id', 'workforce')} and ($1::uuid[] is null or id = any($1::uuid[]))`, [options.agencyIds ?? null]);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    try {
      const today = dayIn(agency.timezone || 'America/Los_Angeles', now());
      const gone = await query<{ user_id: string }>(
        `select m.user_id from membership m join role r on r.id = m.role_id join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
          where m.agency_id = $1 and m.status in ('active', 'invited') and (p.end_date < $2::date or (coalesce(r.based_on, r.key) = 'trainee'
            and exists (select 1 from o_supervision_assignment s where s.agency_id = m.agency_id and s.supervisee_id = m.user_id and s.deleted_at is null)
            and not exists (select 1 from o_supervision_assignment s where s.agency_id = m.agency_id and s.supervisee_id = m.user_id and s.deleted_at is null and (s.end_date is null or s.end_date >= $2::date))))`, [agency.id, today]);
      for (const person of gone) {
        await endAccess(agency.id, person.user_id, null);
        await audit({ agencyId: agency.id, userId: null, userName: 'SupportSync', action: 'setup', object: 'user', recordId: person.user_id, summary: 'Access ended after the last day' });
        ended += 1;
      }
    } catch (error) { console.error('Access after the last day could not be ended', agency.id, error); }
  });
  return ended;
}
