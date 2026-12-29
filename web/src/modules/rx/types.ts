import type { Allergies } from '../meds/AllergyLine';
import { api, ApiError } from '../../lib/api';
import type { RecordRow } from '../../lib/types';
import type { Tone } from '../../ui/Page';

export const act = <T,>(name: string, input: Record<string, unknown> = {}) => api<T>(`/api/actions/${name}`, { json: input });
export const problem = (e: unknown) => (e instanceof ApiError ? e.message : 'Could not save. Please try again.');

export const TONE: Record<string, Tone> = { draft: 'none', pending: 'warn', signed: 'warn', sent: 'info', verified: 'good', error: 'bad', printed: 'good', faxed: 'good', on_chart: 'good', cancelled: 'none' };

export interface Person { id: string; name: string }
export interface Warning { kind: string; severity: string | null; text: string; reason?: string; match_id?: string; /** What on the chart it speaks of. */ about?: { object: string; id: string } }
export interface State { on: boolean; problem: string | null; network_connected: boolean; pdmp_name: string | null; pdmp_url: string | null }
export type RxRow = RecordRow & { prescriber: string };
export interface RxList extends State { rows: RxRow[]; total: number; counts: Record<string, number>; can_prepare: boolean }
export type RequestRow = RecordRow & { prescriber: string; medication: string; can_answer: boolean; can_prepare: boolean };
export interface Pharmacy { id: string; name: string; city: string | null; zip: string | null; phone: string | null; fax: string | null; open_24_hours: boolean | null; mail_order: boolean | null; specialty: boolean | null }
export interface FormData extends State {
  warnings: Array<{ text: string }>;
  prescribers: Person[]; sites: Person[]; pharmacies: Pharmacy[]; preferred: Array<{ pharmacy_id: string; is_primary: boolean | null }>; medications: RecordRow[]; allergies: Allergies | null;
  weight: { weight_lb: number; on: string } | null; weight_days: number | null; favorites: Array<RecordRow & { body: Record<string, unknown> }>; drug_database: boolean;
}
export interface Detail extends State {
  record: RecordRow; member: { id: string; first_name: string; last_name: string; date_of_birth: string | null }; pharmacy: (Pharmacy & { street: string | null; state: string | null }) | null; location: string | null;
  prescriber: string; allergies: Allergies; prepared_by: string | null; approved_by: string | null; pdmp_checked_by: string | null; warnings: Warning[]; blocked: string | null;
  events: Array<{ id: string; at: string; label: string; detail: string; user_name: string }>;
  replaces: { id: string; number: string } | null; request: { id: string; number: string } | null; series: Array<{ id: string; number: string; status: string; series_no: number; earliest_fill_on: string | null }>;
  can: Record<'edit' | 'submit' | 'approve' | 'return' | 'cancel' | 'resend' | 'deliver' | 'print' | 'pdmp', boolean>;
}
export interface MemberData {
  on: boolean; can_prepare: boolean; network_connected: boolean; rows: RxRow[]; history_consent: boolean; prescribers: Person[];
  pharmacies: Array<{ pharmacy_id: string; name: string; phone: string | null; city: string | null; is_primary: boolean | null }>; all_pharmacies: Array<{ id: string; name: string; city: string | null }>;
}
