// Ready-made lines for the checklist of a follow-up that an assessment asked for. The person taps the ones that fit; nothing is added on its own.
// A safety task may come from a private answer, so its lines are the same for every safety answer and never say what it was.
import type { TaskRow } from './taskUtils';

const SAFETY = ['Check that they are safe right now, and call 911 if not', 'Tell the supervisor today', 'Ask the supervisor whether a report is required', 'Set a time to check on them again', 'Write a note on what was done'];
const BY_ANSWER: Record<string, string[]> = {
  no_narcan: ['Find a place that gives Narcan', 'Take Narcan to the member, or mail it', 'Show the member and family how to use it', 'Write a note on what was done'],
  baby_sleep: ['Go over safe sleep with the parent', 'Ask if they have a crib or bassinet', 'Help them get a crib or bassinet', 'Look at the sleep space at the next visit'],
  other_program: ['Call the health plan and ask which program fits', 'Ask the other program who the contact is', 'Write a note with the answer'],
  other_ecm: ['Call the health plan about moving the member here', 'Ask the member which agency they want', 'Write a note with the answer'],
  icf_home: ['Call the health plan and ask whether ECM is possible', 'Write a note with the answer'],
  ltss: ['Tell the member why this assessment helps', 'Call the health plan to ask for the assessment', 'Write down the date of the assessment', 'Check back after the assessment'],
};
/** A task that a care plan step made, by the words of the step (own-goals.ts). */
const BY_STEP: Record<string, string[]> = {
  'Do a longer alcohol or drug screen': ['Choose the screen: NM-ASSIST, DAST-20 or AUDIT', 'Do it with the member', 'Write a note with the screen used and the result', 'Share the result with the clinical supervisor'],
};
const ALSO_SAFETY = new Set(['hurt', 'money_taken', 'pressured', 'place_unsafe', 'uninvited']);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The lines to offer, without those that are on the checklist already. */
export function suggestedSteps(task: Pick<TaskRow, 'source' | 'source_key'> & { subject?: string }, have: Array<{ text: string }>): string[] {
  const answer = /^form_response:[0-9a-f-]{36}:([a-z_]+)/.exec(task.source_key ?? '')?.[1] ?? ''; const lines = task.source === 'Safety check' || ALSO_SAFETY.has(answer) ? SAFETY : BY_ANSWER[answer] ?? (task.source === 'Care plan' ? BY_STEP[task.subject ?? ''] : undefined) ?? [];
  return lines.filter((line) => !have.some((c) => same(c.text, line)));
}
