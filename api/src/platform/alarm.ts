// An urgent task because somebody may be in danger (modules/crisis). Everybody who sees the task learns that it is urgent; what it is about is read only by the care team.
// The subject on file names the person to call and never the cause, so a list written by hand has nothing to hide.
import type { Ctx } from '../lib/context.js';

/** The source of such a task. The mark on a conversation and on the member stands as long as one of them is open. */
export const CRISIS = 'Safety check';
/** What everybody else reads in place of the cause. */
export const CALL_CARE_TEAM = 'Urgent: call the care team';
/** Who closes an alarm: whoever signs notes, and the two roles that keep safety holds. Billing, office and money roles have neither, a trainee has neither. */
export const CLOSES_ALARM = ['notes.sign', 'safety.lift_hold'];
export const closesAlarms = (ctx: Pick<Ctx, 'can'>): boolean => CLOSES_ALARM.some((p) => ctx.can(p));
/** Who reads what an alarm is about: whoever may open notes, or close alarms. */
export const readsAlarms = (ctx: Pick<Ctx, 'can'>): boolean => ctx.can('note.view') || closesAlarms(ctx);
/** An alarm, or a message that nobody has checked for danger yet: its details repeat what the person wrote. */
export const isAlarm = (task: Record<string, unknown>): boolean => task.source === CRISIS || String(task.source_key ?? '').startsWith('read:');
/** What the assistant hears when it would touch one (R-2924). */
export const ALARM_BY_PERSON = 'Somebody may be in danger, so this task cannot be snoozed, postponed, renamed, handed on or closed from the chat. Open it yourself.';
export const alarmSql = (alias: string): string => `(coalesce(${alias}.source, '') = '${CRISIS}' or coalesce(${alias}.source_key, '') like 'read:%')`;
