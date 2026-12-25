// The urgent tasks that a possible crisis makes. They close only with a word on what was done, or as a false alarm with the reason; the assistant never closes one.
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { assistantScope } from '../assistant/scope.js';
import type { Danger } from './words.js';

/** The source of such a task. The mark on a conversation and on the member stands as long as one of them is open. */
export const CRISIS = 'Safety check';
export const OPEN_TASK = `('open','in_progress','waiting')`;
/** An answer on a form that is about somebody's safety and cannot wait. Its follow-up is a safety task, whoever filled in the form. */
export const dangerAnswer = (flag: string | null | undefined, severity: string | null | undefined, urgent: boolean): boolean =>
  severity === 'critical' || (urgent && ['suicide_risk', 'harm_to_others_risk', 'safety_concern', 'need_safety'].includes(flag ?? ''));
/** Asked on every save of a task (objects/care.ts). */
export function assertCrisisWords(next: Record<string, unknown>, existing: Record<string, unknown> | null): void {
  if (existing?.source !== CRISIS) return;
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
