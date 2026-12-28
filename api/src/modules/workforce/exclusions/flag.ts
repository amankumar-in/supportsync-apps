// Whether an agency has the hiring checks: exclusion checks with saved proof and guided credential lookups. Off until an Operator lets them out to an agency (Console > Controls).
import { HttpError } from '../../../lib/errors.js';
import type { Ctx } from '../../../lib/context.js';
import { queryAs } from '../../../db/client.js';
import { flagOn } from '../../platform-console/switches.js';

export const HIRING_CHECKS = 'hiring_checks';
/** Asked for the agency, never for one person: a rule about who may start cannot differ by who looks. */
export const hiringChecksOn = (agencyId: string): Promise<boolean> => flagOn(HIRING_CHECKS, { agencyId });
export async function assertHiringChecks(ctx: Ctx): Promise<void> { if (!(await hiringChecksOn(ctx.agency.id))) throw new HttpError(404, 'not_released', 'This feature is not available yet.'); }
/** The flag exists: SupportSync has begun to use the shared lists, so they are kept up to date and watched. */
export const listsInUse = async (): Promise<boolean> => (await queryAs(`controls`, `select 1 from pc_flag where key = $1 and archived_at is null`, [HIRING_CHECKS])).length > 0;
