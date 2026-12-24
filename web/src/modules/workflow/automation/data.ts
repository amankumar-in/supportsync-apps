// Calls and words of automation rules.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { ObjectDef } from '../../../lib/types';
import type { Tone } from '../../../ui/Page';
import { act } from '../../cards/data';
import type { Rule, RuleBody, RuleRun, Trigger } from '../types';

export interface RuleVersion { version: number; name: string; body: RuleBody; note: string | null; created_at: string; created_by: string | null }
export interface RuleMessage { id: string; channel: 'email' | 'sms'; status: string; reason: string | null; template: string | null; object: string | null; record_id: string | null; member_id: string | null; created_at: string; sent_at: string | null; scheduled_at: string | null }
export interface Destination { id: string; name: string; url: string; organization_id: string | null; organization: string | null; active: boolean; baa: { current: boolean; ends: string | null }; rules: string[] }
export interface AccessType { object: string; create: boolean; change: boolean; delete: boolean; fields: string[] }
export interface Access { id: string; name: string; types: AccessType[]; rules: string[] }
export interface Ready { key: string; name: string; description: string; object: string; object_label: string; rule_id: string | null; enabled: boolean }
export interface RunFilter { ruleId?: string; status?: string; q?: string; from?: string; to?: string; page: number }

export const useRules = () => useQuery({ queryKey: ['automation', 'rules'], queryFn: () => api<{ rules: Rule[] }>('/api/automation/rules') });
export const useRule = (id: string | undefined) => useQuery({ queryKey: ['automation', 'rule', id], queryFn: () => api<{ rule: Rule; versions: RuleVersion[] }>(`/api/automation/rules/${id}`), enabled: Boolean(id), staleTime: 0 });
export const useRuns = (f: RunFilter) => useQuery({ queryKey: ['automation', 'runs', f], refetchInterval: 30_000, queryFn: () => api<{ runs: RuleRun[]; total: number }>(`/api/automation/runs?${new URLSearchParams(Object.entries({ ...f, page: String(f.page), pageSize: '25' }).filter((e): e is [string, string] => Boolean(e[1]))).toString()}`) });
export const useMessages = (status: string | undefined) => useQuery({ queryKey: ['automation', 'messages', status ?? 'all'], queryFn: () => api<{ messages: RuleMessage[] }>(`/api/automation/messages${status ? `?status=${status}` : ''}`) });
export const useReady = () => useQuery({ queryKey: ['automation', 'ready'], queryFn: () => act<{ rules: Ready[] }>('list_ready_rules', {}).then((r) => r.rules) });
export const useDestinations = () => useQuery({ queryKey: ['automation', 'destinations'], queryFn: () => act<{ destinations: Destination[] }>('list_rule_destinations', {}).then((r) => r.destinations) });
export const useAccesses = () => useQuery({ queryKey: ['automation', 'accesses'], queryFn: () => act<{ accesses: Access[] }>('list_rule_accesses', {}).then((r) => r.accesses) });
export function useRefreshAutomation() {
  const client = useQueryClient();
  return () => Promise.all([client.invalidateQueries({ queryKey: ['automation'] }), client.invalidateQueries({ queryKey: ['workflow', 'builder-options'] })]);
}
export const said = (e: unknown, otherwise = 'This could not be saved. Try again.') => (e instanceof Error ? e.message : otherwise);

export const CATEGORIES: Array<{ value: Rule['category']; label: string }> = [{ value: 'automation', label: 'Routine work' }, { value: 'assignment', label: 'Assignment' }, { value: 'escalation', label: 'Escalation' }];
export const RUN_STATUS: Record<string, { label: string; tone: Tone }> = {
  success: { label: 'Done', tone: 'good' }, partial: { label: 'Partly failed', tone: 'bad' }, failed: { label: 'Failed', tone: 'bad' }, no_action: { label: 'Nothing to do', tone: 'none' }, waiting: { label: 'Waiting', tone: 'info' }, paused: { label: 'Paused', tone: 'none' },
  stopped_loop: { label: 'Stopped: repeated itself', tone: 'bad' }, stopped_limit: { label: 'Stopped: limit reached', tone: 'bad' }, cancelled: { label: 'Canceled', tone: 'none' }, dry_run: { label: 'Test', tone: 'none' }, running: { label: 'Running', tone: 'info' },
};
export const ACTION_STATUS: Record<string, { label: string; tone: Tone }> = { done: { label: 'Done', tone: 'good' }, would_do: { label: 'Would run', tone: 'info' }, skipped: { label: 'Skipped', tone: 'none' }, failed: { label: 'Failed', tone: 'bad' }, waiting: { label: 'Waiting', tone: 'info' } };
export const RUN_START: Record<string, string> = {
  record_created: 'Record created', record_updated: 'Record changed', field_changed: 'Field changed', stage_changed: 'Stage changed', date_reached: 'Date', schedule: 'Schedule', inactivity: 'No changes', record_deleted: 'Record deleted', conditions_met: 'Conditions became true',
  platform_event: 'Event', comment_added: 'Comment', button: 'Button', incoming_call: 'Another system', rule: 'Another rule', rerun: 'Run again', resume: 'Continued', manual: 'By hand',
};

/** What is missing in where a rule starts. */
export function triggerProblem(t: Trigger, def: ObjectDef | undefined, conditions: boolean): string | null {
  switch (t.type) {
    case 'field_changed': return t.field ? null : 'Field is required.';
    case 'stage_changed': return def?.stageField ? null : `${def?.plural ?? 'These records'} have no stages. Choose another start.`;
    case 'date_reached': return t.field ? null : 'Date is required.';
    case 'schedule': return /^([01]\d|2[0-3]):[0-5]\d$/.test(t.time) ? null : 'Time is required.';
    case 'inactivity': return t.days >= 1 ? null : 'Number of days is required.';
    case 'platform_event': return t.event ? null : 'Event is required.';
    case 'button': return t.label.trim() ? null : 'Name of the button is required.';
    case 'conditions_met': return conditions ? null : 'Add the conditions that have to become true.';
    default: return null;
  }
}
/** A person sets it off, so the rule can use that person's access. */
export const byPerson = (t: Trigger) => !['date_reached', 'schedule', 'inactivity', 'incoming_call'].includes(t.type) && !(t.type === 'platform_event' && t.event === 'message_received');
export const NEW_KEY = (rule: string) => act<{ key: string; address: string }>('make_rule_call_key', { rule_id: rule });
