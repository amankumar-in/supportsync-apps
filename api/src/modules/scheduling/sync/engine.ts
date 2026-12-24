// Two-way sync between one SupportSync calendar and one outside calendar (Google or Microsoft 365).
// Pull: outside changes come in as private "busy" entries on the person's calendar.
// Push: SupportSync entries go out with the minimum necessary (appointments leave as "Appointment",
// without member names or notes) unless the person turned "send details" on for the connection.
// SupportSync stays the record for appointments: an edit made outside never moves an appointment. It becomes a proposed
// change that a person accepts or turns down (outside-changes.ts).
import { assertNotOff, switchedOff } from '../../platform-console/switches.js';
import { createHash } from 'node:crypto';
import { randomBytes } from 'node:crypto';
import { query } from '../../../db/client.js';
import { inAgency, openTags } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../../lib/errors.js';
import { createRecord, deleteRecord, updateRecord } from '../../../platform/engine.js';
import { ensurePersonalCalendar, neutralTitle, outsideDetailAllowed, publicBaseUrl, requireCalendar, titleOutside, schedulingSettings } from '../access.js';
import { isDvService } from '../../programs/services-list.js';
import { decryptSecret, encryptSecret, tokenKeyConfigured } from '../crypto.js';
import { findOccurrence, TABLE, type EventRow } from '../events.js';
import '../tables.js';
import { registerTables } from '../../../platform/ddl.js';
import { fromLocal, isValidTimeZone, localDate, localKey, parseLocalKey, toLocal } from '../tz.js';
import { audit } from '../../../platform/audit.js';
import { notifyUsers } from '../notify.js';
import { providerAllowed, type OutsideProvider } from '../outside-rules.js';
import { ProviderError, type CalendarAdapter, type ExternalEvent, type ExternalEventInput, type ExternalTime, type Tokens } from './adapter.js';
import { caldavAdapter, type CaldavAccount } from './caldav.js';
import { googleAdapter } from './google.js';
import { microsoftAdapter } from './microsoft.js';

const caldav = caldavAdapter();
export const adapters: Record<string, CalendarAdapter> = { google: googleAdapter(), microsoft: microsoftAdapter(), caldav };
const PROVIDER_NAMES: Record<string, string> = { google: 'Google Calendar', microsoft: 'Microsoft 365', caldav: 'Apple or CalDAV calendar' };
export const providerName = (provider: string) => PROVIDER_NAMES[provider] ?? provider;

/** A calendar that is only read: its entries come in as the person's private busy time. */
export interface ReadCalendar { id: string; name: string; cursor?: string | null }

export interface ConnectionRow {
  id: string; agency_id: string; user_id: string; provider: string; account_email: string | null; tokens_enc: string; calendar_id: string | null; external_calendar_id: string | null;
  direction: 'two_way' | 'import_only' | 'export_only'; push_details: boolean; sync_cursor: string | null; status: string; last_synced_at: Date | null; last_error: string | null; created_at: Date;
  external_name: string | null; read_calendars: ReadCalendar[] | null; failures: number; retry_at: Date | null; needs_sign_in: boolean;
}

export type ConnectionState = 'connected' | 'choose_calendar' | 'paused' | 'sign_in' | 'error';
const stateOf = (c: ConnectionRow): ConnectionState => (c.needs_sign_in ? 'sign_in' : c.status === 'paused' ? 'paused' : !c.external_calendar_id ? 'choose_calendar' : c.failures > 0 ? 'error' : 'connected');
export const connectionView = (c: ConnectionRow) => ({
  id: c.id, provider: c.provider, provider_name: providerName(c.provider), account_email: c.account_email, calendar_id: c.calendar_id, external_calendar_id: c.external_calendar_id, external_name: c.external_name,
  read_calendars: (c.read_calendars ?? []).map(({ id, name }) => ({ id, name })), direction: c.direction, push_details: c.push_details, state: stateOf(c), last_synced_at: c.last_synced_at, last_error: c.last_error, retry_at: c.failures > 0 ? c.retry_at : null,
});
const log = (ctx: Ctx, c: ConnectionRow, action: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: `calendar.${action}`, object: 'calendar_connection', recordId: c.id, recordLabel: providerName(c.provider), summary, ip: ctx.ip });

function assertAllowed(ctx: Ctx, provider: string): void {
  if (!providerAllowed(ctx.agency, ctx.role.key, provider as OutsideProvider)) throw forbidden(`Your agency does not allow connecting ${providerName(provider)}.`);
}

function adapterFor(provider: string): CalendarAdapter {
  const adapter = adapters[provider];
  if (!adapter) throw badRequest('Choose Google Calendar, Microsoft 365, or an Apple or CalDAV calendar.');
  if (!adapter.configured() || !tokenKeyConfigured()) throw badRequest(`Connecting ${providerName(provider)} is not set up on this server yet.`);
  return adapter;
}

registerTables(async () => {
  await query(`create table if not exists calendar_sync_link (
    connection_id uuid not null references calendar_connection(id) on delete cascade,
    event_id uuid not null,
    external_id text not null,
    etag text,
    synced_at timestamptz not null,
    primary key (connection_id, event_id)
  )`);
  await query(`create index if not exists calendar_sync_link_external_idx on calendar_sync_link (connection_id, external_id)`);
  // Which outside calendar the entry is in (empty means the connection's main one), and whether it waits for an answer.
  await query(`alter table calendar_sync_link add column if not exists external_calendar_id text, add column if not exists waiting boolean not null default false`);
  // A fingerprint of what the outside calendar has from us. `synced_at` is the version of our entry it came from. Empty: the outside entry may differ, so the next change goes out whatever it is.
  await query(`alter table calendar_sync_link add column if not exists sent text`);
});

export function providers(ctx: Ctx): Array<{ provider: string; name: string; available: boolean; allowed: boolean }> {
  return Object.keys(PROVIDER_NAMES).map((provider) => ({ provider, name: providerName(provider), available: adapters[provider]!.configured() && tokenKeyConfigured(), allowed: providerAllowed(ctx.agency, ctx.role.key, provider as OutsideProvider) }));
}

export async function listConnections(ctx: Ctx) {
  return (await query<ConnectionRow>(`select * from calendar_connection where agency_id = $1 and user_id = $2 order by created_at`, [ctx.agency.id, ctx.user.id])).map(connectionView);
}

/** Step 1 of connecting: where to send the person to give permission. */
export async function startConnect(ctx: Ctx, provider: string, redirectUri: string): Promise<{ url: string; state: string }> {
  assertAllowed(ctx, provider);
  const adapter = adapterFor(provider);
  const state = randomBytes(24).toString('base64url');
  await query(`delete from calendar_oauth_state where created_at < $1`, [new Date(now().getTime() - 3_600_000)]);
  await query(`insert into calendar_oauth_state (state, agency_id, user_id, provider, redirect_uri, created_at) values ($1,$2,$3,$4,$5,$6)`, [state, ctx.agency.id, ctx.user.id, provider, redirectUri, now()]);
  return { url: adapter.authUrl(state, redirectUri), state };
}

/** Step 2: the provider sent the person back with a code. Stores the tokens (encrypted) and lists their calendars. */
export async function finishConnect(ctx: Ctx, state: string, code: string) {
  const [pending] = await query<{ provider: string; redirect_uri: string }>(`delete from calendar_oauth_state where state = $1 and agency_id = $2 and user_id = $3 returning provider, redirect_uri`, [state, ctx.agency.id, ctx.user.id]);
  if (!pending) throw badRequest('This connection attempt has expired. Start again.');
  const adapter = adapterFor(pending.provider);
  const { tokens, email } = await adapter.exchangeCode(code, pending.redirect_uri);
  return connectAccount(ctx, pending.provider, adapter, tokens, email);
}

/** Apple iCloud and other CalDAV servers: the account is checked by listing its calendars before anything is kept. */
export async function connectCaldav(ctx: Ctx, account: CaldavAccount) {
  assertAllowed(ctx, 'caldav');
  adapterFor('caldav');
  const { tokens, email } = await caldav.connect(account);
  return connectAccount(ctx, 'caldav', caldav, tokens, email);
}

/** Keeps the account's access, encrypted. Signing in again to an account that is already here renews it and keeps its settings.
 *  A new account starts with its own main calendar chosen and with neutral entries, so it works without another step. */
async function connectAccount(ctx: Ctx, provider: string, adapter: CalendarAdapter, tokens: Tokens, email: string | null) {
  const calendars = await adapter.listCalendars(tokens);
  const [known] = await query<ConnectionRow>(`select * from calendar_connection where agency_id = $1 and user_id = $2 and provider = $3 and lower(account_email) = lower($4)`, [ctx.agency.id, ctx.user.id, provider, email]);
  if (known) {
    const [row] = await query<ConnectionRow>(`update calendar_connection set tokens_enc = $2, needs_sign_in = false, failures = 0, retry_at = null, last_error = null, updated_at = $3 where id = $1 returning *`, [known.id, encryptSecret(JSON.stringify(tokens)), now()]);
    await log(ctx, row!, 'reconnected', `Signed in again to ${email ?? 'the account'}`);
    return { connection: connectionView(row!), calendars };
  }
  const calendar = await ensurePersonalCalendar(ctx);
  const main = calendars.find((c) => c.primary && c.canEdit) ?? calendars.find((c) => c.canEdit) ?? calendars[0] ?? null;
  const [row] = await query<ConnectionRow>(
    `insert into calendar_connection (agency_id, user_id, provider, account_email, tokens_enc, calendar_id, external_calendar_id, external_name, direction, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) returning *`,
    [ctx.agency.id, ctx.user.id, provider, email, encryptSecret(JSON.stringify(tokens)), calendar.id, main?.id ?? null, main?.name ?? null, main && !main.canEdit ? 'import_only' : 'two_way', now()]);
  await log(ctx, row!, 'connected', `Connected ${email ?? 'an account'}`);
  return { connection: connectionView(row!), calendars };
}

async function ownConnection(ctx: Ctx, id: string): Promise<ConnectionRow> {
  const [row] = await query<ConnectionRow>(`select * from calendar_connection where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Calendar connection');
  return row;
}

async function freshTokens(connection: ConnectionRow, adapter: CalendarAdapter): Promise<Tokens> {
  let tokens = JSON.parse(decryptSecret(connection.tokens_enc)) as Tokens;
  if (tokens.expires_at < now().getTime() + 60_000) {
    tokens = await adapter.refresh(tokens);
    await query(`update calendar_connection set tokens_enc = $2, updated_at = $3 where id = $1`, [connection.id, encryptSecret(JSON.stringify(tokens)), now()]);
  }
  return tokens;
}

export async function externalCalendars(ctx: Ctx, id: string) {
  const connection = await ownConnection(ctx, id);
  const adapter = adapterFor(connection.provider);
  return adapter.listCalendars(await freshTokens(connection, adapter));
}

export interface ConnectionSettings { external_calendar_id?: string; read_calendar_ids?: string[]; direction?: ConnectionRow['direction']; push_details?: boolean; paused?: boolean }

export async function configureConnection(ctx: Ctx, id: string, input: ConnectionSettings) {
  const connection = await ownConnection(ctx, id);
  assertAllowed(ctx, connection.provider);
  const adapter = adapterFor(connection.provider);
  let main = connection.external_calendar_id; let name = connection.external_name; let extra = connection.read_calendars ?? []; let cursor = connection.sync_cursor;
  if (input.external_calendar_id || input.read_calendar_ids) {
    const known = await adapter.listCalendars(await freshTokens(connection, adapter));
    const find = (cid: string) => { const c = known.find((x) => x.id === cid); if (!c) throw badRequest('That calendar is no longer in the connected account. Choose another.'); return c; };
    if (input.external_calendar_id && input.external_calendar_id !== main) {
      const next = find(input.external_calendar_id);
      if (!next.canEdit && (input.direction ?? connection.direction) !== 'import_only') throw badRequest(`“${next.name}” is read-only in ${providerName(connection.provider)}. Choose another calendar, or choose “From ${providerName(connection.provider)} only”.`);
      if (main) await clearCalendar(connection, adapter, main, true);
      main = next.id; name = next.name; cursor = null;
    }
    if (input.read_calendar_ids) {
      const wanted = [...new Set(input.read_calendar_ids)].filter((cid) => cid !== main);
      for (const gone of extra.filter((c) => !wanted.includes(c.id))) await clearCalendar(connection, adapter, gone.id, false);
      extra = wanted.map((cid) => extra.find((c) => c.id === cid) ?? { id: cid, name: find(cid).name, cursor: null });
    } else extra = extra.filter((c) => c.id !== main);
  }
  const direction = input.direction ?? connection.direction;
  if (direction !== connection.direction && main) {
    // What the old direction left behind goes, so nothing out of date stays on either side.
    if (direction === 'import_only') await clearCalendar(connection, adapter, main, true, 'written');
    if (direction === 'export_only') { await clearCalendar(connection, adapter, main, false, 'read'); cursor = null; }
  }
  const [row] = await query<ConnectionRow>(
    `update calendar_connection set external_calendar_id = $2, external_name = $3, read_calendars = $4, direction = $5, push_details = $6, status = $7, sync_cursor = $8, failures = 0, retry_at = null, updated_at = $9 where id = $1 returning *`,
    [id, main, name, JSON.stringify(extra), direction, input.push_details ?? connection.push_details, input.paused === undefined ? connection.status : input.paused ? 'paused' : 'active', cursor, now()]);
  await log(ctx, row!, 'connection_changed', [direction !== connection.direction ? `Direction: ${direction.replace(/_/g, ' ')}` : null, main !== connection.external_calendar_id ? 'Main calendar changed' : null, input.read_calendar_ids ? `Reads ${extra.length} more` : null,
    input.push_details !== undefined ? `Titles and details ${input.push_details ? 'on' : 'off'}` : null, input.paused !== undefined ? (input.paused ? 'Paused' : 'Resumed') : null].filter(Boolean).join('. ') || 'No change');
  return connectionView(row!);
}

/** Takes one outside calendar out of a connection: the busy time read from it goes here, and the entries we wrote to it go there. */
async function clearCalendar(connection: ConnectionRow, adapter: CalendarAdapter, externalId: string, removeWritten: boolean, only?: 'read' | 'written'): Promise<{ left: number }> {
  const rows = await query<{ event_id: string; external_id: string; came_in: boolean }>(
    `select l.event_id, l.external_id, coalesce(e.external_source = $3, false) as came_in from calendar_sync_link l left join ${TABLE} e on e.id = l.event_id where l.connection_id = $1 and coalesce(l.external_calendar_id, $4) = $2`,
    [connection.id, externalId, connection.provider, connection.external_calendar_id]);
  const readIn = only === 'written' ? [] : rows.filter((r) => r.came_in); const written = only === 'read' ? [] : rows.filter((r) => !r.came_in);
  if (readIn.length) await query(`update ${TABLE} set deleted_at = $3, updated_at = $3 where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and kind <> 'appointment'`, [connection.agency_id, readIn.map((r) => r.event_id), now()]);
  let left = 0;
  if (removeWritten && written.length) {
    const tokens = await freshTokens(connection, adapter).catch(() => null);
    for (const w of written) { try { if (!tokens) throw new Error('No access'); await adapter.remove(tokens, externalId, w.external_id); } catch { left++; } }
  }
  await query(`delete from calendar_sync_link where connection_id = $1 and event_id = any($2::uuid[])`, [connection.id, [...readIn, ...written].map((r) => r.event_id)]);
  return { left };
}

/** Ends a connection: outside busy time leaves this calendar, our entries leave the outside one if the person wants, and the stored access is deleted. */
export async function disconnect(ctx: Ctx, id: string, removeWritten: boolean): Promise<{ left_outside: number }> {
  const connection = await ownConnection(ctx, id);
  const adapter = adapters[connection.provider]!;
  let left = 0;
  if (connection.external_calendar_id) left = (await clearCalendar(connection, adapter, connection.external_calendar_id, removeWritten)).left;
  for (const extra of connection.read_calendars ?? []) await clearCalendar(connection, adapter, extra.id, false);
  await adapter.revoke?.(JSON.parse(decryptSecret(connection.tokens_enc)) as Tokens).catch(() => undefined);
  await query(`delete from calendar_connection where id = $1`, [id]);
  await log(ctx, connection, 'disconnected', `Disconnected ${connection.account_email ?? 'an account'}${removeWritten ? '. Events created in the outside calendar were removed' : ''}${left ? `, except ${left}` : ''}`);
  return { left_outside: left };
}

// ---------- Mapping ----------

const instant = (t: ExternalTime | undefined | null, fallbackTz: string): Date | null => {
  if (!t) return null;
  if (t.dateTime) {
    if (/Z$|[+-]\d\d:\d\d$/.test(t.dateTime)) return new Date(t.dateTime);
    return fromLocal(parseLocalKey(t.dateTime), t.timeZone && isValidTimeZone(t.timeZone) ? t.timeZone : fallbackTz);
  }
  return t.date ? fromLocal(parseLocalKey(t.date), fallbackTz) : null;
};

/** An outside event as the fields of a SupportSync entry. */
export function externalToLocal(e: ExternalEvent, tz: string): Record<string, unknown> | null {
  if (!e.start || !e.end) return null;
  const zone = e.start.timeZone && isValidTimeZone(e.start.timeZone) ? e.start.timeZone : tz;
  const out: Record<string, unknown> = { title: e.title?.trim() || '(No title)', description: e.description ?? null, show_as: e.showAs ?? 'busy', time_zone: zone, address: e.location?.slice(0, 500) ?? null };
  if (e.start.date) {
    const lastDay = new Date(Date.parse(`${e.end.date ?? e.start.date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    Object.assign(out, { all_day: true, start_date: e.start.date, end_date: lastDay < e.start.date ? e.start.date : lastDay });
  } else {
    const start = instant(e.start, zone); const end = instant(e.end, zone);
    if (!start || !end) return null;
    Object.assign(out, { all_day: false, start_at: start.toISOString(), end_at: (end > start ? end : new Date(start.getTime() + 1_800_000)).toISOString() });
  }
  const rule = e.recurrence?.find((l) => /^RRULE:/i.test(l));
  out.rrule = rule ? rule.replace(/^RRULE:/i, '') : null;
  if (rule) {
    const exdates: string[] = [];
    for (const line of e.recurrence ?? []) {
      const m = /^EXDATE(?:;[^:]*)?:(.+)$/i.exec(line);
      if (!m) continue;
      for (const value of m[1]!.split(',')) {
        if (/^\d{8}$/.test(value)) exdates.push(`${value}T000000`);
        else if (value.endsWith('Z')) { const l = parseLocalKey(value); exdates.push(localKey(toLocal(new Date(Date.UTC(l.y, l.m - 1, l.d, l.h, l.mi, l.s)), zone))); }
        else exdates.push(localKey(parseLocalKey(value)));
      }
    }
    out.exdates = exdates;
  }
  if (e.conferenceUrl) out.telehealth_url = e.conferenceUrl;
  if (e.attendees?.length) out.attendees = e.attendees.slice(0, 100).map((a) => ({ type: 'guest', email: a.email, name: a.name ?? undefined, optional: a.optional === true, rsvp: a.rsvp ?? null }));
  return out;
}

/** A SupportSync entry as what is sent out. Without `details` (the person's own choice, and only where the agency allows it)
 *  an entry leaves as "Appointment" or "Busy" with its time and a link back that needs a sign-in: no member, program or
 *  service name, no notes and no address. A private entry is always "Busy". */
export function localToExternal(row: EventRow, agencyTz: string, details: boolean, link?: string | null): ExternalEventInput {
  const tz = row.time_zone || agencyTz;
  const appointment = row.kind === 'appointment';
  const isPrivate = row.visibility === 'private';
  if (isPrivate || isDvService(row.group_service) || (row.sensitive_tags as string[] | null)?.length) details = false;
  const title = details ? row.title : isPrivate && !appointment ? 'Busy' : neutralTitle(row);
  const out: ExternalEventInput = {
    status: row.status === 'requested' ? 'tentative' : 'confirmed', title, description: details ? String(row.description ?? '').replace(/<[^>]+>/g, '') || null : link ? `Open in SupportSync (sign-in needed): ${link}` : null,
    location: details ? (row.address as string | null) ?? null : null, showAs: row.show_as === 'free' ? 'free' : 'busy', private: isPrivate || (appointment && !details),
    start: row.all_day ? { date: localDate(row.start_at, tz) } : { dateTime: row.start_at.toISOString(), timeZone: tz },
    end: row.all_day ? { date: localDate(row.end_at, tz) } : { dateTime: row.end_at.toISOString(), timeZone: tz },
  };
  if (row.rrule) {
    out.recurrence = [`RRULE:${row.rrule}`];
    for (const key of row.exdates ?? []) out.recurrence.push(row.all_day ? `EXDATE;VALUE=DATE:${key.slice(0, 8)}` : `EXDATE;TZID=${tz}:${key}`);
  }
  return out;
}

// ---------- Sync ----------

export interface SyncResult { pulled: number; pushed: number; removed: number; skipped: number }

function userCtx(agency: AgencyRow, user: { id: string; name: string; email: string }): Ctx {
  return { user, agency, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'system', name: 'Calendar sync', record_access: 'own' }, permissions: new Set(), can: () => false, ip: '', userAgent: 'calendar-sync' };
}

export async function syncConnection(connection: ConnectionRow, adapter: CalendarAdapter = adapters[connection.provider]!): Promise<SyncResult> {
  const result: SyncResult = { pulled: 0, pushed: 0, removed: 0, skipped: 0 };
  if (!connection.calendar_id || !connection.external_calendar_id) return result;
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [connection.agency_id]);
  const [user] = await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [connection.user_id]);
  if (!agency || !user) return result;
  const ctx = userCtx(agency, user);
  const tokens = await freshTokens(connection, adapter);
  const externalCalendar = connection.external_calendar_id;
  const links = () => query<{ event_id: string; external_id: string; etag: string | null; synced_at: Date; external_calendar_id: string | null; waiting: boolean; sent: string | null }>(`select event_id, external_id, etag, synced_at, external_calendar_id, waiting, sent from calendar_sync_link where connection_id = $1`, [connection.id]);
  const bodyOf = (row: EventRow) => localToExternal(row, agency.timezone, connection.push_details && outsideDetailAllowed(agency), `${publicBaseUrl()}/calendar/day/${localDate(row.start_at, row.time_zone || agency.timezone)}`);
  const print = (row: EventRow) => createHash('sha256').update(JSON.stringify(bodyOf(row))).digest('hex');
  const link = async (row: EventRow, externalId: string, etag: string | null | undefined, from: string, same: boolean) => {
    await query(`insert into calendar_sync_link (connection_id, event_id, external_id, etag, synced_at, external_calendar_id, sent) values ($1,$2,$3,$4,$5,$6,$7)
                 on conflict (connection_id, event_id) do update set external_id = excluded.external_id, etag = excluded.etag, synced_at = excluded.synced_at, waiting = false, sent = excluded.sent`, [connection.id, row.id, externalId, etag ?? null, row.updated_at, from, same ? print(row) : null]);
  };
  const localRow = async (id: string) => (await query<EventRow>(`select * from ${TABLE} where id = $1 and agency_id = $2`, [id, agency.id]))[0] ?? null;
  /** An appointment was moved or deleted outside. It stays as it is here; the staff member is asked. `occurrence` names one visit of a series. */
  const propose = async (row: EventRow, kind: 'moved' | 'deleted', times?: { start: Date; end: Date }, occurrence = '') => {
    if (['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'completed', 'no_show'].includes(row.status) || (!row.rrule && row.end_at < now())) return;
    const [made] = await query<{ fresh: boolean }>(
      `insert into calendar_outside_change (agency_id, connection_id, event_id, kind, start_at, end_at, created_at, occurrence) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (connection_id, event_id, occurrence) where status = 'open' do update set kind = excluded.kind, start_at = excluded.start_at, end_at = excluded.end_at returning (xmax = 0) as fresh`,
      [agency.id, connection.id, row.id, kind, times?.start ?? null, times?.end ?? null, now(), occurrence]);
    if (!occurrence) await query(`update calendar_sync_link set waiting = true where connection_id = $1 and event_id = $2`, [connection.id, row.id]);
    if (made?.fresh) await notifyUsers(agency.id, [user.id], { event: 'calendar.outside', title: kind === 'moved' ? `An appointment was moved in ${providerName(connection.provider)}` : `An appointment was deleted in ${providerName(connection.provider)}`, body: 'It has not changed in SupportSync. Accept or decline the change.', link: '/approvals?tab=scheduling&list=outside' });
  };
  const withdraw = (eventId: string, occurrence = '') => query(`update calendar_outside_change set status = 'withdrawn', answered_at = $4 where connection_id = $1 and event_id = $2 and occurrence = $3 and status = 'open'`, [connection.id, eventId, occurrence, now()]);
  /** One visit of an appointment series was changed or deleted outside. */
  const proposeVisit = async (master: EventRow, original: Date, change: { start: Date; end: Date } | null) => {
    const key = localKey(toLocal(original, master.time_zone || agency.timezone));
    const [own] = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and series_id = $2 and original_start = $3 and deleted_at is null`, [agency.id, master.id, original]);
    const now_ = own ? { start: own.start_at, end: own.end_at } : findOccurrence(master, key, agency.timezone);
    if (!now_ || now_.end < now() || (!own && (master.exdates ?? []).includes(key))) return;
    if (change && change.start.getTime() === now_.start.getTime() && change.end.getTime() === now_.end.getTime()) { await withdraw(own?.id ?? master.id, own ? '' : key); return; }
    if (own) await propose(own, change ? 'moved' : 'deleted', change ?? undefined);
    else await propose(master, change ? 'moved' : 'deleted', change ?? undefined, key);
  };

  // ----- Pull -----
  const readFrom = [...(connection.direction !== 'export_only' ? [{ id: externalCalendar, cursor: connection.sync_cursor, main: true }] : []), ...(connection.read_calendars ?? []).map((c) => ({ id: c.id, cursor: c.cursor ?? null, main: false }))];
  for (const source of readFrom) {
    const page = await adapter.listChanges(tokens, source.id, source.cursor, new Date(now().getTime() - 30 * 86_400_000));
    const byExternal = new Map((await links()).filter((l) => (l.external_calendar_id ?? externalCalendar) === source.id).map((l) => [l.external_id, l]));
    // Series first, so their changed occurrences can find them.
    // A file calendar (CalDAV) lists a series whole: a changed occurrence that is no longer in its file went back to normal, or went with the series.
    const listed = new Set(page.events.map((e) => e.id)); const whole = new Set(page.events.filter((e) => !e.recurringEventId).map((e) => e.id));
    const reverted = adapter.provider === 'caldav' ? [...byExternal.keys()].filter((id) => id.includes('#') && whole.has(id.slice(0, id.lastIndexOf('#'))) && !listed.has(id)) : [];
    const dropped = new Set(reverted);
    const ordered = [...page.events, ...reverted.map((id): ExternalEvent => ({ id, status: 'cancelled' }))].sort((a, b) => Number(Boolean(a.recurringEventId)) - Number(Boolean(b.recurringEventId)));
    const changedOutside = `Changed outside, in ${providerName(connection.provider)}`;
    for (const e of ordered) {
      const known = byExternal.get(e.id);
      const existing = known ? await localRow(known.event_id) : null;
      if (known && e.etag && known.etag === e.etag) continue;
      const ours = Boolean(existing) && existing!.external_source !== adapter.provider;
      try {
        if (e.status === 'cancelled') {
          if (existing && !existing.deleted_at && existing.kind === 'appointment') { await propose(existing, 'deleted'); result.skipped++; continue; }
          if (existing && !existing.deleted_at) {
            await deleteRecord(ctx, 'calendar_event', existing.id, { system: true, reason: `Deleted outside, in ${providerName(connection.provider)}` }); result.removed++;
            // A series goes with its changed occurrences.
            if (existing.rrule) for (const o of await query<{ id: string }>(`select id from ${TABLE} where agency_id = $1 and series_id = $2 and deleted_at is null`, [agency.id, existing.id])) await deleteRecord(ctx, 'calendar_event', o.id, { system: true, reason: `Deleted outside, in ${providerName(connection.provider)}` });
          }
          const seriesId = existing?.series_id ?? (e.recurringEventId ? byExternal.get(e.recurringEventId)?.event_id : undefined);
          const master = seriesId && !dropped.has(e.id) ? await localRow(seriesId) : null;
          const original = existing?.original_start ?? instant(e.originalStart, master?.time_zone || agency.timezone);
          if (master?.rrule && !master.deleted_at && original) {
            // One occurrence was deleted outside: that date goes here too, or is asked about when it is a visit.
            const key = localKey(toLocal(original, master.time_zone || agency.timezone));
            if (master.kind === 'appointment') { await proposeVisit(master, original, null); result.skipped++; }
            else if (!(master.exdates ?? []).includes(key)) { await updateRecord(ctx, 'calendar_event', master.id, { exdates: [...(master.exdates ?? []), key] }, { system: true, reason: changedOutside }); if (!existing) result.removed++; }
          }
          if (known) await query(`delete from calendar_sync_link where connection_id = $1 and event_id = $2`, [connection.id, known.event_id]);
          continue;
        }
        const fields = externalToLocal(e, agency.timezone);
        if (!fields) { result.skipped++; continue; }
        if (existing && !existing.deleted_at) {
          const start = fields.all_day ? null : new Date(String(fields.start_at)); const end = fields.all_day ? null : new Date(String(fields.end_at));
          if (existing.kind === 'appointment') {
            // Our own newer change has yet to go out, and will replace what is outside.
            if (existing.updated_at > known!.synced_at) { await query(`update calendar_sync_link set etag = $3 where connection_id = $1 and event_id = $2`, [connection.id, existing.id, e.etag ?? null]); result.skipped++; continue; }
            await link(existing, e.id, e.etag, source.id, false);
            // Only a different time matters.
            if (start && end && (start.getTime() !== existing.start_at.getTime() || end.getTime() !== existing.end_at.getTime())) await propose(existing, 'moved', { start, end });
            else if (known!.waiting) await withdraw(existing.id);
            if (existing.rrule) for (const key of ((fields.exdates as string[] | undefined) ?? []).filter((k) => !(existing.exdates ?? []).includes(k))) await proposeVisit(existing, fromLocal(parseLocalKey(key), existing.time_zone || agency.timezone), null);
            result.skipped++; continue;
          }
          // Our own entry went out as "Busy" with no details, so only its time and dates come back, never that title.
          const taken = ours && !(connection.push_details && outsideDetailAllowed(agency) && !(existing.sensitive_tags as string[] | null)?.length) ? Object.fromEntries(Object.entries(fields).filter(([k]) => ['all_day', 'start_at', 'end_at', 'start_date', 'end_date', 'rrule', 'exdates'].includes(k))) : ours ? Object.fromEntries(Object.entries(fields).filter(([k]) => !['attendees', 'telehealth_url', 'time_zone'].includes(k))) : fields;
          await updateRecord(ctx, 'calendar_event', existing.id, taken, { system: true, reason: changedOutside });
          await link((await localRow(existing.id))!, e.id, e.etag, source.id, true);
        } else {
          // A meeting this person was invited to here arrives in their outside calendar by the invitation: it stays one entry.
          if (e.uid && (await query(`select 1 from ${TABLE} where agency_id = $1 and deleted_at is null and (ics_uid = $2 or id::text || '@supportsync' = $2) and (staff_id = $3 or attendees @> $4::jsonb) limit 1`,
            [agency.id, e.uid, user.id, JSON.stringify([{ user_id: user.id }])])).length) { result.skipped++; continue; }
          const extra: Record<string, unknown> = {};
          if (e.recurringEventId) {
            const series = byExternal.get(e.recurringEventId);
            const original = instant(e.originalStart, agency.timezone);
            if (!series || !original) { result.skipped++; continue; }
            const master = await localRow(series.event_id);
            if (master?.kind === 'appointment') { if (!fields.all_day) await proposeVisit(master, original, { start: new Date(String(fields.start_at)), end: new Date(String(fields.end_at)) }); result.skipped++; continue; }
            Object.assign(extra, { series_id: series.event_id, original_start: original.toISOString(), rrule: null });
            if (master && master.external_source !== adapter.provider) { fields.title = titleOutside(master); delete fields.description; }
            delete fields.exdates;
          }
          const created = await createRecord(ctx, 'calendar_event', {
            ...fields, ...extra, kind: 'event', calendar_id: connection.calendar_id, staff_id: user.id, organizer_id: user.id, owner_id: user.id, status: 'scheduled',
            visibility: 'private', use_default_reminders: false, external_source: adapter.provider, external_id: e.id, external_etag: e.etag ?? null,
          }, { system: true });
          await link((await localRow(created.id))!, e.id, e.etag, source.id, true);
          byExternal.set(e.id, { event_id: created.id, external_id: e.id, etag: e.etag ?? null, synced_at: now(), external_calendar_id: source.id, waiting: false, sent: null });
        }
        result.pulled++;
      } catch (error) {
        console.error('Calendar sync: couldn’t import an outside event', adapter.provider, (error as Error).message);
        result.skipped++;
      }
    }
    if (page.cursor && source.main) await query(`update calendar_connection set sync_cursor = $2 where id = $1`, [connection.id, page.cursor]);
    else if (page.cursor) {
      connection.read_calendars = (connection.read_calendars ?? []).map((c) => (c.id === source.id ? { ...c, cursor: page.cursor } : c));
      await query(`update calendar_connection set read_calendars = $2 where id = $1`, [connection.id, JSON.stringify(connection.read_calendars)]);
    }
  }

  // ----- Push -----
  if (connection.direction !== 'import_only') {
    const linked = new Map((await links()).map((l) => [l.event_id, l]));
    const rows = await query<EventRow>(
      `select t.* from ${TABLE} t where t.agency_id = $1 and t.calendar_id = $2 and coalesce(t.external_source, '') not in ('ical') and (t.end_at > $3 or t.rrule is not null or t.updated_at > $3) order by (t.series_id is not null), t.start_at`,
      [agency.id, connection.calendar_id, new Date(now().getTime() - 30 * 86_400_000)]);
    for (const row of rows) {
      const known = linked.get(row.id);
      const gone = Boolean(row.deleted_at) || ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(row.status);
      try {
        if (gone) {
          if (known?.etag === 'removed') continue;
          if (row.series_id && row.original_start && !row.deleted_at) {
            // One visit of a series was cancelled here: it leaves the outside series. The link stays so this happens once.
            const series = linked.get(row.series_id);
            const master = series ? await localRow(row.series_id) : null; const from = known?.external_calendar_id ?? externalCalendar;
            const id = known?.external_id ?? (series && row.original_start > now() && await adapter.occurrenceId?.(tokens, from, series.external_id, row.original_start, master?.all_day === true, master?.time_zone || agency.timezone));
            if (id) { await adapter.remove(tokens, from, id); await link(row, id, 'removed', from, false); result.removed++; }
            continue;
          }
          if (known) { await adapter.remove(tokens, known.external_calendar_id ?? externalCalendar, known.external_id); await query(`delete from calendar_sync_link where connection_id = $1 and event_id = $2`, [connection.id, row.id]); result.removed++; }
          continue;
        }
        // Saved again here, with nothing that the outside calendar shows: it is not sent a second time.
        if (known?.sent && row.updated_at > known.synced_at && known.sent === print(row)) { await query(`update calendar_sync_link set synced_at = $3 where connection_id = $1 and event_id = $2`, [connection.id, row.id, row.updated_at]); continue; }
        // Waiting for a person to answer a change made outside: nothing is written over it, until someone changes the entry here.
        if (known?.waiting && !gone) {
          if (row.updated_at <= known.synced_at) continue;
          await withdraw(row.id);
        }
        if (known && row.updated_at <= known.synced_at) continue;
        // Entries that came from the outside calendar are only sent back when they were changed here.
        if (!known && row.external_source === adapter.provider) continue;
        const body = bodyOf(row);
        const target = known?.external_calendar_id ?? externalCalendar;
        if (row.series_id && row.original_start) {
          const series = linked.get(row.series_id);
          const master = series ? await localRow(row.series_id) : null;
          const id = known?.external_id ?? (series && await adapter.occurrenceId?.(tokens, target, series.external_id, row.original_start, master?.all_day === true, master?.time_zone || agency.timezone));
          // The occurrence is gone outside for good (Microsoft cannot bring one back), so the visit goes out as an entry of its own.
          if (!id && !series) { result.skipped++; continue; }
          const saved = id ? await adapter.patch(tokens, target, id, { ...body, recurrence: undefined }) : await adapter.insert(tokens, target, { ...body, recurrence: undefined });
          await link(row, saved.id, saved.etag, target, true);
        } else {
          const saved = known ? await adapter.patch(tokens, target, known.external_id, body) : await adapter.insert(tokens, externalCalendar, body);
          await link(row, saved.id, saved.etag, target, true);
          linked.set(row.id, { event_id: row.id, external_id: saved.id, etag: saved.etag ?? null, synced_at: row.updated_at, external_calendar_id: target, waiting: false, sent: null });
          if (row.rrule && adapter.removedDatesApart) {
            const zone = row.time_zone || agency.timezone;
            for (const key of row.exdates ?? []) {
              const original = fromLocal(parseLocalKey(key), zone);
              if (original < now()) continue;
              const id = await adapter.occurrenceId?.(tokens, target, saved.id, original, row.all_day === true, zone);
              if (id) await adapter.remove(tokens, target, id);
            }
          }
        }
        result.pushed++;
      } catch (error) {
        console.error('Calendar sync: couldn’t export an event', adapter.provider, (error as Error).message);
        result.skipped++;
      }
    }
  }
  await query(`update calendar_connection set last_synced_at = $2, last_error = null, failures = 0, retry_at = null, needs_sign_in = false, updated_at = $2 where id = $1`, [connection.id, now()]);
  return result;
}

const signInRefused = (error: unknown) => error instanceof ProviderError && (error.status === 401 || (error.status === 400 && /invalid_grant|interaction_required/.test(JSON.stringify(error.body ?? ''))));

/** A run that failed: nothing here is lost or changed. The next try waits longer each time; a refused sign-in waits for the person, who is told once. */
async function recordFailure(connection: ConnectionRow, error: unknown): Promise<string> {
  const signIn = signInRefused(error); const name = providerName(connection.provider);
  const message = signIn ? `${name} refused the sign-in. Sign in again.` : error instanceof ProviderError ? `${name} did not answer as expected (${error.status}).` : `${name} could not be reached.`;
  console.error('Calendar sync failed', connection.provider, (error as Error).message);
  const minutes = Math.min(360, 2 ** (Number(connection.failures) + 1));
  await query(`update calendar_connection set last_error = $2, failures = failures + 1, retry_at = $3, needs_sign_in = $4, updated_at = $5 where id = $1`, [connection.id, message, new Date(now().getTime() + minutes * 60_000), signIn || connection.needs_sign_in, now()]);
  if (signIn && !connection.needs_sign_in) await notifyUsers(connection.agency_id, [connection.user_id], { event: 'calendar.outside', title: `Sign in to ${name} again`, body: 'Your calendars have stopped syncing.', link: '/settings/accounts' });
  return message;
}

export async function syncNow(ctx: Ctx, id: string): Promise<SyncResult> {
  const connection = await ownConnection(ctx, id);
  assertAllowed(ctx, connection.provider);
  adapterFor(connection.provider);
  if (!connection.external_calendar_id) throw badRequest('Choose a calendar first.'); await assertNotOff('calendars', connection.agency_id);
  try { return await openTags('calendar', () => syncConnection(connection)); }
  catch (error) { throw badRequest(await recordFailure(connection, error)); }
}

/** Called by the background job: every active connection that is due, where the agency still allows the provider. */
export async function syncAll(use: Record<string, CalendarAdapter> = adapters): Promise<number> {
  if (!tokenKeyConfigured()) return 0;
  const connections = await query<ConnectionRow & { settings: Record<string, unknown>; role_key: string | null }>(
    `select c.*, a.settings, r.key as role_key from calendar_connection c join agency a on a.id = c.agency_id and a.status <> 'suspended' join membership m on m.agency_id = c.agency_id and m.user_id = c.user_id and m.status = 'active' left join role r on r.id = m.role_id
      where c.status = 'active' and not c.needs_sign_in and c.calendar_id is not null and c.external_calendar_id is not null and (c.retry_at is null or c.retry_at <= $1)`, [now()]);
  let done = 0;
  for (const connection of connections) {
    const adapter = use[connection.provider];
    // The job runs every two minutes; an agency may ask for a longer time between two exchanges.
    const wait = schedulingSettings({ settings: connection.settings }).sync_minutes * 60_000;
    if (connection.last_synced_at && now().getTime() - new Date(connection.last_synced_at).getTime() < wait - 60_000) continue;
    if (await switchedOff('calendars', connection.agency_id)) continue;
    if (!adapter?.configured() || !providerAllowed({ settings: connection.settings }, connection.role_key ?? '', connection.provider as OutsideProvider)) continue;
    await inAgency(connection.agency_id, async () => { try { await syncConnection(connection, adapter); done++; } catch (error) { await recordFailure(connection, error); } });
  }
  return done;
}

/** Every outside connection in the agency, for an administrator. No access details and no calendar contents. */
export async function agencyConnections(ctx: Ctx) {
  const rows = await query<ConnectionRow & { person: string }>(`select c.*, u.name as person from calendar_connection c join "user" u on u.id = c.user_id where c.agency_id = $1 order by u.name, c.created_at`, [ctx.agency.id]);
  return rows.map((c) => { const v = connectionView(c); return { id: v.id, person: c.person, provider_name: v.provider_name, account_email: v.account_email, direction: v.direction, push_details: v.push_details, state: v.state, last_synced_at: v.last_synced_at, connected_at: c.created_at }; });
}
