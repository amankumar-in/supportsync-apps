// United States federal holidays (5 U.S.C. 6103), used to start a new agency's holiday list. The
// agency decides which days it is closed; every row is marked as a starting point to review.
import { query } from '../db/client.js';

import { FIXED_FEDERAL_HOLIDAYS, iso, movingFederalHolidays } from './us-holiday-dates.js';
export { FIXED_FEDERAL_HOLIDAYS, movingFederalHolidays };

/** Adds the federal holidays for this year and the next four, unless the agency already has holidays. */
export async function seedFederalHolidays(agencyId: string, fromYear: number): Promise<number> {
  const [has] = await query<{ n: number }>(`select count(*)::int as n from o_agency_holiday where agency_id = $1 and deleted_at is null`, [agencyId]);
  if ((has?.n ?? 0) > 0) return 0;
  const note = 'Federal holiday added as a starting point. Review in Setup: choose whether the agency is closed.';
  const rows: Array<[string, string, boolean]> = FIXED_FEDERAL_HOLIDAYS.map((h) => [h.name, iso(fromYear, h.month, h.day), true]);
  for (let y = fromYear; y < fromYear + 5; y++) for (const h of movingFederalHolidays(y)) rows.push([h.name, h.date, false]);
  for (const [name, date, yearly] of rows) {
    await query(`insert into o_agency_holiday (agency_id, name, date, repeats_yearly, closed, notes) values ($1,$2,$3,$4,true,$5)`, [agencyId, name, date, yearly, note]);
  }
  return rows.length;
}
