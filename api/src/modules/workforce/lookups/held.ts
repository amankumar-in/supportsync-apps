// Asked by clearance and by the gates before scheduling and signing (`c` is the row of o_staff_credential).
/** Discipline that HR has not cleared: it holds the person from work that needs the license, also after the agency stops using these screens. */
export const HELD_SQL = `(select case when k.decision = 'no' then 'no' when k.state = 'hr_review' and k.decision is null then 'review' end from credential_check k where k.agency_id = c.agency_id and k.credential_id = c.id order by k.checked_at desc, k.id limit 1)`;
