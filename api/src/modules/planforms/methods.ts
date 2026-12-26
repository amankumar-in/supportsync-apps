// How work goes to one health plan: for each kind of work, electronic or by hand, and what is still open by hand. A plan can be
// electronic for one and by hand for another. Changing a method says how the next item goes; what is open keeps the way it went and is
// finished there. Each kind of work keeps its own page; this is the one place that shows them together. Precedent: Availity's payer list
// (which transactions a payer takes electronically). CONS-098, CONS-106.
import { ALLOWED, choosePayerRoute, chosenRoutes, sendingRoute } from '../billing/route-register.js';
import { getPicklist } from '../../platform/registry.js';
import { freshLibrary } from './library/store.js';
import { planOfPayer, sendGate, type Sending } from '../platform-console/send-gate.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { env } from '../../env.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { BY_HAND } from './hand.js';
import { formSetFor } from './maps.js';

export interface MethodRow { key: string; label: string; /** electronic, chosen as electronic but waiting for its connection, by_hand, or not chosen yet. */ way: 'electronic' | 'waiting' | 'by_hand' | 'none'; detail: string | null; /** The payer's field this is chosen in, when there is a choice. */ field: string | null; /** Or the kind of work in the route register, with what is chosen and what it can go by. */ transaction?: 'authorization' | 'remit_in' | 'plan_forms'; value?: string | null; choices?: Array<{ value: string; label: string }>; open: number; path: string }
const VIA: Record<string, string> = { portal: 'Plan’s provider portal', secure_email: 'Secure email', fax: 'Fax', phone: 'Phone', mail: 'Mail', in_person: 'Handed over in person' };
export async function methodsOf(ctx: Ctx, payerId: string): Promise<MethodRow[]> {
  const p = await getRecord(ctx, 'payer', payerId); const A = ctx.agency.id; await freshLibrary(); const set = formSetFor(p, await planOfPayer(ctx.agency, payerId)); const s = (k: string) => (p[k] ? String(p[k]) : '');
  const [o] = await query<{ forms: number; auths: number; claims: number; blanks: number; statuses: number }>(`select (select count(*)::int from o_plan_form where agency_id = $1 and payer_id = $2 and deleted_at is null and form_set = '${BY_HAND}' and (status in ('draft', 'finalized', 'sent') or (status = 'acknowledged' and answer is null))) as forms,
    (select count(*)::int from o_authorization where agency_id = $1 and payer_id = $2 and deleted_at is null and status in ('submitted', 'pended')) as auths,
    (select count(distinct x.claim_id)::int from o_claim_submission x join o_claim c on c.id = x.claim_id and c.deleted_at is null where x.agency_id = $1 and x.payer_id = $2 and x.deleted_at is null and x.transport = 'manual' and c.status in ('submitted', 'accepted')) as claims,
    (select count(*)::int from plan_form_blank where form_set = '${BY_HAND}' and agency_id = $1 and payer_id = $2 and retired_at is null) as blanks,
    (select count(*)::int from referral_status_entry e join o_referral r on r.id = e.referral_id and r.deleted_at is null where e.agency_id = $1 and r.payer_id = $2 and e.source = 'agency' and e.reported_file_id is null and e.reported_via is null and not exists (select 1 from referral_status_entry x where x.corrects_id = e.id)) as statuses`, [A, payerId]);
  const manual = s('eligibility_transport') === 'manual'; const route = s('claim_route'); const live = s('eligibility_transport') && s('eligibility_transport') !== 'default' ? true : env.ELIGIBILITY_TRANSPORT !== 'simulator';
  const chosen = await chosenRoutes(A, payerId); const kind = (v: string) => getPicklist('route_type')?.options.find((x) => x.value === v)?.label ?? v; const choices = (t: 'authorization' | 'remit_in' | 'plan_forms') => ALLOWED[t].map((v) => ({ value: v, label: kind(v) }));
  // Electronic is only said where the product may really send to this plan today.
  const gate = async (what: Sending, over?: 'claims_out' | 'authorization') => (await sendGate(ctx.agency, { what, payerId })).go === 'real' && (!over || await sendingRoute(ctx, payerId, over)) ? 'electronic' as const : 'waiting' as const;
  // An electronic request leaves by the plan's own 278 connection, and a real one only by an approved route. A payer's API is not connected.
  const asks = chosen.authorization; const { partnerFor, readiness } = await import('../edi/adapter.js'); const line = asks?.electronic && asks.approved && asks.type !== 'payer_api' ? await partnerFor(ctx, payerId, '278') : null;
  const asking = !asks ? 'none' as const : !asks.electronic ? 'by_hand' as const : line && !readiness(line, '278').length ? await gate('authorizations', 'authorization') : 'waiting' as const;
  return [
    { key: 'eligibility', label: 'Eligibility', way: manual ? 'by_hand' : live ? 'electronic' : 'waiting', detail: manual ? 'Looked up on the portal and recorded' : null, field: 'eligibility_transport', open: 0, path: '/eligibility' },
    { key: 'forms', label: 'Plan forms', way: set && !o!.blanks ? 'electronic' : set || o!.blanks ? 'by_hand' : 'none', detail: [set ? `Completed on the screen${o!.blanks ? `, and ${o!.blanks} manually` : ''}` : null, chosen.plan_forms ? `${kind(chosen.plan_forms.type)}${chosen.plan_forms.approved ? '' : '. Route not approved'}` : null].filter(Boolean).join('. ') || null, field: null, transaction: 'plan_forms', value: chosen.plan_forms?.type ?? null, choices: choices('plan_forms'), open: o!.forms, path: '/o/plan_form' },
    { key: 'authorizations', label: 'Authorization requests', way: asking, detail: asks ? `${kind(asks.type)}${asks.electronic && !asks.approved ? '. Route not approved' : ''}` : null, field: null, transaction: 'authorization', value: chosen.authorization?.type ?? null, choices: choices('authorization'), open: o!.auths, path: '/authorizations' },
    { key: 'referral_status', label: 'Referral status', way: s('status_route') === 'return_file' ? await gate('plan_files') : s('status_route') ? 'by_hand' : 'none', detail: s('status_route') === 'return_file' ? 'Monthly return file' : VIA[s('status_route')] ?? null, field: 'status_route', open: o!.statuses, path: '/referrals?queue=status' },
    { key: 'claims', label: 'Claims', way: route === 'edi_837p' ? await gate('claims', 'claims_out') : route ? 'by_hand' : 'none', detail: { portal: 'Typed into the payer’s portal', paper: 'Paper claim form', invoice: 'Invoice', edi_837p: null }[route] ?? null, field: 'claim_route', open: o!.claims, path: '/billing/claims' },
    { key: 'payments', label: 'Payment advice', way: !chosen.remit_in ? 'none' : !chosen.remit_in.electronic ? 'by_hand' : chosen.remit_in.approved ? 'electronic' : 'waiting', detail: chosen.remit_in ? `${kind(chosen.remit_in.type)}${chosen.remit_in.electronic && !chosen.remit_in.approved ? '. Route not approved' : ''}` : null, field: null, transaction: 'remit_in', value: chosen.remit_in?.type ?? null, choices: choices('remit_in'), open: 0, path: '/billing/remittances' },
    { key: 'reports', label: 'Required reports', way: 'by_hand', detail: 'Sent by staff and recorded with proof', field: null, open: 0, path: '/reports?view=required' },
  ];
}
defineAction({ name: 'get_payer_methods', title: 'View how work is sent to a payer', effect: 'read', permission: ['payer.view'], description: 'For one health plan: which work is electronic and which is by hand (eligibility, plan forms, authorization requests, claims, payment advice, required reports), and how much is open by hand.', input: z.object({ payer_id: z.uuid('Payer is required.').describe('The health plan.') }), run: async (ctx, i) => ({ methods: await methodsOf(ctx, i.payer_id) }) });
defineAction({ name: 'set_payer_method', title: 'Choose how to send work to a payer', effect: 'change', permission: ['payer_contract.edit'], description: 'Authorization requests, plan forms and payment advice: chooses how they go to one health plan, on its entry in the route register. What is already on the way keeps the way it went.', input: z.object({ payer_id: z.uuid('Payer is required.').describe('The health plan.'), transaction: z.enum(['authorization', 'remit_in', 'plan_forms']).describe('authorization: requests to the plan. remit_in: payment advice from it. plan_forms: the plan’s own forms.'), route_type: z.enum(['portal', 'paper', 'fax', 'secure_email', 'phone', 'direct_edi', 'clearinghouse', 'payer_api'], { error: 'Method is required.' }).describe('How it goes. The payer’s API is for authorization requests only and is not connected yet.') }), run: async (ctx, i) => { await choosePayerRoute(ctx, i); return { methods: await methodsOf(ctx, i.payer_id) }; } });
