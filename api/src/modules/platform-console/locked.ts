// What staff are told when they reach a feature the agency does not hold (CONS-196): its name, one sentence about it, that it is not part of the package
// and who in the agency can ask for it. Precedents: Salesforce and HubSpot locked-feature pages.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { MODULE_CATALOG } from './entitlements.js';

defineAction({
  name: 'show_locked_feature', title: 'Say why a feature is not available', effect: 'read', permission: [],
  description: 'The name of a feature the agency does not hold, one sentence about it and the administrators who can ask for it.',
  input: z.object({ module: z.string().max(60).describe('The key of the module of the package.') }),
  run: async (ctx, input) => {
    const entry = MODULE_CATALOG.find((m) => m.key === input.module);
    if (!entry) throw notFound('Feature');
    const admins = await query<{ name: string }>(`select u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin' order by u.name limit 5`, [ctx.agency.id]);
    return { name: entry.name, description: entry.description, administrators: admins.map((a) => a.name) };
  },
});
