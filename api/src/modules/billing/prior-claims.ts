// Correcting a claim that was sent from the prior system (MIGR-057). Its import sends nothing. A person starts a replacement or a void from it: the services become charges
// here that name the payer's own number of that claim, pass every check, and go on one claim with frequency 7 or 8 by the way the agency confirmed for this payer.
// Precedent: legacy receivable work in Waystar, "resubmit with original reference number" in Tebra and AdvancedMD.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { buildClaims, scrub } from './claims.js';
import { createCharge, recheckLine } from './lines.js';
import { providerFor } from './payer-rules.js';
import { approvedRoute } from './route-register.js';
import { create, find, isoDate, n, round2, rows, update, type Row } from './store.js';

const usd = (v: number) => `$${v.toFixed(2)}`;
/** The rows of one claim: the prior system may have exported one row for each service. */
async function rowsOf(ctx: Ctx, id: string): Promise<RecordRow[]> {
  const one = await getRecord(ctx, 'legacy_claim', id); const by = one.payer_claim_number ? 'payer_claim_number' : one.claim_number ? 'claim_number' : null; if (!by) return [one];
  return (await rows(ctx, 'legacy_claim', `t.member_id = $2 and t.payer_id is not distinct from $3::uuid and t."${by}" = $4`, [one.member_id, one.payer_id ?? null, one[by]], 'order by t.service_date, t.number')) as RecordRow[];
}
/** The correction already under way for these rows, or sent. A discarded one no longer counts. */
const correctionOf = async (ctx: Ctx, ids: string[]) => (await query<{ claim_id: string | null; claim: string | null; charge: string; charge_id: string; status: string }>(
  `select c.id as claim_id, c.number as claim, l.number as charge, l.id as charge_id, coalesce(c.status, l.status) as status from o_service_line l left join o_claim c on c.id = l.claim_id where l.agency_id = $1 and l.deleted_at is null and l.prior_claim_id = any($2::uuid[]) and coalesce(c.status, '') <> 'voided' and (c.id is not null or l.status <> 'non_billable') order by l.created_at desc limit 1`, [ctx.agency.id, ids]))[0] ?? null;

/** Why a claim to this payer cannot be corrected from here yet, in words, or null. */
async function stopOf(ctx: Ctx, list: RecordRow[]): Promise<string | null> {
  const c = list[0]!; if (list.every((x) => x.status === 'void')) return 'This claim was voided in the prior system.'; if (!c.payer_id) return 'The payer of this claim is not known.';
  const payer = await find(ctx, 'payer', c.payer_id); if ((payer?.correction_method ?? 'not_confirmed') === 'not_confirmed') return `How ${payer?.name ?? 'this payer'} takes corrections is not confirmed. Set the correction method on the payer first.`;
  if (!(await approvedRoute(ctx, String(c.payer_id), 'claims_out'))) return `${payer?.name ?? 'This payer'} has no approved way to send claims yet.`; return null;
}

/** All charges of one prior claim must be ready together. */
export async function priorLeftOut(ctx: Ctx, line: Row, ready: Row[]): Promise<string | null> {
  const all = await rows(ctx, 'service_line', `t.member_id = $2 and t.payer_id = $3 and t.prior_payer_claim_number = $4 and t.claim_id is null and t.status <> 'non_billable'`, [line.member_id, line.payer_id, line.prior_payer_claim_number]);
  const left = all.filter((l) => !ready.some((r) => r.id === l.id)); return left.length ? `It replaces claim ${line.prior_payer_claim_number} together with ${left.map((l) => l.number).join(', ')}, which ${left.length === 1 ? 'is' : 'are'} not ready.` : null;
}
/** The prior claim in the place of an original, for the payer's correction form. */
export async function priorAsOriginal(ctx: Ctx, claim: Row): Promise<Row> {
  const list = await rows(ctx, 'legacy_claim', 't.member_id = $2 and t.payer_id = $3 and t.payer_claim_number = $4', [claim.member_id, claim.payer_id, claim.prior_payer_claim_number], 'order by t.service_date'); const days = list.map((x) => String(isoDate(x.service_date))); const add = (k: string) => round2(list.reduce((s, x) => s + n(x[k]), 0));
  return { number: list[0]?.claim_number ?? list[0]?.number ?? '', payer_claim_number: claim.prior_payer_claim_number, service_from: days[0] ?? null, service_to: days.at(-1) ?? null, total_charge: add('billed'), total_paid: add('paid'), snapshot: null };
}

const code = z.string().trim().toUpperCase();
defineAction({
  name: 'get_prior_claim_correction', title: 'Get what a prior system claim says', effect: 'read', permission: ['billing.correct'], description: 'The services of a claim that was sent from the prior system, the payer’s number for it, and whether it can be corrected from here.',
  input: z.object({ claim_id: z.uuid().describe('The prior system claim.') }),
  run: async (ctx, i) => {
    const list = await rowsOf(ctx, i.claim_id); const c = list[0]!; const payer = c.payer_id ? await find(ctx, 'payer', c.payer_id) : null;
    return { claim_number: c.claim_number ?? c.number, payer_claim_number: c.payer_claim_number ?? null, payer: payer?.name ?? null, member_id: c.member_id, paid: ctx.can('rate.view') ? round2(list.reduce((s, x) => s + n(x.paid), 0)) : null, stop: await stopOf(ctx, list), correction: await correctionOf(ctx, list.map((x) => x.id)),
      services: list.map((x) => ({ prior_claim_id: x.id, service_date: String(isoDate(x.service_date)), service_code: x.service_code ?? null, modifiers: (x.modifiers as string[] | null) ?? [], units: x.units === null || x.units === undefined ? null : n(x.units), charge: ctx.can('rate.view') && x.billed !== null && x.billed !== undefined ? n(x.billed) : null, rendering_user_id: x.rendering_user_id ?? null, rendering_name: x.rendering_name ?? null })) };
  },
});

defineAction({
  name: 'correct_prior_claim', title: 'Correct a prior system claim', effect: 'change', permission: ['billing.correct'], description: 'Starts a replacement or a void of a claim that was sent from the prior system. It makes a draft that cites the payer’s claim number; nothing is sent.',
  input: z.object({
    claim_id: z.uuid().describe('The prior system claim.'), kind: z.enum(['replace', 'void']).describe('Replace it with corrected services, or cancel the whole claim.'), payer_claim_number: z.string({ error: 'Payer claim number is required.' }).trim().min(1, 'Payer claim number is required.').max(50).describe('The number the payer gave the claim, from its remittance.'),
    reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is too short.').max(500).describe('What is wrong with the claim.'), diagnoses: z.array(code.pipe(z.string().min(3).max(8))).min(1, 'Diagnoses is required.').max(4).describe('ICD-10-CM codes, the main one first.'), program_id: z.uuid().optional().describe('The program, when the member has no open case on the date.'), place_of_service: z.string().max(2).optional().describe('Two digits.'),
    services: z.array(z.object({ prior_claim_id: z.uuid().describe('The row of the prior claim.'), service_date: z.iso.date().describe('Date of service.'), service_code: code.pipe(z.string().regex(/^[A-Z0-9]\d{3}[A-Z0-9]$/, 'Enter a 5-character code.')).describe('Procedure code.'), modifiers: z.array(code.pipe(z.string().length(2))).max(4).default([]).describe('Modifiers.'), units: z.number().positive('Units is required.').max(999).describe('Units.'), charge: z.number().min(0).optional().describe('Charge amount. Left empty, the contract’s price.'), rendering_user_id: z.string().min(1, 'Rendering staff is required.').describe('Who gave the service.'), remove: z.boolean().default(false).describe('The service did not take place; it is left off the replacement.') })).min(1).max(50).describe('Every service of the claim, as it should be billed.'),
  }),
  run: async (ctx, i) => {
    const list = await rowsOf(ctx, i.claim_id); const c = list[0]!; const stop = await stopOf(ctx, list); if (stop) throw badRequest(stop); const ids = list.map((x) => x.id);
    if (i.services.length !== ids.length || new Set(i.services.map((s) => s.prior_claim_id)).size !== ids.length || !i.services.every((s) => ids.includes(s.prior_claim_id))) throw fieldError('services', 'List every service of the claim once.');
    const keep = i.kind === 'void' ? i.services : i.services.filter((s) => !s.remove); if (!keep.length) throw fieldError('services', 'No service is left. Void the claim instead.');
    if (i.kind === 'void' && keep.some((s) => s.charge === undefined)) throw fieldError('services', 'A void repeats the amounts of the original claim. Enter each charge.');
    const paid = round2(list.reduce((s, x) => s + n(x.paid), 0));
    const made = await atOnce(async () => {
      await query(`select pg_advisory_xact_lock(hashtext('prior-claim'), hashtext($1))`, [[...ids].sort()[0]]); const other = await correctionOf(ctx, ids); if (other) throw conflict(`This claim is already corrected with ${other.claim ?? other.charge}.`);
      const charges: string[] = [];
      for (const s of keep) {
        const l = await createCharge(ctx, { member_id: String(c.member_id), payer_id: String(c.payer_id), service_date: s.service_date, service_code: s.service_code, modifiers: s.modifiers, units: s.units, charge: s.charge ?? null, rendering_user_id: s.rendering_user_id, diagnoses: i.diagnoses, program_id: i.program_id ?? null, place_of_service: i.place_of_service ?? null });
        await update(ctx, 'service_line', l.id, { prior_claim_id: s.prior_claim_id, prior_payer_claim_number: i.payer_claim_number }, `Corrects claim ${i.payer_claim_number} of the prior system: ${i.reason}`); charges.push(l.id);
      }
      for (const item of await rows(ctx, 'legacy_open_item', `t.legacy_claim_id = any($2::uuid[]) and t.status = 'open'`, [ids])) await update(ctx, 'legacy_open_item', item.id, { status: 'in_progress' }, i.kind === 'void' ? 'A void was started' : 'A replacement was started');
      if (i.kind === 'void') {
        const claim = await voidOf(ctx, charges, i.payer_claim_number, i.reason);
        // Money of a cancelled claim goes back, as with a claim that was sent from here.
        if (paid > 0) await create(ctx, 'overpayment_case', { status: 'open', cause: 'service_corrected_or_voided', amount: paid, claim_id: claim.id, member_id: c.member_id, payer_id: c.payer_id, identified_on: agencyToday(ctx), notes: `Claim ${i.payer_claim_number} of the prior system is voided after the payer paid ${paid.toFixed(2)}.` });
        return { charges, claim };
      }
      for (const id of charges) await recheckLine(ctx, id); return { charges, claim: null };
    });
    if (made.claim) return { claim_id: made.claim.id, number: made.claim.number, charges: made.charges, waiting: [] as string[], message: `Void ${String(made.claim.number)} started${paid > 0 ? ', and an overpayment opened' : ''}` };
    const built = await buildClaims(ctx, { lineIds: made.charges }); const claim = built.claims[0]; const held = claim ? [] : await rows(ctx, 'service_line', `t.id = any($2::uuid[]) and t.status = 'held'`, [made.charges], 'order by t.number');
    const waiting = held.length ? held.map((l) => `${String(l.number)}: ${String(l.hold_detail ?? 'On hold')}`) : [...new Set(built.skipped.map((s) => s.reason))];
    if (claim) await update(ctx, 'claim', claim.id, { notes: `Replaces claim ${i.payer_claim_number} of the prior system: ${i.reason}`.slice(0, 2000) });
    return { claim_id: claim?.id ?? null, number: claim?.number ?? null, charges: made.charges, waiting, message: claim ? `Replacement ${String(claim.number)} started` : `The charges need work first. The replacement is made with the next claims once all of them are ready.` };
  },
});

/** A void carries the services as they were billed. Its charges are kept for the record, owe nothing and use no authorization. */
async function voidOf(ctx: Ctx, charges: string[], payerNumber: string, reason: string): Promise<RecordRow> {
  const lines = await rows(ctx, 'service_line', 't.id = any($2::uuid[])', [charges], 'order by t.service_date, t.number'); const first = lines[0]!; const contract = await find(ctx, 'payer_contract', first.contract_id); const { provider, problem } = await providerFor(ctx, contract, String(isoDate(first.service_date))); if (problem) throw badRequest(problem); const total = round2(lines.reduce((s, l) => s + n(l.charge), 0)); const days = lines.map((l) => String(isoDate(l.service_date)));
  const claim = await create(ctx, 'claim', { member_id: first.member_id, payer_id: first.payer_id, coverage_id: first.coverage_id ?? null, billing_provider_id: provider?.id ?? null, contract_id: first.contract_id ?? null, form: first.claim_form ?? contract?.claim_form ?? '837p', frequency: '8', rebilled: true, prior_payer_claim_number: payerNumber, status: 'draft', payer_rank: 1,
    prepared_by: ctx.user.id, owner_id: ctx.user.id, claim_period: days[0]!.slice(0, 7), service_from: days[0], service_to: days.at(-1), total_charge: total, line_count: lines.length, notes: `Voids claim ${payerNumber} of the prior system (${usd(total)}): ${reason}`.slice(0, 2000) });
  for (const l of lines) await update(ctx, 'service_line', l.id, { claim_id: claim.id, status: 'non_billable', hold_reason: null, hold_detail: null, non_billable_reason: `Voids claim ${payerNumber} of the prior system`, auth_counted: false, expected: 0, balance: 0 });
  return (await scrub(ctx, claim.id)).claim;
}
