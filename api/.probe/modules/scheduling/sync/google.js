// Google Calendar, through the Calendar API v3 (events.list with syncToken, insert, patch, delete).
// OAuth client from the environment: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
// NOT yet run against a live Google account: there are no credentials in this environment. The
// request and response shapes follow Google's published API; unit tests cover them with a fake fetch.
import { localDate } from '../tz.js';
import { callJson, ProviderError } from './adapter.js';
const API = 'https://www.googleapis.com/calendar/v3';
const SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.calendarlist.readonly'];
const rsvpIn = (s) => (s === 'accepted' ? 'yes' : s === 'declined' ? 'no' : s === 'tentative' ? 'maybe' : null);
const rsvpOut = (s) => (s === 'yes' ? 'accepted' : s === 'no' ? 'declined' : s === 'maybe' ? 'tentative' : 'needsAction');
export function fromGoogle(e) {
    return {
        id: e.id, etag: e.etag ?? null, status: e.status === 'cancelled' ? 'cancelled' : e.status === 'tentative' ? 'tentative' : 'confirmed',
        title: e.summary ?? null, description: e.description ?? null, location: e.location ?? null, start: e.start, end: e.end,
        recurrence: e.recurrence ?? null, recurringEventId: e.recurringEventId ?? null, originalStart: e.originalStartTime ?? null,
        showAs: e.transparency === 'transparent' ? 'free' : 'busy', private: e.visibility === 'private' || e.visibility === 'confidential',
        conferenceUrl: e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri ?? null,
        attendees: (e.attendees ?? []).filter((a) => a.email).map((a) => ({ email: a.email.toLowerCase(), name: a.displayName ?? null, optional: a.optional === true, rsvp: rsvpIn(a.responseStatus) })),
        updated: e.updated ?? null,
    };
}
export function toGoogle(e) {
    const out = {};
    if (e.title !== undefined)
        out.summary = e.title ?? '';
    if (e.description !== undefined)
        out.description = e.description ?? '';
    if (e.location !== undefined)
        out.location = e.location ?? '';
    if (e.start)
        out.start = e.start;
    if (e.end)
        out.end = e.end;
    if (e.recurrence !== undefined)
        out.recurrence = e.recurrence ?? [];
    if (e.status)
        out.status = e.status;
    if (e.showAs)
        out.transparency = e.showAs === 'free' ? 'transparent' : 'opaque';
    if (e.private !== undefined)
        out.visibility = e.private ? 'private' : 'default';
    if (e.recurringEventId) {
        out.recurringEventId = e.recurringEventId;
        if (e.originalStart)
            out.originalStartTime = e.originalStart;
    }
    if (e.attendees)
        out.attendees = e.attendees.map((a) => ({ email: a.email, displayName: a.name ?? undefined, optional: a.optional === true, responseStatus: rsvpOut(a.rsvp) }));
    return out;
}
const form = (values) => new URLSearchParams(values).toString();
export function googleAdapter(fetchImpl = fetch, nowMs = Date.now) {
    const clientId = () => process.env.GOOGLE_CLIENT_ID ?? '';
    const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET ?? '';
    const auth = (tokens) => ({ Authorization: `Bearer ${tokens.access_token}` });
    const json = (tokens) => ({ ...auth(tokens), 'Content-Type': 'application/json' });
    const eventsUrl = (calendarId) => `${API}/calendars/${encodeURIComponent(calendarId)}/events`;
    async function token(body) {
        return callJson(fetchImpl, 'https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body) });
    }
    return {
        provider: 'google',
        configured: () => Boolean(clientId() && clientSecret()),
        authUrl: (state, redirectUri) => `https://accounts.google.com/o/oauth2/v2/auth?${form({ client_id: clientId(), redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })}`,
        async exchangeCode(code, redirectUri) {
            const t = await token({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri, grant_type: 'authorization_code' });
            let email = null;
            try {
                email = t.id_token ? JSON.parse(Buffer.from(t.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')).email ?? null : null;
            }
            catch {
                email = null;
            }
            return { tokens: { access_token: t.access_token, refresh_token: t.refresh_token ?? null, expires_at: nowMs() + t.expires_in * 1000, scope: t.scope ?? null }, email };
        },
        async refresh(tokens) {
            if (!tokens.refresh_token)
                throw new ProviderError(401, 'Google did not give a refresh token; connect the calendar again.');
            const t = await token({ refresh_token: tokens.refresh_token, client_id: clientId(), client_secret: clientSecret(), grant_type: 'refresh_token' });
            return { access_token: t.access_token, refresh_token: t.refresh_token ?? tokens.refresh_token, expires_at: nowMs() + t.expires_in * 1000, scope: t.scope ?? tokens.scope ?? null };
        },
        async listCalendars(tokens) {
            const out = [];
            let pageToken;
            do {
                const page = await callJson(fetchImpl, `${API}/users/me/calendarList?${form({ maxResults: '250', ...(pageToken ? { pageToken } : {}) })}`, { headers: auth(tokens) });
                for (const c of page.items ?? [])
                    out.push({ id: c.id, name: c.summaryOverride ?? c.summary ?? c.id, primary: c.primary === true, canEdit: c.accessRole === 'owner' || c.accessRole === 'writer' });
                pageToken = page.nextPageToken;
            } while (pageToken);
            return out;
        },
        async listChanges(tokens, calendarId, cursor, since) {
            const read = async (syncToken) => {
                const events = [];
                let pageToken;
                let next = null;
                do {
                    // A sync token cannot be combined with timeMin; the first read sets the window instead.
                    const params = { maxResults: '250', showDeleted: 'true', singleEvents: 'false' };
                    if (syncToken)
                        params.syncToken = syncToken;
                    else
                        params.timeMin = since.toISOString();
                    if (pageToken)
                        params.pageToken = pageToken;
                    const page = await callJson(fetchImpl, `${eventsUrl(calendarId)}?${form(params)}`, { headers: auth(tokens) });
                    for (const item of page.items ?? [])
                        events.push(fromGoogle(item));
                    pageToken = page.nextPageToken;
                    if (page.nextSyncToken)
                        next = page.nextSyncToken;
                } while (pageToken);
                return { events, cursor: next };
            };
            try {
                return { ...(await read(cursor)), fullResync: !cursor };
            }
            catch (error) {
                // 410 Gone: Google has expired the sync token. Start over with a full read.
                if (cursor && error instanceof ProviderError && error.status === 410)
                    return { ...(await read(null)), fullResync: true };
                throw error;
            }
        },
        async insert(tokens, calendarId, event) {
            return fromGoogle(await callJson(fetchImpl, `${eventsUrl(calendarId)}?sendUpdates=none`, { method: 'POST', headers: json(tokens), body: JSON.stringify(toGoogle(event)) }));
        },
        async patch(tokens, calendarId, id, event, etag) {
            return fromGoogle(await callJson(fetchImpl, `${eventsUrl(calendarId)}/${encodeURIComponent(id)}?sendUpdates=none`, { method: 'PATCH', headers: { ...json(tokens), ...(etag ? { 'If-Match': etag } : {}) }, body: JSON.stringify(toGoogle(event)) }));
        },
        async remove(tokens, calendarId, id) {
            try {
                await callJson(fetchImpl, `${eventsUrl(calendarId)}/${encodeURIComponent(id)}?sendUpdates=none`, { method: 'DELETE', headers: auth(tokens) });
            }
            catch (error) {
                // Already gone on Google's side is the result we wanted.
                if (error instanceof ProviderError && (error.status === 404 || error.status === 410))
                    return;
                throw error;
            }
        },
        /** Google names one occurrence of a series "<series id>_<original start in UTC>". */
        async occurrenceId(_tokens, _calendarId, seriesId, original, allDay, zone) {
            return `${seriesId}_${allDay ? localDate(original, zone).replace(/-/g, '') : original.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`;
        },
        async revoke(tokens) {
            await fetchImpl('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ token: tokens.refresh_token ?? tokens.access_token }) });
        },
    };
}
