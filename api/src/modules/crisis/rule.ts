// The urgent tasks that a possible crisis makes. They close only with a word on what was done, or as a false alarm with the reason; the assistant never closes one.
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { assistantScope } from '../assistant/scope.js';
import { CLOSES_ALARM, closesAlarms, CRISIS, isAlarm } from '../../platform/alarm.js';
import { ableTo } from '../../platform/by-role.js';
import type { HookContext } from '../../platform/types.js';
import { DANGERS, type Danger } from './words.js';

export { CRISIS };
export const OPEN_TASK = `('open','in_progress','waiting')`;
/** An answer on a form that is about somebody's safety and cannot wait. Its follow-up is a safety task, whoever filled in the form. */
export const dangerAnswer = (flag: string | null | undefined, severity: string | null | undefined, urgent: boolean): boolean =>
  severity === 'critical' || (urgent && ['suicide_risk', 'harm_to_others_risk', 'safety_concern', 'need_safety'].includes(flag ?? ''));
/** What stands on a mark of this task, read from its first line ("Why: Possible overdose. Found by ..."). */
export function markOfDetails(details: unknown): { kind: Danger; mark: string } | null {
  const text = String(details ?? ''); const hits = (Object.entries(DANGERS) as Array<[Danger, { mark: string }]>).map(([kind, d]) => ({ kind, mark: d.mark, at: text.indexOf(`${d.mark}.`) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at);
  return hits[0] ? { kind: hits[0].kind, mark: hits[0].mark } : null;
}
/** Who may close this alarm: somebody who does care work and has the task or may open the member. */
async function mayClose(ctx: HookContext, task: Record<string, unknown>): Promise<boolean> {
  if (!closesAlarms(ctx)) return false; if (task.assignee_id === ctx.userId) return true;
  const { closedLink } = await import('../tasks/access.js'); return (await closedLink(ctx.agencyId, ctx.userId, task)) === null;
}
const CARE_TEAM_ONLY = 'Only the care team can close or change this task. You can say that you are on it, or give it to somebody of the care team.';
/** What everybody who sees the task may do: start, and hand it on. */
const FOR_EVERYBODY = new Set(['status', 'status_detail', 'assignee_id', 'owner_id', 'watcher_ids', 'reminded_at']);
/** Asked on every save of a task (objects/care.ts). */
export async function assertCrisisWords(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  // The assistant never touches an alarm: it is not put off, renamed, handed on or closed from the chat (R-2924). Whoever acts on it opens the task.
  if (existing && assistantScope() && isAlarm(existing) && !ctx.userId.startsWith('system') && Object.keys(next).some((k) => !['watcher_ids', 'reminded_at'].includes(k) && next[k] !== undefined && JSON.stringify(next[k]) !== JSON.stringify(existing[k]))) throw forbidden('Somebody may be in danger, so only a person can change this task. Open it yourself.');
  if (existing?.source !== CRISIS) return;
  // The product's own steps are asked by the person who caused them (a signed note closes the task), and not at all when nobody did.
  if (!ctx.userId.startsWith('system') && !(await mayClose(ctx, existing))) {
    const changed = Object.keys(next).filter((k) => next[k] !== undefined && JSON.stringify(next[k]) !== JSON.stringify(existing[k]));
    if (['done', 'cancelled'].includes(String(next.status ?? existing.status)) || (!ctx.system && changed.some((k) => !FOR_EVERYBODY.has(k)))) throw forbidden(CARE_TEAM_ONLY);
    // An alarm never lacks a hand of the care team: it is not taken from them, and it is handed only to them.
    if (changed.includes('assignee_id') && !ctx.system && !closesAlarms(ctx)) {
      const team = new Set((await Promise.all(CLOSES_ALARM.map((p) => ableTo(ctx.agencyId, p)))).flat()); const [from, to] = [existing.assignee_id, next.assignee_id].map((v) => (typeof v === 'string' && v ? v : null));
      if (from && from !== ctx.userId && team.has(from)) throw forbidden('This task stays with the care team. Say that you are on it, and you get a task of your own.');
      if (!to || !team.has(to)) throw forbidden('Give this task to somebody of the care team.');
    }
  }
  // It is not put off, and it stays what it is, or the mark would go without a word.
  if (next.snoozed_until || next.working_date) throw badRequest('A safety task cannot be put off. Hand it to somebody who can act now.');
  if ((next.source !== undefined && next.source !== existing.source) || (next.source_key !== undefined && next.source_key !== existing.source_key)) throw badRequest('This safety task stays one until it is closed.');
  if (!['done', 'cancelled'].includes(String(next.status)) || ['done', 'cancelled'].includes(String(existing.status))) return;
  if (assistantScope()) throw forbidden('Only a person can close this task.');
  if (next.status === 'done' && !String(next.outcome ?? existing.outcome ?? '').trim()) throw Object.assign(new HttpError(428, 'what_was_done', 'Write down what was done.'), { fields: [{ path: 'outcome', message: 'Write down what was done.' }] });
}
/** The conversations of an agency ($1) with an open mark, as a list of IDs in SQL. */
export const crisisThreadsSql = (): string => `(select cl.thread_id from msg_thread_link cl join o_task ck on ck.id = cl.record_id and ck.agency_id = cl.agency_id where cl.agency_id = $1 and cl.object = 'task' and ck.source = '${CRISIS}' and ck.status in ${OPEN_TASK} and ck.deleted_at is null)`;
/** What a member's own answers to safety questions say. The questions and what counts as yes stand in the form. */
export function ruleOfAnswers(e: { alerts: Array<{ flag: string | null; severity: string | null; message?: string }>; stop: { outcome: string; severity: string | null } | null }): Danger | null {
  const flags = e.alerts.filter((a) => a.severity === 'critical').map((a) => a.flag ?? '');
  if (flags.includes('suicide_risk')) return 'self'; if (flags.includes('harm_to_others_risk')) return 'others'; if (flags.includes('safety_concern')) return 'abuse';
  return flags.length || e.stop?.outcome === 'crisis' || e.stop?.severity === 'critical' ? 'emergency' : null;
}
