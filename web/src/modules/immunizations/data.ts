import { useQuery } from '@tanstack/react-query';
import { act } from '../cards/data';

export type State = 'needs' | 'ready' | 'rejected' | 'warning' | 'accepted';
export interface Report { id: string; member_id: string; state: State; action: 'A' | 'U' | 'D'; messages: Array<{ level: 'needed' | 'warning'; about: string; message: string }>; sent_at: string | null; vaccine: string; given_on: string | null; member_name: string; number: string }
export interface Reports { on: boolean; connected: boolean; auto: boolean; can_send: boolean; can_set: boolean; counts: Record<State, number>; reports: Report[] }
export const useReports = (input: { member_id?: string } = {}, enabled = true) => useQuery({ queryKey: ['immunization-registry', input], enabled, queryFn: () => act<Reports>('list_registry_reports', input) });
export const STATE: Record<State, [string, string]> = { needs: ['Missing information', 'orange'], ready: ['Ready to send', 'blue'], rejected: ['Rejected', 'red'], warning: ['Accepted with warnings', 'gold'], accepted: ['Accepted', 'green'] };
