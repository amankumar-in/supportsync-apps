// Which documents a health plan or a program requires for a case, when, and signed by whom (CLIN-273). Precedent: the payer documentation requirements of
// behavioral health records (Credible, Netsmart). A rule that nobody confirmed with its source makes nothing due and no task. A document counts once
// every signature the rule asks for is there; one that waits for a signature is what the list opens.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, logFailure } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { ComplianceItem } from './assessment-tasks.js';
import { closeTask, createTask, sysUpdate, todayOf } from './common.js';
import { addDays } from './rules.js';

/** The agency's own name for the rule, when it fits in a row. */
export const ruleShort = (name: string) => (`Complete ${name}`.length <= 30 ? `Complete ${name}` : 'Complete what is due');

interface Rule { id: string; name: string; what: 'note' | 'form' | 'care_plan' | 'plan_review'; note_type: string | null; form_id: string | null; payer_id: string | null; program_id: string | null; first_days: number | null; every_days: number | null; signers: string[] | null; source_label: string }
interface Case { id: string; member_id: string; member: string; enrolled_on: string; payer_id: string | null; program_id: string | null; care_manager_id: string | null }
interface Doc { id: string; episode_id: string; on: string; complete: boolean }
export interface DueDocument extends Case { rule: Rule; due: string; /** A document that is written and waits for a signature. */ waiting: string | null }

/** When a case's next document is due by a rule: from the last complete one, or from the enrollment. Null when the rule has nothing further to ask. */
export function nextDue(rule: Pick<Rule, 'what' | 'first_days' | 'every_days'>, enrolledOn: string, last: string | null): string | null {
  if (last) return rule.every_days === null ? null : addDays(last, Number(rule.every_days));
  // A review needs a plan to review. Without one, the plan itself is what is missing.
  if (rule.what === 'plan_review') return null;
  return rule.first_days !== null ? addDays(enrolledOn, Number(rule.first_days)) : rule.every_days !== null ? addDays(enrolledOn, Number(rule.every_days)) : null;
}

const SIGNED = (object: string, id: string) => `exists (select 1 from o_signature_request s where s.agency_id = $1 and s.related_object = '${object}' and s.related_id::text = ${id}::text and s.status = 'completed' and s.deleted_at is null)`;
/** The documents of a kind on these cases. The dates of restricted ones count too: only a day leaves this function. */
const documentsOf = (agencyId: string, rule: Rule, episodes: string[]): Promise<Doc[]> => {
  const wants = (who: string) => (rule.signers ?? []).includes(who); const p: unknown[] = [agencyId, episodes];
  if (rule.what === 'note') return query<Doc>(`select n.id, n.episode_id, n.service_date::text as on, (n.signed_at is not null ${wants('cosigner') ? 'and n.cosigned_at is not null' : ''} ${wants('member') ? `and ${SIGNED('note', 'n.id')}` : ''}) as complete from o_note n where n.agency_id = $1 and n.episode_id = any($2) and n.deleted_at is null and n.type = $3 and n.status not in ('superseded', 'entered_in_error', 'closed_unsigned')`, [...p, rule.note_type]);
  if (rule.what === 'form') return query<Doc>(`select r.id, r.episode_id, coalesce(r.administered_on, agency_day($1, r.completed_at))::text as on, (r.status <> 'draft' ${wants('cosigner') ? 'and r.verified is true' : ''} ${wants('member') ? `and r.signature_status = 'signed'` : ''}) as complete from o_form_response r where r.agency_id = $1 and r.episode_id = any($2) and r.deleted_at is null and r.form_id = $3 and r.practice_mode is not true and coalesce(r.administered_on, agency_day($1, r.completed_at)) is not null`, [...p, rule.form_id]);
  const on = rule.what === 'plan_review' ? `coalesce(c.last_reviewed_on, agency_day($1, c.approved_at))` : `agency_day($1, c.approved_at)`;
  return query<Doc>(`select c.id, c.episode_id, ${on}::text as on, (true ${wants('member') ? 'and c.member_signed_at is not null' : ''}) as complete from o_care_plan c where c.agency_id = $1 and c.episode_id = any($2) and c.deleted_at is null and c.approved_at is not null ${rule.what === 'plan_review' ? `and c.status = 'active'` : `and c.status in ('active', 'superseded', 'closed')`}`, p);
};

/** What every confirmed rule asks of the open cases this question may see, up to a day. */
async function dueBy(ctx: Ctx, horizon: string): Promise<{ due: DueDocument[]; met: Array<{ rule: string; episode: string }> }> {
  const rules = await query<Rule>(`select id, name, what, note_type, form_id, payer_id, program_id, first_days, every_days, signers, source_label from o_documentation_rule where agency_id = $1 and deleted_at is null and active and confirmed_on is not null order by name`, [ctx.agency.id]);
  const due: DueDocument[] = []; const met: Array<{ rule: string; episode: string }> = []; if (!rules.length) return { due, met };
  const cases = await query<Case>(`select e.id, e.member_id, concat_ws(', ', m.last_name, m.first_name) as member, e.enrolled_on::text as enrolled_on, e.payer_id, e.program_id, e.care_manager_id from o_episode e join o_member m on m.id = e.member_id
    where e.agency_id = $1 and e.deleted_at is null and m.deleted_at is null and e.closed_on is null and e.stage <> 'closed' and e.enrolled_on is not null and e.enrolled_on <= $2::date`, [ctx.agency.id, horizon]);
  for (const rule of rules) {
    const own = cases.filter((c) => (!rule.payer_id || c.payer_id === rule.payer_id) && (!rule.program_id || c.program_id === rule.program_id)); if (!own.length) continue;
    const docs = await openTags('follow-up', () => documentsOf(ctx.agency.id, rule, own.map((c) => c.id)));
    for (const c of own) {
      const mine = docs.filter((d) => d.episode_id === c.id).sort((a, b) => b.on.localeCompare(a.on)); const last = mine.find((d) => d.complete)?.on ?? null; const on = nextDue(rule, c.enrolled_on, last);
      if (!on || on > horizon) { met.push({ rule: rule.id, episode: c.id }); continue; }
      due.push({ ...c, rule, due: on, waiting: mine.find((d) => !d.complete && (!last || d.on > last))?.id ?? null });
    }
  }
  return { due, met };
}

const PATH = { note: 'note', form: 'form_response', care_plan: 'care_plan', plan_review: 'care_plan' } as const;
export async function documentationDue(ctx: Ctx, horizon: string): Promise<ComplianceItem[]> {
  const { due } = await dueBy(ctx, horizon); const today = todayOf(ctx);
  // Only somebody who may open such a document is asked for it.
  return due.filter((d) => ctx.can(`${PATH[d.rule.what]}.view`)).map((d) => ({ kind: 'rule' as const, id: `${d.rule.id}:${d.id}`, member_id: d.member_id, member: d.member, title: d.waiting ? `${d.rule.name}: signature missing` : d.rule.name, due: d.due, overdue: d.due < today, source: d.rule.source_label, owner_id: d.care_manager_id, what: d.rule.what, episode_id: d.id, form_id: d.rule.form_id, waiting_id: d.waiting }));
}

/** Once a day: one task per case and rule from 14 days before the date, and none any more once the document is there. */
export async function documentationTasks(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  const agencies = await query<{ id: string }>(`select distinct agency_id as id from o_documentation_rule where deleted_at is null and active and confirmed_on is not null`);
  for (const a of agencies) await inAgency(a.id, async () => {
    const ctx = await systemCtx(a.id); const key = (rule: string, episode: string) => `documentation:${rule}:${episode}`; const { due, met } = await dueBy(ctx, addDays(todayOf(ctx), 14));
    const open = new Set((await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and source_key like 'documentation:%' and deleted_at is null and status not in ('done', 'cancelled')`, [a.id])).map((t) => t.source_key));
    for (const m of met) if (open.has(key(m.rule, m.episode))) await closeTask(ctx, key(m.rule, m.episode));
    for (const d of due) if (!open.has(key(d.rule.id, d.id))) await createTask(ctx, { subject: `Complete ${d.rule.name}`, short: ruleShort(d.rule.name), about: d.rule.name, assignee_id: d.care_manager_id, due_date: d.due, member_id: d.member_id, episode_id: d.id, description: `Source: ${d.rule.source_label}`, source: 'Documentation rule', source_key: key(d.rule.id, d.id) });
  }).catch(logFailure('Documentation rules of an agency'));
}

defineAction({
  name: 'confirm_documentation_rule', title: 'Confirm a documentation rule', effect: 'change', permission: ['setup.customize'],
  description: 'Records that a named person read the source of a documentation rule. From then on its documents are due and make tasks. A changed rule must be confirmed again.',
  input: z.object({ rule_id: z.uuid().describe('The documentation rule.'), source: z.string().trim().min(3, 'Source is required.').max(250).describe('What was read: the contract, manual, or letter, with its page.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'documentation_rule', i.rule_id); if (r.confirmed_on) throw conflict('This rule is already confirmed.');
    await sysUpdate(ctx, 'documentation_rule', r.id, { source_label: i.source, confirmed_on: todayOf(ctx), confirmed_by: ctx.user.id });
    return { id: r.id };
  },
});
