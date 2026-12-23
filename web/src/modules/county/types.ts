import { act } from '../cards/data';
import { uploadFile } from '../documents/api';
import type { RecordRow } from '../../lib/types';

export interface Step { key: 'verify' | 'safety' | 'version' | 'contact' | 'reach' | 'book' | 'attendance' | 'units' | 'answer' | 'extend' | 'close'; title: string; detail: string | null; action: string; due: string | null; late: boolean; link?: string }
export interface Row { id: string; number: string; member: string | null; service: string; county: string | null; referral_number: string; received: string; end_date: string; units: number; used: number; version: number; status: string; step: Step | null }
export type Tab = 'verify' | 'active' | 'closed';
export interface Queue { rows: Row[]; total: number; counts: Record<Tab, number>; can_add: boolean; services: Array<{ value: string; label: string }> }
export interface Session { event_id: string; title: string; on: string; attendance: string | null; evidence: string | null; makeup: boolean; units: number | null; invoice: boolean | null; invoice_number: string | null; outside_dates: boolean; suggested: number | null; why: string }
interface Clock { due: string | null; confirmed: boolean; source: string | null }
export interface Detail {
  record: RecordRow; step: Step | null; service_label: string; versions: Array<{ id: string; number: string; version: number; status: string; units: number; start_date: string; end_date: string; received: string }>;
  upcoming: Array<{ id: string; title: string; start_at: string }>; ledger: { authorized: number; used: number; remaining: number; undecided: number; sessions: Session[] }; clocks: { contact: Clock; booking: Clock }; closing: string[]; dv: boolean; can_edit: boolean; today: string;
}
export interface Safety { why: 'never' | 'expired' | 'changed' | 'none_safe' | null; reason: string | null; ended: boolean; checked_on: string | null; checked_by: string | null; valid_until: string | null; note: string | null; details: Array<{ key: string; kind: 'phone' | 'email' | 'address'; value: string; safe: boolean | null; places: string[] }> }

/** Stores the county's document. It is marked sensitive at once: until the referral is saved nothing else says who may open it. */
export async function storeCountyDocument(file: File, onProgress: (percent: number) => void = () => undefined): Promise<{ id: string; name: string }> {
  const { results } = await uploadFile('/api/documents/upload', file, { category: 'referral', sensitive: true, on_duplicate: 'keep_both' }, onProgress).done; const r = results?.[0];
  if (!r?.document) throw new Error(r?.message ?? 'The file could not be stored. Try again.'); return { id: r.document.id, name: r.document.name };
}
export const readCountyDocument = (id: string) => act<{ values: Record<string, string | number>; found: number; problem: string | null }>('read_county_document', { document_id: id });
