// Drive time between stops, from a map service the agency's host runs itself: an address finder that answers like Nominatim
// (GEOCODE_URL) and a router that answers like OSRM (ROUTE_SERVICE_URL). Member addresses go to these two and nowhere else,
// without a name. With neither set, the day route says "Not connected" and shows the travel time staff entered.
import { createHash } from 'node:crypto';
import { registerDdl } from '../../platform/ddl.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';

registerDdl(`create table if not exists address_point (
  agency_id uuid not null references agency(id) on delete cascade,
  address_hash text not null,
  lat double precision,
  lon double precision,
  found_at timestamptz not null,
  primary key (agency_id, address_hash)
)`);

export interface Point { lat: number; lon: number }
type Fetch = typeof fetch;
const base = (value: string | undefined) => (value ?? '').trim().replace(/\/+$/, '');
export const driveTimeConnected = () => Boolean(base(process.env.GEOCODE_URL) && base(process.env.ROUTE_SERVICE_URL));
const hashOf = (address: string) => createHash('sha256').update(address.trim().toLowerCase().replace(/\s+/g, ' ')).digest('hex');

/** Where an address is, kept for 180 days so the same address is asked about once. Null when the service does not know it. */
export async function pointOf(agencyId: string, address: string, fetchImpl: Fetch = fetch): Promise<Point | null> {
  const hash = hashOf(address); const at = now();
  const [known] = await query<{ lat: number | null; lon: number | null }>(`select lat, lon from address_point where agency_id = $1 and address_hash = $2 and found_at > $3`, [agencyId, hash, new Date(at.getTime() - 180 * 86_400_000)]);
  if (known) return known.lat === null || known.lon === null ? null : { lat: known.lat, lon: known.lon };
  const params = new URLSearchParams({ q: address, format: 'jsonv2', limit: '1', countrycodes: 'us' });
  const res = await fetchImpl(`${base(process.env.GEOCODE_URL)}/search?${params}`, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`The address finder answered ${res.status}`);
  const [hit] = (await res.json()) as Array<{ lat?: string; lon?: string; place_rank?: number }>;
  // A match on the town alone would give a wrong drive time. 26 and up is a street or a building.
  const point = hit && Number(hit.place_rank) >= 26 && Number.isFinite(Number(hit.lat)) && Number.isFinite(Number(hit.lon)) ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
  await query(`insert into address_point (agency_id, address_hash, lat, lon, found_at) values ($1,$2,$3,$4,$5) on conflict (agency_id, address_hash) do update set lat = excluded.lat, lon = excluded.lon, found_at = excluded.found_at`, [agencyId, hash, point?.lat ?? null, point?.lon ?? null, at]);
  return point;
}

export interface Leg { minutes: number; miles: number }
/** The drive from each address to the next. A leg is null when an end has no address or cannot be placed. */
export async function driveLegs(agencyId: string, addresses: Array<string | null>, fetchImpl: Fetch = fetch): Promise<Array<Leg | null>> {
  const points: Array<Point | null> = [];
  for (const a of addresses) points.push(a ? await pointOf(agencyId, a, fetchImpl) : null);
  const legs: Array<Leg | null> = [];
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1]; const to = points[i];
    if (!from || !to) { legs.push(null); continue; }
    if (from.lat === to.lat && from.lon === to.lon) { legs.push({ minutes: 0, miles: 0 }); continue; }
    const res = await fetchImpl(`${base(process.env.ROUTE_SERVICE_URL)}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false`, { signal: AbortSignal.timeout(6000) });
    const body = (await res.json().catch(() => null)) as { code?: string; routes?: Array<{ duration: number; distance: number }> } | null;
    const route = body?.code === 'Ok' ? body.routes?.[0] : undefined;
    legs.push(route ? { minutes: Math.max(1, Math.round(route.duration / 60)), miles: Math.round(route.distance / 160.9344) / 10 } : null);
  }
  return legs;
}

// Address suggestions while typing (SCRM-166), from the same address finder. Only the typed address is sent: no name, no record.
export interface Suggestion { label: string; street: string; city: string; state: string; zip: string }
export const addressFinderConnected = () => Boolean(base(process.env.GEOCODE_URL));
type Found = { address?: Record<string, string | undefined> };
export async function suggestAddresses(typed: string, fetchImpl: Fetch = fetch): Promise<Suggestion[]> {
  const params = new URLSearchParams({ q: typed, format: 'jsonv2', addressdetails: '1', limit: '5', countrycodes: 'us' });
  const res = await fetchImpl(`${base(process.env.GEOCODE_URL)}/search?${params}`, { signal: AbortSignal.timeout(6000), headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`The address finder answered ${res.status}`);
  const out: Suggestion[] = [];
  for (const { address: a } of (await res.json()) as Found[]) {
    const street = [a?.house_number, a?.road].filter(Boolean).join(' ');
    const city = a?.city ?? a?.town ?? a?.village ?? a?.hamlet ?? '';
    const state = a?.['ISO3166-2-lvl4']?.split('-')[1] ?? '';
    if (!a?.house_number || !street || !city) continue;
    const zip = /^\d{5}/.exec(a.postcode ?? '')?.[0] ?? '';
    const label = `${street}, ${city}, ${[state, zip].filter(Boolean).join(' ')}`;
    if (!out.some((s) => s.label === label)) out.push({ label, street, city, state, zip });
  }
  return out;
}
