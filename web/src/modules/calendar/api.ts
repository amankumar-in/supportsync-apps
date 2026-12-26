// Calls to /api/calendar/*. The contract is docs/api/calendar.md.
import { announceChange, fillsPanel } from '../../lib/refresh';
import { restrictedHeader } from '../../lib/restricted';
import { keepTyped } from '../../lib/typed';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { API_URL } from '../../config';
import { activeAgency, ApiError } from '../../lib/api';
import { activityHeader, signInUrl } from '../../lib/activity';
import { whenUnlocked } from '../../lib/lock';
import { findRecords, type LookupFilter, type LookupPurpose } from '../../lib/lookup';
import type { ActionResult, Bootstrap, CalEvent, CalSettings, EventsResult, SavedFilters, SeriesInfo, Warning } from './types';

/** A save the server held back because of scheduling warnings (409 schedule_conflict). */
export class ConflictError extends ApiError {
  constructor(message: string, public readonly warnings: Warning[], public readonly canOverride: boolean) { super(409, 'schedule_conflict', message); }
}

export async function cal<T>(path: string, init: { method?: string; json?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const agency = activeAgency.get(); const asks = fillsPanel(); const method = (init.method ?? (init.json !== undefined ? 'POST' : 'GET')).toUpperCase();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: 'include', method, signal: init.signal,
      headers: { ...(init.json !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(agency ? { 'x-agency-id': agency } : {}), ...activityHeader(), ...restrictedHeader() },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.');
  }
  // Like `api`: what was changed here is read again everywhere on the page, such as the counts on tabs.
  if (response.ok && !asks && !response.headers.get('x-unchanged')) announceChange(path, method);
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !location.pathname.startsWith('/sign-in')) { const to = signInUrl(body?.code === 'session_idle' || body?.code === 'session_expired' ? body.code : undefined); void keepTyped().finally(() => location.assign(to)); }
    if (response.status === 423 && body?.code === 'session_locked') { await whenUnlocked(); return cal<T>(path, init); }
    if (response.status === 409 && body?.code === 'schedule_conflict') throw new ConflictError(body.message, body.warnings ?? [], body.can_override !== false);
    throw new ApiError(response.status, body?.code ?? 'error', body?.message ?? 'Something went wrong. Please try again.', body?.fields ?? []);
  }
  return body as T;
}
export const errorText = (error: unknown) => (error instanceof ApiError ? error.message : 'Something went wrong. Please try again.');
const qs = (params: Record<string, string | number | boolean | undefined | null | string[]>) => {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
    out.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : '';
};

// ----- Start-up and settings -----
export const BOOT_KEY = ['cal', 'bootstrap'] as const;
export function useBootstrap() {
  return useQuery({ queryKey: BOOT_KEY, queryFn: () => cal<Bootstrap>('/api/calendar/bootstrap'), staleTime: 60_000 });
}
/** Saves per-person settings. The screen changes at once; the server is told a moment later. */
export function useSaveSettings() {
  const client = useQueryClient();
  return useCallback((patch: Partial<CalSettings>) => {
    client.setQueryData<Bootstrap>(BOOT_KEY, (old) => (old ? { ...old, settings: { ...old.settings, ...patch } } : old));
    return cal<{ settings: CalSettings }>('/api/calendar/settings', { method: 'PUT', json: patch });
  }, [client]);
}
export function useSaveFilters() {
  const client = useQueryClient();
  const save = useSaveSettings();
  return useCallback((patch: Partial<SavedFilters>) => {
    const current = client.getQueryData<Bootstrap>(BOOT_KEY)?.settings.saved_filters ?? {};
    return save({ saved_filters: { ...current, ...patch } });
  }, [client, save]);
}

// ----- Reading -----
export interface EventsParams {
  from: string; to: string; calendar_ids?: string[]; staff_ids?: string[]; resource_ids?: string[]; member_ids?: string[]; site_ids?: string[];
  statuses?: string[]; kinds?: string[]; appointment_type_ids?: string[]; include?: string[]; hide_declined?: boolean;
}
export const EVENTS_KEY = ['cal', 'events'] as const;
/** Tasks come back without the grid's keys; give them the same shape as entries. */
const asTask = (t: CalEvent): CalEvent => ({ ...t, instance_id: t.instance_id ?? t.id, series_id: null, occurrence: null, is_recurring: false, is_exception: false, access: 'details', can_edit: false, calendar_id: t.calendar_id ?? '', start_at: t.start_at ?? `${t.start_date}T12:00:00.000Z`, end_at: t.end_at ?? t.start_at ?? `${t.start_date}T12:00:00.000Z` });
export const fetchEvents = (params: EventsParams, signal?: AbortSignal) => cal<EventsResult>(`/api/calendar/events${qs({ ...params, hide_declined: params.hide_declined ? 'true' : undefined })}`, { signal }).then((r) => ({ ...r, tasks: r.tasks?.map(asTask) }));
export function useEvents(params: EventsParams | null) {
  return useQuery({
    queryKey: [...EVENTS_KEY, params], queryFn: ({ signal }) => fetchEvents(params!, signal), enabled: Boolean(params), placeholderData: keepPreviousData,
    staleTime: 20_000, refetchInterval: 120_000, refetchOnWindowFocus: true,
  });
}
export interface CareFacts { /** A note of this appointment's member was begun from its visit. */ note_begun?: boolean; coverage: { check_id: string | null; status: string | null; active: boolean | null; headline: string | null; payer: string | null; checked_at: string | null } | null; can_check: boolean; needs?: Array<{ kind: 'consent' | 'form'; key: string; label: string; done: boolean; to: string | null }>; missed?: { missed: number; days: number; limit: number; reached: boolean } | null; missed_fee?: { amount: number } | null; charge?: { id: string; number: string; status: string } | null; home?: { address: string | null; confidential: boolean } | null; authorization?: { id: string; number: string; status: string; start: string | null; end: string | null; approved: number | null; left: number | null } | null; consent: { type: 'telehealth_video' | 'telehealth_audio'; on_file: boolean } | null }
export const fetchEvent = (id: string) => cal<{ event: CalEvent; series: SeriesInfo | null; care?: CareFacts | null; overlaps?: string[] }>(`/api/calendar/events/${encodeURIComponent(id)}`);
export function useEvent(id: string | null | undefined) {
  return useQuery({ queryKey: ['cal', 'event', id], queryFn: () => fetchEvent(id!), enabled: Boolean(id), staleTime: 10_000 });
}
export interface FreeBusy { staff: Record<string, { busy: Array<{ start: string; end: string }>; out_of_office: Array<{ start: string; end: string }>; working_hours: Array<{ start: string; end: string }> | null }>; resources: Record<string, { busy: Array<{ start: string; end: string }> }> }
export const fetchFreeBusy = (body: { from: string; to: string; staff_ids: string[]; resource_ids?: string[] }) => cal<FreeBusy>('/api/calendar/free-busy', { json: body });
export function useFreeBusy(body: { from: string; to: string; staff_ids: string[]; resource_ids?: string[] } | null) {
  return useQuery({ queryKey: ['cal', 'free-busy', body], queryFn: () => fetchFreeBusy(body!), enabled: Boolean(body && (body.staff_ids.length || body.resource_ids?.length)), placeholderData: keepPreviousData, staleTime: 30_000 });
}
/** Sent in the request body: the search text can be a member's name and must not be in an address. */
export const searchEvents = (params: Record<string, string | number | undefined | string[]>) => cal<{ total: number; events: CalEvent[] }>('/api/calendar/search', { json: Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : v])) });

// ----- Changing: every call returns an action result -----
export interface WriteExtra { override_reason?: string | null; notify?: boolean; scope?: 'this' | 'following' | 'all'; version?: string | null; skip_occurrences?: string[]; recall_id?: string }
const enc = encodeURIComponent;
export const calendarApi = {
  create: (event: Record<string, unknown>, extra: WriteExtra = {}) => cal<ActionResult>('/api/calendar/events', { json: { event, override_reason: extra.override_reason ?? null, notify: extra.notify ?? false, recall_id: extra.recall_id, skip_occurrences: extra.skip_occurrences } }),
  update: (id: string, changes: Record<string, unknown>, extra: WriteExtra = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}`, { method: 'PATCH', json: { changes, ...extra } }),
  move: (id: string, body: Record<string, unknown>, extra: WriteExtra = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/move`, { json: { ...body, ...extra } }),
  remove: (id: string, extra: { scope?: string; notify?: boolean } = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}${qs({ scope: extra.scope, notify: extra.notify ? 'true' : undefined })}`, { method: 'DELETE' }),
  duplicate: (id: string, body: Record<string, unknown> = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/duplicate`, { json: body }),
  status: (id: string, action: string, body: { reason?: string | null; note?: string | null; contact_confirmed?: boolean; override_reason?: string | null } = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/status`, { json: { action, ...body } }),
  cancel: (id: string, body: { reason: string; note?: string | null; cancelled_by: 'member' | 'staff' | 'agency'; scope?: string; notify?: boolean }) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/cancel`, { json: body }),
  reschedule: (id: string, body: Record<string, unknown>) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/reschedule`, { json: body }),
  note: (id: string, memberId?: string) => cal<{ note: { id: string }; created: boolean; event: CalEvent }>(`/api/calendar/events/${enc(id)}/note`, { json: memberId ? { member_id: memberId } : {} }),
  rsvp: (id: string, body: Record<string, unknown>) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/rsvp`, { json: body }),
  acceptProposal: (id: string, userId: string, extra: WriteExtra = {}) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/accept-proposal`, { json: { user_id: userId, override_reason: extra.override_reason ?? null } }),
  roster: (id: string, body: Record<string, unknown>) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/roster`, { json: body }),
  timeOffDecision: (id: string, approve: boolean, note?: string) => cal<ActionResult>(`/api/calendar/events/${enc(id)}/time-off-decision`, { json: { approve, note } }),
  requestConfirmation: (id: string, channel?: 'sms' | 'email') => cal<{ queued: boolean; channel?: string; reason?: string }>(`/api/calendar/events/${enc(id)}/request-confirmation`, { json: channel ? { channel } : {} }),
  undo: (undoId: string) => cal<{ summary: string; event_ids: string[]; events: CalEvent[] }>('/api/calendar/undo', { json: { undo_id: undoId } }),
  conflicts: (event: Record<string, unknown>, id?: string, occurrence?: string | null) => cal<{ warnings: Warning[]; can_override: boolean; occurrences_checked: number }>('/api/calendar/conflicts', { json: { event, id, occurrence } }),
  recurrencePreview: (rrule: string, startAt: string, timeZone: string, count = 8) => cal<{ description: string; occurrences: Array<{ occurrence: string; start_at: string }>; ends: boolean }>('/api/calendar/recurrence/preview', { json: { rrule, start_at: startAt, time_zone: timeZone, count } }),
  findTime: (body: Record<string, unknown>) => cal<{ suggestions: Array<{ start_at: string; end_at: string; room_id: string | null; optional_free: string[]; optional_busy: string[] }>; rooms: Record<string, string> }>('/api/calendar/find-time', { json: body }),
};

/** Reloads everything that shows calendar entries. */
export function useRefreshCalendar() {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: EVENTS_KEY });
    for (const key of ['open-slots', 'recalls', 'event', 'agenda', 'free-busy', 'member-appointments', 'requests', 'trash', 'search', 'missing-notes', 'waitlist']) void client.invalidateQueries({ queryKey: ['cal', key] });
    void client.invalidateQueries({ queryKey: ['records', 'calendar_event'] });
    void client.invalidateQueries({ queryKey: ['records', 'waitlist_entry'] });
  }, [client]);
}

/** Record lookups (members, programs and so on) for pickers. */
export const lookup = (object: string, q: string, filters?: LookupFilter[], purpose?: LookupPurpose) => findRecords(object, { q, filters, purpose });

/** Handy read of the start-up data with sensible fallbacks while it loads. */
export function useCalContext() {
  const { data } = useBootstrap();
  return useMemo(() => {
    const tz = data?.settings.time_zone ?? data?.time_zone ?? 'America/Los_Angeles';
    return {
      boot: data, tz, format: data?.settings.time_format ?? '12h' as const,
      typeById: new Map((data?.appointment_types ?? []).map((t) => [t.id, t])),
      staffById: new Map((data?.staff ?? []).map((s) => [s.id, s])),
      calendarById: new Map((data?.calendars ?? []).map((c) => [c.id, c])),
      resourceById: new Map((data?.resources ?? []).map((r) => [r.id, r])),
    };
  }, [data]);
}
