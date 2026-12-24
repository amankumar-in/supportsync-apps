// The renewal packet a health plan wants (ELIG-218, 220, 221, 224, 226): the agency keeps the list on the payer, item by item, with
// whether it is required, where the rule comes from and how old it may be. On a member's renewal each item is ready, missing or
// out of date; a person marks it ready. The list is a guide for staff and is never part of what is submitted.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { addDays } from '../../lib/agency-date.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { todayOf } from '../clinical/common.js';

export interface RenewalRule { key: string; label: string; required: boolean; source: string | null; max_age_days: number | null }
export interface Tick { on: string; by: string }
export interface RuleState { key: string; label: string; done: boolean; optional: boolean; tickable: true; detail: string; state: 'ready' | 'missing' | 'out_of_date' }

/** What each item of the plan's list is today. An item with an age limit goes out of date by itself. */
export function ruleStates(rules: RenewalRule[], ticks: Record<string, Tick>, today: string): RuleState[] {
  return rules.map((r) => {
    const tick = ticks[r.key]; const old = Boolean(tick && r.max_age_days && tick.on < addDays(today, -r.max_age_days));
    const source = r.source ? ` Source: ${r.source}.` : ' No source noted.';
    return { key: `rule_${r.key}`, label: r.label, done: Boolean(tick) && !old, optional: !r.required, tickable: true, state: !tick ? 'missing' : old ? 'out_of_date' : 'ready',
      detail: `${!tick ? 'Not marked ready.' : old ? `Marked ready ${tick.on}, more than ${r.max_age_days} days ago.` : `Marked ready ${tick.on} by ${tick.by}.`}${source}` };
  });
}

export const rulesOf = async (agencyId: string, payerId: string | null): Promise<RenewalRule[]> => {
  const [row] = payerId ? await query<{ rules: RenewalRule[] | null }>(`select renewal_rules as rules from o_payer where agency_id = $1 and id = $2`, [agencyId, payerId]) : [];
  return Array.isArray(row?.rules) ? row.rules : [];
};

defineAction({
  name: 'set_renewal_rules', title: 'Set what a plan’s renewal packet needs', effect: 'change', permission: ['payer.edit'], description: 'Replaces the plan’s renewal packet list, in the order given.',
  input: z.object({ payer_id: z.uuid('Payer is required.').describe('The health plan.'), items: z.array(z.object({ key: z.string().max(40).optional().describe('Kept from the list; empty for a new item.'), label: z.string().trim().min(2, 'Item is required.').max(200).describe('What the plan wants.'), required: z.boolean().describe('Whether the request waits for it.'), source: z.string().trim().max(200).nullable().optional().describe('Where the rule comes from.'), max_age_days: z.number().int().min(1).max(1100).nullable().optional().describe('Out of date after this many days.') })).max(40).describe('The items in order.') }),
  run: async (ctx: Ctx, i) => {
    const items = i.items.map((item, at) => ({ key: item.key || `${Date.now().toString(36)}${at}`, label: item.label, required: item.required, source: item.source || null, max_age_days: item.max_age_days ?? null }));
    await updateRecord(ctx, 'payer', i.payer_id, { renewal_rules: items });
    return { items };
  },
});

defineAction({
  name: 'mark_renewal_item', title: 'Mark a renewal packet item ready', effect: 'change', permission: ['authorization.edit'], description: 'Marks one item of the plan’s list ready on the member’s renewal, or takes the mark off.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), key: z.string().max(60).describe('The item.'), ready: z.boolean().describe('Ready or not.') }),
  run: async (ctx: Ctx, i) => {
    if (!ctx.can('authorization.edit')) throw forbidden('Your role cannot work on authorizations.');
    await getRecord(ctx, 'member', i.member_id);
    const [draft] = await query<{ id: string; packet_ticks: Record<string, Tick> | null; packet_review_status: string | null }>(
      `select id, packet_ticks, packet_review_status from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and type = 'reauthorization' and status = 'draft' order by created_at desc limit 1`, [ctx.agency.id, i.member_id]);
    if (!draft) throw badRequest('Start the renewal first.');
    const ticks = { ...(draft.packet_ticks ?? {}) }; const key = i.key.replace(/^rule_/, '');
    if (i.ready) ticks[key] = { on: todayOf(ctx), by: ctx.user.name }; else delete ticks[key];
    // A packet changed after it was approved or sent for review is reviewed again.
    await updateRecord(ctx, 'authorization', draft.id, { packet_ticks: ticks, ...(draft.packet_review_status ? { packet_review_status: null, packet_reviewed_by: null, packet_reviewed_at: null } : {}) }, { system: true, reason: i.ready ? 'Renewal packet item marked ready' : 'Renewal packet item unmarked' });
    // The last required item ready: the supervisor gets the packet to review without anyone pressing for it (ELIG-224).
    const { reviewWhenReady } = await import('./authorization.js'); const sent = i.ready ? await reviewWhenReady(ctx, i.member_id) : false;
    return { sent_for_review: sent };
  },
});
