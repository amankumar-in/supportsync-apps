// Microsoft 365 / Outlook, through Microsoft Graph (calendarView delta, create, update, delete).
// OAuth client from the environment: MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, MICROSOFT_TENANT (default "common").
// NOT run against a live Microsoft account. Repeating events are read as their separate occurrences
// inside the sync window, and written with Graph's own recurrence pattern for the common rules.
import { parseRRule } from '../rrule.js';
import { callJson, ProviderError, type CalendarAdapter, type ChangePage, type ExternalEvent, type ExternalEventInput, type FetchLike, type Tokens } from './adapter.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPES = 'offline_access openid email User.Read Calendars.ReadWrite';
const WINDOW_DAYS = 365;

interface GraphEvent {
  iCalUId?: string;
  id: string; '@odata.etag'?: string; '@removed'?: unknown; type?: string; isCancelled?: boolean; subject?: string; bodyPreview?: string;
  location?: { displayName?: string }; start?: { dateTime: string; timeZone: string }; end?: { dateTime: string; timeZone: string }; isAllDay?: boolean;
  showAs?: string; sensitivity?: string; seriesMasterId?: string; onlineMeeting?: { joinUrl?: string }; lastModifiedDateTime?: string;
  attendees?: Array<{ type?: string; emailAddress?: { address?: string; name?: string }; status?: { response?: string } }>;
}

const graphTime = (t?: { dateTime: string; timeZone: string }, allDay?: boolean) =>
  !t ? undefined : allDay ? { date: t.dateTime.slice(0, 10) } : { dateTime: /Z$|[+-]\d\d:\d\d$/.test(t.dateTime) ? t.dateTime : `${t.dateTime.replace(/\.\d+$/, '')}Z`, timeZone: 'UTC' };

export function fromGraph(e: GraphEvent): ExternalEvent {
  const response = (r?: string) => (r === 'accepted' ? 'yes' as const : r === 'declined' ? 'no' as const : r === 'tentativelyAccepted' ? 'maybe' as const : null);
  return {
    id: e.id, etag: e['@odata.etag'] ?? null, status: e['@removed'] || e.isCancelled ? 'cancelled' : e.showAs === 'tentative' ? 'tentative' : 'confirmed',
    title: e.subject ?? null, description: e.bodyPreview ?? null, location: e.location?.displayName ?? null, start: graphTime(e.start, e.isAllDay), end: graphTime(e.end, e.isAllDay),
    recurrence: null, recurringEventId: null, uid: e.iCalUId ?? null, showAs: e.showAs === 'free' ? 'free' : 'busy', private: e.sensitivity === 'private' || e.sensitivity === 'confidential',
    conferenceUrl: e.onlineMeeting?.joinUrl ?? null, updated: e.lastModifiedDateTime ?? null,
    attendees: (e.attendees ?? []).filter((a) => a.emailAddress?.address).map((a) => ({ email: a.emailAddress!.address!.toLowerCase(), name: a.emailAddress!.name ?? null, optional: a.type === 'optional', rsvp: response(a.status?.response) })),
  };
}

const GRAPH_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const GRAPH_INDEX: Record<number, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' };

/** RRULE to Graph's patternedRecurrence, for the rules Graph can express. Returns null for the rest. */
export function toGraphRecurrence(rruleLine: string, startDate: string): Record<string, unknown> | null {
  const rule = parseRRule(rruleLine);
  const days = (rule.byday ?? []).map((d) => GRAPH_DAYS[d.wd]!);
  const [, month, day] = startDate.split('-').map(Number);
  let pattern: Record<string, unknown>;
  if (rule.freq === 'DAILY') pattern = { type: 'daily', interval: rule.interval };
  else if (rule.freq === 'WEEKLY') pattern = { type: 'weekly', interval: rule.interval, daysOfWeek: days.length ? days : [GRAPH_DAYS[new Date(`${startDate}T00:00:00Z`).getUTCDay()]], firstDayOfWeek: GRAPH_DAYS[rule.wkst] };
  else if (rule.byday?.length === 1 && (rule.byday[0]!.ord ?? rule.bysetpos?.[0]) && GRAPH_INDEX[(rule.byday[0]!.ord ?? rule.bysetpos![0])!]) {
    pattern = { type: rule.freq === 'MONTHLY' ? 'relativeMonthly' : 'relativeYearly', interval: rule.interval, daysOfWeek: days, index: GRAPH_INDEX[(rule.byday[0]!.ord ?? rule.bysetpos![0])!], ...(rule.freq === 'YEARLY' ? { month: rule.bymonth?.[0] ?? month } : {}) };
  } else if (!rule.byday?.length && (rule.bymonthday?.length ?? 0) <= 1 && (rule.bymonthday?.[0] ?? 1) > 0) {
    pattern = { type: rule.freq === 'MONTHLY' ? 'absoluteMonthly' : 'absoluteYearly', interval: rule.interval, dayOfMonth: rule.bymonthday?.[0] ?? day, ...(rule.freq === 'YEARLY' ? { month: rule.bymonth?.[0] ?? month } : {}) };
  } else return null;
  const range = rule.count !== undefined ? { type: 'numbered', startDate, numberOfOccurrences: rule.count }
    : rule.until ? { type: 'endDate', startDate, endDate: `${rule.until.local.y}-${String(rule.until.local.m).padStart(2, '0')}-${String(rule.until.local.d).padStart(2, '0')}` }
    : { type: 'noEnd', startDate };
  return { pattern, range };
}

export function toGraph(e: Partial<ExternalEventInput>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const time = (t: { dateTime?: string; date?: string; timeZone?: string }) => (t.date ? { dateTime: `${t.date}T00:00:00`, timeZone: t.timeZone ?? 'UTC' } : { dateTime: new Date(t.dateTime!).toISOString().replace(/\.\d{3}Z$/, ''), timeZone: 'UTC' });
  if (e.title !== undefined) out.subject = e.title ?? '';
  if (e.description !== undefined) out.body = { contentType: 'text', content: e.description ?? '' };
  if (e.location !== undefined) out.location = { displayName: e.location ?? '' };
  if (e.start) { out.start = time(e.start); out.isAllDay = Boolean(e.start.date); }
  if (e.end) out.end = time(e.end);
  if (e.showAs) out.showAs = e.showAs;
  if (e.private !== undefined) out.sensitivity = e.private ? 'private' : 'normal';
  if (e.recurrence !== undefined) {
    const line = e.recurrence?.find((l) => l.startsWith('RRULE:'));
    const startDate = e.start?.date ?? e.start?.dateTime?.slice(0, 10);
    out.recurrence = line && startDate ? toGraphRecurrence(line, startDate) : null;
  }
  if (e.attendees) out.attendees = e.attendees.map((a) => ({ type: a.optional ? 'optional' : 'required', emailAddress: { address: a.email, name: a.name ?? undefined } }));
  return out;
}

const form = (values: Record<string, string>) => new URLSearchParams(values).toString();

export function microsoftAdapter(fetchImpl: FetchLike = fetch as unknown as FetchLike, nowMs: () => number = Date.now): CalendarAdapter {
  const clientId = () => process.env.MICROSOFT_CLIENT_ID ?? '';
  const clientSecret = () => process.env.MICROSOFT_CLIENT_SECRET ?? '';
  const login = () => `https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT || 'common'}/oauth2/v2.0`;
  const headers = (tokens: Tokens) => ({ Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"' });
  const token = (body: Record<string, string>) =>
    callJson<{ access_token: string; expires_in: number; refresh_token?: string; scope?: string; id_token?: string }>(fetchImpl, `${login()}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body) });

  return {
    provider: 'microsoft',
    configured: () => Boolean(clientId() && clientSecret()),
    authUrl: (state, redirectUri) => `${login()}/authorize?${form({ client_id: clientId(), redirect_uri: redirectUri, response_type: 'code', response_mode: 'query', scope: SCOPES, state })}`,
    async exchangeCode(code, redirectUri) {
      const t = await token({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri, grant_type: 'authorization_code', scope: SCOPES });
      let email: string | null = null;
      try { const claims = JSON.parse(Buffer.from(t.id_token?.split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string; preferred_username?: string }; email = claims.email ?? claims.preferred_username ?? null; } catch { email = null; }
      return { tokens: { access_token: t.access_token, refresh_token: t.refresh_token ?? null, expires_at: nowMs() + t.expires_in * 1000, scope: t.scope ?? null }, email };
    },
    async refresh(tokens) {
      if (!tokens.refresh_token) throw new ProviderError(401, 'Microsoft did not give a refresh token; connect the calendar again.');
      const t = await token({ refresh_token: tokens.refresh_token, client_id: clientId(), client_secret: clientSecret(), grant_type: 'refresh_token', scope: SCOPES });
      return { access_token: t.access_token, refresh_token: t.refresh_token ?? tokens.refresh_token, expires_at: nowMs() + t.expires_in * 1000, scope: t.scope ?? tokens.scope ?? null };
    },
    async listCalendars(tokens) {
      const page = await callJson<{ value?: Array<{ id: string; name?: string; isDefaultCalendar?: boolean; canEdit?: boolean }> }>(fetchImpl, `${GRAPH}/me/calendars?$top=100`, { headers: headers(tokens) });
      return (page.value ?? []).map((c) => ({ id: c.id, name: c.name ?? 'Calendar', primary: c.isDefaultCalendar === true, canEdit: c.canEdit !== false }));
    },
    async listChanges(tokens, calendarId, cursor, since): Promise<ChangePage> {
      const first = `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/calendarView/delta?${form({ startDateTime: since.toISOString(), endDateTime: new Date(since.getTime() + WINDOW_DAYS * 86_400_000).toISOString() })}`;
      const read = async (startUrl: string) => {
        const events: ExternalEvent[] = [];
        let url: string | undefined = startUrl;
        let delta: string | null = null;
        while (url) {
          const page: { value?: GraphEvent[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string } = await callJson(fetchImpl, url, { headers: headers(tokens) });
          // The series master only describes the pattern; its occurrences arrive as their own rows.
          for (const item of page.value ?? []) if (item.type !== 'seriesMaster') events.push(fromGraph(item));
          url = page['@odata.nextLink'];
          if (page['@odata.deltaLink']) delta = page['@odata.deltaLink'];
        }
        return { events, cursor: delta };
      };
      try {
        return { ...(await read(cursor ?? first)), fullResync: !cursor };
      } catch (error) {
        if (cursor && error instanceof ProviderError && error.status === 410) return { ...(await read(first)), fullResync: true };
        throw error;
      }
    },
    async insert(tokens, calendarId, event) {
      return fromGraph(await callJson<GraphEvent>(fetchImpl, `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}/events`, { method: 'POST', headers: headers(tokens), body: JSON.stringify(toGraph(event)) }));
    },
    async patch(tokens, _calendarId, id, event, etag) {
      return fromGraph(await callJson<GraphEvent>(fetchImpl, `${GRAPH}/me/events/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { ...headers(tokens), ...(etag ? { 'If-Match': etag } : {}) }, body: JSON.stringify(toGraph(event)) }));
    },
    async remove(tokens, _calendarId, id) {
      try { await callJson(fetchImpl, `${GRAPH}/me/events/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers(tokens) }); }
      catch (error) { if (error instanceof ProviderError && (error.status === 404 || error.status === 410)) return; throw error; }
    },
    removedDatesApart: true,
    async occurrenceId(tokens, _calendarId, seriesId, original) {
      const around = (ms: number) => new Date(original.getTime() + ms).toISOString();
      const page = await callJson<{ value?: Array<GraphEvent & { originalStart?: string }> }>(fetchImpl, `${GRAPH}/me/events/${encodeURIComponent(seriesId)}/instances?${form({ startDateTime: around(-86_400_000), endDateTime: around(86_400_000) })}`, { headers: headers(tokens) });
      const at = (e: GraphEvent & { originalStart?: string }) => new Date(e.originalStart ?? `${e.start?.dateTime.replace(/\.\d+$/, '')}Z`).getTime();
      return page.value?.find((e) => Math.abs(at(e) - original.getTime()) < 60_000)?.id ?? null;
    },
  };
}
