// Small helpers for the task list: dates in the agency's zone, due-date groups and quick-add parsing.
import type { RecordRow } from '../../lib/types';

export interface TaskRow extends RecordRow {
  id: string; subject: string; status: string; priority: string | null; type: string | null; due_date: string | null; due_time: string | null; assignee_id: string | null;
  member_id: string | null; episode_id: string | null; source: string | null; source_key: string | null; description: string | null; checklist: unknown; labels: string[] | null;
  parent_task_id: string | null; completed_at: string | null; completed_by: string | null; created_by: string | null;
}

export function todayIso(tz: string): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}
export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

export const DUE_GROUPS = [
  { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }, { key: 'week', label: 'This week' },
  { key: 'later', label: 'Later' }, { key: 'none', label: 'No due date' },
];
export function dueGroup(due: string | null, today: string): string {
  if (!due) return 'none';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  if (due === addDaysIso(today, 1)) return 'tomorrow';
  if (due <= addDaysIso(today, 7)) return 'week';
  return 'later';
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/**
 * Reads "Call Maria tomorrow !high", "Send form fri", "Review by 3/14", "Renewal in 2 weeks".
 * Recognised words are taken out of the subject.
 */
export function parseQuickAdd(text: string, today: string): { subject: string; due: string | null; priority: string | null } {
  let s = ` ${text.trim()} `;
  let due: string | null = null;
  let priority: string | null = null;
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => { const m = s.match(re); if (m) { fn(m); s = s.replace(m[0], ' '); } };
  take(/\s!(urgent|high|low|normal)\b/i, (m) => { priority = m[1]!.toLowerCase(); });
  take(/\s(?:due\s|by\s)?today\b/i, () => { due = today; });
  if (!due) take(/\s(?:due\s|by\s)?tomorrow\b/i, () => { due = addDaysIso(today, 1); });
  if (!due) take(/\s(?:due\s|by\s)?in\s(\d{1,3})\s(day|days|week|weeks)\b/i, (m) => { due = addDaysIso(today, Number(m[1]) * (m[2]!.startsWith('week') ? 7 : 1)); });
  if (!due) take(/\s(?:due\s|by\s|on\s)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, (m) => {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : Number(today.slice(0, 4));
    let d = `${y}-${String(m[1]).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}`;
    if (!m[3] && d < today) d = `${y + 1}${d.slice(4)}`;
    if (!Number.isNaN(Date.parse(`${d}T00:00:00Z`))) due = d;
  });
  if (!due) take(/\s(?:due\s|by\s|on\s)?(?:next\s)?(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday)?\b/i, (m) => {
    const target = DAYS.findIndex((d) => d.startsWith(m[1]!.toLowerCase().slice(0, 3)));
    const diff = ((target - weekdayOf(today) + 7) % 7) || 7;
    due = addDaysIso(today, diff);
  });
  return { subject: s.replace(/\s+/g, ' ').trim(), due, priority };
}
