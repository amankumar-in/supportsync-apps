// How often a key and an agency may call, and what each key did. The limits are the same for every agency, are named in the headers of each answer, and are counted in the
// database, so that several servers count together. Precedent: Salesforce's API usage page and the RateLimit headers of the IETF draft.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { LIMITS } from './versions.js';

export interface Room { limit: number; left: number; seconds: number; over: 'key' | 'agency' | null }
/** Counts one call. An agency's calls together have their own limit, so that one agency cannot slow another. */
export async function countCall(agencyId: string, keyId: string): Promise<Room> {
  const at = now(); const minute = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
  const rows = await query<{ who: string; n: number }>(`insert into api_minute (agency_id, who, minute, n) values ($1, $2, $4, 1), ($1, $3, $4, 1) on conflict (agency_id, who, minute) do update set n = api_minute.n + 1 returning who, n`, [agencyId, keyId, 'agency', minute]);
  const of = (who: string) => rows.find((r) => r.who === who)?.n ?? 0; const key = LIMITS.keyMinute - of(keyId); const all = LIMITS.agencyMinute - of('agency'); const seconds = Math.max(1, Math.ceil((minute.getTime() + 60_000 - at.getTime()) / 1000));
  return { limit: LIMITS.keyMinute, left: Math.max(0, Math.min(key, all)), seconds, over: key < 0 ? 'key' : all < 0 ? 'agency' : null };
}
export interface Call { id: string; agencyId: string; timezone: string; keyId: string; method: string; path: string; object: string | null; status: number; code: string | null; records: number | null; ms: number }
/** One line for each call: the pattern of the address, never the address with a record's ID, and never what was asked or answered. */
export async function noteCall(c: Call): Promise<void> {
  const at = now(); await query(`insert into api_call (id, agency_id, key_id, at, method, path, object, status, code, records, ms) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [c.id, c.agencyId, c.keyId, at, c.method, c.path, c.object, c.status, c.code, c.records, c.ms]);
  const limited = c.status === 429 ? 1 : 0; const failed = c.status >= 500 ? 1 : 0; const refused = c.status >= 400 && !limited && !failed ? 1 : 0;
  await query(`insert into api_usage as u (agency_id, key_id, day, calls, refused, limited, failed, records) values ($1,$2,$3,1,$4,$5,$6,$7) on conflict (agency_id, key_id, day) do update set calls = u.calls + 1, refused = u.refused + excluded.refused, limited = u.limited + excluded.limited, failed = u.failed + excluded.failed, records = u.records + excluded.records`,
    [c.agencyId, c.keyId, dayIn(c.timezone, at), refused, limited, failed, c.records ?? 0]);
}
