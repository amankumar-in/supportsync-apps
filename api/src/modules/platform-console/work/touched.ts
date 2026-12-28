// Which agencies a change of the console reaches when no agency is in its address: a release, a starter set, a hand-out or an approval. A change at an agency
// with real records needs the agency's written request, whichever page it is made on (PLAT-172, PLAT-197).
import { query } from '../../../db/client.js';

type Found = Array<{ id: string }>;
/** An address may write an ID in capitals; the database never does. */
const idText = (id: unknown): string => String(id).toLowerCase();
const inRelease = (id: unknown) => query<{ id: string }>(`select agency_id::text as id from pc_pack_release_agency where release_id::text = $1`, [idText(id)]);
const inHandout = (id: unknown) => query<{ id: string }>(`select agency_id::text as id from pc_profile_handout_agency where handout_id::text = $1 and done`, [idText(id)]);
const named = (list: unknown): Found => (Array.isArray(list) ? list.map((a: unknown) => ({ id: String((a as { id?: unknown } | null)?.id ?? a) })) : []);
type Reach = (p: Record<string, string>, body: Record<string, unknown>) => Promise<Found> | Found;
const ROUTES: Array<[RegExp, Reach]> = [
  // The agencies that have the pack, up to the ring that was chosen. Each ring holds the ones before it. A pack is also found by its key (getPack).
  [/\/packs\/:id\/releases$/, (p, b) => query(`select distinct i.agency_id::text as id from pc_pack_install i join agency a on a.id = i.agency_id left join pc_agency_ring r on r.agency_id = a.id
     join pc_pack p on p.id = i.pack_id where (p.id::text = $1 or p.key = $1) and i.status = 'applied' and case $2 when 'demo' then coalesce(r.ring, 'everyone') = 'demo' when 'pilot' then coalesce(r.ring, 'everyone') in ('demo', 'pilot') else true end`, [p.id, String(b.ring)])],
  [/\/pack-releases\/:id\/(again|take-back)$/, (p) => inRelease(p.id)],
  [/\/starter-sets\/:key\/install$/, (_p, b) => named([b.agencyId])],
  [/\/plan-profiles\/:key\/handout$/, (_p, b) => named(b.agencies)],
  [/\/plan-profiles\/:key\/handouts\/:id\/undo$/, (p) => inHandout(p.id)],
  // There is one sign-in for all agencies of a person, so signing out ends their work at each of them.
  [/\/agencies\/:id\/people\/:user\/sign-out$/, (p) => query<{ id: string }>(`select agency_id::text as id from membership where user_id = $2 and status = 'active' union select $1`, [idText(p.id), p.user])],
  [/\/approvals\/:id\/approve$/, async (p) => {
    const [a] = await query<{ kind: string; payload: { id?: string; agencies?: unknown } }>(`select kind, payload from pc_approval where id::text = $1`, [p.id]);
    return a?.kind === 'pack_release' ? inRelease(a.payload.id) : a?.kind === 'plan_profile_handout' ? named(a.payload.agencies) : a?.kind === 'plan_profile_undo' ? inHandout(a.payload.id) : [];
  }],
];
export const namesNoAgency = (route: string): boolean => ROUTES.some(([r]) => r.test(route));
/** The agencies that this request reaches, or null when it is not one of these routes. */
export async function touchedBy(route: string, params: Record<string, string>, body: unknown): Promise<Found | null> {
  const [, reach] = ROUTES.find(([r]) => r.test(route)) ?? []; return reach ? reach(params, (body ?? {}) as Record<string, unknown>) : null;
}
