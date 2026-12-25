// An authorization listed in a plan's file is evidence, not yet the agency's record: it waits as "From plan file" until a named
// person confirms it, and a file that disagrees with a confirmed one changes nothing by itself. Precedent: the bank feed of
// QuickBooks: the lines arrive proposed, right ones are ticked and confirmed together.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';

/** What the file says about one authorization. */
export interface Proposal { status: 'approved' | 'denied' | 'submitted' | 'pended'; plan_reference: string | null; start_date: string | null; end_date: string | null; decision_on: string | null; denial_reason: string | null; file_id: string; file: string; row: number }
const FACTS = ['status', 'plan_reference', 'start_date', 'end_date', 'decision_on', 'denial_reason'] as const;
const text = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10) : String(v ?? ''));
/** Facts in which the file differs from the record. A value the file leaves out is no difference. */
export const differs = (a: RecordRow, p: Proposal): Array<(typeof FACTS)[number]> => FACTS.filter((k) => p[k] !== null && !(k === 'status' && a.status === 'partial' && p.status === 'approved') && text(a[k]) !== text(p[k]));

/** What a newer file says takes the place of what an older one said. Only one that nobody confirmed yet shows it as its own dates. */
export const keepProposal = (ctx: Ctx, a: RecordRow, p: Proposal, reason: string) => updateRecord(ctx, 'authorization', a.id, { proposal: p, ...(a.status === 'proposed' ? { plan_reference: p.plan_reference, start_date: p.start_date, end_date: p.end_date, decision_on: p.decision_on } : {}) }, { system: true, reason });

export async function openProposals(ctx: Ctx) {
  const rows = await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and deleted_at is null and proposal is not null order by created_at`, [ctx.agency.id]); const seen = await visibleIds(ctx, 'authorization', rows.map((r) => r.id)); const out = [];
  for (const { id } of rows) {
    if (!seen.has(id)) continue; const a = await getRecord(ctx, 'authorization', id); const p = a.proposal as Proposal; const l = (a._labels ?? {}) as Record<string, string>; const fresh = a.status === 'proposed';
    out.push({ id, number: String(a.number), member_id: a.member_id, member: l.member_id ?? '', payer: l.payer_id ?? '', type: a.type, fresh, proposal: p, now: fresh ? null : Object.fromEntries(FACTS.map((k) => [k, text(a[k]) || null])), changed: fresh ? [] : differs(a, p) });
  }
  return { rows: out, may_edit: ctx.can('authorization.edit') };
}

async function confirm(ctx: Ctx, id: string, decisionOn?: string | null): Promise<void> {
  const a = await getRecord(ctx, 'authorization', id); const p = a.proposal as Proposal | null; if (!p) throw badRequest('Someone already decided this authorization. Refresh the list.');
  if (decisionOn && decisionOn > agencyToday(ctx)) throw badRequest('The decision date can’t be in the future.');
  // The day of the decision is taken from the file or the person, and stays empty when neither knows it: deadlines count from it.
  const set = Object.fromEntries(FACTS.filter((k) => p[k] !== null).map((k) => [k, p[k]])); if (a.status === 'partial' && p.status === 'approved') delete set.status; if (decisionOn) set.decision_on = decisionOn;
  await updateRecord(ctx, 'authorization', id, { ...set, evidence_source: 'plan_file', proposal: null }, { system: true, reason: `Confirmed from plan file ${p.file}, row ${p.row}` });
}

const ids = z.array(z.uuid()).min(1, 'Choose at least one authorization.').max(500).describe('The authorizations from plan files.');
defineAction({ name: 'list_plan_file_authorizations', title: 'List authorizations from plan files', effect: 'read', permission: ['authorization.view'], description: 'Authorizations that a health plan’s file lists and nobody has confirmed yet, and those where a file differs from the record.', input: z.object({}), run: (ctx) => openProposals(ctx) });
defineAction({
  name: 'confirm_plan_file_authorizations', title: 'Confirm authorizations from a plan file', effect: 'change', permission: ['authorization.edit'], description: 'Takes over what the plan’s file says for each chosen authorization, in the name of the person. Services are covered from then on.',
  input: z.object({ authorization_ids: ids, decision_on: z.iso.date('Enter a date.').nullish().describe('The day the plan decided, when the file does not say and the person knows it.') }),
  run: async (ctx, i) => { let confirmed = 0; const failed: Array<{ id: string; why: string }> = []; for (const id of i.authorization_ids) try { await confirm(ctx, id, i.decision_on); confirmed += 1; } catch (e) { failed.push({ id, why: (e as Error).message }); } return { confirmed, failed }; },
});
defineAction({
  name: 'dismiss_plan_file_authorization', title: 'Dismiss an authorization from a plan file', effect: 'change', permission: ['authorization.edit'], description: 'Leaves out what the plan’s file says because it is wrong. A new one is canceled, an existing one stays as it is.',
  input: z.object({ authorization_id: z.uuid().describe('The authorization.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why the file is wrong, or who at the plan said so.') }),
  run: async (ctx, i) => {
    const a = await getRecord(ctx, 'authorization', i.authorization_id); const p = a.proposal as Proposal | null; if (!p) throw badRequest('Someone already decided this authorization. Refresh the list.');
    await updateRecord(ctx, 'authorization', a.id, { proposal: null, proposal_dismissed: p, ...(a.status === 'proposed' ? { status: 'cancelled' } : {}) }, { system: true, reason: `Plan file ${p.file} not used: ${i.reason}` }); return { dismissed: true };
  },
});
