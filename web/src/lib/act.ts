import { api } from './api';

/** Runs a named action of the server. */
export const act = <T = { ok: boolean }>(name: string, json: Record<string, unknown> = {}): Promise<T> => api<T>(`/api/actions/${name}`, { json });
