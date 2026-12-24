// The switch of platform/program-limit.ts, on Admin, Security. A change of who may see what: it is kept in the setup history
// and needs the person to prove who they are again.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { programsKeptApart } from '../../platform/program-limit.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';

registerSetupItem({ kind: 'program_limit', label: 'Access between programs', permission: 'setup.customize' });

defineAction({
  name: 'get_program_access', title: 'Check access between programs', effect: 'read', permission: ['setup.users'], description: 'Whether staff see only the cases of the programs they work in.', input: z.object({}),
  run: async (ctx) => ({ apart: programsKeptApart(ctx) }),
});
defineAction({
  name: 'set_program_access', title: 'Change access between programs', effect: 'final', permission: ['setup.users'], description: 'Turns on or off that staff see only the cases of the programs they work in.',
  input: z.object({ apart: z.boolean().describe('True: staff see only the cases of their own programs.') }),
  run: async (ctx, i) => {
    const before = programsKeptApart(ctx);
    if (before === i.apart) return { apart: before };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{programsApart}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(i.apart)]);
    invalidateAgencySetup(ctx.agency.id);
    await recordSetupChange(ctx, { kind: 'program_limit', item: 'programs', label: 'Access between programs', before: { apart: before }, after: { apart: i.apart } });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, summary: i.apart ? 'Turned on: staff see only the cases of their programs' : 'Turned off: program limit on cases', ip: ctx.ip, userAgent: ctx.userAgent });
    return { apart: i.apart };
  },
});
