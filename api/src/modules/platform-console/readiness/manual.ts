// Level 0 manual mode: works for any plan and program from the first day, with no mapping. Pure: no database.
// Ported from the research module (readiness/manual.py). Staff attach the plan's own blank form, fill and sign it
// outside SupportSync and upload it. SupportSync only tracks the steps. It never fills, signs or sends anything here.
import { createHash } from 'node:crypto';
import { Refused } from './golive-rules.js';

export const MANUAL_STEPS = ['attached', 'filled', 'signed', 'sent', 'receipt', 'accepted', 'rejected'] as const;
export type ManualStep = (typeof MANUAL_STEPS)[number];
export const MANUAL_STEP_LABEL: Record<ManualStep, string> = { attached: 'Blank form attached', filled: 'Filled by staff', signed: 'Signed by a person', sent: 'Sent manually', receipt: 'Receipt recorded', accepted: 'Accepted', rejected: 'Rejected' };
const NEXT: Record<ManualStep | 'none', ManualStep[]> = { none: ['attached'], attached: ['filled'], filled: ['signed'], signed: ['sent'], sent: ['receipt'], receipt: ['accepted', 'rejected'], accepted: [], rejected: [] };
export const MANUAL_LABEL = 'Manual (level 0): not prefilled or checked by SupportSync';

export const fingerprint = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const isFingerprint = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);

export interface ManualEvent { step: ManualStep; on: string; by: string; note: string; fingerprint: string | null; label: string }
export interface ManualTask { what: string; dueOn: string; done: boolean }
export interface ManualItem {
  planId: string; program: string; title: string;
  blank: { fingerprint: string; sourceUrl: string; planId: string } | null;
  events: ManualEvent[]; tasks: ManualTask[];
}

export const newManualItem = (planId: string, program: string, title: string): ManualItem => ({ planId, program, title, blank: null, events: [], tasks: [] });
export const currentStep = (item: ManualItem): ManualStep | null => item.events.at(-1)?.step ?? null;

function addEvent(item: ManualItem, step: ManualStep, by: string, on: string, note: string, print: string | null): ManualEvent {
  if (!by?.trim()) throw new Refused('A named person must record this step.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on ?? '')) throw new Refused('Give the date of this step.');
  const last = item.events.at(-1);
  if (last && on < last.on) throw new Refused('This step is dated earlier than the step before it. Dates may not go backwards.');
  const event = { step, on, by: by.trim(), note, fingerprint: print, label: MANUAL_LABEL };
  item.events.push(event);
  return event;
}

/** The blank must be this plan's own form. Another plan's form is never reused. */
export function attachBlank(item: ManualItem, input: { fingerprint: string; sourcePlanId: string; sourceUrl: string; by: string; on: string }): ManualEvent {
  if (currentStep(item)) throw new Refused('A blank form is already attached to this item.');
  if (input.sourcePlanId !== item.planId) throw new Refused(`This blank form is from ${input.sourcePlanId} and the item is for ${item.planId}. A different plan’s form is never reused.`);
  if (!input.sourceUrl?.trim() || !input.by?.trim()) throw new Refused('Record where the blank form came from and who attached it.');
  if (!isFingerprint(input.fingerprint)) throw new Refused('Upload the blank form so its fingerprint can be stored.');
  const event = addEvent(item, 'attached', input.by, input.on, `Blank form from ${input.sourceUrl.trim()}`, input.fingerprint.toLowerCase());
  item.blank = { fingerprint: input.fingerprint.toLowerCase(), sourceUrl: input.sourceUrl.trim(), planId: input.sourcePlanId };
  return event;
}

/** Each step comes from an event recorded by a named person. A step out of order is refused. */
export function recordStep(item: ManualItem, input: { step: ManualStep; by: string; on: string; fileFingerprint?: string | null; note?: string }): ManualEvent {
  if (!MANUAL_STEPS.includes(input.step)) throw new Refused('That is not a step of a manual item.');
  if (input.step === 'attached') throw new Refused('Attach the blank form first.');
  const current = currentStep(item);
  if (!NEXT[current ?? 'none'].includes(input.step)) {
    throw new Refused(current === 'rejected' ? 'A rejected item takes no further step. Make the correction as a new item; the rejected one is never resent.' : `"${MANUAL_STEP_LABEL[input.step]}" cannot follow "${current ? MANUAL_STEP_LABEL[current] : 'nothing'}".`);
  }
  if ((input.step === 'filled' || input.step === 'signed') && !isFingerprint(input.fileFingerprint)) throw new Refused('Upload the file staff completed.');
  if (input.step === 'signed' && !input.note?.trim()) throw new Refused('Name the signer and how they signed. SupportSync never signs for anyone.');
  return addEvent(item, input.step, input.by, input.on, input.note?.trim() ?? '', input.fileFingerprint ? input.fileFingerprint.toLowerCase() : null);
}

export function addTask(item: ManualItem, what: string, dueOn: string): void {
  if (!what?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn ?? '')) throw new Refused('A task needs a description and a due date.');
  item.tasks.push({ what: what.trim(), dueOn, done: false });
}

/** A task is overdue only when its due date is strictly before today. */
export const overdueTasks = (item: ManualItem, today: string): ManualTask[] => item.tasks.filter((t) => !t.done && t.dueOn < today);

/** true when the file is the same file that was uploaded at the "signed" step. */
export function signedCopyUnchanged(item: ManualItem, fileFingerprint: string): boolean {
  const signed = item.events.filter((e) => e.step === 'signed').at(-1);
  return !!signed?.fingerprint && isFingerprint(fileFingerprint) && signed.fingerprint === fileFingerprint.toLowerCase();
}
