// Brings records made before a rule existed into step with it, and catches anything a rule could not settle at the time.
// Each part only fills what is missing or plainly out of step, so running it again changes nothing.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { seedFederalHolidays } from '../../lib/us-holidays.js';
import { restoreSeparateContacts } from '../billing/lines.js';
import { followUpUnusedInvites, remindEndingGrants } from '../portal/service.js';
import { fillTaskGaps } from '../tasks/defaults.js';
import { clearSetupCache } from '../workflow/store.js';
import { fillMissingDates } from './due-dates.js';

/** Without a holiday list every business-day deadline is a day early around a holiday. An agency that has never had a list starts with the federal one; a list someone emptied stays empty. */
async function startHolidayLists(agencyId?: string): Promise<void> {
  const agencies = await query<{ id: string }>(`select a.id from agency a where not exists (select 1 from o_agency_holiday h where h.agency_id = a.id) ${agencyId ? 'and a.id = $1' : ''}`, agencyId ? [agencyId] : []);
  for (const a of agencies) await inAgency(a.id, async () => { await seedFederalHolidays(a.id, now().getUTCFullYear()); });
  if (agencies.length) clearSetupCache();
}

/** The member record shows the care team of the member's only open case. */
async function carryCareTeams(agencyId?: string): Promise<void> {
  await query(
    `with one as (select agency_id, member_id, (array_agg(care_manager_id))[1] as lead, (array_agg(backup_care_manager_id))[1] as backup from o_episode
                   where deleted_at is null and coalesce(stage, 'referral') <> 'closed' ${agencyId ? 'and agency_id = $1' : ''} group by 1, 2 having count(*) = 1)
     update o_member m set care_manager_id = coalesce(one.lead, m.care_manager_id), backup_care_manager_id = coalesce(one.backup, m.backup_care_manager_id) from one
      where m.id = one.member_id and m.agency_id = one.agency_id and m.deleted_at is null
        and ((one.lead is not null and m.care_manager_id is null) or (one.backup is not null and m.backup_care_manager_id is null))`, agencyId ? [agencyId] : []);
}

/** An open case without a supervisor takes the one on its lead's staff profile. */
async function carrySupervisors(agencyId?: string): Promise<void> {
  await query(
    `update o_episode e set supervisor_id = s.supervisor_user_id from staff_account s
      where s.agency_id = e.agency_id and s.user_id = e.care_manager_id and s.status = 'active' and s.supervisor_user_id is not null and s.supervisor_user_id <> e.care_manager_id
        and e.supervisor_id is null and e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed' ${agencyId ? 'and e.agency_id = $1' : ''}`, agencyId ? [agencyId] : []);
}

/** An appointment on another person's own calendar goes to the calendar of the person who gives it. */
async function appointmentsToTheirStaff(agencyId?: string): Promise<void> {
  await query(
    `update o_calendar_event t set calendar_id = own.id from o_calendar was, o_calendar own
      where t.deleted_at is null and t.kind = 'appointment' and t.external_source is null and was.id = t.calendar_id and was.type = 'personal' and was.staff_id <> t.staff_id
        and own.agency_id = t.agency_id and own.type = 'personal' and own.staff_id = t.staff_id and own.deleted_at is null ${agencyId ? 'and t.agency_id = $1' : ''}`, agencyId ? [agencyId] : []);
}

/** "Member aware: Yes" was written by the import of a plan's file, which does not say so. Only what a person answered stays. */
async function removeUnreportedAwareness(agencyId?: string): Promise<void> {
  await query(
    `update o_referral r set member_aware = null where r.origin = 'plan_assignment_file' and r.member_aware = 'yes' ${agencyId ? 'and r.agency_id = $1' : ''}
        and not exists (select 1 from audit_log l where l.agency_id = r.agency_id and l.object = 'referral' and l.record_id = r.id::text and l.action = 'update' and l.changes ? 'member_aware')`, agencyId ? [agencyId] : []);
}

const milestones = async (agencyId?: string) => { const { askAfterOutreach, askAtAge21, reviewPostHospitalStays } = await import('../programs/milestones.js'); await askAtAge21(agencyId); await askAfterOutreach(agencyId); await reviewPostHospitalStays(agencyId); await (await import('../programs/overlap-review.js')).askForOverlapReview(agencyId); await (await import('../programs/transfers.js')).runDueTransfers(); };

export async function keepRecordsInStep(agencyId?: string): Promise<void> {
  for (const [what, part] of Object.entries({ startHolidayLists, carryCareTeams, carrySupervisors, appointmentsToTheirStaff, removeUnreportedAwareness, fillMissingDates, fillTaskGaps, restoreSeparateContacts, milestones, followUpUnusedInvites, remindEndingGrants })) {
    try { await part(agencyId); } catch (error) { console.error(`Upkeep: ${what} failed`, error); }
  }
}
