// The agency's packets: forms and consents that are asked for together. The window that asks a member for one is forms/StartForm.tsx.
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';

export interface Packet { id: string; name: string; description: string | null; status: string; names: string[]; items: Array<{ kind: 'form' | 'consent'; form_id?: string; consent_key?: string; required: boolean }>; program_id: string | null; triggers: { case_opened?: boolean; every_days?: number | null } | null; due_days: number | null; reminder_days: number | null; schedule: { points?: Array<{ label: string; months: number }> } | null }
export const usePackets = (open = true) => useQuery({ queryKey: ['clinical', 'packets'], queryFn: () => api<{ packets: Packet[] }>('/api/forms/packets'), enabled: open });
