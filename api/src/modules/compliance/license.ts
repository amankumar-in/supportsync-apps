// The license of a person who decides on withheld records. What counts is decided in one place for the whole product (`workforce/license.ts`): on the staff record, verified, in force today and a full license. A number that
// somebody types is not a license, and a registration is not enough to keep records from a member.
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { licenseOf as onStaffRecord } from '../workforce/license.js';

export interface License { number: string | null; /** Why this person cannot decide now. */ problem: string | null }
export async function licenseOf(ctx: Ctx, userId = ctx.user.id): Promise<License> {
  const { license, problem } = await onStaffRecord(ctx, userId); if (!license) return { number: null, problem };
  return license.number ? { number: license.number, problem: null } : { number: null, problem: `The number of ${license.name} is not on the staff record.` };
}
/** The number a decision is signed with. */
export async function licenseFor(ctx: Ctx): Promise<string> {
  const { number, problem } = await licenseOf(ctx); if (!number) throw badRequest(problem ?? 'Your license is not on the staff record.'); return number;
}
