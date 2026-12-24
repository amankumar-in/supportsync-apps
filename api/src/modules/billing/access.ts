// The caseload rule for billing's own routes, actions and lists (platform/engine.ts, openSql). A list written by hand asks `mine`. A route or an action that is
// told which charge, claim, member or receipt to work with is asked here, once, before its own code runs: a record outside the caseload answers "not found",
// the same as on its page. Someone who sees every record is never slowed down. test/security/caseload.db.test.ts asks each list, and each kind of record by its ID.
import type { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { defineAction as define, type ActionDef } from '../../platform/actions.js';
import { openSql } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';

export { fieldError } from '../../platform/actions.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const seesAll = (ctx: Ctx): boolean => ctx.role.record_access === 'all';

/** The condition for one list: `and ${mine(ctx, 'service_line', 'l.id', params)}`. `before` counts the values that the caller puts in front of `params`. */
export const mine = (ctx: Ctx, object: string, column: string, params: unknown[], before = 0): string => (seesAll(ctx) ? 'true' : openSql(ctx, object, column, (v) => `$${params.push(v) + before}`));

/** What an input field, also a list of them, or a part of a route's address names. */
const FIELD: Record<string, string> = {
  charge_id: 'service_line', charge_ids: 'service_line', line_id: 'service_line', lineIds: 'service_line', serviceLineId: 'service_line', service_line_id: 'service_line', service_line_ids: 'service_line', other_id: 'service_line',
  claim_id: 'claim', claim_ids: 'claim', claimId: 'claim', claimIds: 'claim', member_id: 'member', memberId: 'member', member_ids: 'member', from_member_id: 'member', to_member_id: 'member',
  episode_id: 'episode', authorization_id: 'authorization', coverage_id: 'coverage', method_id: 'payment_method', member_refund_id: 'member_refund', grant_id: 'sliding_fee_grant', remittance_line_id: 'remittance_line', attachment_id: 'claim_attachment',
};
const PATH: Record<string, string> = {
  charges: 'service_line', 'from-note': 'note', claims: 'claim', 'member-accounts': 'member', members: 'member', receipts: 'member_receipt', statements: 'member_statement', payments: 'processor_transaction',
  'payment-methods': 'payment_method', 'payment-plans': 'payment_plan', 'follow-up': 'work_item', steps: 'denial_step', submissions: 'claim_submission', authorizations: 'authorization', overpayments: 'overpayment_case',
  'write-offs': 'billing_transaction', 'remittance-lines': 'remittance_line', remittances: 'remittance', batches: 'billing_batch', 'charge-batches': 'charge_batch',
};
/** Kept without a member of their own: whoever may open the claim, or the follow-up item, may open them. */
const THROUGH: Record<string, [table: string, column: string, object: string]> = {
  claim_submission: ['o_claim_submission', 'claim_id', 'claim'], claim_attachment: ['billing_claim_attachment', 'claim_id', 'claim'], denial_step: ['denial_step', 'work_item_id', 'work_item'],
};

/** The records of these that the person may open. */
export async function mineOf(ctx: Ctx, object: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length || seesAll(ctx)) return new Set(ids);
  const params: unknown[] = [ctx.agency.id, ids]; const via = THROUGH[object];
  const found = await query<{ id: string }>(`select t.id from ${via ? via[0] : `o_${object}`} t where t.agency_id = $1 and t.id = any($2::uuid[]) and ${via ? mine(ctx, via[2], `t.${via[1]}`, params) : mine(ctx, object, 't.id', params)}`, params);
  return new Set(found.map((r) => r.id));
}

async function mustBeMine(ctx: Ctx, object: string, value: unknown): Promise<void> {
  const ids = [...new Set((Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && UUID.test(v)).map((v) => v.toLowerCase()))];
  if (ids.length && (await mineOf(ctx, object, ids)).size < ids.length) throw notFound(getObject(THROUGH[object]?.[2] ?? object)?.label ?? 'Record');
}
async function inputIsMine(ctx: Ctx, input: unknown): Promise<void> {
  if (seesAll(ctx) || !input || typeof input !== 'object') return;
  for (const [key, value] of Object.entries(input)) {
    if (FIELD[key]) await mustBeMine(ctx, FIELD[key], value);
    else if (Array.isArray(value)) for (const part of value) await inputIsMine(ctx, part);
  }
}

/** For a request to one of billing's routes: the record in its address and every record its question or body names. */
export async function requestIsMine(ctx: Ctx, request: { routeOptions: { url?: string }; params: unknown; query: unknown; body: unknown }): Promise<void> {
  if (seesAll(ctx)) return;
  const parts = (request.routeOptions.url ?? '').split('/'); const at = parts.indexOf(':id'); const object = at > 0 ? PATH[parts[at - 1]!] : undefined;
  if (object) await mustBeMine(ctx, object, (request.params as { id?: string }).id);
  if (request.routeOptions.url === '/api/billing/statements/mail-file') await mustBeMine(ctx, 'member_statement', (request.body as { ids?: unknown } | null)?.ids);
  await inputIsMine(ctx, request.query); await inputIsMine(ctx, request.body);
}

/** Billing's actions are defined with this one: the records that the input names are asked first. `names` says what a field holds that is called differently from one action to the next (`ids`, `batch_id`). */
export function defineAction<S extends z.ZodObject>(def: ActionDef<S> & { names?: Record<string, string> }): ActionDef<S> {
  const { names, ...action } = def;
  return define({ ...action, run: async (ctx, input) => { await inputIsMine(ctx, input); for (const [field, object] of Object.entries(names ?? {})) await mustBeMine(ctx, object, (input as Record<string, unknown>)[field]); return def.run(ctx, input); } } as ActionDef<S>);
}

/** A payer's file holds everyone who is in it, so it is not for a person who sees a part of the members. */
export function wholeFile(ctx: Ctx): void { if (!seesAll(ctx)) throw forbidden('This file includes members outside your caseload. Ask someone with access to all members to open it.'); }
