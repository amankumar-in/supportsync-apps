// Medicare Part B claims go to the contractor (MAC) of the place where the service was given (BILL-293). Which contractor covers a place, and the payer and
// receiver IDs of its files, are typed from the contractor's current companion guide; nothing is assumed. The claim keeps the contractor it was approved for.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../lib/errors.js';
import { getPicklist } from '../../platform/registry.js';
import { isoDate, rows, type Row } from './store.js';

const picklistLabel = (list: string, value: string) => getPicklist(list)?.options.find((o) => o.value === value)?.label ?? value;

export interface ServicePlace { id?: string | null; state: string | null; county: string | null; /** Where the address was taken from. */ from: 'member' | 'site' | 'billing_provider' }
export interface ClaimMac { id: string; name: string; payerId: string; receiverId: string }

/** Where the service was given: the member's home for a visit there, else the site of the charge, else the billing provider's address. Telehealth counts from where the practitioner is. */
export function servicePlace(line: { place_of_service?: unknown; telehealth?: unknown }, on: { member: Row | null; site: Row | null; provider: Row | null }): ServicePlace {
  const at = (from: ServicePlace['from'], r: Row | null): ServicePlace | null => (r && (r.state || r.county) ? { from, id: String(r.id), state: r.state ? String(r.state).toUpperCase() : 'CA', county: r.county ? String(r.county) : null } : null);
  return (String(line.place_of_service ?? '') === '12' && !line.telehealth ? at('member', on.member) : null) ?? at('site', on.site) ?? at('billing_provider', on.provider) ?? { from: 'billing_provider', state: null, county: null };
}

const covers = (m: Row, date: string) => m.status !== 'inactive' && String(isoDate(m.effective_from)) <= date && (!m.effective_to || String(isoDate(m.effective_to)) >= date);
/** The contractor for a place on a date: one that names the county comes before one for the whole state. */
export function macFor(list: Row[], place: ServicePlace, date: string): Row | null {
  const here = list.filter((m) => covers(m, date) && m.state === place.state); const counties = (m: Row) => (m.counties ?? []) as string[];
  return (place.county ? here.find((m) => counties(m).includes(place.county!)) : undefined) ?? here.find((m) => !counties(m).length) ?? null;
}
export const macsOf = (ctx: Ctx, payerId: unknown): Promise<Row[]> => (payerId ? rows(ctx, 'medicare_mac', 't.payer_id = $2', [payerId], 'order by t.effective_from desc') : Promise.resolve([]));

const where = (p: ServicePlace) => (p.county ? `${picklistLabel('county_ca', p.county)}, ${p.state}` : p.state ?? '');
const FIX = { member: 'the member’s address', site: 'the site', billing_provider: 'the billing provider’s address' };
/** The contractor of a whole claim, or why it has none. */
export function claimMac(list: Row[], lines: Array<{ date: string; place: ServicePlace }>): { mac: ClaimMac | null; problem: string | null; place: ServicePlace | null } {
  const found = lines.map((l) => ({ ...l, mac: macFor(list, l.place, l.date) })); const without = found.find((f) => !f.mac);
  if (!found.length) return { mac: null, problem: null, place: null };
  if (without) {
    const p = without.place; const some = list.some((m) => covers(m, without.date) && m.state === p.state);
    if (!p.state || (some && !p.county)) return { mac: null, place: p, problem: `The ${p.state ? 'county' : 'state'} of ${FIX[p.from]} is needed to find the Medicare contractor.` };
    return { mac: null, place: p, problem: `No Medicare contractor is set up for ${where(p)} on ${without.date}. Add it in Billing setup, under Medicare.` };
  }
  if (new Set(found.map((f) => f.mac!.id)).size > 1) return { mac: null, place: null, problem: `The services on this claim belong to different Medicare contractors (${[...new Set(found.map((f) => String(f.mac!.name)))].join(', ')}). Take the charges off and build the claims again.` };
  const m = found[0]!.mac!; return { place: found[0]!.place, problem: null, mac: { id: String(m.id), name: String(m.name), payerId: String(m.payer_identifier), receiverId: String(m.receiver_id) } };
}

/** Two contractors never cover the same place on the same day. */
export async function checkMac(agencyId: string, m: { id: unknown; payer_id: unknown; state: string; counties: string[]; effective_from: unknown; effective_to: unknown; status: unknown }): Promise<void> {
  if (!/^[A-Za-z]{2}$/.test(m.state.trim())) throw fieldError('state', 'State is the two-letter code.'); if (m.status === 'inactive') return;
  const from = String(isoDate(m.effective_from)); const to = m.effective_to ? String(isoDate(m.effective_to)) : '9999-12-31';
  for (const o of await query<Row>('select * from o_medicare_mac where agency_id = $1 and payer_id = $2 and deleted_at is null', [agencyId, m.payer_id])) {
    if (o.id === m.id || o.status === 'inactive' || o.state !== m.state.trim().toUpperCase() || String(isoDate(o.effective_from)) > to || (o.effective_to ? String(isoDate(o.effective_to)) : '9999-12-31') < from) continue;
    const theirs = (o.counties ?? []) as string[]; const both = theirs.filter((c) => m.counties.includes(c));
    if (both.length || (!theirs.length && !m.counties.length)) throw fieldError('counties', `${both.length ? both.map((c) => picklistLabel('county_ca', c)).join(', ') : 'The whole state'} already belongs to ${String(o.name)} on these dates.`);
  }
}
