import { useQuery } from '@tanstack/react-query';
import { act } from '../cards/data';

export type Standing = 'met' | 'gap' | 'exception' | 'excluded';
export interface Close { kind: 'follow_up' | 'exception' | 'exclusion'; label: string; reasons: string[] }
export interface Facts { key: string; name: string; id: string | null; version: string | null; source: string | null; about: string; numerator: string; denominator: string; exclusions: string; limits: string; higher: boolean; unit: 'members' | 'visits' | 'stays'; closes: Close[] }
export interface Rate { eligible: number; met: number; gap: number; exception: number; excluded: number; rate: number | null; target: number | null }
export interface Line { member_id: string; name: string; number: string; dob: string | null; care_manager: string | null; standing: Standing; detail: string; on: string | null; note_id?: string | null }
export interface Scope { year: number; program_id?: string; care_manager_id?: string }
export const useMeasures = (scope: Scope) => useQuery({ queryKey: ['quality', 'list', scope], queryFn: () => act<{ measures: Array<Facts & Rate & { last_year: number | null }>; all: Array<{ key: string; name: string; id: string | null; on: boolean; target: number | null }>; can_set: boolean }>('list_quality_measures', { ...scope }) });
export const useMeasure = (key: string, scope: Scope) => useQuery({ queryKey: ['quality', 'one', key, scope], queryFn: () => act<Rate & { measure: Facts; parts: Array<{ key: string; label: string; counted: number; rate: number | null }>; can_record: boolean; lines: Line[] }>('get_quality_measure', { measure: key, ...scope }) });
/** Whether a rate reaches its target, with the direction of the measure. */
export const onTarget = (m: { higher: boolean }, rate: number | null, target: number | null) => (rate === null || target === null ? null : m.higher ? rate >= target : rate <= target);
