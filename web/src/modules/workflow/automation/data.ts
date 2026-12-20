// Calls and plain-words helpers for automation rules (docs/api/workflow.md, section 5).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { ObjectDef } from '../../../lib/types';
import type { MessageTemplate, Rule, RuleBody, RuleRun, Trigger } from '../types';

export interface RuleVersion { version: number; name: string; body: RuleBody; created_at: string; created_by: string | null }
export interface QueuedMessage { id: string; channel: 'email' | 'sms'; status: string; hold_reason: string | null; template_key: string | null; object: string | null; record_id: string | null; to_user_id: string | null; to_member_id: string | null; created_at: string; sent_at: string | null }
export interface StoredTemplate extends MessageTemplate { id?: string; updated_at?: string }

export const useRules = () => useQuery({ queryKey: ['automation', 'rules'], queryFn: () => api<{ rules: Rule[] }>('/api/automation/rules') });
export const useRule = (id: string | undefined) => useQuery({ queryKey: ['automation', 'rule', id], queryFn: () => api<{ rule: Rule; versions: RuleVersion[] }>(`/api/automation/rules/${id}`), enabled: Boolean(id), staleTime: 0 });
export const useTemplates = () => useQuery({ queryKey: ['automation', 'templates'], queryFn: () => api<{ templates: StoredTemplate[] }>('/api/automation/message-templates') });
export function useRuns(params: { ruleId?: string; status?: string; page: number; pageSize: number }) {
  const search = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) });
  if (params.ruleId) search.set('ruleId', params.ruleId);
  if (params.status) search.set('status', params.status);
  return useQuery({ queryKey: ['automation', 'runs', params], queryFn: () => api<{ runs: RuleRun[]; total: number }>(`/api/automation/runs?${search.toString()}`), refetchInterval: 30_000 });
}
export const useMessages = (status: string | undefined) => useQuery({ queryKey: ['automation', 'messages', status ?? 'all'], queryFn: () => api<{ messages: QueuedMessage[] }>(`/api/automation/messages${status ? `?status=${status}` : ''}`) });

export function useRefreshAutomation() {
  const client = useQueryClient();
  return () => { void client.invalidateQueries({ queryKey: ['automation'] }); void client.invalidateQueries({ queryKey: ['workflow', 'builder-options'] }); };
}

export const CATEGORIES: Array<{ value: Rule['category']; label: string; color: string; help: string }> = [
  { value: 'automation', label: 'Automation', color: 'blue', help: 'Does routine work for you.' },
  { value: 'assignment', label: 'Assignment', color: 'green', help: 'Decides who gets new work.' },
  { value: 'escalation', label: 'Escalation', color: 'orange', help: 'Speaks up when something is late.' },
];

export const RUN_STATUS: Record<string, { label: string; color: string; help?: string }> = {
  success: { label: 'Done', color: 'green' }, partial: { label: 'Partly done', color: 'orange', help: 'Some actions worked and some did not.' }, failed: { label: 'Failed', color: 'red' },
  waiting: { label: 'Waiting', color: 'blue', help: 'Paused by a “wait” action. It carries on by itself.' }, stopped_loop: { label: 'Stopped', color: 'volcano', help: 'Stopped by loop protection so rules cannot trigger each other forever.' },
  dry_run: { label: 'Test', color: 'default', help: 'A test. Nothing was changed.' }, cancelled: { label: 'Cancelled', color: 'default' }, skipped: { label: 'Skipped', color: 'default' }, conditions_not_met: { label: 'Conditions not met', color: 'default' },
};
export const ACTION_STATUS: Record<string, { label: string; color: string }> = {
  done: { label: 'Done', color: 'green' }, would_do: { label: 'Would do', color: 'blue' }, skipped: { label: 'Skipped', color: 'default' }, failed: { label: 'Failed', color: 'red' }, waiting: { label: 'Waiting', color: 'blue' },
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekdayOptions = WEEKDAYS.map((label, value) => ({ value, label }));
const clock = (time: string) => { const [h, m] = time.split(':').map(Number); if (h === undefined || m === undefined || Number.isNaN(h)) return time; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/** "When a referral's stage changes to Accepted" and so on, with the agency's own labels. */
export function triggerSentence(trigger: Trigger, def: ObjectDef | undefined, optionLabel: (picklist: string | undefined, value: unknown) => string): string {
  const one = def ? `${/^[aeiou]/i.test(def.label) ? 'an' : 'a'} ${def.label.toLowerCase()}` : 'a record';
  const field = (key: string) => def?.fields.find((f) => f.key === key) ?? (key === 'owner_id' ? { key, label: 'Owner', type: 'user' as const, picklist: undefined } : key === 'created_at' ? { key, label: 'Created', type: 'datetime' as const, picklist: undefined } : key === 'updated_at' ? { key, label: 'Last changed', type: 'datetime' as const, picklist: undefined } : undefined);
  const show = (key: string, value: unknown) => { const f = field(key); return f?.type === 'picklist' ? optionLabel(f.picklist, value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value); };
  const given = (value: unknown) => value !== undefined && value !== null && value !== '';
  switch (trigger.type) {
    case 'record_created': return `When ${one} is created`;
    case 'record_updated': return `When ${one} is changed`;
    case 'field_changed': {
      const label = field(trigger.field)?.label.toLowerCase() ?? (trigger.field || 'a field');
      return `When the ${label} of ${one} changes${given(trigger.from) ? ` from ${show(trigger.field, trigger.from)}` : ''}${given(trigger.to) ? ` to ${show(trigger.field, trigger.to)}` : ''}`;
    }
    case 'stage_changed': {
      const stage = def?.stageField ?? '';
      const label = field(stage)?.label.toLowerCase() ?? 'stage';
      return `When the ${label} of ${one} changes${trigger.from ? ` from ${show(stage, trigger.from)}` : ''}${trigger.to ? ` to ${show(stage, trigger.to)}` : ''}`;
    }
    case 'date_reached': {
      const label = field(trigger.field)?.label.toLowerCase() ?? (trigger.field || 'a date');
      const o = trigger.offset;
      if (!o || !o.amount) return `On the “${label}” date of ${one}`;
      const unit = { calendar_days: 'day', business_days: 'business day', hours: 'hour' }[o.unit];
      return `${o.amount} ${unit}${o.amount === 1 ? '' : 's'} ${o.direction} the “${label}” date of ${one}`;
    }
    case 'schedule': return trigger.frequency === 'weekly' ? `Every ${WEEKDAYS[trigger.weekday ?? 1]} at ${clock(trigger.time)}, for each ${def?.label.toLowerCase() ?? 'record'} that fits` : `Every day at ${clock(trigger.time)}, for each ${def?.label.toLowerCase() ?? 'record'} that fits`;
    case 'inactivity': return `When ${one} has not changed for ${trigger.days} day${trigger.days === 1 ? '' : 's'}`;
    default: return 'When something happens';
  }
}

export function triggerProblem(trigger: Trigger, def: ObjectDef | undefined): string | null {
  switch (trigger.type) {
    case 'field_changed': return trigger.field ? null : 'Choose the field to watch.';
    case 'stage_changed': return def?.stageField ? null : `${def?.plural ?? 'These records'} do not have stages. Choose “A field changes” instead.`;
    case 'date_reached': return trigger.field ? null : 'Choose the date to watch.';
    case 'schedule': return /^([01]\d|2[0-3]):[0-5]\d$/.test(trigger.time) ? null : 'Choose the time of day.';
    case 'inactivity': return trigger.days >= 1 ? null : 'Enter the number of days.';
    default: return null;
  }
}

export interface Recipe { key: string; title: string; description: string; object: string; category: Rule['category']; needs: string[]; body: RuleBody }
/** Ready-made ideas. Choosing one opens the rule builder filled in; nothing is saved until the person saves it. */
export const RECIPES: Recipe[] = [
  {
    key: 'referral_stage_task', title: 'Referral accepted: task for the owner, and tell the supervisor', object: 'referral', category: 'automation', needs: ['status'],
    description: 'When a referral’s status changes, its owner gets a task for the next step and their supervisor gets a notice.',
    body: { trigger: { type: 'stage_changed' }, actions: [
      { type: 'create_task', subject: 'Next step for referral {{number}}', description: 'The status of this referral changed. Check what is needed next.', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'normal', taskType: 'follow_up' },
      { type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_owner' } }, title: 'Referral {{number}} changed status' },
    ] },
  },
  {
    key: 'task_overdue_supervisor', title: 'Task one day overdue: tell the supervisor', object: 'task', category: 'escalation', needs: ['due_date', 'assignee_id', 'status'],
    description: 'One day after a task’s due date, if it is still open, the supervisor of the person it is assigned to gets a notice. The one day is your agency’s own setting.',
    body: { trigger: { type: 'date_reached', field: 'due_date', offset: { amount: 1, unit: 'calendar_days', direction: 'after' } }, conditions: { match: 'all', conditions: [{ field: 'status', op: 'not_in', value: ['done', 'cancelled'] }] }, actions: [
      { type: 'notify', to: { type: 'supervisor_of', of: { type: 'record_field', field: 'assignee_id' }, fallback: { type: 'least_loaded', pool: { roleKey: 'supervisor' } } }, title: 'A task is overdue', body: 'Open it to reassign it or change the date.' },
    ] },
  },
  {
    key: 'episode_quiet', title: 'Episode quiet for 30 days: check-in task', object: 'episode', category: 'automation', needs: ['stage'],
    description: 'When nothing on an open episode has changed for 30 days, its owner gets a task to check in. The 30 days is your agency’s own setting, not a plan rule.',
    body: { trigger: { type: 'inactivity', days: 30 }, conditions: { match: 'all', conditions: [{ field: 'stage', op: 'not_in', value: ['closed'] }] }, actions: [
      { type: 'create_task', subject: 'Check in on episode {{number}}', description: 'Nothing has changed on this episode for 30 days.', assignTo: { type: 'record_owner' }, dueIn: { amount: 3, unit: 'business_days' }, taskType: 'follow_up' },
    ] },
  },
  {
    key: 'authorization_ending', title: 'Authorization ends in 30 days: task to plan ahead', object: 'authorization', category: 'automation', needs: ['end_date'],
    description: 'Thirty days before an authorization’s end date, its owner gets a task. The 30 days is your agency’s own reminder setting, not a plan deadline.',
    body: { trigger: { type: 'date_reached', field: 'end_date', offset: { amount: 30, unit: 'calendar_days', direction: 'before' } }, actions: [
      { type: 'create_task', subject: 'Authorization {{number}} ends on {{end_date}}', description: 'Decide whether a new authorization is needed.', assignTo: { type: 'record_owner' }, dueIn: { amount: 5, unit: 'business_days' }, priority: 'high', taskType: 'authorization' },
    ] },
  },
  {
    key: 'lead_followup', title: 'New lead: follow-up task in two business days', object: 'lead', category: 'automation', needs: [],
    description: 'Every new lead gets a follow-up task for its owner, due in two business days.',
    body: { trigger: { type: 'record_created' }, actions: [
      { type: 'create_task', subject: 'Follow up with {{first_name}} {{last_name}}', assignTo: { type: 'record_owner' }, dueIn: { amount: 2, unit: 'business_days' }, taskType: 'follow_up' },
    ] },
  },
];

/** The three rules the server installs as a starter pack (their text lives on the server; this mirrors it for the gallery). */
export const SERVER_STARTERS: Array<{ seedKey: string; title: string; description: string; startsOn: boolean }> = [
  { seedKey: 'lead_website_round_robin', title: 'New website lead: share out to intake and call within 1 business day', description: 'Each new lead from the website goes to the next intake coordinator in turn, with a task to call within one business day.', startsOn: true },
  { seedKey: 'referral_not_acknowledged', title: 'Referral not acknowledged in 2 business days: tell the supervisor', description: 'Two business days after a referral arrives, if nobody has acknowledged it, the owner’s supervisor is told. The number of days is this agency’s own setting, not a plan rule.', startsOn: true },
  { seedKey: 'referral_new_review', title: 'New referral: give to the least busy intake coordinator with a review task', description: 'Each new incoming referral goes to the intake coordinator with the fewest open tasks, with a task to review it.', startsOn: false },
];
