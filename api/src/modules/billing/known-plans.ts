// The Medi-Cal health plans the product knows by name: a new agency picks its plans from the list and does not type them (R-358).
// Precedent: the payer list of a clearinghouse enrollment screen, searched by name, and our own starter programs (programs/starter-catalog.ts).
// Only what is known for certain is filled in: the plan's name and that it is a Medi-Cal managed care plan. Its connection, IDs and rules stay empty until the agency records them.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord } from '../../platform/engine.js';
import { planById, planNamed, PLANS } from '../platform-console/registry.js';

const onFile = async (ctx: Ctx) => (await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null`, [ctx.agency.id])).map((p) => ({ ...p, plan: planNamed(p.name) }));
defineAction({
  name: 'list_known_plans', title: 'View known health plans', effect: 'read', permission: ['payer.view'], description: 'The Medi-Cal managed care plans SupportSync knows by name, and which of them the agency already has as a payer.',
  input: z.object({}),
  run: async (ctx: Ctx) => { const have = await onFile(ctx); return { plans: PLANS.map((p) => ({ id: p.id, name: p.name, short_name: p.shortName, payer_id: have.find((h) => h.plan === p.id)?.id ?? null })) }; },
});
defineAction({
  name: 'add_known_plan', title: 'Add a known health plan as a payer', effect: 'change', permission: ['payer.create'], description: 'Adds a payer for one of the known Medi-Cal managed care plans, with its name and type filled in. Connection, IDs, contracts and rules stay empty until the agency records them.',
  input: z.object({ plan_id: z.string().min(1, 'Health plan is required.').describe('The plan, from list_known_plans.') }),
  run: async (ctx: Ctx, i: { plan_id: string }) => {
    const plan = planById(i.plan_id); if (!plan) throw fieldError('plan_id', 'Choose one of the health plans.');
    const had = (await onFile(ctx)).find((h) => h.plan === plan.id); if (had) throw conflict(`${had.name} is already a payer.`);
    const payer = await createRecord(ctx, 'payer', { name: plan.name, type: 'medi_cal_mcp' });
    return { id: String(payer.id), name: plan.name };
  },
});
