// Which reminders apply to a calendar entry. Kept apart from the job that sends them so the rule
// can be tested on its own.
import type { Reminder } from './event-rules.js';

interface ReminderEntry { reminders: Reminder[] | null; use_default_reminders: boolean | null; kind: string; member_id: string | null; all_day: boolean | null }
interface ReminderCalendar { default_reminders: Reminder[] | null; default_all_day_reminders: Reminder[] | null }

export interface ResolvedReminder extends Reminder { audience: 'staff' | 'member' }

/**
 * The reminders that apply to one entry. Its own list wins; otherwise staff get the calendar's
 * defaults and the member gets the appointment type's (or the agency's) reminders.
 */
export function resolveReminders(row: ReminderEntry, calendar: ReminderCalendar | undefined, typeReminders: Reminder[] | null | undefined, agencyMemberReminders: Reminder[]): ResolvedReminder[] {
  const withMember = row.kind === 'appointment' && Boolean(row.member_id);
  const audienceOf = (r: Reminder): 'staff' | 'member' => r.audience ?? (r.channel === 'in_app' ? 'staff' : r.channel === 'sms' || r.channel === 'call' ? 'member' : withMember ? 'member' : 'staff');
  let list: Reminder[];
  if (row.reminders?.length || row.use_default_reminders === false) list = row.reminders ?? [];
  else {
    const staff = (row.all_day ? calendar?.default_all_day_reminders : calendar?.default_reminders) ?? [];
    const member = withMember ? (typeReminders?.length ? typeReminders : agencyMemberReminders) : [];
    list = [...staff.map((r) => ({ ...r, audience: r.audience ?? ('staff' as const) })), ...member.map((r) => ({ ...r, audience: r.audience ?? ('member' as const) }))];
  }
  const out: ResolvedReminder[] = [];
  for (const r of list) {
    const audience = audienceOf(r);
    if (audience === 'member' && (!withMember || r.channel === 'in_app')) continue;
    if (audience === 'staff' && (r.channel === 'sms' || r.channel === 'call')) continue;
    if (!out.some((x) => x.minutes === r.minutes && x.channel === r.channel && x.audience === audience)) out.push({ minutes: r.minutes, channel: r.channel, audience });
  }
  return out;
}
