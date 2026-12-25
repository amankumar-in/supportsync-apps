import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import type { FieldDef, RecordRow } from '../../lib/types';
import { act } from '../cards/data';

export type Status = 'matching' | 'checking' | 'ready' | 'running' | 'paused' | 'done' | 'cancelled' | 'undoing' | 'undone' | 'failed';
export type RowState = 'new' | 'create' | 'update' | 'same' | 'duplicate' | 'error' | 'skip' | 'working' | 'created' | 'updated' | 'unchanged' | 'failed' | 'skipped' | 'undone' | 'kept';
export type Mode = 'create' | 'update' | 'upsert';
export interface ColumnMap { column: string; field: string | null; date_order?: 'mdy' | 'dmy' | 'ymd' | null; values?: Record<string, string | null>; fallback?: string | null; join?: string[]; join_with?: string; split_by?: string; split_part?: 'first' | 'rest' | 'last'; skip_reason?: string | null }
export interface Batch { id: string; number: number; object: string; source: string; file_name: string; row_count: number; status: Status; mode: Mode; match_field: string | null; mapping: ColumnMap[]; options: { automations: boolean; notify: boolean; same?: Record<string, string>; set?: Record<string, unknown> }; counts: Partial<Record<RowState, number>>; problem: string | null; created_by: string; created_by_name: string; created_at: string; finished_at: string | null; undo_until: string | null; undone_at: string | null; undone_by_name: string | null; rows_removed_at: string | null; headers: string[] }
export interface Word { word: string; count: number; target?: string | null; suggested: string | null }
export interface ColumnView { column: string; profile: { filled: number; distinct: number; type: string; samples: string[] }; map: ColumnMap[]; words: Word[]; ask_date_order: boolean; mixed_dates: boolean; example: string | null }
export interface View { before: { number: number; on: string } | null; batch: Batch; type: { key: string; label: string; plural: string; fields: FieldDef[]; canUpdate: boolean; matchFields: Array<{ key: string; label: string }> }; columns: ColumnView[]; options: Record<string, Array<{ value: string; label: string }>>; problems: string[]; set: Array<{ key: string; value: unknown; name: string | null }> }
export interface Issue { field: string | null; column: string | null; message: string; level: 'error' | 'warning' }
export interface Row { n: number; raw: string[]; fixes: Record<string, string>; state: RowState; issues: Issue[]; candidates: Array<{ id: string; name: string; reasons: string[] }>; decision: { do: 'skip' | 'update' | 'create'; id?: string | null } | null; record_id: string | null; changed: string[]; /** What was saved, on a row that is finished. */ record?: RecordRow }

export const STATUS: Record<Status, [string, string | undefined]> = { matching: ['Draft', undefined], checking: ['Checking', 'blue'], ready: ['Ready to import', 'gold'], running: ['Importing', 'blue'], paused: ['Paused', 'gold'], done: ['Complete', 'green'], cancelled: ['Canceled', undefined], undoing: ['Undoing', 'blue'], undone: ['Undone', undefined], failed: ['Stopped', 'red'] };
export const ROW_STATE: Partial<Record<RowState, [string, string | undefined]>> = { create: ['Add', 'green'], update: ['Update', 'blue'], same: ['No change', undefined], duplicate: ['Possible duplicate', 'gold'], error: ['Error', 'red'], skip: ['Skip', undefined], created: ['Added', 'green'], updated: ['Updated', 'blue'], unchanged: ['No change', undefined], failed: ['Failed', 'red'], skipped: ['Skipped', undefined], undone: ['Undone', undefined], kept: ['Kept', 'gold'] };
export const sum = (b: Batch, ...states: RowState[]) => states.reduce((n, s) => n + (b.counts[s] ?? 0), 0);
export const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
export const importPath = (id: string) => `/imports/${id}`;

/** Runs one step of an import and brings every open part of it up to date. */
export function useStep(id: string) {
  const client = useQueryClient(); const [busy, setBusy] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const step = async <T,>(name: string, input: Record<string, unknown> = {}): Promise<T | null> => {
    setBusy(name); setProblem(null);
    try { const r = await act<T>(name, { import_id: id, ...input }); if (r && typeof r === 'object' && 'columns' in r) client.setQueryData(['import', id], r); else await client.invalidateQueries({ queryKey: ['import', id] }); void client.invalidateQueries({ queryKey: ['import-rows', id] }); void client.invalidateQueries({ queryKey: ['imports'] }); return r; }
    catch (e) { setProblem(errorText(e)); return null; } finally { setBusy(null); }
  };
  return { step, busy, problem };
}
