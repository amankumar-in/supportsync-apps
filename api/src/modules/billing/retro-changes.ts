// A change of a rate or of contract terms that takes effect in the past (BILL-019). Charges already sent keep the values they were sent with; this
// lists them with the price they have and the price the change gives, and a person decides for each: leave it, correct the claim, or bill it again, as the
// plan instructs. Nothing is rebilled by itself: a correction starts a draft that somebody checks, approves and sends. Precedent: the leading products' retroactive
// contract maintenance, which queues affected accounts for review.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, usDays } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { closeTask, createTask } from '../clinical/common.js';
import { defineAction, fieldError, mine } from './access.js';
import { rebillMany, recomputeClaim } from './claims.js';
import { priceOf, repriceLine } from './lines.js';
import { billingPeople } from './payer-rules.js';
import { get, isoDate, logBilling, n, rows, today, type Row } from './store.js';

registerDdl(
  `create table if not exists billing_retro_charge (
     agency_id uuid not null references agency(id) on delete cascade, change_id uuid not null, line_id uuid not null, claim_id uuid not null, old_charge numeric, old_expected numeric, new_charge numeric, new_expected numeric,
     decision text, instruction text, result text, decided_by text, decided_by_name text, decided_at timestamptz, created_at timestamptz not null default now(), primary key (change_id, line_id))`,
  `create index if not exists billing_retro_open on billing_retro_charge (agency_id, change_id) where decision is null`,
);
const SENT = ['submitted', 'accepted', 'adjudicated', 'closed'];
/** Contract terms that change what a service comes to, beside the rates themselves. */
const PRICING_TERMS = ['unit_rule', 'unit_aggregation', 'same_day_lines', 'case_rate_trigger'];
const key = (changeId: unknown) => `billing_change:${String(changeId)}:sent_charges`;

/** After a change is applied: which sent charges it reaches. Returns how many wait for a decision. */
export async function listSentCharges(ctx: Ctx, change: Row): Promise<number> {
  const object = String(change.object_key); const effective = String(isoDate(change.effective_date) ?? today(ctx)); if (effective > today(ctx)) return 0;
  const values = { ...((change.before ?? {}) as Row), ...((change.after ?? {}) as Row) }; const applied = change.applied_record_id ?? change.record_id;
  const record = ['rate', 'payer_contract'].includes(object) && applied ? (await rows(ctx, object, 't.id = $2', [applied]))[0] ?? null : null;
  const contractId = object === 'payer_contract' ? String(change.record_id ?? '') : object === 'rate' ? String(record?.contract_id ?? values.contract_id ?? '') : ''; if (!contractId) return 0;
  const terms = object === 'payer_contract'; if (terms && !Object.keys((change.after ?? {}) as Row).some((k) => PRICING_TERMS.includes(k))) return 0;
  const code = terms ? null : String(record?.service_code ?? record?.revenue_code ?? values.service_code ?? values.revenue_code ?? '') || null;
  const lines = await rows(ctx, 'service_line', `t.contract_id = $2 and t.service_date >= $3::date and ($4::text is null or coalesce(t.service_code, t.revenue_code) = $4) and t.voided_at is null and t.claim_id in (select id from o_claim where agency_id = $1 and deleted_at is null and status = any($5::text[]) and coalesce(frequency, '1') <> '8' and primary_claim_id is null)`, [contractId, effective, code, SENT], 'order by t.service_date, t.number');
  let found = 0;
  for (const l of lines) {
    const price = await priceOf(ctx, l); const same = price && n(price.charge) === n(l.charge) && n(price.expected) === n(l.expected); if (same && !terms) continue;
    await query(`insert into billing_retro_charge (agency_id, change_id, line_id, claim_id, old_charge, old_expected, new_charge, new_expected) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (change_id, line_id) do nothing`, [ctx.agency.id, change.id, l.id, l.claim_id, l.charge ?? null, l.expected ?? null, price?.charge ?? null, price?.expected ?? null]); found += 1;
  }
  if (found) await createTask(ctx, { subject: `Decide what to do with ${count(found, 'sent charge')} after change ${String(change.number)}`, description: `The change takes effect on ${usDays(effective)}, before these charges were sent. Follow the plan’s instruction: leave them, correct the claims, or bill them again. Nothing is sent by itself.`, assignee_id: (await billingPeople(ctx, { contractId }))[0] ?? null, due_date: today(ctx), priority: 'high', source: 'Billing', source_key: key(change.id) });
  return found;
}

const DECISION = z.enum(['leave', 'correct', 'rebill']);
defineAction({
  name: 'list_retro_charges', title: 'List sent charges a setup change reaches', effect: 'read', permission: ['billing_change.view', 'service_line.view'], description: 'Charges that were already sent when a rate or contract term changed for their date of service, with the old and the new price and what was decided for each.',
  input: z.object({ change_id: z.uuid().describe('The billing setup change.') }),
  run: async (ctx, i) => {
    const change = await get(ctx, 'billing_change', i.change_id); const p: unknown[] = [ctx.agency.id, i.change_id]; const open = mine(ctx, 'service_line', 'l.id', p);
    const list = await query<Row>(`select r.line_id as id, l.number, l.service_date::text as service_date, coalesce(l.service_code, l.revenue_code) as code, l.member_id, concat_ws(', ', m.last_name, m.first_name) as member, r.claim_id, c.number as claim, c.payer_claim_number, r.old_charge::float as old_charge, r.old_expected::float as old_expected, r.new_charge::float as new_charge, r.new_expected::float as new_expected, r.decision, r.instruction, r.result, r.decided_by_name, r.decided_at
        from billing_retro_charge r join o_service_line l on l.id = r.line_id join o_claim c on c.id = r.claim_id left join o_member m on m.id = l.member_id where r.agency_id = $1 and r.change_id = $2 and ${open} order by (r.decision is not null), l.service_date, l.number`, p);
    return { change: { id: change.id, number: change.number, summary: change.summary, effective_date: isoDate(change.effective_date) }, charges: list, open: list.filter((x) => !x.decision).length };
  },
});
defineAction({
  name: 'decide_retro_charges', title: 'Decide on sent charges after a setup change', effect: 'change', permission: ['service_line.edit', 'claim.edit'], description: 'Records for sent charges what the plan instructs after a retroactive change: leave them as sent, correct their claims, or bill them again. Correct starts a draft replacement of each claim with the new price; a person still approves and sends it. Bill again makes a to-do.',
  input: z.object({ change_id: z.uuid().describe('The billing setup change.'), charge_ids: z.array(z.uuid()).min(1, 'Choose at least one charge.').max(500).describe('The charges.'), decision: DECISION.describe('leave, correct or rebill.'), instruction: z.string().trim().min(3, 'Plan’s instruction is required.').max(500).describe('What the plan said, who said it and when, or why the charges stay as they are.') }),
  run: async (ctx, i) => {
    const change = await get(ctx, 'billing_change', i.change_id);
    return atOnce(async () => {
      const list = await query<Row>(`select r.line_id, r.claim_id, l.claim_id as claim_now, c.number, c.payer_claim_number, c.status from billing_retro_charge r join o_service_line l on l.id = r.line_id join o_claim c on c.id = r.claim_id where r.agency_id = $1 and r.change_id = $2 and r.line_id = any($3::uuid[]) and r.decision is null for update of r`, [ctx.agency.id, i.change_id, i.charge_ids]);
      if (!list.length) throw badRequest('These charges were already decided.');
      const results = new Map<string, string>(); const failed: string[] = [];
      if (i.decision === 'correct') for (const id of new Set(list.map((r) => String(r.claim_id)))) {
        const own = list.filter((r) => String(r.claim_id) === id);
        if (!own[0]!.payer_claim_number) throw fieldError('charge_ids', `Claim ${String(own[0]!.number)} has no payer claim number yet. Record it on the claim first; a corrected claim must name it.`);
        if (String(own[0]!.claim_now) !== id) { results.set(id, 'A replacement was already started.'); continue; }
        const [r] = await rebillMany(ctx, [{ claimId: id, type: 'corrected' }], `Change ${String(change.number)}: ${i.instruction}`); if (!r?.ok || !r.newClaimId) { failed.push(`${String(own[0]!.number)}: ${r?.message ?? 'not started'}`); continue; }
        for (const l of own) await repriceLine(ctx, String(l.line_id)); await recomputeClaim(ctx, r.newClaimId); results.set(id, r.message);
      }
      const done = i.decision === 'correct' ? list.filter((r) => results.has(String(r.claim_id))) : list;
      for (const r of done) await query(`update billing_retro_charge set decision = $3, instruction = $4, result = $5, decided_by = $6, decided_by_name = $7, decided_at = $8 where change_id = $1 and line_id = $2`, [i.change_id, r.line_id, i.decision, i.instruction, results.get(String(r.claim_id)) ?? null, ctx.user.id, ctx.user.name, now()]);
      if (i.decision === 'rebill' && done.length) await createTask(ctx, { subject: `Bill ${count(done.length, 'charge')} again after change ${String(change.number)}`, description: `The plan’s instruction: ${i.instruction}\nClaims: ${[...new Set(done.map((r) => String(r.number)))].join(', ')}.`, assignee_id: ctx.user.id, due_date: today(ctx), priority: 'high', source: 'Billing', source_key: `billing_change:${i.change_id}:rebill` });
      if (done.length) await logBilling(ctx, `${count(done.length, 'sent charge')} after change ${String(change.number)}: ${{ leave: 'left as sent', correct: 'corrected claims started', rebill: 'to be billed again' }[i.decision]}`, 'billing_change', i.change_id, i.instruction);
      const [left] = await query<{ n: number }>(`select count(*)::int as n from billing_retro_charge where agency_id = $1 and change_id = $2 and decision is null`, [ctx.agency.id, i.change_id]); if (!left!.n) await closeTask(ctx, key(i.change_id));
      return { done: done.length, failed, left: left!.n };
    });
  },
});
