// The shapes the time routes return, and how times and hours are written on every time screen.
import type { CostCodeDefault, CostCodeOption } from './CostCode';
import { fromAgencyWall } from '../../lib/agencyTime';
import dayjs from 'dayjs';

export type ClockState = { on: false } | { on: true; state: 'out' | 'work' | 'meal'; since: string | null; day: string; worked_ms: number; stale: boolean; meal_due: { meal: 1 | 2; by: string } | null };
export interface Entry { id: string; user_id: string; day: string; kind: 'work' | 'meal'; start_at: string; end_at: string | null; status: 'open' | 'closed' | 'void'; source: string; void_reason: string | null }
export interface Hours { regular: number; overtime: number; double: number }
export interface Day { day: string; entries: Entry[]; minutes: number; hours: Hours; off: Array<{ kind: 'time_off' | 'holiday'; type: string; minutes: number }>; meals: Array<{ meal: 1 | 2; problem: 'missing' | 'late' | 'short' }>; decision: { premium: boolean; note: string | null; by_name: string } | null; missing_out: boolean; both: boolean }
export interface Range { start: string; end: string }
export interface CardSummary {
  id: string | null; user_id: string; name: string; status: string; period: Range; submitted_at: string | null; approved_at: string | null; approved_by: string | null; return_note: string | null; exported_at: string | null; reopened: boolean; exempt: boolean;
  totals: Hours & { off: number; premiums: number; worked: number }; undecided: number; missing: number; both: number; requests: number;
}
export interface Change { id: string; entry_id: string; action: 'add' | 'change' | 'void'; before: Partial<Entry> | null; after: Partial<Entry> | null; reason: string; by_name: string; at: string }
export interface Correction { id: string; user_id: string; name: string; entry_id: string | null; action: 'add' | 'change' | 'void'; day: string; kind: string | null; start_at: string | null; end_at: string | null; reason: string; status: string; decided_by_name: string | null; note: string | null; old_start?: string | null; old_end?: string | null }
export interface Visits { count: number; start: string; end: string }
export interface CardView {
  /** Days with visits but no hours. */ visits: Record<string, Visits>; /** Minutes nobody split by funding source yet. */ not_split: number;
  card: CardSummary & { days: Day[] }; /** The longest shift the agency set, in hours. */ max_hours: number; voided: Entry[]; history: { changes: Change[]; comments: Array<{ id: string; entry_id: string; by_name: string; text: string; at: string }> }; requests: Correction[]; clock: boolean; today: string; mine: boolean; previous: Range; next: Range; approver: string | null;
  can: Record<'edit' | 'request' | 'comment' | 'submit' | 'withdraw' | 'approve' | 'send_back' | 'reopen' | 'decide', boolean>; submit_problem: string | null;
}
export interface TeamView { period: Range; today: string; previous: Range; next: Range; can_export: boolean; requests: Correction[]; working: Array<{ id: string; user_id: string; name: string; kind: string; start_at: string; shift_start: string; missing_out: boolean }>; cards: Array<CardSummary & { own: boolean }> }
export interface Source { id: string; name: string; type: string; cost_code: string | null; payer_id: string | null; grant_id: string | null; active: boolean }
export interface GridRow { activity: string; funding_source_id: string; program_id: string | null; cost_code: string | null; note: string | null; minutes: Record<string, number> }
export interface Program { id: string; name: string; code: string | null }
export interface WeekView { days: string[]; today: string; mine: boolean; approver: boolean; clock: boolean; clocked: Record<string, number>; rows: GridRow[]; last_week: GridRow[]; from_notes: GridRow[]; sources: Source[]; programs: Program[]; locked: string[]; cost_codes: CostCodeOption[]; cost_defaults: CostCodeDefault[] }
export interface Expense { same_as: string | null;
  id: string; number: string; user_id: string; person: string; type: string; date: string; description: string; from_place: string | null; to_place: string | null; miles: number | null; rate: number | null; amount: number; funding_source_id: string; funding_source: string; funding_type: string; grant_id: string | null; program_id: string | null; program: string | null; cost_code: string | null;
  calendar_event_id: string | null; receipt_name: string | null; status: string; submitted_at: string | null; decided_at: string | null; decided_by: string | null; decision_note: string | null; exported_at: string | null; grant_expense_id: string | null;
}
export interface ExpensesView { on: boolean; today: string; mine: Expense[]; team: Expense[]; is_approver: boolean; can_export: boolean; sources: Source[]; programs: Program[]; cost_codes: CostCodeOption[]; cost_defaults: CostCodeDefault[]; rates: Array<{ from: string; rate: number }>; budget_lines: Array<{ id: string; grant_id: string; code: string | null; name: string }> }
export interface Trip { id: string; date: string; start_at: string; location_type: string; place: string | null; program_id: string | null; funding_source_id: string | null }
export interface FileRow { id: string; period_start: string; period_end: string; rows: number; people: number; by_name: string; at: string }

/** 450 minutes is "7h 30m". */
export const hm = (minutes: number): string => { const m = Math.round(Math.abs(minutes)); const sign = minutes < 0 ? '−' : ''; const h = Math.floor(m / 60); return m % 60 === 0 ? `${sign}${h}h` : h === 0 ? `${sign}${m}m` : `${sign}${h}h ${m % 60}m`; };
export const hours = (n: number): string => hm(n * 60);
/** What a person types for hours: 1.5, 1:30 or 1h 30m. Null when it is not a time. */
export function parseHours(text: string): number | null {
  const t = text.trim().toLowerCase(); if (!t) return 0;
  const clock = /^(\d{0,2}):([0-5]\d)$/.exec(t); if (clock) return Number(clock[1] || 0) * 60 + Number(clock[2]);
  const spoken = /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/.exec(t); if (spoken && (spoken[1] || spoken[2])) return Math.round(Number(spoken[1] ?? 0) * 60) + Number(spoken[2] ?? 0);
  return /^\d*\.?\d+$/.test(t) ? Math.round(Number(t) * 60) : null;
}
/** The instant of a wall-clock time on a day of the agency's calendar. */
export const at = (day: string, time: string, zone: string): string => fromAgencyWall(dayjs(`${day}T${time}`), zone);
export const MEAL_PROBLEM = { missing: 'No meal period', late: 'Late meal period', short: 'Short meal period' };
export const mealText = (m: { meal: 1 | 2; problem: keyof typeof MEAL_PROBLEM }) => `${MEAL_PROBLEM[m.problem]}${m.meal === 2 ? ' (second)' : ''}`;
export const addDay = (day: string, n = 1) => dayjs(day).add(n, 'day').format('YYYY-MM-DD');
