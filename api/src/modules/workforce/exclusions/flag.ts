// Whether an agency has the hiring checks: exclusion checks with saved proof and guided credential lookups. Off until an Operator lets them out to an agency (Console > Controls).
import { HttpError } from '../../../lib/errors.js';
import type { Ctx } from '../../../lib/context.js';
import { queryAs } from '../../../db/client.js';
import { flagOn } from '../../platform-console/switches.js';

export const HIRING_CHECKS = 'hiring_checks';
/** Asked for the agency, never for one person: a rule about who may start cannot differ by who looks. */
export const hiringChecksOn = (agencyId: string): Promise<boolean> => flagOn(HIRING_CHECKS, { agencyId });
export async function assertHiringChecks(ctx: Ctx): Promise<void> { if (!(await hiringChecksOn(ctx.agency.id))) throw new HttpError(404, 'not_released', 'This feature is not available yet.'); }
/** At least one agency has the checks. Until then nothing is downloaded, nobody is reminded and nothing is reported as late: a flag that is made and still off starts nothing. */
export async function listsInUse(): Promise<boolean> { for (const a of await queryAs<{ id: string }>('controls', `select id from agency`)) if (await hiringChecksOn(a.id)) return true; return false; }
