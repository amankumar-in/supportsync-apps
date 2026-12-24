// What the server says about the API: keys, webhooks, usage, and the description that the reference shows.
import type { Tone } from '../../ui/Page';

export type Reach = 'read' | 'write';
export interface Scopes { records: Record<string, Reach>; load: boolean; extract: boolean; amounts: boolean }
export interface ApiKey {
  id: string; name: string; purpose: string; organization_id: string | null; organization: string | null; contact: string | null; scopes: Scopes; asked: Scopes | null; networks: string[]; expires_on: string | null; state: 'waiting' | 'active' | 'declined' | 'ended';
  created_by_name: string; created_at: string; decided_by_name: string | null; decided_at: string | null; decline_reason: string | null; ended_at: string | null; ended_by_name: string | null; end_reason: string | null; last_used_at: string | null; last_ip: string | null;
  secrets: Array<{ shown: string; created_at: string; ends_at: string | null; last_used_at: string | null }>; may_decide: boolean; agreement: { current: boolean; ends: string | null } | null;
}
export interface RecordType { key: string; label: string; plural: string; group: string; member: boolean; write: boolean; why: string | null }
export interface Limits { keyMinute: number; agencyMinute: number; page: number; loadRows: number; callDays: number; eventDays: number }
export interface Api {
  base: string; version: string; can_manage: boolean; can_decide: boolean; practice: boolean; limits: Limits; keys: ApiKey[]; record_types: RecordType[]; not_offered: Array<{ plural: string; reason: string }>;
  changes: Array<{ date: string; version: string; kind: string; what: string }>; versions: Array<{ version: string; from: string; ends: string | null }>; policy: string[];
}
export interface Webhook {
  id: string; name: string; url: string; organization_id: string | null; organization: string | null; own_system: boolean; events: string[]; state: 'on' | 'paused'; paused_why: string | null; created_by_name: string; created_at: string;
  last_ok_at: string | null; failing_since: string | null; old_until: string | null; waiting: number; failed: number; agreement: { current: boolean; ends: string | null } | null;
}
export interface EventType { event: string; group: string; label: string; when: string | null; record_types: string[]; about_members: boolean }
export interface Webhooks { webhooks: Webhook[]; events: EventType[]; practice: boolean; sends: boolean; days: number }
export type DeliveryState = 'waiting' | 'sent' | 'failed' | 'simulated' | 'stopped';
export interface Delivery { id: string; webhook_id: string; webhook: string; event_id: string; event: string; object: string; record_id: string | null; event_at: string; state: DeliveryState; tries: number; next_at: string | null; status: number | null; problem: string | null; by_name: string | null; created_at: string; finished_at: string | null }
export interface DeliveryDetails extends Delivery { body: string; attempts: Array<{ n: number; at: string; status: number | null; problem: string | null; ms: number; by_name: string | null }> }
export interface Sums { calls: number; refused: number; limited: number; failed: number; records: number }
export interface Usage { from: string; to: string; days: Array<Sums & { day: string }>; keys: Array<Sums & { id: string; name: string; kind: string }>; busiest_minute: number; limits: Limits }
export interface Call { id: string; at: string; method: string; path: string; status: number; code: string | null; records: number | null; ms: number; key_name: string }

export const NO_SCOPES: Scopes = { records: {}, load: false, extract: false, amounts: false };
export const DELIVERY: Record<DeliveryState, [string, Tone]> = { waiting: ['Waiting', 'info'], sent: ['Delivered', 'good'], failed: ['Failed', 'bad'], simulated: ['Simulated', 'none'], stopped: ['Not sent', 'warn'] };
export const GROUPS: Record<string, string> = { crm: 'CRM', people: 'Members', care: 'Programs and cases', clinical: 'Clinical', billing: 'Billing', scheduling: 'Calendar', workforce: 'Staff', compliance: 'Compliance', setup: 'Setup', funding: 'Funding', documents: 'Documents' };
/** The name of an event as people read it: “Member changed”, or every change of a record type. */
export const eventName = (event: string, all: EventType[], types?: RecordType[]): string => all.find((e) => e.event === event)?.label ?? (event.endsWith('.*') ? `${types?.find((t) => t.key === event.slice(0, -2))?.label ?? all.find((e) => e.event === `${event.slice(0, -2)}.updated`)?.label.replace(/ changed$/, '') ?? event}: every change` : event === 'webhook.test' ? 'Test event' : event);
