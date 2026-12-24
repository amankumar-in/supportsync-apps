// Which coverages an agency has to keep verified, and whether each one is: one definition for the eligibility page, the runs and the reports.

/** Active coverage that has not ended before `since`, of a member the agency serves or may serve. */
export const coverageInUseSql = (c: string, since: string): string =>
  `${c}.deleted_at is null and coalesce(${c}.status, 'active') = 'active' and (${c}.end_date is null or ${c}.end_date >= ${since}) and exists (select 1 from o_member cm where cm.id = ${c}.member_id and cm.deleted_at is null and cm.status in ('active', 'prospect'))`;
/** Days an answer counts, from the agency's eligibility settings; the same limits as eligibilitySettings. */
export const recheckDaysSql = (agencyId: string): string =>
  `coalesce((select (g.settings->'eligibility'->>'recheckDays')::int from agency g where g.id = ${agencyId} and g.settings->'eligibility'->>'recheckDays' ~ '^([1-9][0-9]?|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'), 30)`;
/** The first day whose answer still counts on `today`: within the agency's days, and never from an earlier month, because Medi-Cal eligibility is given month by month.
 *  Every place that says whether coverage is verified asks this: the marker, the member's notice, the eligibility page and the reports. */
export const verifiedSinceSql = (agencyId: string, today: string): string => `greatest(date_trunc('month', ${today}::timestamp)::date, ${today}::date - ${recheckDaysSql(agencyId)})`;
/** Another active coverage with the same payer that runs longer: nothing is lost when this one ends. */
export const coverageGoesOnSql = (c: string): string =>
  `exists (select 1 from o_coverage nc where nc.agency_id = ${c}.agency_id and nc.member_id = ${c}.member_id and nc.payer_id = ${c}.payer_id and nc.id <> ${c}.id and nc.deleted_at is null and coalesce(nc.status, 'active') = 'active' and coalesce(nc.end_date, 'infinity'::date) > ${c}.end_date)`;
