// Two-way sync between one SupportSync calendar and one outside calendar (Google or Microsoft 365).
// Pull: outside changes come in as private "busy" entries on the person's calendar.
// Push: SupportSync entries go out with the minimum necessary (appointments leave as "Appointment",
// without member names or notes) unless the person turned "send details" on for the connection.
// SupportSync stays the record for appointments: an edit made outside never moves an appointment.
import { randomBytes } from 'node:crypto';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../../lib/context.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { createRecord, deleteRecord, updateRecord } from '../../../platform/engine.js';
import { ensurePersonalCalendar, neutralTitle, outsideDetailAllowed, publicBaseUrl, requireCalendar } from '../access.js';
import { decryptSecret, encryptSecret, tokenKeyConfigured } from '../crypto.js';
import { TABLE, type EventRow } from '../events.js';
import { ensureSchedulingTables } from '../tables.js';
import { fromLocal, isValidTimeZone, localDate, localKey, parseLocalKey, toLocal } from '../tz.js';
import type { CalendarAdapter, ExternalEvent, ExternalEventInput, ExternalTime, Tokens } from './adapter.js';
import { googleAdapter } from './google.js';
import { microsoftAdapter } from './microsoft.js';

export const adapters: Record<string, CalendarAdapter> = { google: googleAdapter(), microsoft: microsoftAdapter() };

export interface ConnectionRow {
  id: string; agency_id: string; user_id: string; provider: string; account_email: string | null; tokens_enc: string; calendar_id: string | null; external_calendar_id: string | null;
  direction: 'two_way' | 'import_only' | 'export_only'; push_details: boolean; sync_cursor: string | null; status: string; last_synced_at: Date | null; last_error: string | null; created_at: Date;
}

const publicView = (c: ConnectionRow) => ({ id: c.id, provider: c.provider, account_email: c.account_email, calendar_id: c.calendar_id, external_calendar_id: c.external_calendar_id, direction: c.direction, push_details: c.push_details, status: c.status, last_synced_at: c.last_synced_at, last_error: c.last_error });

function adapterFor(provider: string): CalendarAdapter {
  const adapter = adapters[provider];
  if (!adapter) throw badRequest('Choose Google Calendar or Microsoft 365.');
  if (!adapter.configured() || !tokenKeyConfigured()) throw badRequest(`Connecting ${provider === 'google' ? 'Google Calendar' : 'Microsoft 365'} is not set up on this server yet.`);
  return adapter;
}

async function ensureLinkTable(): Promise<void> {
  await ensureSchedulingTables();
  await query(`create table if not exists calendar_sync_link (
    connection_id uuid not null references calendar_connection(id) on delete cascade,
    event_id uuid not null,
    external_id text not null,
    etag text,
    synced_at timestamptz not null,
    primary key (connection_id, event_id)
  )`);
  await query(`create index if not exists calendar_sync_link_external_idx on calendar_sync_link (connection_id, external_id)`);
}

export function providers(): Array<{ provider: string; name: string; available: boolean }> {
  return [{ provider: 'google', name: 'Google Calendar' }, { provider: 'microsoft', name: 'Microsoft 365 / Outlook' }].map((p) => ({ ...p, available: adapters[p.provider]!.configured() && tokenKeyConfigured() }));
}

export async function listConnections(ctx: Ctx) {
  await ensureLinkTable();
  return (await query<ConnectionRow>(`select * from calendar_connection where agency_id = $1 and user_id = $2 order by created_at`, [ctx.agency.id, ctx.user.id])).map(publicView);
}

/** Step 1 of connecting: where to send the person to give permission. */
export async function startConnect(ctx: Ctx, provider: string, redirectUri: string): Promise<{ url: string; state: string }> {
  const adapter = adapterFor(provider);
  await ensureLinkTable();
  const state = randomBytes(24).toString('base64url');
  await query(`delete from calendar_oauth_state where created_at < $1`, [new Date(now().getTime() - 3_600_000)]);
  await query(`insert into calendar_oauth_state (state, agency_id, user_id, provider, redirect_uri, created_at) values ($1,$2,$3,$4,$5,$6)`, [state, ctx.agency.id, ctx.user.id, provider, redirectUri, now()]);
  return { url: adapter.authUrl(state, redirectUri), state };
}

/** Step 2: the provider sent the person back with a code. Stores the tokens (encrypted) and lists their calendars. */
export async function finishConnect(ctx: Ctx, state: string, code: string) {
  await ensureLinkTable();
  const [pending] = await query<{ provider: string; redirect_uri: string }>(`delete from calendar_oauth_state where state = $1 and agency_id = $2 and user_id = $3 returning provider, redirect_uri`, [state, ctx.agency.id, ctx.user.id]);
  if (!pending) throw badRequest('This connection attempt has expired. Start again.');
  const adapter = adapterFor(pending.provider);
  const { tokens, email } = await adapter.exchangeCode(code, pending.redirect_uri);
  const calendar = await ensurePersonalCalendar(ctx);
  const [row] = await query<ConnectionRow>(
    `insert into calendar_connection (agency_id, user_id, provider, account_email, tokens_enc, calendar_id, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7) returning *`,
    [ctx.agency.id, ctx.user.id, pending.provider, email, encryptSecret(JSON.stringify(tokens)), calendar.id, now()]);
  return { connection: publicView(row!), calendars: await adapter.listCalendars(tokens) };
}

async function ownConnection(ctx: Ctx, id: string): Promise<ConnectionRow> {
  await ensureLinkTable();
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

export async function configureConnection(ctx: Ctx, id: string, input: { external_calendar_id?: string; calendar_id?: string; direction?: string; push_details?: boolean; status?: string }) {
  const connection = await ownConnection(ctx, id);
  if (input.calendar_id) await requireCalendar(ctx, input.calendar_id, 'edit');
  if (input.direction && !['two_way', 'import_only', 'export_only'].includes(input.direction)) throw badRequest('Choose how the calendars sync.');
  const changedTarget = (input.external_calendar_id && input.external_calendar_id !== connection.external_calendar_id) || (input.calendar_id && input.calendar_id !== connection.calendar_id);
  const [row] = await query<ConnectionRow>(
    `update calendar_connection set external_calendar_id = $2, calendar_id = $3, direction = $4, push_details = $5, status = $6, sync_cursor = $7, updated_at = $8 where id = $1 returning *`,
    [id, input.external_calendar_id ?? connection.external_calendar_id, input.calendar_id ?? connection.calendar_id, input.direction ?? connection.direction, input.push_details ?? connection.push_details,
      input.status === 'paused' ? 'paused' : input.status === 'active' ? 'active' : connection.status, changedTarget ? null : connection.sync_cursor, now()]);
  return publicView(row!);
}

export async function disconnect(ctx: Ctx, id: string, removeImported: boolean): Promise<void> {
  const connection = await ownConnection(ctx, id);
  if (removeImported && connection.calendar_id) {
    await query(`update ${TABLE} set deleted_at = $3, updated_at = $3 where agency_id = $1 and calendar_id = $2 and external_source = $4 and deleted_at is null and id in (select event_id from calendar_sync_link where connection_id = $5)`,
      [connection.agency_id, connection.calendar_id, now(), connection.provider, connection.id]);
  }
  await query(`delete from calendar_connection where id = $1`, [id]);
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
  if (isPrivate) details = false;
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

/** Google names one occurrence of a series "<series id>_<original start in UTC>". */
const googleInstanceId = (seriesExternalId: string, original: Date, allDay: boolean, tz: string) =>
  `${seriesExternalId}_${allDay ? localDate(original, tz).replace(/-/g, '') : original.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`;

// ---------- Sync ----------

export interface SyncResult { pulled: number; pushed: number; removed: number; skipped: number }

function userCtx(agency: AgencyRow, user: { id: string; name: string; email: string }): Ctx {
  return { user, agency, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'system', name: 'Calendar sync', record_access: 'own' }, permissions: new Set(), can: () => false, ip: '', userAgent: 'calendar-sync' };
}

export async function syncConnection(connection: ConnectionRow, adapter: CalendarAdapter = adapters[connection.provider]!): Promise<SyncResult> {
  await ensureLinkTable();
  const result: SyncResult = { pulled: 0, pushed: 0, removed: 0, skipped: 0 };
  if (!connection.calendar_id || !connection.external_calendar_id) return result;
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [connection.agency_id]);
  const [user] = await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = $1`, [connection.user_id]);
  if (!agency || !user) return result;
  const ctx = userCtx(agency, user);
  const tokens = await freshTokens(connection, adapter);
  const externalCalendar = connection.external_calendar_id;
  const links = () => query<{ event_id: string; external_id: string; etag: string | null; synced_at: Date }>(`select event_id, external_id, etag, synced_at from calendar_sync_link where connection_id = $1`, [connection.id]);
  const link = async (eventId: string, externalId: string, etag: string | null | undefined) => {
    await query(`insert into calendar_sync_link (connection_id, event_id, external_id, etag, synced_at) values ($1,$2,$3,$4,$5)
                 on conflict (connection_id, event_id) do update set external_id = excluded.external_id, etag = excluded.etag, synced_at = excluded.synced_at`, [connection.id, eventId, externalId, etag ?? null, new Date(now().getTime() + 1000)]);
  };
  const localRow = async (id: string) => (await query<EventRow>(`select * from ${TABLE} where id = $1 and agency_id = $2`, [id, agency.id]))[0] ?? null;

  // ----- Pull -----
  if (connection.direction !== 'export_only') {
    const page = await adapter.listChanges(tokens, externalCalendar, connection.sync_cursor, new Date(now().getTime() - 30 * 86_400_000));
    const byExternal = new Map((await links()).map((l) => [l.external_id, l]));
    // Series first, so their changed occurrences can find them.
    const ordered = [...page.events].sort((a, b) => Number(Boolean(a.recurringEventId)) - Number(Boolean(b.recurringEventId)));
    for (const e of ordered) {
      const known = byExternal.get(e.id);
      const existing = known ? await localRow(known.event_id) : null;
      if (known && e.etag && known.etag === e.etag) continue;
      try {
        if (e.status === 'cancelled') {
          if (existing && !existing.deleted_at && existing.kind !== 'appointment') { await deleteRecord(ctx, 'calendar_event', existing.id, { system: true, reason: `Deleted in ${adapter.provider}` }); result.removed++; }
          else if (!existing && e.recurringEventId && e.originalStart) {
            // One occurrence of a series was deleted outside: remove that date here too.
            const series = byExternal.get(e.recurringEventId);
            const master = series ? await localRow(series.event_id) : null;
            const original = instant(e.originalStart, master?.time_zone || agency.timezone);
            if (master?.rrule && original && master.kind !== 'appointment') {
              const key = localKey(toLocal(original, master.time_zone || agency.timezone));
              if (!(master.exdates ?? []).includes(key)) { await updateRecord(ctx, 'calendar_event', master.id, { exdates: [...(master.exdates ?? []), key] }, { system: true }); result.removed++; }
            }
          }
          if (known) await query(`delete from calendar_sync_link where connection_id = $1 and event_id = $2`, [connection.id, known.event_id]);
          continue;
        }
        const fields = externalToLocal(e, agency.timezone);
        if (!fields) { result.skipped++; continue; }
        if (existing && !existing.deleted_at) {
          // An appointment that was sent out stays as it is here; outside edits are not taken in.
          if (existing.kind === 'appointment') { await link(existing.id, e.id, e.etag); result.skipped++; continue; }
          await updateRecord(ctx, 'calendar_event', existing.id, fields, { system: true });
          await link(existing.id, e.id, e.etag);
        } else {
          const extra: Record<string, unknown> = {};
          if (e.recurringEventId) {
            const series = byExternal.get(e.recurringEventId);
            const original = instant(e.originalStart, agency.timezone);
            if (!series || !original) { result.skipped++; continue; }
            Object.assign(extra, { series_id: series.event_id, original_start: original.toISOString(), rrule: null });
            delete fields.exdates;
          }
          const created = await createRecord(ctx, 'calendar_event', {
            ...fields, ...extra, kind: 'event', calendar_id: connection.calendar_id, staff_id: user.id, organizer_id: user.id, owner_id: user.id, status: 'scheduled',
            visibility: 'private', use_default_reminders: false, external_source: adapter.provider, external_id: e.id, external_etag: e.etag ?? null,
          }, { system: true });
          await link(created.id, e.id, e.etag);
          byExternal.set(e.id, { event_id: created.id, external_id: e.id, etag: e.etag ?? null, synced_at: now() });
        }
        result.pulled++;
      } catch (error) {
        console.error('Calendar sync: could not take in an outside event', adapter.provider, (error as Error).message);
        result.skipped++;
      }
    }
    if (page.cursor) await query(`update calendar_connection set sync_cursor = $2 where id = $1`, [connection.id, page.cursor]);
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
          if (known) { await adapter.remove(tokens, externalCalendar, known.external_id); await query(`delete from calendar_sync_link where connection_id = $1 and event_id = $2`, [connection.id, row.id]); result.removed++; }
          continue;
        }
        if (known && row.updated_at <= known.synced_at) continue;
        // Entries that came from the outside calendar are only sent back when they were changed here.
        if (!known && row.external_source === adapter.provider) continue;
        const body = localToExternal(row, agency.timezone, connection.push_details && outsideDetailAllowed(agency), `${publicBaseUrl()}/calendar/day/${localDate(row.start_at, row.time_zone || agency.timezone)}`);
        if (row.series_id && row.original_start) {
          const series = linked.get(row.series_id);
          if (!series || adapter.provider !== 'google') { result.skipped++; continue; }
          const master = await localRow(row.series_id);
          const id = known?.external_id ?? googleInstanceId(series.external_id, row.original_start, master?.all_day === true, master?.time_zone || agency.timezone);
          const saved = await adapter.patch(tokens, externalCalendar, id, body);
          await link(row.id, saved.id, saved.etag);
        } else if (known) {
          const saved = await adapter.patch(tokens, externalCalendar, known.external_id, body);
          await link(row.id, saved.id, saved.etag);
        } else {
          const saved = await adapter.insert(tokens, externalCalendar, body);
          await link(row.id, saved.id, saved.etag);
          linked.set(row.id, { event_id: row.id, external_id: saved.id, etag: saved.etag ?? null, synced_at: now() });
        }
        result.pushed++;
      } catch (error) {
        console.error('Calendar sync: could not send an entry out', adapter.provider, (error as Error).message);
        result.skipped++;
      }
    }
  }
  await query(`update calendar_connection set last_synced_at = $2, last_error = null, updated_at = $2 where id = $1`, [connection.id, now()]);
  return result;
}

export async function syncNow(ctx: Ctx, id: string): Promise<SyncResult> {
  const connection = await ownConnection(ctx, id);
  adapterFor(connection.provider);
  try { return await syncConnection(connection); }
  catch (error) {
    await query(`update calendar_connection set last_error = $2, updated_at = $3 where id = $1`, [id, (error as Error).message.slice(0, 500), now()]);
    throw badRequest('The calendars could not be synced just now. Try again, or reconnect the calendar.');
  }
}

/** Called by the background job: every active connection that has both calendars chosen. */
export async function syncAll(): Promise<void> {
  if (!tokenKeyConfigured()) return;
  await ensureLinkTable();
  const connections = await query<ConnectionRow>(`select * from calendar_connection where status = 'active' and calendar_id is not null and external_calendar_id is not null`);
  for (const connection of connections) {
    const adapter = adapters[connection.provider];
    if (!adapter?.configured()) continue;
    try { await syncConnection(connection, adapter); }
    catch (error) { await query(`update calendar_connection set last_error = $2, updated_at = $3 where id = $1`, [connection.id, (error as Error).message.slice(0, 500), now()]); }
  }
}
