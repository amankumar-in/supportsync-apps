import type { RecordRow } from '../../lib/types';
import type { OpenStep } from '../compliance/types';

export interface Person { id: string; name: string }
export interface MedSettings {
  on: boolean; programs: string[]; manager_id: string | null; before_minutes: number | null; after_minutes: number | null; follow_up_minutes: number | null; second_check: boolean; community_care: boolean; phone_sign_days: number | null; refill_days: number;
  results_reviewer_id: string | null; result_release: 'after_review' | 'immediate'; result_release_by_type?: Partial<Record<string, 'after_review' | 'immediate' | null>>; overdue_days: number;
}
export interface Dose {
  id: string; order_id: string; due_at: string | null; at: string; outcome: string; amount: number | string | null; given_by_name: string; given_by: string; dose: string; site: string | null; reason: string | null; notified: string | null; observed: string | null; symptoms: string | null; follow_up_at: string | null; effect: string | null; effect_note: string | null;
  late_entry: boolean; paper: boolean; witness: string | null; witness_status: string | null; created_at: string; corrected?: boolean; correct_reason?: string | null;
}
export interface Slot { warnings?: string[]; order: RecordRow; due_at: string; held: boolean; state: 'later' | 'due' | 'overdue' | 'held' | 'recorded' | 'home'; dose: Dose | null }
export interface AsNeeded { warnings?: string[]; order: RecordRow; open: boolean; next: string | null; last: string | null; doses: Dose[] }
export interface FollowUp { dose: Dose; order: RecordRow; state: 'due' | 'later' }
export interface PassMember { id: string; name: string; number: string; date_of_birth: string | null; allergies: string[]; allergies_by_hand: string | null; no_known_allergies: boolean; scheduled: Slot[]; prn: AsNeeded[]; follow_ups: FollowUp[]; overdue: number; due: number; later: number; checks: number }
export interface PassData { day: string; today: string; members: PassMember[]; /** Doses to give that this person may not open. */ restricted: { doses: number; ask: string | null } | null; community_care: boolean; can: { give: boolean; inject: boolean; manage: boolean; order: boolean }; confirm: number }
export interface MedOrderDetail { record: RecordRow; allergies: { text: string; some: boolean; asked: boolean; by_hand: string | null }; /** Allergies on the chart that this medication meets today. */ allergy_warnings: string[]; reasons: import('./Reasons').Reason[]; /** Restricted information it was continued with, for the people who order. */ continued: Array<{ text: string; reason: string }>; steps: OpenStep[]; can_change: boolean; manages: boolean; gives: boolean; replaces: Linked | null; replaced_by: Linked | null; doses: Dose[]; supplies: Array<{ id: string; number: string; on_hand: string; unit: string; expires_on: string | null; status: string }> }
interface Linked { id: string; number: string; status: string }
export interface Result { id: string; test_name: string; value: string; unit: string | null; reference_range: string | null; flag: string; collected_on: string | null; resulted_on: string | null; lab_name: string | null; result_status: string; review: string | null; reviewed_at: string | null; reviewer: string | null; review_comment: string | null; released_at: string | null; member_comment: string | null; withheld_reason: string | null; replaced_by_id: string | null; lot_number: string | null; document_id: string | null; sensitive: boolean | null }
export interface Item { item_id?: string | null; name: string; code?: string | null; loinc_code?: string | null; unit?: string | null; reference_range?: string | null; specimen?: string | null }
/** A line of the result form: a panel brings one for each of its tests. */
export interface ResultLine { test_name: string; loinc_code?: string | null; unit?: string | null; reference_range?: string | null }
export interface OrderDetail { result_lines?: ResultLine[]; lab: { connected: false; agreement: { signed_on: string; signed_by: string } | null } | null; received: Array<{ id: string; number: string; received_at: string; sender: string | null }>; record: RecordRow; results: Result[]; steps: OpenStep[]; outside: boolean; can_result: boolean; can_review: boolean; signs: boolean; standing: Linked | null; next_orders: Array<Linked & { ordered_on: string }> }

export const TAKEN = ['given', 'assisted', 'caregiver', 'away_taken'];
export const INJECTED = ['injection', 'into_a_vein'];
/** The readings an order can ask for, as the fields of a vital sign. */
export const READINGS: Record<string, Array<[string, string, string]>> = {
  blood_pressure: [['systolic', 'Systolic', 'mmHg'], ['diastolic', 'Diastolic', 'mmHg']], pulse: [['pulse', 'Pulse', '/min']], glucose: [['glucose', 'Glucose', 'mg/dL']], temperature_f: [['temperature_f', 'Temperature', '°F']], weight_lb: [['weight_lb', 'Weight', 'lb']], oxygen_saturation: [['oxygen_saturation', 'Oxygen saturation', '%']], pain: [['pain', 'Pain', '/10']],
};
export const nameOf = (r: Record<string, unknown>) => [r.name, r.strength].filter(Boolean).join(' ');
export const labelOf = (r: RecordRow, key: string) => (r._labels as Record<string, string> | undefined)?.[key] ?? '';
/** "30 tablets", "5 mL": measures keep one form, things that are counted take a plural. */
export const amountOf = (n: unknown, unit: string) => `${Number(n)} ${Number(n) === 1 || /^(mL|mg|mcg|g)$/i.test(unit) || !unit ? unit : unit.endsWith('ch') ? `${unit}es` : unit.endsWith('ory') ? `${unit.slice(0, -1)}ies` : `${unit}s`}`.trim();
