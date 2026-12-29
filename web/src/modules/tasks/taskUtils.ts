// Small helpers for the task list: due-date groups, ordering, where a task came from,
// and the repeat rules (the same format the server reads, see api/src/modules/tasks/recurrence.ts).
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import type { RecordRow } from '../../lib/types';

export interface TaskRow extends RecordRow {
  id: string; subject: string; status: string; priority: string | null; type: string | null; due_date: string | null; due_time: string | null; assignee_id: string | null;
  member_id: string | null; episode_id: string | null; source: string | null; source_key: string | null; description: string | null; checklist: unknown; labels: string[] | null;
  description_rich?: string | null; due_date_basis?: string | null; parent_task_id: string | null; completed_at: string | null; completed_by: string | null; created_by: string | null; remind_at: string | null; recurrence: string | null;
  backup_assignee_id: string | null; team_queue: string | null; start_date: string | null; estimate_minutes: number | null; blocked_by_id: string | null; watcher_ids: string[] | null;
  referral_id: string | null; authorization_id: string | null; claim_id: string | null; lead_id: string | null; organization_id: string | null; contact_id: string | null; opportunity_id: string | null;
}

export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}

export const DUE_GROUPS = [
  { key: 'overdue', label: 'Overdue' }, { key: 'today', label: 'Today' }, { key: 'tomorrow', label: 'Tomorrow' }, { key: 'week', label: 'Next 7 days' },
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

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
/** Somebody may be in danger (crisis/rule.ts on the server). It stands above everything else, whatever the dates. */
export const isSafety = (t: { source?: unknown }) => t.source === 'Safety check';
/** One danger asks several people to call, a task each. A list of a member says it in one row: this person's own where they have one. Who has a task and who is told stays as it is. */
export function oneCallPerDanger<T extends { source?: unknown; source_key?: unknown; subject?: unknown; assignee_id?: string | null }>(rows: T[], userId: string): T[] {
  const danger = (t: T) => String(t.source_key ?? t.subject).replace(/:[^:]*$/, ''); const kept = new Map<string, T>();
  for (const t of rows.filter(isSafety)) if (!kept.has(danger(t)) || t.assignee_id === userId) kept.set(danger(t), t);
  return rows.filter((t) => !isSafety(t) || kept.get(danger(t)) === t);
}
/** Who may close one (api platform/alarm.ts). The server decides; the screen leaves out what it would refuse. */
export const endsAlarm = (can: (permission: string) => boolean) => can('notes.sign') || can('safety.lift_hold');
/** A message that nobody has checked for danger yet. It stands right below, above all late work. */
export const isToRead = (t: { source_key?: unknown }) => String(t.source_key ?? '').startsWith('read:');
/** Danger first, then messages to read, then due date, then priority (urgent first, not alphabetical), then time, then title. */
export function compareTasks(a: TaskRow, b: TaskRow): number {
  if (isSafety(a) !== isSafety(b)) return isSafety(a) ? -1 : 1;
  if (isToRead(a) !== isToRead(b)) return isToRead(a) ? -1 : 1;
  const due = (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999');
  if (due) return due;
  const p = (PRIORITY_RANK[a.priority ?? 'normal'] ?? 2) - (PRIORITY_RANK[b.priority ?? 'normal'] ?? 2);
  if (p) return p;
  const time = (a.due_time ?? '99').localeCompare(b.due_time ?? '99');
  return time || a.subject.localeCompare(b.subject);
}

/** Where a task came from, in words. Empty for tasks a person added. */
const SOURCE_NAMES: Record<string, string> = {
  crm: 'CRM', workflow: 'Workflow', automation: 'Automation rule', approval: 'Approval', calendar: 'Calendar', eligibility: 'Eligibility', cosign: 'Co-signature', co_signature: 'Co-signature',
  transition: 'Transition of care', billing: 'Billing', portal: 'Member website', member_app: 'Member website', 'plan data files': 'Health plan file', exchange: 'Health plan file', clinical: 'Clinical', documents: 'Documents',
};
export function sourceLabel(source: string | null | undefined): string | null {
  if (!source) return null;
  const key = source.trim().toLowerCase();
  if (key === 'person') return null; // added by a person: the usual case, so no chip
  return SOURCE_NAMES[key] ?? SOURCE_NAMES[key.replace(/\s+/g, '_')] ?? source.charAt(0).toUpperCase() + source.slice(1);
}

/** Where a compliance or foster care task is worked. The task names the item by its number. */
const ITEM_PAGES: Record<string, string> = { corrective_plan: '/compliance/plans', chart_audit: '/compliance/audits', grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', disclosure: '/o/disclosure', corrective_action: '/o/corrective_action', compliance_duty: '/o/compliance_duty', policy: '/o/policy',
  foster_home: '/foster-care/homes', foster_request: '/foster-care/requests', foster_placement: '/foster-care/placements', foster_plan: '/o/foster_plan', foster_absence: '/o/foster_absence', foster_requirement: '/foster-care/requirement',
  med_order: '/medications/orders', med_supply: '/medications/stored', clinical_order: '/orders', county: '/county-referrals' };
export function complianceTarget(sourceKey: string | null | undefined, memberId?: string | null): string | null {
  const [kind, id, step, day] = (sourceKey ?? '').split(':');
  if (kind === 'plan_form' && step === 'blank') return `/plan-forms/${id}?page=${day}`;
  if (kind === 'plan_form' && step === 'rejected') return `/plan-forms/${id}`;
  if (kind === 'virus_file' || kind === 'virus_check') return '/admin/documents?tab=stopped';
  if (kind === 'clinical_settings') return '/setup/review?tab=settings';
  if (kind === 'card_scan' && memberId) return `/o/member/${memberId}?tab=eligibility&card=${id}`;
  if (kind === 'eligibility_unmatched') return '/eligibility?tab=unmatched';
  if (kind === 'eligibility_overdue') return '/eligibility?tab=batches';
  if (kind === 'eligibility_connection') return `/o/payer/${id}`;
  if (kind === 'resource') return id === 'verify' ? '/directory?tab=review' : `/directory/${id}`;
  if (kind === 'offline') return '/offline';
  if (kind === 'form_entry') return `/forms?tab=received&entry=${id}`;
  if (kind === 'offline') return '/offline';
  if (kind === 'safety_hold') return '/compliance?tab=safety';
  if (kind === 'restricted_opening') return '/compliance?tab=restricted-access';
  if (kind === 'sensitive_tag') return '/compliance?tab=restricted-access&view=tags';
  if ((kind === 'todo' || kind === 'todo_overdue') && memberId) return `/o/member/${memberId}?tab=member-app`;
  if (kind === 'group_evidence' || kind === 'visit_help') return `/calendar?event=${id}`;
  if (kind === 'med_order' && step === 'unrecorded' && day) return `/medications?day=${day}`;
  if (kind === 'med_dose' || kind === 'med_movement') return step === 'witness' ? '/medications?tab=confirm' : kind === 'med_dose' ? '/medications' : '/medications?tab=stored';
  if (kind === 'med_monitoring' && id && step) return `/o/member/${step}?tab=orders&order=${id}`;
  if (kind === 'med_refill' && memberId) return `/o/member/${memberId}?tab=medicines`;
  if (kind === 'med_count' && step === 'witness') return '/medications?tab=confirm';
  if (kind === 'med_count') return '/medications?tab=counts';
  if (kind === 'injection' && memberId) return `/o/member/${memberId}?tab=medicines`;
  if (kind === 'prescription') return `/prescriptions/${id}`;
  if (kind === 'rx_request') return '/prescriptions?tab=requests';
  if (kind === 'rx_incident') return '/prescriptions?view=reports&tab=incidents';
  if (kind === 'funding_flag') return step === 'void' && day ? `/billing/claims/${day}` : `/funding?tab=flags&flag=${id}`;
  if (kind === 'grant_report' && day) return `/funding/grants/${day}?tab=deliverables&open=${id}`;
  if (kind === 'time_entry') return '/workforce/time';
  if (kind === 'time_request') return '/workforce/time?tab=team';
  if (kind === 'time_cards') return `/workforce/time?tab=team&period=${id}`;
  if (kind === 'time_card') return `/workforce/time?period=${id}`;
  if (kind === 'staff_expense') return '/workforce/time?tab=expenses&state=approve';
  if (kind === 'foster_log') return '/foster-care?tab=reports';
  if (kind === 'billing_change') return `/billing/setup/changes/${id}`;
  if (kind === 'payer_contract') return id && id !== 'none' ? `/billing/setup/contracts/${id}` : '/billing/setup/contracts';
  if (kind === 'icd10_release') return '/billing/setup/tables';
  if (kind === 'billing_batch') return `/billing/batches/${id}`;
  if (kind === 'credit') return `/billing/unapplied/${id}`;
  if (kind === 'file_compare') return step === 'billing' ? `/exchange/files/${id}` : null;
  if (kind === 'exchange_file') return step === 'rows' ? '/exchange?tab=rows' : `/exchange/files/${id}`;
  if (kind === 'exchange_file_row') return `/exchange/files/${id}`;
  if (kind === 'exchange_connection' || kind === 'plan_pickup') return `/exchange/connections/${id}`;
  if (kind === 'exchange-report' || kind === 'exchange-late') return '/exchange';
  if (kind === 'posting-rule') return '/billing/remittances?view=rules';
  if (kind === 'member_refund') return '/billing/member-accounts?tab=refunds';
  if (kind === 'service_line' && (step === 'funding' || step === 'visit') || kind === 'visit_payment') return `/billing/charges?tab=all&charge=${id}`;
  if (kind === 'amend' && step) return `/notes/${step}`;
  return kind && id && ITEM_PAGES[kind] ? `${ITEM_PAGES[kind]}/${id}` : null;
}

// ----- Repeat rules -----
export interface RepeatRule { freq: 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'; interval: number; byDay: number[]; byMonthDay: number | null; from: 'DUE' | 'DONE'; until: string | null; workdays: boolean }
const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function parseRepeat(text: string | null | undefined): RepeatRule | null {
  if (!text) return null;
  const parts = Object.fromEntries(text.split(';').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k!.toUpperCase(), v!.toUpperCase()]));
  if (!['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(parts.FREQ ?? '')) return null;
  const md = Number(parts.BYMONTHDAY);
  return { freq: parts.FREQ as RepeatRule['freq'], interval: Math.max(1, Number(parts.INTERVAL ?? 1) || 1), byDay: (parts.BYDAY ?? '').split(',').map((d) => CODES.indexOf(d)).filter((d) => d >= 0), byMonthDay: md >= 1 && md <= 31 ? md : null, from: parts.FROM === 'DONE' ? 'DONE' : 'DUE', until: parts.UNTIL ? parts.UNTIL.toLowerCase() : null, workdays: parts.SKIP === '1' };
}
export function formatRepeat(r: RepeatRule): string {
  return [`FREQ=${r.freq}`, `INTERVAL=${r.interval}`, r.freq === 'WEEKLY' && r.byDay.length ? `BYDAY=${r.byDay.map((d) => CODES[d]).join(',')}` : null, r.freq === 'MONTHLY' && r.byMonthDay ? `BYMONTHDAY=${r.byMonthDay}` : null, r.from === 'DONE' ? 'FROM=DONE' : null, r.until ? `UNTIL=${r.until}` : null, r.workdays ? 'SKIP=1' : null].filter(Boolean).join(';');
}
export function describeRepeat(text: string | null | undefined): string {
  const r = parseRepeat(text);
  if (!r) return 'Does not repeat';
  const unit = { DAILY: 'day', WEEKDAYS: 'weekday', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[r.freq];
  if (r.from === 'DONE') return `${r.interval} ${unit}${r.interval === 1 ? '' : 's'} after completion`;
  let s = r.freq === 'WEEKDAYS' ? 'Every weekday' : r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`;
  if (r.freq === 'WEEKLY' && r.byDay.length) s += ` on ${r.byDay.map((d) => NAMES[d]!.slice(0, 3)).join(', ')}`;
  if (r.freq === 'MONTHLY' && r.byMonthDay) s += ` on day ${r.byMonthDay}`;
  if (r.until) s += ` until ${r.until}`;
  if (r.workdays) s += ', on business days';
  return s;
}
export const WEEKDAY_SHORT = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const WEEKDAY_NAMES = NAMES;

/** Names a person in an assignee picker with "Off" when they are away that day, so that work is not given to them. */
export function useOff(on?: string | null) {
  const today = agencyToday();
  const day = on ?? today;
  const { data } = useQuery({ queryKey: ['tasks', 'away', day], queryFn: () => api<{ off: string[] }>(`/api/tasks/away?on=${day}`), staleTime: 60_000 });
  const away = new Set(data?.off);
  return (id: string, label: string) => (away.has(id) ? `${label} · Off ${day === today ? 'today' : 'that day'}` : label);
}
