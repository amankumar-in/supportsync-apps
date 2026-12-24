// Calendars that speak CalDAV (RFC 4791): Apple iCloud, Fastmail, Nextcloud and self-hosted servers. There is no sign-in page
// to send people to; they enter the server, their user name and an app password made on the provider's own site. The app
// password is stored encrypted and can be revoked there without changing the person's own password.
// Reading: every event file and its version tag (ETag) is listed, and only files whose tag changed are downloaded.
// NOT run against a live CalDAV account; tests cover it with a small fake server.
import { XMLParser } from 'fast-xml-parser';
import { randomUUID } from 'node:crypto';
import { badRequest } from '../../../lib/errors.js';
import { now } from '../../../lib/clock.js';
import { buildIcs, parseIcs, type IcsEvent, type ParsedIcsEvent } from '../ics.js';
import { assertPublicAddress } from '../../../lib/public-address.js';
import { fromLocal, isValidTimeZone, localKey, parseLocalKey, toLocal } from '../tz.js';
import { ProviderError, type CalendarAdapter, type ChangePage, type ExternalEvent, type ExternalEventInput, type Tokens } from './adapter.js';

export interface CaldavAccount { server: string; username: string; password: string }
type Http = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: 'manual' }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;
interface Answer { status: number; text: string; etag: string | null; url: string }

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, attributeNamePrefix: '@', processEntities: true, isArray: (name) => ['response', 'propstat', 'comp', 'privilege'].includes(name) });
const xml = (inner: string) => `<?xml version="1.0" encoding="utf-8"?>\n${inner}`;
const NS = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"';
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : v && typeof v === 'object' && '#text' in v ? String((v as { '#text': unknown })['#text']) : '');

/** The account travels in the same encrypted place as the other providers' tokens. */
export const caldavTokens = (a: CaldavAccount): Tokens => ({ access_token: a.password, refresh_token: null, expires_at: Number.MAX_SAFE_INTEGER, scope: JSON.stringify({ server: a.server, username: a.username }) });
const accountOf = (t: Tokens): CaldavAccount => { const s = JSON.parse(t.scope ?? '{}') as { server: string; username: string }; return { ...s, password: t.access_token }; };

/** One event in a file: a changed occurrence is named "<file>#<its original start>". */
const splitId = (id: string) => { const i = id.lastIndexOf('#'); return i < 0 ? { href: id, occurrence: null } : { href: id.slice(0, i), occurrence: id.slice(i + 1) }; };

function toExternal(e: ParsedIcsEvent, href: string, etag: string | null): ExternalEvent {
  const zone = e.timeZone && isValidTimeZone(e.timeZone) ? e.timeZone : 'UTC';
  const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const time = (d: Date | null) => (d ? { dateTime: d.toISOString(), timeZone: zone } : undefined);
  return {
    id: e.recurrenceId ? `${href}#${e.recurrenceId}` : href, etag, status: e.status === 'CANCELLED' ? 'cancelled' : e.status === 'TENTATIVE' ? 'tentative' : 'confirmed',
    title: e.title, description: e.description, location: e.location, start: e.allDay ? { date: e.startDate! } : time(e.start), end: e.allDay ? { date: nextDay(e.endDate ?? e.startDate!) } : time(e.end),
    recurrence: e.rrule ? [`RRULE:${e.rrule}`, ...e.exdates.map((k) => (e.allDay ? `EXDATE;VALUE=DATE:${k.slice(0, 8)}` : `EXDATE;TZID=${zone}:${k}`))] : null,
    uid: e.uid, recurringEventId: e.recurrenceId ? href : null,
    originalStart: e.recurrenceId ? (e.allDay ? { date: `${e.recurrenceId.slice(0, 4)}-${e.recurrenceId.slice(4, 6)}-${e.recurrenceId.slice(6, 8)}` } : { dateTime: fromLocal(parseLocalKey(e.recurrenceId), zone).toISOString(), timeZone: zone }) : null,
    showAs: e.transparent ? 'free' : 'busy', private: e.private, conferenceUrl: e.url && /^https:/i.test(e.url) ? e.url : null,
    attendees: e.attendees.map((a) => ({ email: a.email, name: a.name, rsvp: a.rsvp, optional: a.optional })),
  };
}

function toIcs(e: Partial<ExternalEventInput>, uid: string, original?: Date | null): IcsEvent {
  const zone = e.start?.timeZone && isValidTimeZone(e.start.timeZone) ? e.start.timeZone : 'UTC';
  const rule = e.recurrence?.find((l) => /^RRULE:/i.test(l));
  const exdates = (e.recurrence ?? []).filter((l) => /^EXDATE/i.test(l)).flatMap((l) => l.slice(l.indexOf(':') + 1).split(',')).map((v) => (/^\d{8}$/.test(v) ? `${v}T000000` : v));
  const at = (t?: { dateTime?: string; date?: string }) => new Date(t?.dateTime ?? `${t?.date}T00:00:00Z`);
  return {
    uid, title: e.title ?? 'Busy', description: e.description ?? null, location: e.location ?? null, start: at(e.start), end: at(e.end),
    allDay: e.start?.date ? { start: e.start.date, endExclusive: e.end?.date ?? e.start.date } : null, timeZone: zone, rrule: original ? null : rule ?? null, exdates: original ? [] : exdates,
    recurrenceId: original ?? null, status: e.status === 'tentative' ? 'TENTATIVE' : 'CONFIRMED', transparent: e.showAs === 'free', private: e.private === true, updatedAt: now(),
  };
}

const blocksOf = (ics: string) => ics.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n?/g) ?? [];
const isOccurrence = (block: string) => /^RECURRENCE-ID/m.test(block);

const zoneOf = (ics: string) => { const z = parseIcs(ics, 'UTC').find((e) => !e.recurrenceId)?.timeZone; return z && isValidTimeZone(z) ? z : 'UTC'; };
const isThis = (block: string, key: string, ics: string) => isOccurrence(block) && parseIcs(`BEGIN:VCALENDAR\r\n${block}END:VCALENDAR`, zoneOf(ics))[0]?.recurrenceId === key;
const exdateLine = (block: string, key: string) => (/^DTSTART;VALUE=DATE/m.test(block) ? `EXDATE;VALUE=DATE:${key.slice(0, 8)}` : `EXDATE;TZID=${zoneOf(`BEGIN:VCALENDAR\r\n${block}END:VCALENDAR`)}:${key}`);
const withoutExdate = (block: string, key: string) => block.replace(/^EXDATE([^:]*):(.+)\r?\n/gm, (_line, params: string, dates: string) => { const left = dates.trim().split(',').filter((d) => d !== key && d !== key.slice(0, 8)); return left.length ? `EXDATE${params}:${left.join(',')}\r\n` : ''; });

export interface CaldavAdapter extends CalendarAdapter { connect(account: CaldavAccount): Promise<{ tokens: Tokens; email: string }> }

export function caldavAdapter(fetchImpl: Http = fetch as unknown as Http, checkAddress: (url: string) => Promise<void> = assertPublicAddress): CaldavAdapter {
  async function call(account: CaldavAccount, url: string, method: string, body?: string, extra: Record<string, string> = {}): Promise<Answer> {
    let current = url;
    const origin = new URL(account.server).hostname;
    for (let hop = 0; hop < 5; hop++) {
      await checkAddress(current);
      // iCloud answers from a numbered host of the same company. The app password never goes to a different one.
      const host = new URL(current).hostname; const family = (h: string) => h.split('.').slice(-2).join('.');
      if (family(host) !== family(origin)) throw new ProviderError(502, 'The calendar server redirected to a different site.');
      const res = await fetchImpl(current, { method, redirect: 'manual', body, headers: { Authorization: `Basic ${Buffer.from(`${account.username}:${account.password}`).toString('base64')}`, 'User-Agent': 'SupportSync-Calendar/1.0', ...(body ? { 'Content-Type': method === 'PUT' ? 'text/calendar; charset=utf-8' : 'application/xml; charset=utf-8' } : {}), ...extra } });
      const next = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && next) { current = new URL(next, current).toString(); continue; }
      const text = await res.text();
      if (res.status >= 400) throw new ProviderError(res.status, `Calendar provider answered ${res.status}`, text.slice(0, 500));
      return { status: res.status, text, etag: res.headers.get('etag'), url: current };
    }
    throw new ProviderError(502, 'The calendar server redirects too many times.');
  }
  const read = (answer: Answer): Array<{ href: string; prop: Record<string, any> }> => {
    const doc = parser.parse(answer.text) as { multistatus?: { response?: Array<{ href: unknown; propstat?: Array<{ status?: unknown; prop?: Record<string, any> }> }> } };
    return (doc.multistatus?.response ?? []).map((r) => ({ href: new URL(str(r.href), answer.url).toString(), prop: Object.assign({}, ...(r.propstat ?? []).filter((p) => !p.status || / 2\d\d/.test(str(p.status))).map((p) => p.prop ?? {})) }));
  };
  const props = (account: CaldavAccount, url: string, depth: '0' | '1', wanted: string) => call(account, url, 'PROPFIND', xml(`<d:propfind ${NS}><d:prop>${wanted}</d:prop></d:propfind>`), { Depth: depth }).then(read);

  async function home(account: CaldavAccount): Promise<string> {
    const wanted = '<d:current-user-principal/><c:calendar-home-set/>';
    let first: Array<{ href: string; prop: Record<string, any> }>;
    try { first = await props(account, account.server, '0', wanted); }
    catch (error) {
      if (!(error instanceof ProviderError) || ![404, 405].includes(error.status)) throw error;
      first = await props(account, new URL('/.well-known/caldav', account.server).toString(), '0', wanted);
    }
    const direct = str(first[0]?.prop['calendar-home-set']?.href);
    if (direct) return new URL(direct, first[0]!.href).toString();
    const principal = str(first[0]?.prop['current-user-principal']?.href);
    if (!principal) return account.server;
    const second = await props(account, new URL(principal, first[0]!.href).toString(), '0', '<c:calendar-home-set/>');
    const set = str(second[0]?.prop['calendar-home-set']?.href);
    if (!set) throw new ProviderError(404, 'This server has no calendars for that user name.');
    return new URL(set, second[0]!.href).toString();
  }

  async function list(tokens: Tokens) {
    const account = accountOf(tokens);
    const found = await props(account, await home(account), '1', '<d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><d:current-user-privilege-set/>');
    return found.filter((r) => r.prop.resourcetype && typeof r.prop.resourcetype === 'object' && 'calendar' in r.prop.resourcetype)
      .filter((r) => { const set = r.prop['supported-calendar-component-set']?.comp as Array<{ '@name'?: string }> | undefined; return !set?.length || set.some((c) => c['@name'] === 'VEVENT'); })
      .map((r, i) => {
        const may = r.prop['current-user-privilege-set']?.privilege as Array<Record<string, unknown>> | undefined;
        return { id: r.href, name: str(r.prop.displayname) || 'Calendar', primary: i === 0, canEdit: !may?.length || may.some((p) => 'all' in p || 'write' in p || 'write-content' in p) };
      });
  }
  const file = async (account: CaldavAccount, href: string) => { const got = await call(account, href, 'GET', undefined, { Accept: 'text/calendar' }); return { ics: got.text, etag: got.etag }; };
  const uidOf = (ics: string) => parseIcs(ics, 'UTC')[0]?.uid ?? randomUUID();
  const write = async (account: CaldavAccount, href: string, blocks: string[], condition: Record<string, string>) => {
    const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SupportSync//Calendar//EN\r\nCALSCALE:GREGORIAN\r\n${blocks.map((b) => b.trimEnd()).join('\r\n')}\r\nEND:VCALENDAR\r\n`;
    const saved = await call(account, href, 'PUT', text, condition);
    // Some servers do not return the new tag; ask, so our own change is not read back as somebody else's.
    return saved.etag ?? (str((await props(account, href, '0', '<d:getetag/>'))[0]?.prop.getetag) || null);
  };
  const occurrenceDate = (key: string, zone: string) => fromLocal(parseLocalKey(key), zone);

  return {
    provider: 'caldav', configured: () => true, authUrl: () => { throw badRequest('Enter the server, user name and app password.'); }, exchangeCode: async () => { throw badRequest('Enter the server, user name and app password.'); }, refresh: async (t) => t,
    async connect(account) {
      const tokens = caldavTokens(account);
      try { if (!(await list(tokens)).length) throw badRequest('No calendars were found for that user name.'); }
      catch (error) {
        if (error instanceof ProviderError && [401, 403].includes(error.status)) throw badRequest('The server refused that user name and app password.');
        if (error instanceof ProviderError) throw badRequest('That server did not answer like a calendar server. Check the address.');
        throw error;
      }
      return { tokens, email: account.username };
    },
    listCalendars: list,
    async listChanges(tokens, calendarId, cursor, since): Promise<ChangePage> {
      const account = accountOf(tokens);
      const before = cursor ? (JSON.parse(cursor) as Record<string, string>) : {};
      const listed = (await props(account, calendarId, '1', '<d:getetag/><d:resourcetype/>')).filter((r) => r.prop.getetag && r.href !== calendarId && !(r.prop.resourcetype && typeof r.prop.resourcetype === 'object' && 'collection' in r.prop.resourcetype));
      const tags = Object.fromEntries(listed.map((r) => [r.href, str(r.prop.getetag)]));
      const changed = Object.keys(tags).filter((href) => before[href] !== tags[href]);
      const events: ExternalEvent[] = Object.keys(before).filter((href) => !(href in tags)).map((href) => ({ id: href, status: 'cancelled' as const }));
      for (let i = 0; i < changed.length; i += 50) {
        const body = xml(`<c:calendar-multiget ${NS}><d:prop><d:getetag/><c:calendar-data/></d:prop>${changed.slice(i, i + 50).map((h) => `<d:href>${escape(new URL(h).pathname)}</d:href>`).join('')}</c:calendar-multiget>`);
        for (const r of read(await call(account, calendarId, 'REPORT', body, { Depth: '1' }))) {
          const text = str(r.prop['calendar-data']);
          if (!text) continue;
          for (const e of parseIcs(text, 'UTC')) {
            const over = e.allDay ? new Date(`${e.endDate ?? e.startDate}T23:59:59Z`) : e.end ?? e.start!;
            if (over < since && !e.rrule) continue;
            events.push(toExternal(e, r.href, tags[r.href] ?? null));
          }
        }
      }
      return { events, cursor: JSON.stringify(tags), fullResync: !cursor };
    },
    async insert(tokens, calendarId, event) {
      const uid = `${randomUUID()}@supportsync`;
      const href = new URL(`${uid.split('@')[0]}.ics`, calendarId.endsWith('/') ? calendarId : `${calendarId}/`).toString();
      const etag = await write(accountOf(tokens), href, blocksOf(buildIcs([toIcs(event, uid)], { now: now() })), { 'If-None-Match': '*' });
      return { ...event, id: href, etag };
    },
    async patch(tokens, _calendarId, id, event, etag) {
      const account = accountOf(tokens); const { href, occurrence } = splitId(id);
      const have = await file(account, href); const uid = uidOf(have.ics); const blocks = blocksOf(have.ics);
      let next: string[];
      if (occurrence) {
        const zone = zoneOf(have.ics);
        const others = blocks.filter((b) => !isThis(b, occurrence, have.ics)).map((b) => (isOccurrence(b) ? b : withoutExdate(b, occurrence)));
        next = [...others, ...blocksOf(buildIcs([toIcs(event, uid, occurrenceDate(occurrence, zone))], { now: now() }))];
      } else {
        // Dates removed one at a time stay removed when the whole series is written again.
        const whole = toIcs(event, uid); const before = parseIcs(have.ics, 'UTC').find((e) => !e.recurrenceId);
        if (whole.rrule && before?.rrule) whole.exdates = [...new Set([...(whole.exdates ?? []), ...before.exdates])];
        next = [...blocksOf(buildIcs([whole], { now: now() })), ...blocks.filter(isOccurrence)];
      }
      const condition = etag ?? have.etag;
      return { ...(event as ExternalEventInput), id, etag: await write(account, href, next, condition ? { 'If-Match': condition } : {}) };
    },
    async remove(tokens, _calendarId, id) {
      const { href, occurrence } = splitId(id);
      const account = accountOf(tokens);
      try {
        if (occurrence) {
          // One date leaves the series: its own block goes and the series lists the date as removed.
          const have = await file(account, href);
          const blocks = blocksOf(have.ics).filter((b) => !isThis(b, occurrence, have.ics)).map((b) => (isOccurrence(b) ? b : b.replace(/END:VEVENT/, `${exdateLine(b, occurrence)}\r\nEND:VEVENT`)));
          await write(account, href, blocks, have.etag ? { 'If-Match': have.etag } : {});
          return;
        }
        await call(account, href, 'DELETE'); } catch (error) { if (error instanceof ProviderError && [404, 410].includes(error.status)) return; throw error; }
    },
    async occurrenceId(_tokens, _calendarId, seriesId, original, _allDay, zone) { return `${seriesId}#${localKey(toLocal(original, zone))}`; },
  };
}
