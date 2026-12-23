// The tamper-evident trail behind e-signatures. Every event stores the hash of the event before it
// and its own hash, one chain per agency. Changing, removing or reordering any event breaks every
// hash after it, which verifyChain() reports.
import { createHash } from 'node:crypto';
export const GENESIS = '0'.repeat(64);
/** JSON with keys in a fixed order, so the same event always hashes the same. */
export function canonical(value) {
    if (value === null || value === undefined)
        return 'null';
    if (Array.isArray(value))
        return `[${value.map(canonical).join(',')}]`;
    if (typeof value === 'object') {
        const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
    }
    return JSON.stringify(value);
}
export function eventHash(prevHash, event) {
    return createHash('sha256').update(prevHash).update('\n').update(canonical({ at: event.at, body: event.body, kind: event.kind, requestId: event.requestId, signerId: event.signerId })).digest('hex');
}
export function link(prevHash, event) {
    return { ...event, prevHash, hash: eventHash(prevHash, event) };
}
/** Recomputes every hash from the first event. `start` is the hash the first event must point back to. */
export function verifyChain(events, start = GENESIS) {
    let previous = start;
    for (let index = 0; index < events.length; index++) {
        const event = events[index];
        if (event.prevHash !== previous)
            return { ok: false, checked: index, brokenAt: index, reason: 'An event does not point to the one before it. Events were removed, added or reordered.' };
        if (eventHash(event.prevHash, event) !== event.hash)
            return { ok: false, checked: index, brokenAt: index, reason: 'An event was changed after it was recorded.' };
        previous = event.hash;
    }
    return { ok: true, checked: events.length };
}
const toStored = (row) => ({ requestId: row.request_id, signerId: row.signer_id, kind: row.kind, body: row.body ?? {}, at: new Date(row.at).toISOString(), prevHash: row.prev_hash, hash: row.hash });
/** Adds one event to the agency's chain. Must run inside a transaction; the agency's chain is locked while it is extended. */
export async function appendEvent(q, agencyId, event) {
    await q(`select pg_advisory_xact_lock(hashtext('sig_event:' || $1))`, [agencyId]);
    const [last] = await q(`select hash from sig_event where agency_id = $1 order by id desc limit 1`, [agencyId]);
    // Times are stored to the millisecond, which is also what Postgres hands back, so a stored event re-hashes identically.
    const stored = link(last?.hash ?? GENESIS, { ...event, at: event.at.toISOString(), body: JSON.parse(JSON.stringify(event.body)) });
    await q(`insert into sig_event (agency_id, request_id, signer_id, kind, body, at, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [agencyId, stored.requestId, stored.signerId, stored.kind, JSON.stringify(stored.body), stored.at, stored.prevHash, stored.hash]);
    return stored;
}
/** Checks the agency's whole chain from its first event. */
export async function verifyAgencyChain(q, agencyId) {
    const rows = await q(`select request_id, signer_id, kind, body, at, prev_hash, hash from sig_event where agency_id = $1 order by id asc`, [agencyId]);
    const events = rows.map(toStored);
    return { ...verifyChain(events), lastHash: events[events.length - 1]?.hash ?? null };
}
export async function requestEvents(q, agencyId, requestId) {
    const rows = await q(`select request_id, signer_id, kind, body, at, prev_hash, hash from sig_event where agency_id = $1 and request_id = $2 order by id asc`, [agencyId, requestId]);
    return rows.map(toStored);
}
