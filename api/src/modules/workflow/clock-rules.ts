// What a named deadline says about itself and where a running one stands, after the SLA records of ServiceNow and Jira
// Service Management: a source in plain words, what it counts from, and running, at risk, met, missed or stopped
// (TASK-126, 129, 131, 136, 137, 141). A length nobody confirmed is never a deadline, so it is never missed.
import { addCalendarDays } from './calendar.js';
import type { Anchor, SourceLabel, WorkflowBody } from './types.js';

/** The four things a length of time can rest on. */
export function clockLabelWords(label: SourceLabel | string, confirmed: boolean): 'Law or DHCS policy' | 'Plan document' | 'Agency setting' | 'Not confirmed' {
  if (!confirmed || label === 'TV') return 'Not confirmed';
  return label === 'LAW' ? 'Law or DHCS policy' : label === 'PLAN' ? 'Plan document' : 'Agency setting';
}

/** How many days before its date a deadline is at risk, when it names no number of its own. */
export const WARN_DAYS = 3;

export type ClockState = 'running' | 'at_risk' | 'met' | 'missed' | 'stopped';
export const CLOCK_STATE_WORDS: Record<ClockState, string> = { running: 'Running', at_risk: 'At risk', met: 'Met', missed: 'Missed', stopped: 'Stopped' };

/** Where the deadline of a step stands. Null when the step has no confirmed date: there is nothing to meet or miss. */
export function clockState(step: { status: string; dueDate: string | null; confirmed: boolean; warnDays?: number; doneOn?: string | null }, today: string): ClockState | null {
  if (!step.confirmed || !step.dueDate) return null;
  if (step.status === 'skipped' || step.status === 'cancelled') return 'stopped';
  if (step.status === 'done') return (step.doneOn ?? today) <= step.dueDate ? 'met' : 'missed';
  if (today > step.dueDate) return 'missed';
  return today >= addCalendarDays(step.dueDate, -(step.warnDays ?? WARN_DAYS)) ? 'at_risk' : 'running';
}

/** What a deadline counts from, as a person says it. */
export function countedFrom(anchor: Anchor | null | undefined, body: WorkflowBody): string {
  if (!anchor) return 'Not set';
  const spaced = (text: string) => { const words = text.replace(/^(record|subject)\./, '').replace(/[_.]/g, ' '); return words.charAt(0).toUpperCase() + words.slice(1); };
  switch (anchor.type) {
    case 'workflow_started': return 'The start of the workflow';
    case 'step_available': return 'The step becoming ready';
    case 'previous_step_done': return 'The step before being done';
    case 'step_done': return `“${body.steps.find((s) => s.key === anchor.step)?.title ?? 'A step'}” being done`;
    case 'named': return spaced(anchor.name);
    case 'date_field': return spaced(anchor.path);
    case 'clock': return `The deadline “${body.clocks.find((c) => c.key === anchor.clock)?.name ?? 'removed'}”`;
    default: return 'Not set';
  }
}
