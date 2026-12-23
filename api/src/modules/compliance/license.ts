// The license of a person who decides on withheld records: the number on file under Staff > Credentials. It is asked for only when none is on file,
// and a license that has run out stops the decision.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';

export interface License { number: string | null; /** Why this person cannot decide now. */ problem: string | null }
export async function licenseOf(ctx: Ctx, userId = ctx.user.id): Promise<License> {
  const rows = await query<{ identifier: string | null; until: string | null }>(`select nullif(trim(identifier), '') as identifier, expiry_date::text as until from o_staff_credential where agency_id = $1 and user_id = $2 and type = 'professional_license' and deleted_at is null order by expiry_date desc nulls last`, [ctx.agency.id, userId]);
  const today = agencyToday(ctx); const valid = rows.filter((r) => !r.until || r.until >= today);
  if (rows.length && !valid.length) return { number: null, problem: `Your license on file expired on ${usDay(rows[0]!.until!)}. Add the renewed license under Staff, Credentials before you decide.` };
  return { number: valid.find((r) => r.identifier)?.identifier ?? null, problem: null };
}
/** The number a decision is signed with. */
export async function licenseFor(ctx: Ctx, typed?: string | null): Promise<string> {
  const on = await licenseOf(ctx); if (on.problem) throw badRequest(on.problem);
  const number = on.number ?? typed?.trim(); if (!number) throw badRequest('Your license number is required.');
  return number;
}
