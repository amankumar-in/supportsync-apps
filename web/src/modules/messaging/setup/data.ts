// What the setup screens of texting and email read.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import type { Connection, Dropped, OfficeHours, Settings } from '../data';

export interface TextNumber { id: string; label: string; address: string; toll_free: boolean; queue_id: string | null; registration: 'not_started' | 'pending' | 'approved' | 'rejected'; free_to_member: 'yes' | 'no' | 'unknown'; free_proof: string | null; answers_keywords: boolean; is_main: boolean }
export interface SettingsData {
  numbers: TextNumber[];
  settings: Settings; topics: Array<{ value: string; label: string; always_written: boolean }>; canManage: boolean; /** Members with discreet notifications or a safety hold. */ discreetMembers: number; connections: Connection[]; dropped: Dropped[]; webhooks: { smsInbound: string; smsStatus: string; emailInbound: string; emailSigned: boolean; emailReports: string; emailReportsSigned: boolean }; push: { configured: boolean };
  outbox: Array<{ status: string; count: number }>; optOuts: Array<{ channel: string; address: string; opted_out_at: string; keyword: string | null; source: string | null; method: string | null; by_name: string | null }>;
}
export const useSettings = (enabled = true) => useQuery({ queryKey: ['messaging', 'settings'], enabled, queryFn: () => api<SettingsData>('/api/messaging/settings') });
export const saveSettings = (values: Partial<Settings>) => api('/api/messaging/settings', { method: 'PATCH', json: values });

export type Day = keyof OfficeHours;
export const DAYS: Array<[Day, string]> = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
const clock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
/** "Mon to Fri, 8:00 AM to 5:00 PM; Sat, 9:00 AM to 12:00 PM" */
export function hoursWords(hours: OfficeHours | null | undefined): string | null {
  const open = DAYS.filter(([d]) => hours?.[d]); if (!open.length) return null; const runs: Array<{ first: string; last: string; at: string; end: number }> = [];
  for (const [d, name] of open) { const h = hours![d]!; const at = `${clock(h.from)} to ${clock(h.to)}`; const i = DAYS.findIndex(([x]) => x === d); const r = runs.at(-1); if (r && r.at === at && r.end === i - 1) { r.last = name.slice(0, 3); r.end = i; } else runs.push({ first: name.slice(0, 3), last: name.slice(0, 3), at, end: i }); }
  return runs.map((r) => `${r.first === r.last ? r.first : `${r.first} to ${r.last}`}, ${r.at}`).join('; ');
}
