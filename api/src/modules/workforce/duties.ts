// What a person has to learn and read follows their roles: whenever somebody joins or a role is given, taken or runs out, training and policies are
// asked for again, so that a new colleague has everything on the first day. Once a day the same runs for everybody.
import type { Ctx } from '../../lib/context.js';
import { logFailure } from '../../lib/errors.js';

export async function settleDuties(ctx: Ctx, userId?: string): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js'); const as = await systemCtx(ctx.agency.id);
  await (await import('./service.js')).syncAssignments(as, userId).catch(logFailure('Training assignments could not be updated'));
  await (await import('../compliance/program.js')).askPolicies(as, userId).catch(logFailure('Policies could not be asked for'));
}
