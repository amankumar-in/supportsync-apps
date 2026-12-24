import { useQuery } from '@tanstack/react-query';
import type { RecordRow } from '../../../lib/types';
import { act } from '../../cards/data';

export interface CaseProgram {
  id: string; name: string; type: string; cell: { plan: string; level: number | null; meaning: string | null } | null;
  contacts: { months: Array<{ month: string; n: number }>; least: number; average: number | null; low: boolean } | null;
  sources: Record<string, { label: string; text: string }>; service: { key: string; label: string } | null; contract: { ok: boolean; why: string | null }; guide: { limits: string | null; attachments: string | null; source: string; date: string; document_id: string | null } | null;
  outreach: null | { attempts: number; in_person: number; methods: number | null; days: number | null; confirmed: boolean; source: string | null; made: { n: number; in_person: number; methods: number } };
  papers: Array<{ id: string; label: string; state: string }>; transfer: null | { id: string; number: string; status: string; to: string; owner_user_id: string; effective_on: string | null; requested_on: string | null; note: string | null };
  housing: Array<{ service: string; label: string; entries: number; quantity: Array<{ unit: string; amount: number }>; cost: number; first: string; last: string; household: boolean }>; can_transfer: boolean;
}
export interface Facility { id: string; status: string; status_date: string | null; target_on: string | null; source: string; retrieved_on: string | null }
export interface Amendment { id: string; text: string; reason: string; document_id: string | null; document: string | null; by: string; at: string }
export interface CaseWorkView {
  episode: { id: string; number: string; stage: string; member_id: string; service_key: string | null; care_manager_id: string | null }; member_name: string | null; program: CaseProgram | null; transfer_to: Array<{ id: string; name: string }>;
  transfers: RecordRow[] | null; stays: RecordRow[] | null; facilities: Facility[]; deliveries: RecordRow[] | null; remediation: RecordRow[] | null; amendments: Amendment[]; today: string;
}
export const useCaseWork = (episodeId: string | undefined) => useQuery({ queryKey: ['case', 'program', episodeId], enabled: Boolean(episodeId), queryFn: () => act<CaseWorkView>('show_case_program', { episode_id: episodeId! }) });
export const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);
