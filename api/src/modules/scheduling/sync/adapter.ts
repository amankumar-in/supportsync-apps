// The shape every outside calendar (Google Calendar, Microsoft 365) is driven through. The sync
// engine (sync/engine.ts) only talks to this interface, so adding a provider means writing one adapter.

export interface Tokens { access_token: string; refresh_token?: string | null; expires_at: number; scope?: string | null }

export interface ExternalTime { dateTime?: string; date?: string; timeZone?: string }
export interface ExternalEvent {
  id: string;
  etag?: string | null;
  status: 'confirmed' | 'tentative' | 'cancelled';
  title?: string | null;
  description?: string | null;
  location?: string | null;
  start?: ExternalTime; end?: ExternalTime;
  /** RFC 5545 lines, for example ["RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE;TZID=America/Los_Angeles:20270308T090000"]. */
  recurrence?: string[] | null;
  /** For one changed occurrence of a series: the series' id and the occurrence's original start. */
  recurringEventId?: string | null; originalStart?: ExternalTime | null;
  showAs?: 'busy' | 'free';
  /** The calendar ID that a meeting keeps in every calendar it was sent to. */ uid?: string | null;
  private?: boolean;
  conferenceUrl?: string | null;
  attendees?: Array<{ email: string; name?: string | null; optional?: boolean; rsvp?: 'yes' | 'no' | 'maybe' | null }>;
  updated?: string | null;
}
/** What we send when creating or changing an outside event. */
export type ExternalEventInput = Omit<ExternalEvent, 'id' | 'etag' | 'updated'>;

export interface ChangePage {
  events: ExternalEvent[];
  /** Hand this back next time to get only what changed since. */
  cursor: string | null;
  /** True when the provider threw the old cursor away and this page set is a complete re-read. */
  fullResync: boolean;
}

export interface CalendarAdapter {
  provider: 'google' | 'microsoft' | 'caldav';
  /** False when the server has no OAuth client for this provider. */
  configured(): boolean;
  authUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<{ tokens: Tokens; email: string | null }>;
  refresh(tokens: Tokens): Promise<Tokens>;
  listCalendars(tokens: Tokens): Promise<Array<{ id: string; name: string; primary: boolean; canEdit: boolean }>>;
  /** Everything changed since `cursor` (or everything from `since` on a first read). */
  listChanges(tokens: Tokens, calendarId: string, cursor: string | null, since: Date): Promise<ChangePage>;
  insert(tokens: Tokens, calendarId: string, event: ExternalEventInput): Promise<ExternalEvent>;
  /** `etag` makes the change conditional, so an edit made on the other side meanwhile is not overwritten. */
  patch(tokens: Tokens, calendarId: string, id: string, event: Partial<ExternalEventInput>, etag?: string | null): Promise<ExternalEvent>;
  remove(tokens: Tokens, calendarId: string, id: string): Promise<void>;
  /** The provider's name for one occurrence of a series, so it can be changed or removed on its own. Null when it is not there. */
  occurrenceId?(tokens: Tokens, calendarId: string, seriesId: string, original: Date, allDay: boolean, zone: string): Promise<string | null>;
  /** True when a series cannot carry its removed dates (Microsoft), so each one is removed as an occurrence. */
  removedDatesApart?: boolean;
  /** Tells the provider that our access ends. */
  revoke?(tokens: Tokens): Promise<void>;
}

export class ProviderError extends Error {
  constructor(public status: number, message: string, public body?: unknown) { super(message); }
}

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export async function callJson<T>(fetchImpl: FetchLike, url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<T> {
  const res = await fetchImpl(url, init);
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) throw new ProviderError(res.status, `Calendar provider answered ${res.status}`, body);
  return body as T;
}
