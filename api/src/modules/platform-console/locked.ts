// What staff are told when they reach a feature the agency does not hold (CONS-196): its name, one sentence about it, that it starts later or is not part of the package
// and who in the agency can ask for it. Precedents: Salesforce and HubSpot locked-feature pages.
import { holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { MODULE_CATALOG, startsOn } from './entitlements.js';

defineAction({
  name: 'show_locked_feature', title: 'Say why a feature is not available', effect: 'read', permission: [],
  description: 'The name of a feature the agency does not hold, one sentence about it and the administrators who can ask for it.',
  input: z.object({ module: z.string().max(60).describe('The key of the module of the package.') }),
  run: async (ctx, input) => {
    const entry = MODULE_CATALOG.find((m) => m.key === input.module);
    if (!entry) throw notFound('Feature');
    const admins = (await holdersOf(ctx.agency.id, 'agency_admin')).slice(0, 5);
    // Whoever can ask SupportSync gets the button for it, and is not sent to themselves.
    return { name: entry.name, description: entry.description, starts_on: startsOn(ctx.agency, entry.key), may_ask: ctx.can('setup.agency'), administrators: admins.filter((a) => a.user_id !== ctx.user.id).map((a) => a.name) };
  },
});
