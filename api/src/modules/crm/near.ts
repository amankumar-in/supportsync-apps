// Partner organizations near where the person stands, on a phone (SCRM-207; Salesforce's "Nearby"). The addresses are
// placed by the address finder of the calendar's drive times; without one, this says "Not connected". The position of
// the person is used for this one answer and is not kept.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { listRecords } from '../../platform/engine.js';
import { pointOf, type Point } from '../scheduling/drive-time.js';

/** Miles between two places in a straight line. */
export function milesBetween(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return Math.round(3958.8 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

const MOST = 200;
export async function organizationsNear(ctx: Parameters<typeof listRecords>[0], here: Point, fetchImpl: typeof fetch = fetch) {
  if (!process.env.GEOCODE_URL?.trim()) return { connected: false as const, places: [], looked: 0 };
  const { records } = await listRecords(ctx, 'organization', { pageSize: MOST });
  const placed: Array<{ id: string; name: string; address: string; phone: string | null; miles: number }> = [];
  for (const o of records as unknown as Array<Record<string, string | null>>) {
    const address = [o.street, o.city, o.state, o.zip].filter(Boolean).join(', ');
    if (!o.street || !address) continue;
    // One address the finder cannot answer for does not end the list.
    const point = await pointOf(ctx.agency.id, address, fetchImpl).catch((error: Error) => { console.error('Partners near me:', error.message); return null; });
    if (point) placed.push({ id: o.id!, name: String(o.name ?? o._name), address, phone: o.phone ?? null, miles: milesBetween(here, point) });
  }
  return { connected: true as const, places: placed.sort((a, b) => a.miles - b.miles).slice(0, 30), looked: records.length };
}

defineAction({
  name: 'partners_near', title: 'List partner organizations near a place', effect: 'read', permission: ['organization.view'], description: 'Lists the organizations nearest to a position, with the straight-line distance. Needs the address finder; without it the answer says it is not connected.',
  input: z.object({ lat: z.number().min(-90).max(90).describe('Latitude.'), lon: z.number().min(-180).max(180).describe('Longitude.') }),
  run: async (ctx, i) => organizationsNear(ctx, { lat: i.lat, lon: i.lon }),
});
