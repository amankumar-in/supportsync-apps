// A broadcast on the web: its shape and the words for where it and each of its messages stand.
import type { Tone } from '../../ui/Page';
import { formatNumber } from '../../lib/format';

export type Audience = 'contact' | 'organization' | 'member' | 'lead';
/** Rows ticked in a list, handed over in the state of the address (list/Chosen.tsx). */
export interface Picked { object: Audience; ids: string[] }
export interface Broadcast { id: string; name: string; status: string; audience: Audience; channel: 'sms' | 'email'; template_id: string | null; template_name: string | null; throttle_per_minute: number | null; scheduled_at: string | null; started_at: string | null; finished_at: string | null; total_count: number | null; sent_count: number | null; /** Of those sent, how many were simulated and reached no one. */ simulated_count: number | null; delivered_count: number | null; skipped_count: number | null; failed_count: number | null; created_at: string; created_by_name: string | null; campaign_id?: string | null; campaign_name?: string | null }
export interface Report {
  total: number; /** Organizations without a primary contact. */ noContact: number; send: number; hold: number; skip: number; languageFallback: number; connected: boolean; simulated: boolean; reasons: Array<{ reason: string; count: number }>;
  sample: Array<{ personId: string; name: string; address: string | null; outcome: 'send' | 'hold' | 'skip'; reasons: string[]; body: string; subject: string | null }>;
}
export interface Recipient { id: string; person_object: string; person_id: string; name: string | null; address: string | null; status: string; reasons: string[]; body: string | null; send_at: string | null; sent_at: string | null }
export const AUDIENCE: Record<string, string> = { contact: 'Contacts', organization: 'Organizations', member: 'Members', lead: 'Leads' };
export const STATUS: Record<string, { tone: Tone; label: string }> = { draft: { tone: 'none', label: 'Draft' }, scheduled: { tone: 'info', label: 'Scheduled' }, sending: { tone: 'info', label: 'Sending' }, sent: { tone: 'good', label: 'Finished' }, cancelled: { tone: 'none', label: 'Stopped' } };
export const RESULT: Record<string, { tone: Tone; label: string }> = { pending: { tone: 'none', label: 'Waiting' }, queued: { tone: 'info', label: 'On its way' }, sent: { tone: 'good', label: 'Sent' }, delivered: { tone: 'good', label: 'Delivered' }, skipped: { tone: 'warn', label: 'Skipped' }, failed: { tone: 'bad', label: 'Not delivered' } };
/** How many were sent, and whether any of it really left. */
export const sentWords = (b: Pick<Broadcast, 'sent_count' | 'simulated_count' | 'total_count'>) => { const sent = Number(b.sent_count ?? 0); const sim = Number(b.simulated_count ?? 0); return sim && sim >= sent ? `${sim} of ${b.total_count ?? 0} simulated` : `${sent - sim} of ${b.total_count ?? 0}${sim ? `, ${sim} simulated` : ''}`; };
/** The words, without the lines under every email (agency, notice, how to stop email). */
export const words = (body: string | null) => (body ?? '').split('\n\n--\n')[0]!;
export const people = (n: number) => `${formatNumber(n)} ${n === 1 ? 'person' : 'people'}`;
