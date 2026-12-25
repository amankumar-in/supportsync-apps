// What the task of a workflow step is called. The step is worded as on a chart ("Clinical oversight approves?"); its task says what a person does ("Approve or return the care plan") and stands
// in the template (`task.subject`). The plan and the program come from the case: {{vars.plan}} and {{vars.program}}. An agency's own subject always wins. Precedent: the subject of a Salesforce Flow action.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { logFailure } from '../../lib/errors.js';
import { sameState } from '../../platform/setup-history.js';
import { programWordSql } from '../../platform/program-name.js';
import { isEcmType } from '../casework/program-rules.js';
import type { StepDef, WorkflowBody } from './types.js';

/** The subject of a step's task, before the plan and the program are filled in. A question of the agency's own without a subject is asked as it stands. */
export const taskSubject = (def: Pick<StepDef, 'title' | 'kind' | 'task'>): string => def.task?.subject?.trim() || (def.kind === 'decision' ? `Answer: ${def.title}` : def.title);

/** The few words of that task for a row that already shows the member. A sentence the agency wrote has none of ours. */
export const taskShort = (def: Pick<StepDef, 'task'>, work?: string | null): string | null => (work === 'to_send' && def.task?.unsent ? def.task.unsentShort : work === 'was_sent' && def.task?.wasSent ? def.task.wasSentShort : def.task?.short)?.trim() || null;

/** What the task of a question says about it: the question itself, and how it is answered. */
export function askingLine(def: StepDef): string | null {
  if (def.kind !== 'decision' && !def.exclusive) return null;
  const ways = def.next.filter((b) => b.kind !== 'reference' && b.label); const question = /\?$/.test(def.title.trim()) ? `${def.title.trim()} ` : '';
  // Where every answer is read from a record, choosing one here does nothing: the task says what finishes it.
  if (ways.length && ways.every((b) => b.when?.conditions.length) && !def.asks && def.completion.note) return `${question}${def.completion.note}`;
  return `${question}Answer on the workflow: ${ways.map((b) => b.label).join(' or ')}.`;
}

/** The texts of a template name the plan it was written for ("CenCal Health", "CenCal"). In a case of another plan they name that one, or no plan.
 *  “CenCal’s published guide” stays the guide of that plan. */
export function planInWords(text: string, writtenFor: string, plan: string): string {
  const short = writtenFor.split(' ')[0]!; if (!text.includes(short) || plan.split(' ')[0]!.toLowerCase() === short.toLowerCase()) return text;
  const safe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(^|[.!?:]\\s+)?(?:${safe(writtenFor)}|${safe(short)})\\b(?!(?: Health)?(?:['’]s)? (?:public|published)\\b)`, 'g'), (_m, before: string | undefined, at: number) => (before === undefined && at > 0 ? plan : before === undefined ? `${plan[0]!.toUpperCase()}${plan.slice(1)}` : `${before}${plan[0]!.toUpperCase()}${plan.slice(1)}`));
}
/** Why the work went to somebody else: a responsibility of the workflow that has no person yet. */
export const nobodyYet = (role: string, other: string): string => `Nobody has the responsibility “${role}” yet, so this went to the ${other.toLowerCase()}.`;
export const renamedNobody = (text: string): string => text.replace(/No one is named as (.+?) yet, so this went to the (.+?)\./g, (_m, role: string, other: string) => nobodyYet(role, other));

/** The names of the plan and the program of a case, for the subjects of its tasks. Others read them too and they are kept with the step, so a program with a tag is only "the program". */
export async function caseNames(subject: Record<string, unknown> | null): Promise<{ plan: string; program: string }> {
  const [row] = subject ? await query<{ plan: string | null; program: string | null; type: string | null }>(
    `select (select coalesce(nullif(p.short_name, ''), p.name) from o_payer p where p.id = $1) as plan, (select ${programWordSql('g', 'the program')} from o_program g where g.id = $2) as program, (select case when g.record_tag is null then g.type end from o_program g where g.id = $2) as type`, [subject.payer_id ?? null, subject.program_id ?? null]) : [];
  return { plan: row?.plan ?? 'the health plan', program: isEcmType(row?.type) ? 'ECM' : row?.program ?? 'the program' };
}

/** Workflows an agency installed before their tasks had names of their own: a step that still has the title of the template takes the template's subject. A title or a subject the agency wrote stays. */
export function withTaskNames(body: WorkflowBody, template: WorkflowBody): { body: WorkflowBody; named: number } {
  const from = new Map(template.steps.map((s) => [s.key, s])); let named = 0;
  const steps = body.steps.map((s) => {
    const t = from.get(s.key); if (!t?.task?.subject || t.title !== s.title || (s.task?.subject && s.task.subject !== t.task.subject && !WAS[s.key]?.includes(s.task.subject))) return s;
    // What proves the step although its own record is missing comes along as long as the step is still finished by the same thing.
    const { proof, note: _note, ...same } = t.completion; const { proof: has, note: _own, ...is } = s.completion; const takes = Boolean(proof) && !has && sameState(is, same);
    const extra = { ...(t.task.short ? { short: t.task.short } : {}), ...(t.task.unsentShort ? { unsentShort: t.task.unsentShort } : {}), ...(t.task.wasSentShort ? { wasSentShort: t.task.wasSentShort } : {}), ...(t.task.unsent ? { unsent: t.task.unsent } : {}), ...(t.task.wasSent ? { wasSent: t.task.wasSent } : {}), ...(t.task.noLaterThan ? { noLaterThan: t.task.noLaterThan } : {}) };
    if (!takes && s.task?.subject === t.task.subject && Object.entries(extra).every(([k, v]) => s.task?.[k as keyof typeof extra] === v)) return s;
    named += 1; return { ...s, ...(takes ? { completion: { ...s.completion, proof } } : {}), task: { ...(s.task ?? { create: true }), subject: t.task.subject, ...extra } };
  });
  return { body: named ? { ...body, steps } : body, named };
}
/** Subjects that earlier editions of the templates had. */
const WAS: Record<string, string[]> = {
  n_close: ['Close the episode: choose the reason services ended'],
  a_conf: ['Record how {{vars.plan}} sends you its member assignments'],
  a_manual: ['Enter each member the plan assigned to you'],
  b_ident: ['Find the member’s record'],
  b_dup: ['Check whether the referral is for this member'],
  b_elem: ['Complete the missing details of the referral'],
  b_hold: ['Clear up the member’s coverage or date of birth'],
  b_excl: ['Screen for other programs that overlap with {{vars.program}}'],
  c_d2: ['Record whether the member wants {{vars.program}}'],
  c_sup: ['Approve or return closing the case as unable to reach'],
  d_signer: ['Record who must sign the consent form'],
  d_choice: ['Record whether the member signs the consent form'],
  d_sign: ['Have the member choose their permissions and sign'],
  e_req: ['Request authorization from {{vars.plan}}'],
  e_d1: ['Record whether {{vars.plan}} asks for more documents'],
  e_denrec: ['Authorization denied: decide the next step with the member'],
  f_hold: ['Find out the member’s date of birth for the assessment form'],
  f_scr: ['Decide whether the member needs the mental health screening'],
  h_contact: ['Give the service and record the visit'],
  h_esc: ['Check overdue work and deadlines at risk'],
  h_sup: ['Go through your team’s work: reassign, approve or return'],
  i_need: ['Record which other service the member needs'],
  i_ask: ['Ask the member for permission to share'],
  i_done: ['Record whether the referral has its outcome'],
  j_fix: ['Fix what holds the charge'],
  j_release: ['Confirm and release the claims'],
  j_res2: ['Sort the payment problem: denied, underpaid or overpaid'],
  j_den: ['Resolve the denial: correct, dispute, appeal or write off'],
  k_ready: ['Check what each record needs for the monthly file'],
  k_fix: ['Record the missing facts'],
  k_pack: ['Check that {{vars.plan}} confirmed the file layout'],
  k_send: ['Send the files and record how they went'],
  l_grad: ['Decide with the member whether to renew {{vars.program}}'],
  l_norec: ['Renewal denied: decide the next step with the member'],
  m_rec: ['Record the hospital stay or transition'],
  m_dec: ['Acknowledge the hospital stay or transition'],
  m_care: ['Follow up after the transition and update the care plan'],
  m_type: ['Decide whether the transition ends {{vars.program}}'],
  n_hand: ['Plan the handoff and settle the open tasks'],
  n_sup: ['Approve or return the closing of the case'],
  n_send: ['Send {{vars.plan}} the request to end {{vars.program}}'],
};
/** What the task of this step was called before. */
export const oldSubjects = (def: StepDef): string[] => [`Decide: ${def.title}`, def.title, ...(WAS[def.key] ?? [])];

/** At the start: every workflow in use, and every task that is open, gets the names. A workflow the agency never changed also moves to the current edition of its template. Finds nothing the second time. */
export async function nameWorkflowTasks(): Promise<void> {
  const { getTemplate } = await import('./templates/index.js'); const { upgradeFromTemplate } = await import('./definitions.js'); const { forgetVersions, idle, systemActor, withInstance } = await import('./runtime.js');
  // One case that fails stops no other. The step then counts as failed, so the console tells it and the next start tries again.
  let failed: unknown = null; const note = (what: string) => (error: unknown) => { failed ??= error; logFailure(what)(error); };
  for (const g of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(g.id, async () => {
    for (const d of await query<{ id: string; template_key: string }>(`select d.id, d.template_key from wf_definition d where d.agency_id = $1 and d.template_key is not null order by d.created_at`, [g.id])) {
      const template = getTemplate(d.template_key); if (!template) continue;
      for (const v of await query<{ id: string; body: WorkflowBody }>(`select v.id, v.body from wf_definition_version v where v.definition_id = $1 and v.agency_id = $2`, [d.id, g.id])) {
        const next = withTaskNames(v.body, template.body); if (next.named) await query(`update wf_definition_version set body = $2 where id = $1`, [v.id, JSON.stringify(next.body)]);
      }
      forgetVersions();
      const tasks = async (answers: boolean) => { for (const i of await query<{ id: string }>(`select distinct i.id from wf_instance i join wf_step s on s.instance_id = i.id where i.agency_id = $1 and i.definition_id = $2 and i.status = 'active' and s.status in ('available', 'in_progress', 'blocked')`, [g.id, d.id]))
        await withInstance(i.id, systemActor, (run) => run.renameTasks(answers)).catch(note('Naming the tasks of a workflow')); };
      // Named first, so that a task the new edition closes has its name in the history; then again for how a question is answered in that edition.
      await tasks(false);
      await upgradeFromTemplate(g.id, d.id, systemActor).catch(note('Bringing a workflow up to its template')); await tasks(true);
    }
    await idle();
  });
  if (failed) throw failed;
}
