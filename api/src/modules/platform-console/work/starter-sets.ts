// Starter sets: several packs in layers that one press installs. The standard of every agency comes first, then the kind of agency, the program, and the health plan or county. Where two layers
// hold the same item the later one counts, and the page says which one that was. The shipped sets are put together only from packs that really ship; an Operator can make own ones.
// Precedents: Epic Foundation System (base, specialty, site); Microsoft Intune security baselines; HubSpot's setup templates by kind of business.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { slug } from '../../../platform/registry.js';
import { starterProgram, STARTER_PROGRAMS } from '../../programs/starter-catalog.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { itemHash } from '../packs/diff.js';
import { SECTION_LABELS, type PackItem, type SectionKey } from '../packs/safety.js';
import { agencyChoices, contentSummary, ensureStarterPacks, type PackRow, type VersionRow } from '../packs/store.js';
import { idOf, installPlanned, oneAtATime, planFor, staysOut } from './pack-plan.js';
import { changeLines } from './pack-words.js';
import { placeOf, places, programType } from './profile-places.js';

registerDdl(
  `create table if not exists pc_starter_set (key text primary key, name text not null, why text not null, layers jsonb not null, kinds text[] not null default '{}', programs text[] not null default '{}', plans text[] not null default '{}', counties text[] not null default '{}', shipped boolean not null default false,
     archived boolean not null default false, position integer not null default 100, rev integer not null default 1, created_at timestamptz not null, created_by_name text, updated_at timestamptz not null, updated_by_name text)`,
  `create table if not exists pc_set_install (id uuid primary key default gen_random_uuid(), set_key text not null, set_name text not null, agency_id uuid not null references agency(id) on delete cascade, layers jsonb not null, installs uuid[] not null default '{}', applied integer not null, skipped jsonb not null default '[]', at timestamptz not null, by_name text not null)`,
  `create index if not exists pc_set_install_agency_idx on pc_set_install (agency_id, at desc)`,
);

export const LAYERS = ['standard', 'kind', 'program', 'place'] as const; export type LayerKind = (typeof LAYERS)[number];
export const LAYER_NAMES: Record<LayerKind, string> = { standard: 'Every agency', kind: 'Kind of agency', program: 'Program', place: 'Health plan or county' };
export const KINDS = { care_management: 'Care management', foster: 'Foster family agency', behavioral_health: 'Behavioral health', county: 'County programs', hub: 'Hub' } as const;
interface Layer { layer: LayerKind; /** The key of the pack, which stays the same in every copy of the product. */ pack: string }
interface SetRow { key: string; name: string; why: string; layers: Layer[]; kinds: string[]; programs: string[]; plans: string[]; counties: string[]; shipped: boolean; archived: boolean; position: number; rev: number; updated_at: Date; updated_by_name: string | null }

const STANDARD: Layer = { layer: 'standard', pack: 'starter_first_days' }; const PARTNERS: Layer = { layer: 'kind', pack: 'starter_crm' };
const program = (type: string): Layer => ({ layer: 'program', pack: type === 'cs' ? 'starter_community_supports' : `starter_${type}` });
type Shipped = Pick<SetRow, 'key' | 'name' | 'why' | 'layers' | 'kinds' | 'programs'>;
/** There is no set for a hub: nothing in the product is made for one yet, and a set that only repeats another would promise something. No health plan or county has a pack of its own either. */
const NAMED: Shipped[] = [
  { key: 'every_agency', name: 'Every agency', why: 'The first 30 days, whichever program the agency runs', layers: [STANDARD], kinds: [], programs: [] },
  { key: 'enhanced_care_management', name: 'Enhanced Care Management', why: 'The agency runs Enhanced Care Management', layers: [STANDARD, PARTNERS, program('ecm')], kinds: ['care_management'], programs: ['ecm'] },
  { key: 'community_supports', name: 'Community Supports', why: 'The agency delivers Community Supports', layers: [STANDARD, PARTNERS, program('cs')], kinds: [], programs: ['cs'] },
  { key: 'foster_family_agency', name: 'Foster family agency', why: 'The agency places children with resource families', layers: [STANDARD, program('foster')], kinds: ['foster'], programs: ['foster'] },
  { key: 'behavioral_health', name: 'Behavioral health', why: 'The agency offers counseling or therapy', layers: [STANDARD, program('bh')], kinds: ['behavioral_health'], programs: ['bh'] },
  { key: 'county_programs', name: 'County programs', why: 'The agency holds classes that a county pays for', layers: [STANDARD, program('capts')], kinds: ['county'], programs: ['capts'] },
];
const SHIPPED: Shipped[] = [...NAMED, ...STARTER_PROGRAMS.filter((p) => !NAMED.some((n) => n.programs.includes(p.type))).map((p) => ({ key: `program_${p.type}`, name: p.name, why: `The agency runs ${p.name}`, layers: [STANDARD, program(p.type)], kinds: [], programs: [p.type] }))];
let made: Promise<void> | null = null;
/** The shipped sets as the code has them. What an Operator made is never touched. */
export const ensureSets = (): Promise<void> => (made ??= (async () => {
  await ensureStarterPacks(); const at = now();
  for (const [n, s] of SHIPPED.entries()) await query(`insert into pc_starter_set (key, name, why, layers, kinds, programs, shipped, position, created_at, created_by_name, updated_at) values ($1,$2,$3,$4,$5,$6,true,$7,$8,'SupportSync',$8) on conflict (key) do update set name = excluded.name, why = excluded.why, layers = excluded.layers, kinds = excluded.kinds, programs = excluded.programs, position = excluded.position, shipped = true, archived = false where pc_starter_set.shipped`, [s.key, s.name, s.why, JSON.stringify(s.layers), s.kinds, s.programs, n, at]);
  await query(`update pc_starter_set set archived = true where shipped and not (key = any($1))`, [SHIPPED.map((s) => s.key)]);
})().catch((e) => { made = null; throw e; }));

interface Laid { layer: LayerKind; pack: PackRow; version: VersionRow }
/** The packs of a set in the order they go in, each in its newest version. A pack that was archived since is named, not left out in silence. */
async function layersOf(s: SetRow): Promise<{ laid: Laid[]; missing: string[] }> {
  const rows = await query<{ pack: PackRow; version: VersionRow }>(`select to_jsonb(p) as pack, to_jsonb(v) as version from pc_pack p join lateral (select * from pc_pack_version x where x.pack_id = p.id order by x.version desc limit 1) v on true where p.key = any($1) and not p.archived`, [s.layers.map((l) => l.pack)]); const by = new Map(rows.map((r) => [r.pack.key, r]));
  const sorted = s.layers.map((l, n) => ({ l, n })).sort((a, b) => LAYERS.indexOf(a.l.layer) - LAYERS.indexOf(b.l.layer) || a.n - b.n).map((x) => x.l); return { laid: sorted.flatMap((l) => { const r = by.get(l.pack); return r ? [{ layer: l.layer, ...r }] : []; }), missing: sorted.filter((l) => !by.has(l.pack)).map((l) => l.pack) };
}
/** For each item the last layer that holds it. `contested`: the items that two layers hold with different content. */
function winners(laid: Laid[]): { of: Map<string, number>; contested: Array<{ id: string; section: string; label: string; from: string; instead: string[]; lines: string[] }> } {
  const held = new Map<string, Array<{ n: number; section: SectionKey; item: PackItem }>>(); laid.forEach((l, n) => { for (const [section, items] of Object.entries(l.version.content.sections) as Array<[SectionKey, PackItem[]]>) for (const item of items) { const id = idOf(section, item.key); held.set(id, [...(held.get(id) ?? []), { n, section, item }]); } });
  const of = new Map([...held].map(([id, list]) => [id, list.at(-1)!.n]));
  return { of, contested: [...held].flatMap(([id, list]) => { const last = list.at(-1)!; const others = list.slice(0, -1).filter((x) => itemHash(x.item) !== itemHash(last.item)); return others.length ? [{ id, section: SECTION_LABELS[last.section], label: last.item.label, from: laid[last.n]!.pack.name, instead: others.map((x) => laid[x.n]!.pack.name), lines: changeLines(last.section, others.at(-1)!.item, last.item) }] : []; }) };
}
const load = async (key: string): Promise<SetRow> => { await ensureSets(); const [s] = await query<SetRow>(`select * from pc_starter_set where key = $1 and not archived`, [key]); if (!s) throw notFound('Starter set'); return s; };
const brief = (laid: Laid[]) => laid.map((l) => ({ packId: l.pack.id, name: l.pack.name, version: l.version.version }));

/** The sets that fit what is known of an agency: its programs before its kind. When nothing fits, the one that every agency can start with. */
export async function suggestSets(a: { kinds: string[]; programs: string[]; plans: string[]; counties: string[] }): Promise<Array<{ key: string; name: string; why: string; layers: Array<{ packId: string; name: string; version: number }> }>> {
  await ensureSets(); const all = await query<SetRow>(`select * from pc_starter_set where not archived order by position, lower(name)`); const types = a.programs.map((p) => (starterProgram(p) ? p : programType(p))); const meets = (x: string[], y: string[]) => x.some((v) => y.includes(v));
  // A set for a plan or county is only for agencies that work with it. A program decides before the kind: a kind is asked for only where no program of it was named.
  const fits = (s: SetRow): number => { if ((s.plans.length || s.counties.length) && !meets(s.plans, a.plans) && !meets(s.counties, a.counties)) return 0; const place = s.plans.length || s.counties.length ? 4 : 0; if (meets(s.programs, types)) return place + 2; if (meets(s.kinds, a.kinds)) return place + 1; return !s.programs.length && !s.kinds.length ? place : 0; };
  const scored = all.map((s) => ({ s, n: fits(s) })).filter((x) => x.n > 0); const byProgram = new Set(scored.filter((x) => x.n % 4 === 2).flatMap((x) => x.s.kinds)); const chosen = scored.filter((x) => x.n % 4 !== 1 || !types.length || !x.s.kinds.some((k) => byProgram.has(k))).sort((x, y) => y.n - x.n || x.s.position - y.s.position).map((x) => x.s);
  const out = []; for (const s of chosen.length ? chosen : all.filter((x) => x.key === 'every_agency')) { const { laid } = await layersOf(s); if (laid.length) out.push({ key: s.key, name: s.name, why: s.why, layers: brief(laid) }); } return out;
}

/** Installs every layer in its order and keeps one receipt over all of them. What the agency has made its own stays, so pressing twice changes nothing the second time. */
export async function installSet(o: Operator, key: string, agencyId: string): Promise<{ applied: number; skipped: Array<{ label: string; reason: string }>; installs: string[] }> {
  assertAgencyScope(o, agencyId); const s = await load(key); const { laid, missing } = await layersOf(s); if (missing.length) throw badRequest(`This set names ${count(missing.length, 'pack')} that ${missing.length === 1 ? 'is' : 'are'} no longer there. Change the set first.`);
  return oneAtATime(agencyId, async () => {
    const { of } = winners(laid); let applied = 0; const skipped: Array<{ label: string; reason: string }> = []; const installs: string[] = []; const done: Array<{ pack: string; version: number; applied: number; layer: string }> = []; let agency = '';
    for (const [n, l] of laid.entries()) {
      const only = new Set([...of].filter(([, at]) => at === n).map(([id]) => id)); const { result, plan } = await installPlanned(o, agencyId, l.pack, l.version, { only }); agency = result.agencyName; applied += result.applied ?? 0; if (result.installId) installs.push(result.installId);
      skipped.push(...staysOut(plan.items.filter((i) => only.has(i.id))), ...(result.skipped ?? []).map((x) => ({ label: x.label, reason: x.reason }))); done.push({ pack: l.pack.name, version: l.version.version, applied: result.applied ?? 0, layer: LAYER_NAMES[l.layer] });
    }
    if (applied) { await query(`insert into pc_set_install (set_key, set_name, agency_id, layers, installs, applied, skipped, at, by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [s.key, s.name, agencyId, JSON.stringify(done), installs, applied, JSON.stringify(skipped), now(), o.user.name]); await consoleAudit(o, { action: 'pack.set_install', area: 'packs', agencyId, target: s.key, summary: `Installed the starter set “${s.name}” at ${agency}: ${count(applied, 'item')}, ${skipped.length} left.`, after: { layers: done, skipped: skipped.length } }); }
    return { applied, skipped, installs };
  });
}

// ---------- The page ----------
const forAll = (o: Operator): void => { if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); };
async function listSets(o: Operator) {
  await ensureSets(); const rows = await query<SetRow>(`select * from pc_starter_set where not archived order by shipped desc, position, lower(name)`);
  const used = await query<{ set_key: string; n: number }>(`select set_key, count(distinct agency_id)::int as n from pc_set_install where ($1::uuid is null or agency_id = $1) group by 1`, [o.scopeAgencyId]);
  const sets = []; for (const s of rows) { const { laid, missing } = await layersOf(s); sets.push({ key: s.key, name: s.name, why: s.why, shipped: s.shipped, rev: s.rev, agencies: used.find((u) => u.set_key === s.key)?.n ?? 0, missing: missing.length, layers: laid.map((l) => ({ layer: l.layer, layerLabel: LAYER_NAMES[l.layer], packId: l.pack.id, pack: l.pack.key, name: l.pack.name, version: l.version.version })), items: winners(laid).of.size }); }
  const packs = await query<{ key: string; name: string }>(`select p.key, p.name from pc_pack p where not p.archived and p.kind <> 'template' and exists (select 1 from pc_pack_version v where v.pack_id = p.id) order by (p.kind = 'starter') desc, lower(p.name)`);
  const all = places(); const pick = (kind: 'plan' | 'county') => all.filter((p) => p.kind === kind).map((p) => ({ value: p.key, label: p.name })); const agencies = (await agencyChoices(o)).filter((a) => a.status !== 'closed').map((a) => ({ value: a.id, label: a.name }));
  return { sets, packs, agencies, plans: pick('plan'), counties: pick('county'), layers: LAYERS.map((value) => ({ value, label: LAYER_NAMES[value] })), kinds: Object.entries(KINDS).map(([value, label]) => ({ value, label })), programs: STARTER_PROGRAMS.map((p) => ({ value: p.type, label: p.name })) };
}
async function setDetail(o: Operator, key: string) {
  const s = await load(key); const { laid, missing } = await layersOf(s); const w = winners(laid); const installs = await query(`select i.id, i.agency_id, a.name as agency, i.layers, i.applied, i.skipped, i.at, i.by_name from pc_set_install i join agency a on a.id = i.agency_id where i.set_key = $1 and ($2::uuid is null or i.agency_id = $2) order by i.at desc limit 100`, [s.key, o.scopeAgencyId]);
  return { key: s.key, name: s.name, why: s.why, shipped: s.shipped, rev: s.rev, kinds: s.kinds, programs: s.programs, plans: s.plans.map((k) => ({ value: k, label: placeOf(k)?.name ?? k })), counties: s.counties.map((k) => ({ value: k, label: placeOf(k)?.name ?? k })), missing, contested: w.contested, installs, layers: laid.map((l, n) => ({ layer: l.layer, layerLabel: LAYER_NAMES[l.layer], packId: l.pack.id, pack: l.pack.key, name: l.pack.name, version: l.version.version, counts: [...w.of.values()].filter((x) => x === n).length, holds: contentSummary(l.version.content) })) };
}
/** What one press would do at an agency, layer by layer. */
async function previewSet(o: Operator, key: string, agencyId: string) {
  assertAgencyScope(o, agencyId); const { laid, missing } = await layersOf(await load(key)); const { of } = winners(laid); const layers = [];
  for (const [n, l] of laid.entries()) {
    const only = new Set([...of].filter(([, at]) => at === n).map(([id]) => id)); const { items } = await planFor(o, agencyId, l.version.content, only);
    layers.push({ layerLabel: LAYER_NAMES[l.layer], name: l.pack.name, version: l.version.version, added: items.filter((i) => i.fate === 'add').length, changed: items.filter((i) => i.fate === 'update').length, same: items.filter((i) => i.fate === 'same').length, items: items.filter((i) => i.fate !== 'same').map((i) => ({ id: i.id, section: i.sectionLabel, label: i.label, does: i.fate === 'add' ? 'Added' : i.fate === 'update' ? 'Changed' : 'Stays as it is', why: i.why, warnings: i.warnings })) });
  }
  return { layers, missing: missing.length, applies: layers.reduce((n, l) => n + l.added + l.changed, 0) };
}

const words = (n: number) => z.string().trim().max(n); const keys = z.array(words(80)).max(80).default([]);
const setInput = z.object({ rev: z.number().int().min(1).nullish(), name: words(120).min(2, 'Name is required.'), why: words(300).min(3, 'When to use it is required.'), layers: z.array(z.object({ layer: z.enum(LAYERS), pack: words(120) })).min(1, 'Choose at least one pack.').max(20), kinds: z.array(z.enum(Object.keys(KINDS) as [keyof typeof KINDS])).max(10).default([]), programs: keys, plans: keys, counties: keys });
async function saveSet(o: Operator, key: string | null, i: z.infer<typeof setInput>): Promise<{ key: string }> {
  forAll(o); await ensureSets(); if (new Set(i.layers.map((l) => l.pack)).size !== i.layers.length) throw fieldError('layers', 'The same pack is in the set twice.'); const have = await query<{ key: string }>(`select key from pc_pack where key = any($1) and not archived`, [i.layers.map((l) => l.pack)]); if (have.length !== i.layers.length) throw fieldError('layers', 'One of the packs is no longer there.');
  if (i.programs.some((p) => !starterProgram(p))) throw fieldError('programs', 'Select from the list.'); if (i.plans.some((p) => placeOf(p)?.kind !== 'plan') || i.counties.some((p) => placeOf(p)?.kind !== 'county')) throw fieldError('plans', 'Select from the list.');
  const [same] = await query(`select 1 from pc_starter_set where lower(name) = lower($1) and key is distinct from $2 and not archived`, [i.name, key]); if (same) throw fieldError('name', 'A set with this name already exists.'); const at = now(); const values = [i.name, i.why, JSON.stringify(i.layers), i.kinds, i.programs, i.plans, i.counties, at, o.user.name];
  if (key) { const old = await load(key); if (old.shipped) throw badRequest('A built-in set can’t be changed. Make a copy.'); const [saved] = await query(`update pc_starter_set set name = $1, why = $2, layers = $3, kinds = $4, programs = $5, plans = $6, counties = $7, updated_at = $8, updated_by_name = $9, rev = rev + 1 where key = $10 and rev = $11 returning key`, [...values, key, i.rev ?? 0]); if (!saved) throw conflict('Somebody changed this set in the meantime. Open it again.'); await consoleAudit(o, { action: 'pack.set_change', area: 'packs', target: key, summary: `Changed the starter set “${i.name}”.`, before: { name: old.name, layers: old.layers }, after: { name: i.name, layers: i.layers } }); return { key }; }
  const base = `own_${slug(i.name).slice(0, 60) || 'set'}`; const used = new Set((await query<{ key: string }>(`select key from pc_starter_set where key like $1`, [`${base}%`])).map((x) => x.key)); let next = base; for (let n = 2; used.has(next); n++) next = `${base}_${n}`;
  const [saved] = await query(`insert into pc_starter_set (name, why, layers, kinds, programs, plans, counties, created_at, created_by_name, updated_at, updated_by_name, key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$9,$10) on conflict (key) do nothing returning key`, [...values, next]); if (!saved) throw conflict('Somebody just made a set with this name.'); await consoleAudit(o, { action: 'pack.set_new', area: 'packs', target: next, summary: `Made the starter set “${i.name}”.`, after: { layers: i.layers } }); return { key: next };
}
async function archiveSet(o: Operator, key: string): Promise<{ ok: true }> { forAll(o); const s = await load(key); if (s.shipped) throw badRequest('A built-in set can’t be archived.'); await query(`update pc_starter_set set archived = true, updated_at = $2, updated_by_name = $3, rev = rev + 1 where key = $1`, [key, now(), o.user.name]); await consoleAudit(o, { action: 'pack.set_archive', area: 'packs', target: key, summary: `Archived the starter set “${s.name}”.` }); return { ok: true }; }

type P = { Params: { key: string } }; const agency = z.object({ agencyId: z.uuid('Agency is required.') });
export async function starterSetRoutes(app: FastifyInstance): Promise<void> {
  const op = (request: FastifyRequest) => requireOperator(request, 'packs.manage');
  app.get('/api/console/starter-sets', async (request) => listSets(await op(request)));
  app.get<P>('/api/console/starter-sets/:key', async (request) => setDetail(await op(request), request.params.key));
  app.post('/api/console/starter-sets', async (request) => saveSet(await op(request), null, setInput.parse(request.body)));
  app.put<P>('/api/console/starter-sets/:key', async (request) => saveSet(await op(request), request.params.key, setInput.parse(request.body)));
  app.post<P>('/api/console/starter-sets/:key/archive', async (request) => archiveSet(await op(request), request.params.key));
  app.post<P>('/api/console/starter-sets/:key/preview', async (request) => previewSet(await op(request), request.params.key, agency.parse(request.body).agencyId));
  app.post<P>('/api/console/starter-sets/:key/install', async (request) => { const o = await op(request); const b = agency.parse(request.body); assertAgencyScope(o, b.agencyId); await requireConfirmed(request, o); return installSet(o, request.params.key, b.agencyId); });
}
