// The newest events for a system that asks for them itself. A key hears of the record types it may read, and of nothing else.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { HttpError, fieldError } from '../../lib/errors.js';
import { offered } from './catalog.js';
import { CHANGES, EVENTS, eventKnown, objectsOf } from './events.js';
import type { Caller } from './keys.js';

export async function eventsFor(c: Caller, ask: { since?: Date; events?: string[]; cursor?: string; limit: number }) {
  const has = Object.keys(c.key.scopes.records); if (!has.length) throw new HttpError(403, 'not_in_scope', 'This key does not include any record type.');
  const odd = ask.events?.find((e) => !eventKnown(e)); if (odd) throw fieldError('event', `“${odd}” is not an event. GET /event-types lists them.`); const out = ask.events?.find((e) => !objectsOf(e).some((o) => has.includes(o))); if (out) throw new HttpError(403, 'not_in_scope', `This key does not include the record type behind “${out}”.`);
  if (ask.cursor && !/^\d{1,18}$/.test(ask.cursor)) throw fieldError('cursor', 'cursor: send the next_cursor of the page before, unchanged.');
  // The last second is left for the next question: an event that is being written at this moment would otherwise be passed over.
  const rows = await query<{ n: string; id: string; event: string; object: string; record_id: string; at: Date }>(
    `select n::text as n, id, event, object, record_id, at from api_event where agency_id = $1 and object = any($2::text[]) and ($3::timestamptz is null or at >= $3) and ($4::text[] is null or event = any($4) or object || '.*' = any($4)) and ($5::bigint is null or n > $5) and at <= $6 order by n limit $7`,
    [c.agency.id, has, ask.since ?? null, ask.events ?? null, ask.cursor ?? null, new Date(now().getTime() - 1000), ask.limit]);
  // The cursor stays valid when nothing is new, so that a system can go on asking from the same place.
  return { data: rows.map((e) => ({ id: e.id, event: e.event, record_type: e.object, record_id: e.record_id, at: new Date(e.at).toISOString() })), next_cursor: rows[rows.length - 1]?.n ?? ask.cursor ?? null, more: rows.length === ask.limit };
}
/** Every event that can be subscribed to at this agency, the named ones first. */
export async function eventTypes(agency: Caller['agency'], only?: string[]) {
  const all = await offered(agency); const may = (k: string) => all.has(k) && (!only || only.includes(k));
  const named = EVENTS.filter((e) => e.objects.some((o) => may(o))).map((e) => ({ event: e.event, group: e.group, label: e.label, when: e.when, record_types: e.objects.filter(may), about_members: e.objects.some((o) => all.get(o)?.member) }));
  const plain = [...all].filter(([k]) => may(k)).flatMap(([k, x]) => Object.entries(CHANGES).map(([c, word]) => ({ event: `${k}.${c}`, group: x.object.plural, label: `${x.object.label} ${word}`, when: null, record_types: [k], about_members: x.member })));
  return [...named, ...plain];
}
