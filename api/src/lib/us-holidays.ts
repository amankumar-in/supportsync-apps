// United States federal holidays (5 U.S.C. 6103), used to start a new agency's holiday list. The
// agency decides which days it is closed; every row is marked as a starting point to review.
import { query } from '../db/client.js';

import { now } from './clock.js';
import { FIXED_FEDERAL_HOLIDAYS, holidaysOf, movingFederalHolidays, type HolidayList } from './us-holiday-dates.js';
export { FIXED_FEDERAL_HOLIDAYS, movingFederalHolidays };

const NOTE = { us_federal: 'Federal holiday added as a starting point. Review in Setup: choose whether the agency is closed.', california_state: 'California state holiday added as a starting point. Review in Setup: choose whether the agency is closed.' };

async function add(agencyId: string, list: HolidayList, fromYear: number): Promise<number> {
  const rows = holidaysOf(list, fromYear);
  for (const h of rows) await query(`insert into o_agency_holiday (agency_id, name, date, repeats_yearly, closed, notes) values ($1,$2,$3,$4,true,$5)`, [agencyId, h.name, h.date, h.yearly, NOTE[list]]);
  return rows.length;
}

/** Adds the federal holidays for this year and the next four, unless the agency already has holidays. */
export async function seedFederalHolidays(agencyId: string, fromYear: number): Promise<number> {
  const [has] = await query<{ n: number }>(`select count(*)::int as n from o_agency_holiday where agency_id = $1 and deleted_at is null`, [agencyId]);
  return (has?.n ?? 0) > 0 ? 0 : add(agencyId, 'us_federal', fromYear);
}

/** Takes away the holidays that came from a public list and adds those of the chosen one. Holidays a person entered or changed the note of stay. */
export async function useHolidayList(agencyId: string, list: HolidayList, fromYear: number): Promise<number> {
  await query(`update o_agency_holiday set deleted_at = $2 where agency_id = $1 and deleted_at is null and notes = any($3::text[])`, [agencyId, now(), Object.values(NOTE)]);
  return add(agencyId, list, fromYear);
}
