// How a payer's reason codes are posted (BILL-168, BILL-173): one rule per payer and code, or for every payer, that a second person approves before it is used.
// Precedent: posting rules by payer and adjustment code in the leading remittance automation products. Without a rule the agency's lists in the billing settings decide.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { closeTask, createTask } from '../clinical/common.js';
import { defineAction, fieldError } from './access.js';
import type { PostingAction } from './posting-rules.js';
import { CARC, carcText } from './reference.js';
import { get, logBilling, today, twoPeopleRequired, type Row } from './store.js';

registerDdl(
  `create table if not exists billing_posting_rule (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, payer_id uuid, reason text not null, action text not null, note text not null, status text not null default 'proposed',
     asked_by text not null, asked_by_name text not null, asked_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decision_note text, ended_by_name text, ended_at timestamptz)`,
  `create unique index if not exists billing_posting_rule_one on billing_posting_rule (agency_id, coalesce(payer_id::text, ''), reason, status) where status in ('proposed', 'approved')`,
);

/** What the approved rules say about a payer's reason codes. A rule for the payer comes before one for every payer. */
export async function postingActions(ctx: Ctx, payerId: unknown): Promise<(reason: string) => PostingAction | null> {
  const list = await query<{ reason: string; action: PostingAction; own: boolean }>(`select reason, action, payer_id is not null as own from billing_posting_rule where agency_id = $1 and status = 'approved' and (payer_id is null or payer_id::text = $2) order by own`, [ctx.agency.id, String(payerId ?? '')]);
  const by = new Map(list.map((r) => [r.reason, r.action])); return (reason) => by.get(reason) ?? null;
}

export const ACTION_WORDS: Record<PostingAction, string> = { contractual: 'post as a contractual adjustment', case_rate: 'post as paid under the case rate', member: 'leave it with the member or the next payer', denial: 'send it to the denials' };
const about = (r: Row, payer: string | null) => `${String(r.reason)} from ${payer ?? 'every payer'}: ${ACTION_WORDS[r.action as PostingAction]}`;
const payerName = async (ctx: Ctx, id: unknown): Promise<string | null> => (id ? String((await get(ctx, 'payer', String(id))).name) : null);
async function rule(ctx: Ctx, id: string): Promise<Row> { const [r] = await query<Row>(`select * from billing_posting_rule where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!r) throw notFound('Posting rule'); return r; }
/** Whoever posts payments may ask for a rule; whoever approves claims decides it. */
const PERMISSION = ['billing.post']; const ruleId = z.uuid().describe('The rule.');

defineAction({
  name: 'list_posting_rules', title: 'List posting rules', effect: 'read', permission: ['claim.view'], description: 'How the reason codes of payers are posted, with who asked for each rule and who approved it.',
  input: z.object({ ended: z.boolean().nullish().describe('Also rules that ended or were returned.') }),
  run: async (ctx, i) => ({
    rules: (await query<Row>(`select r.*, p.name as payer from billing_posting_rule r left join o_payer p on p.id = r.payer_id where r.agency_id = $1 and ($2 or r.status in ('proposed', 'approved')) order by (r.status = 'proposed') desc, p.name nulls first, r.reason, r.asked_at desc limit 1000`, [ctx.agency.id, i.ended === true]))
      .map((r) => ({ id: r.id as string, payer_id: r.payer_id as string | null, payer: r.payer as string | null, reason: r.reason as string, meaning: carcText(r.reason), action: r.action as PostingAction, note: r.note as string, status: r.status as string, asked_by: r.asked_by_name as string, asked_at: r.asked_at, decided_by: r.decided_by_name as string | null, decided_at: r.decided_at, decision_note: r.decision_note as string | null, mine: r.asked_by === ctx.user.id })),
    can_ask: PERMISSION.some((p) => ctx.can(p)), can_approve: ctx.can('billing.approve_setup'), alone: !twoPeopleRequired(ctx),
  }),
});

defineAction({
  name: 'ask_posting_rule', title: 'Add a posting rule', effect: 'draft', permission: PERMISSION, description: 'Proposes how one reason code of a payer, or of every payer, is posted. It is used after a second person approves it.',
  input: z.object({ payer_id: z.uuid().nullish().describe('The payer. Left out: every payer.'), reason: z.string('Reason code is required.').trim().toUpperCase().regex(/^[A-Z0-9]{1,5}$/, 'Reason code is required.').describe('The adjustment reason code, for example 45.'), action: z.enum(['contractual', 'case_rate', 'member', 'denial'], 'Choose how it is posted.').describe('What posting does with it.'), note: z.string('Source is required.').trim().min(3, 'Source is required.').max(500).describe('Where the payer says so: a contract, a letter or a remittance.') }),
  run: async (ctx, i) => {
    const payer = await payerName(ctx, i.payer_id); if (!CARC[i.reason]) throw fieldError('reason', `${i.reason} is not on the list of adjustment reason codes.`);
    const same = await query<Row>(`select status, action from billing_posting_rule where agency_id = $1 and coalesce(payer_id::text, '') = $2 and reason = $3 and status in ('proposed', 'approved')`, [ctx.agency.id, i.payer_id ?? '', i.reason]);
    if (same.some((r) => r.status === 'proposed')) throw fieldError('reason', 'A rule for this code already waits for approval.'); if (same.some((r) => r.action === i.action)) throw fieldError('action', 'This rule is already in use.');
    const [made] = await query<{ id: string }>(`insert into billing_posting_rule (agency_id, payer_id, reason, action, note, asked_by, asked_by_name, asked_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [ctx.agency.id, i.payer_id ?? null, i.reason, i.action, i.note, ctx.user.id, ctx.user.name, now()]);
    const [who] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'billing.write_off' = any(r.permissions) order by (r.key = 'billing_supervisor') desc, m.created_at limit 1`, [ctx.agency.id, ctx.user.id]);
    await createTask(ctx, { subject: `Decide the posting rule for ${i.reason} from ${payer ?? 'every payer'}`, assignee_id: who?.user_id ?? null, due_date: today(ctx), source: 'Billing', source_key: `posting-rule:${made!.id}:decide` });
    await logBilling(ctx, `Asked for a posting rule: ${about(i, payer)}`, 'payer', i.payer_id ?? made!.id); return { id: made!.id };
  },
});

defineAction({
  name: 'decide_posting_rule', title: 'Decide a posting rule', effect: 'final', permission: ['billing.approve_setup'], description: 'A second person approves or returns a posting rule. An approved rule takes the place of the one before it for the same payer and code.',
  input: z.object({ rule_id: ruleId, approve: z.boolean().describe('Approve, or return it.'), note: z.string().trim().max(500).nullish().describe('Reason when it is returned.') }),
  run: async (ctx, i) => {
    const r = await rule(ctx, i.rule_id); if (r.status !== 'proposed') throw conflict('This rule was already decided.');
    if (i.approve && r.asked_by === ctx.user.id && twoPeopleRequired(ctx)) throw forbidden('You asked for this rule, so someone else must approve it.'); if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.');
    if (i.approve) await query(`update billing_posting_rule set status = 'ended', ended_at = $4, ended_by_name = $5 where agency_id = $1 and coalesce(payer_id::text, '') = $2 and reason = $3 and status = 'approved'`, [ctx.agency.id, r.payer_id ?? '', r.reason, now(), ctx.user.name]);
    await query(`update billing_posting_rule set status = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, decision_note = $6 where id = $1`, [r.id, i.approve ? 'approved' : 'returned', ctx.user.id, ctx.user.name, now(), i.note ?? null]);
    await closeTask(ctx, `posting-rule:${r.id}:decide`); await logBilling(ctx, `${i.approve ? 'Approved' : 'Returned'} a posting rule: ${about(r, await payerName(ctx, r.payer_id))}`, 'payer', String(r.payer_id ?? r.id)); return { status: i.approve ? 'approved' : 'returned' };
  },
});

defineAction({
  name: 'end_posting_rule', title: 'End a posting rule', effect: 'change', permission: PERMISSION, description: 'Stops using a posting rule, or takes back one that waits for approval. What was posted with it stays.',
  input: z.object({ rule_id: ruleId }),
  run: async (ctx, i) => {
    const r = await rule(ctx, i.rule_id); if (!['proposed', 'approved'].includes(String(r.status))) throw badRequest('This rule is not in use.');
    if (r.status === 'approved' && !ctx.can('billing.approve_setup')) throw forbidden('A rule in use is ended by someone who can approve billing.'); if (r.status === 'proposed' && r.asked_by !== ctx.user.id && !ctx.can('billing.write_off')) throw forbidden('This rule is taken back by the person who asked for it.');
    await query(`update billing_posting_rule set status = 'ended', ended_at = $2, ended_by_name = $3 where id = $1`, [r.id, now(), ctx.user.name]); await closeTask(ctx, `posting-rule:${r.id}:decide`);
    await logBilling(ctx, `Ended a posting rule: ${about(r, await payerName(ctx, r.payer_id))}`, 'payer', String(r.payer_id ?? r.id)); return { status: 'ended' };
  },
});
