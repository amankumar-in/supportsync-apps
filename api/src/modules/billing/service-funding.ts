// What pays for a service. A service belongs to the member's health plan unless a person says otherwise; a claim goes out only for a
// service that belongs wholly to the plan, so nothing is paid twice. After a claim was sent, the funding changes only once that claim is
// voided, and then a second person agrees. Precedent: the split funding of a service line in CaseWorthy.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { defineAction, fieldError } from './access.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, supervisorOf, todayOf } from '../clinical/common.js';
import { checkCostCode, costCodes } from '../time/cost-codes.js';
import { sources } from '../time/funding.js';
import { restoreBillable, setNonBillable } from './lines.js';
import { needSecond } from './second-person.js';
import { rows, twoPeopleRequired, update } from './store.js';

export interface Share { source_id: string; name: string; percent: number; plan: boolean }
export interface FundingRequest { shares: Share[]; reason: string; by: string; by_name: string; at: string }
const wholePlan = (s: Share[]) => s.length === 0 || (s.length === 1 && s[0]!.plan);
export const fundingWords = (s: Share[]) => s.map((x) => (s.length === 1 ? x.name : `${x.name} ${x.percent}%`)).join(', ');
const PREFIX = 'Paid by ';

async function shares(ctx: Ctx, line: RecordRow, given: Array<{ source_id: string; percent: number }>): Promise<Share[]> {
  const known = new Map((await sources(ctx)).map((s) => [s.id, s])); const out: Share[] = [];
  for (const g of given) {
    const s = known.get(g.source_id); if (!s || !s.active) throw fieldError('shares', 'Choose a funding source in use.'); if (out.some((x) => x.source_id === s.id)) throw fieldError('shares', `${s.name} is listed twice.`);
    if (s.type === 'medi_cal_plan' && s.payer_id !== line.payer_id) throw fieldError('shares', `${s.name} is not this service’s health plan.`); out.push({ source_id: s.id, name: s.name, percent: g.percent, plan: s.type === 'medi_cal_plan' });
  }
  const total = Math.round(out.reduce((n, s) => n + s.percent, 0) * 100) / 100; if (total !== 100) throw fieldError('shares', `The shares add up to ${total}%. They must add up to 100%.`); return out;
}
/** The claim this charge is on, unless it was voided or its payment is being returned, and whether a claim with it was ever sent. */
async function claimState(ctx: Ctx, line: RecordRow): Promise<{ live: string | null; sentBefore: boolean }> {
  const [c] = line.claim_id ? await rows(ctx, 'claim', 't.id = $2', [line.claim_id], 'limit 1') : [];
  if (c && ['voided', 'superseded'].includes(String(c.status))) return { live: null, sentBefore: true };
  if (c) { const returning = (await rows(ctx, 'overpayment_case', `t.claim_id = $2 and t.status in ('open', 'confirmed', 'notice_sent')`, [c.id], 'limit 1')).length > 0; return { live: returning ? null : String(c.number), sentBefore: true }; }
  // What was approved on a claim is stored encrypted, so it is read here and not searched by the database.
  const past = await rows(ctx, 'claim', `t.status in ('voided', 'superseded') and t.member_id = $2`, [line.member_id]); return { live: null, sentBefore: past.some((x) => JSON.stringify(x.snapshot ?? null).includes(`"${String(line.number)}"`)) };
}
async function apply(ctx: Ctx, line: RecordRow, s: Share[], reason: string): Promise<void> {
  await update(ctx, 'service_line', line.id, { funding: wholePlan(s) ? null : s, funding_request: null }, `Funding: ${fundingWords(s)}. ${reason}`);
  // On a claim that was voided, or whose payment is being returned, only the record of who paid changes.
  if (line.claim_id || line.voided_at) return;
  if (!wholePlan(s)) { if (line.status === 'non_billable') await update(ctx, 'service_line', line.id, { non_billable_reason: `${PREFIX}${fundingWords(s)}` }); else await setNonBillable(ctx, line.id, `${PREFIX}${fundingWords(s)}`); } else if (line.status === 'non_billable' && String(line.non_billable_reason ?? '').startsWith(PREFIX)) await restoreBillable(ctx, line.id);
}

defineAction({
  name: 'set_service_funding', title: 'Set the funding source for a service', effect: 'final', permission: ['service_line.edit'], description: 'Says which funding sources pay for a charge and their shares. A charge that is not wholly the health plan’s is not billed to it. After a claim was sent and voided, a second person must agree.',
  input: z.object({ charge_id: z.uuid('Charge is required.').describe('The charge.'), shares: z.array(z.object({ source_id: z.uuid('Funding source is required.').describe('The funding source.'), percent: z.number().gt(0, 'Share must be more than 0.').max(100).describe('Its share in percent.') })).min(1, 'Choose at least one funding source.').max(5).describe('Shares that add up to 100.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why the funding changes.') }),
  run: async (ctx, i) => {
    const line = await getRecord(ctx, 'service_line', i.charge_id); if (line.voided_at && !line.claim_id) throw badRequest('This charge was voided.'); const s = await shares(ctx, line, i.shares); const { live, sentBefore } = await claimState(ctx, line);
    if (live) throw conflict(`This charge is on claim ${live}. Void the claim, take the charge off it, or open an overpayment for it first.`);
    if (!sentBefore) { await apply(ctx, line, s, i.reason); return { applied: true }; }
    await needSecond(ctx, 'service_funding'); const request: FundingRequest = { shares: s, reason: i.reason, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() }; await update(ctx, 'service_line', line.id, { funding_request: request }, `Funding change asked for: ${fundingWords(s)}. ${i.reason}`);
    await createTask(ctx, { subject: 'Approve or decline a funding change on a charge', short: 'Decide on the funding change', lines: [['Charge', String(line.number)]], assignee_id: await supervisorOf(ctx, ctx.user.id), due_date: todayOf(ctx), source: 'Billing', source_key: `service_line:${line.id}:funding` }); return { applied: false };
  },
});
defineAction({
  name: 'decide_service_funding', title: 'Approve or return a funding change', effect: 'final', permission: ['service_line.edit'], description: 'A second person approves or returns the funding change of a service whose claim was sent before.',
  input: z.object({ charge_id: z.uuid('Charge is required.').describe('The charge.'), approve: z.boolean().describe('True approves it.'), note: z.string().trim().max(500).nullish().describe('Needed when it is returned.') }),
  run: async (ctx, i) => {
    const line = await getRecord(ctx, 'service_line', i.charge_id); const r = line.funding_request as FundingRequest | null; if (!r) throw conflict('No funding change is waiting on this charge.'); if (r.by === ctx.user.id && twoPeopleRequired(ctx)) throw forbidden('You asked for this change, so someone else must approve or return it.');
    if (!i.approve && !i.note) throw fieldError('note', 'Enter a reason for returning it.'); if (i.approve) { const { live } = await claimState(ctx, line); if (live) throw conflict(`This charge is on claim ${live} again. Void the claim first.`); await apply(ctx, line, r.shares, `${r.reason} Asked for by ${r.by_name}.`); } else await update(ctx, 'service_line', line.id, { funding_request: null }, `Funding change returned: ${i.note}`);
    await closeTask(ctx, `service_line:${line.id}:funding`); return { approved: i.approve };
  },
});

defineAction({
  name: 'set_charge_cost_code', title: 'Set the cost code of a charge', effect: 'change', permission: ['service_line.edit'], description: 'Codes a charge to one of the agency’s cost codes, or to none. A retired code is not offered. The claim does not change.',
  input: z.object({ charge_id: z.uuid('Charge is required.').describe('The charge.'), cost_code: z.string().max(80).nullable().describe('A cost code of the agency, or null for none.') }),
  run: async (ctx, i) => { const line = await getRecord(ctx, 'service_line', i.charge_id); const code = checkCostCode(await costCodes(ctx.agency.id), i.cost_code, line.cost_code as string | null); await update(ctx, 'service_line', line.id, { cost_code: code }, 'Cost code changed'); return { cost_code: code }; },
});
