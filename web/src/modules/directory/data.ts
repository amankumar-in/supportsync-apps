// Shapes and questions of the resource directory (api/src/modules/resources).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { RecordRow } from '../../lib/types';
import { act } from '../cards/data';
import '../../styles/billing.css';
import '../../styles/directory.css';

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const; export type Day = (typeof DAYS)[number];
export interface Hours { always?: boolean; days?: Partial<Record<Day, Array<[string, string]>>> }
export type State = 'flagged' | 'verify' | null;
export interface Found { id: string; name: string; organization_id: string | null; organization: string | null; needs: string[]; description: string; hours_words: string | null; open_now: boolean | null; phone: string | null; website: string | null; city: string | null; zip: string | null; service_area: string | null; languages: string[]; cost: string | null; accepting: string; verified_on: string | null; state: State; favorite: boolean; miles: number | null }
export interface Mark { zip: string | null; lat: number; lon: number; ids: string[] }
export interface Results { near: { zip: string | null; from: 'typed' | 'member' | null; ask: string | null; place: { lat: number; lon: number } | null }; total: number; page: number; pageSize: number; listings: Found[]; marks: Mark[]; to_verify_after: number | null }
export interface Search { q?: string; needs?: string[]; zip?: string | null; in_zip?: string | null; member_id?: string | null; miles?: number | null; languages?: string[]; groups?: string[]; open?: 'now' | 'evenings' | 'weekends' | null; accepting?: boolean; cost?: string[]; list_id?: string | null; favorites?: boolean; state?: 'flagged' | 'verify' | null; page?: number }
export const useSearch = (search: Search, on = true) => useQuery({ queryKey: ['directory', 'search', search], enabled: on, placeholderData: keepPreviousData, retry: false, queryFn: () => act<Results>('search_resources', { ...search }) });
export const useWork = () => useQuery({ queryKey: ['directory', 'work'], queryFn: () => act<{ suggestions: number; verify: number }>('count_resource_work', {}) });

export interface Suggestion { id: string; kind: 'edit' | 'outdated' | 'closed'; changes: Record<string, unknown> | null; note: string | null; suggested_by: string | null; suggested_name: string | null; created_at: string }
export interface Shown { listing: RecordRow; favorite: boolean; pending: Suggestion[]; lists: Array<{ id: string; name: string; published: boolean }>; needs: Array<{ id: string; name: string; services: string[] | null }>; hours: string | null; open_now: boolean | null; state: State; miles: number | null; near: { zip: string | null; from: string | null } }
export const useListing = (id: string | null | undefined, memberId?: string | null) => useQuery({ queryKey: ['directory', 'listing', id, memberId ?? null], enabled: Boolean(id), retry: false, queryFn: () => act<Shown>('show_resource', { resource_id: id, member_id: memberId ?? null }) });
export const HOW = [{ value: 'phone', label: 'By phone' }, { value: 'website', label: 'On their website' }, { value: 'visit', label: 'In person' }, { value: 'email', label: 'By email' }];
export const milesWords = (n: number) => (n < 1 ? 'Less than 1 mile' : `${n < 10 ? n : Math.round(n)} ${n === 1 ? 'mile' : 'miles'}`);
export const zipRule = { pattern: /^\d{5}$/, message: 'Enter a 5-digit ZIP code.' };
