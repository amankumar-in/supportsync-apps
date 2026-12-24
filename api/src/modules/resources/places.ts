// Where a ZIP code lies, for distances in the resource directory. The middle of each ZIP code area comes from the U.S. Census Bureau's 2024 Gazetteer (ZIP Code Tabulation Areas,
// public domain), for California and the states around it. Nothing about a member is asked of an outside service: an address never leaves the app to be placed on a map.
import centers from './zip-centers.json' with { type: 'json' };

export interface Place { lat: number; lon: number }
const table = centers as unknown as Record<string, [number, number]>;
export function placeOf(zip: string | null | undefined): Place | null { const at = table[String(zip ?? '').trim().slice(0, 5)]; return at ? { lat: at[0], lon: at[1] } : null; }

/** Miles as the crow flies between two places. */
export function milesBetween(a: Place, b: Place): number {
  const rad = (d: number) => (d * Math.PI) / 180; const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}
