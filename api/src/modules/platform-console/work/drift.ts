// Where an agency differs from what it was set up with: a newer version is out, the agency changed something, or it removed something. Each difference can be offered as an update, kept with
// a reason, or taken into the pack. It is worked out at night and for one agency on demand, never for all of them while somebody waits.
// Precedents: AWS CloudFormation drift detection; Microsoft Intune's "Conflict" and "Not applicable"; Salesforce package subscribers.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { onOneServer } from '../../../db/locks.js';
import { across } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, HttpError, logFailure, notFound } from '../../../lib/errors.js';
import { every } from '../../../lib/jobs.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { itemHash } from '../packs/diff.js';
import { SECTION_LABELS, type PackItem, type SectionKey } from '../packs/safety.js';
import { HANDLERS } from '../packs/sections.js';
import { getPack } from '../packs/store.js';
import { idOf, installPlanned, leftBy, oneAtATime, packAt, planFor, standing } from './pack-plan.js';
import { ringOf, RINGS, type Ring } from './pack-release.js';
import { copyPack, forAll, putWhole } from './pack-studio.js';
import { changeLines, itemLines } from './pack-words.js';
import { addWaiting, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_pack_drift (agency_id uuid not null references agency(id) on delete cascade, pack_id uuid not null references pc_pack(id) on delete cascade, state text not null, installed_version integer not null, latest_version integer not null, install_id uuid, items jsonb not null default '[]', relied integer not null default 0, relied_since timestamptz, problem text, computed_at timestamptz not null, primary key (agency_id, pack_id))`,
  `create table if not exists pc_drift_keep (agency_id uuid not null references agency(id) on delete cascade, pack_id uuid not null references pc_pack(id) on delete cascade, item text not null, version integer not null, reason text not null, kept_at timestamptz not null, kept_by text not null, kept_by_name text not null, primary key (agency_id, pack_id, item))`,
);

type What = 'new' | 'changed' | 'left' | 'own' | 'gone';
export interface DriftItem { id: string; section: string; label: string; what: What; whatLabel: string; lines: string[]; /** What still names an item that was removed. */ needed: string[]; kept: { reason: string; by: string } | null; /** Whether the agency's own state can be copied into the pack. */ takeable: boolean }
type State = 'same' | 'update' | 'own' | 'gone' | 'failed';
const WHAT: Record<What, string> = { new: 'New in the pack', changed: 'Changed in the pack', left: 'Not installed', own: 'Changed by the agency', gone: 'Removed by the agency' };
const STATE: Record<State | 'unknown', string> = { same: 'Up to date', update: 'Newer version', own: 'Changed by the agency', gone: 'Item removed', failed: 'Could not be compared', unknown: 'Not compared yet' };

/** Which sections can name an item of another one. */
const NAMED_BY: Partial<Record<SectionKey, SectionKey[]>> = { picklists: ['custom_fields', 'forms'], custom_fields: ['record_types', 'saved_views', 'automation_rules', 'reports'], roles: ['workflows', 'automation_rules', 'approvals'], forms: ['workflows', 'note_rules', 'automation_rules'], workflows: ['automation_rules'], programs: ['program_rules', 'note_rules', 'appointment_types'] };
/** What the agency still has that names the removed item, so that it no longer works as it should. */
async function namedStill(section: SectionKey, item: PackItem, read: (s: SectionKey) => Promise<PackItem[]>): Promise<string[]> {
  const out: string[] = [];
  for (const s of NAMED_BY[section] ?? []) for (const other of await read(s)) {
    const text = JSON.stringify(other.data); const names = section === 'programs' ? other.refs?.program?.name === item.data.name : section === 'custom_fields' ? other.data.object === item.data.object && text.includes(JSON.stringify(String(item.data.key ?? item.key.split(/[.:]/).at(-1)))) : text.includes(JSON.stringify(item.key)); if (names) out.push(`${SECTION_LABELS[s]}: ${other.label}`);
  }
  return out.slice(0, 10);
}

type By = Pick<Operator, 'user' | 'ip'>; const NIGHT = { user: { id: 'system', name: 'SupportSync', email: '' }, ip: '' } as unknown as By;
/** Compares one agency with one pack and keeps the result. */
export async function compareOne(by: By, agencyId: string, packId: string): Promise<State | null> {
  const installs = await standing(agencyId, packId); const last = installs.filter((i) => i.status === 'applied').at(-1); if (!last) { await query(`delete from pc_pack_drift where agency_id = $1 and pack_id = $2`, [agencyId, packId]); return null; }
  const latest = (await query<{ version: number }>(`select max(version)::int as version from pc_pack_version where pack_id = $1`, [packId]))[0]!.version; let state: State = 'failed'; let items: DriftItem[] = []; let problem: string | null = null;
  try {
    const { version } = await packAt(packId, latest); const plan = await planFor(by, agencyId, version.content); const keeps = new Map((await query<{ item: string; reason: string; kept_by_name: string }>(`select item, reason, kept_by_name from pc_drift_keep where agency_id = $1 and pack_id = $2 and version >= $3`, [agencyId, packId, latest])).map((k) => [k.item, { reason: k.reason, by: k.kept_by_name }]));
    const cache = new Map<SectionKey, Promise<PackItem[]>>(); const read = (s: SectionKey) => { if (!cache.has(s)) cache.set(s, HANDLERS[s].read(plan.env).then((r) => r.items)); return cache.get(s)!; }; const newer = last.version < latest;
    // What another pack or the agency itself put there before this pack came was never ours to compare: only what this pack left counts as changed.
    const ours = leftBy(await standing(agencyId), plan.env);
    for (const i of plan.items) {
      const mine = ours.get(i.at); if (i.fate === 'same' || i.fate === 'blocked' || (i.fate === 'own' && !mine)) continue; const what: What = i.fate === 'own' ? 'own' : i.fate === 'gone' ? 'gone' : !newer ? 'left' : i.fate === 'add' ? 'new' : 'changed';
      items.push({ id: i.id, section: i.sectionLabel, label: i.label, what, whatLabel: WHAT[what], lines: what === 'own' ? changeLines(i.section, i.next, i.here!) : what === 'gone' ? [] : i.here ? changeLines(i.section, i.here, i.next) : itemLines(i.section, i.next), needed: what === 'gone' ? await namedStill(i.section, i.next, read) : [], kept: keeps.get(i.id) ?? keeps.get('*') ?? null, takeable: what === 'own' });
    }
    const open = items.filter((i) => !i.kept); state = open.some((i) => i.what === 'new' || i.what === 'changed') ? 'update' : open.some((i) => i.what === 'gone') ? 'gone' : open.length ? 'own' : 'same';
  } catch (e) { if (!(e instanceof HttpError)) logFailure('Comparing an agency with its setup pack')(e); problem = e instanceof HttpError ? e.message : 'It could not be compared.'; items = []; }
  const relied = items.filter((i) => !i.kept && i.needed.length).length; const at = now();
  await query(`insert into pc_pack_drift (agency_id, pack_id, state, installed_version, latest_version, install_id, items, relied, relied_since, problem, computed_at) values ($1,$2,$3,$4,$5,$6,$7,$8,case when $8 > 0 then $10::timestamptz end,$9,$10)
    on conflict (agency_id, pack_id) do update set state = excluded.state, installed_version = excluded.installed_version, latest_version = excluded.latest_version, install_id = excluded.install_id, items = excluded.items, relied = excluded.relied, relied_since = case when excluded.relied > 0 then coalesce(pc_pack_drift.relied_since, excluded.computed_at) end, problem = excluded.problem, computed_at = excluded.computed_at`, [agencyId, packId, state, last.version, latest, last.id, JSON.stringify(items), relied, problem, at]);
  return state;
}
const packsOf = async (agencyId: string) => (await query<{ pack_id: string }>(`select distinct i.pack_id from pc_pack_install i join pc_pack p on p.id = i.pack_id where i.agency_id = $1 and i.status = 'applied' and not p.archived`, [agencyId])).map((r) => r.pack_id);
export async function compareAgency(by: By, agencyId: string): Promise<void> { for (const id of await packsOf(agencyId)) await compareOne(by, agencyId, id); }

/** The agencies whose turn it is today, a few in each run. Each one is looked at once a day, a failed one too, so that it cannot hold up the others. */
export async function compareNightly(most = 25): Promise<number> {
  const day = dayIn(DEFAULT_ZONE); const due = await query<{ id: string }>(`select i.agency_id as id from pc_pack_install i join agency a on a.id = i.agency_id and a.status <> 'closed' join pc_pack p on p.id = i.pack_id and not p.archived left join pc_pack_drift d on d.agency_id = i.agency_id and d.pack_id = i.pack_id where i.status = 'applied' group by i.agency_id having bool_or(d.computed_at is null) or min((d.computed_at at time zone $1)::date) < $2::date order by min(d.computed_at) nulls first limit $3`, [DEFAULT_ZONE, day, most]);
  for (const a of due) await compareAgency(NIGHT, a.id).catch(logFailure('Comparing an agency with its setup packs')); return due.length;
}
every(() => across('jobs', () => onOneServer('pack differences', async () => { await compareNightly(); })).catch(logFailure('Differences from setup packs')), 60 * 60_000);

// ---------- The page ----------
interface Line { agency_id: string; agency: string; pack_id: string; pack: string; version: number; latest: number; install_id: string; at: Date; d_state: State | null; d_install: string | null; d_latest: number | null; items: DriftItem[] | null; problem: string | null; computed_at: Date | null; relied: number | null; relied_since: Date | null }
const lines = (only: string | null) => query<Line>(`select i.agency_id, a.name as agency, i.pack_id, p.name as pack, i.version, i.id as install_id, i.installed_at as at, (select max(v.version)::int from pc_pack_version v where v.pack_id = i.pack_id) as latest, d.state as d_state, d.install_id as d_install, d.latest_version as d_latest, d.items, d.problem, d.computed_at, d.relied, d.relied_since
  from (select distinct on (agency_id, pack_id) * from pc_pack_install where status = 'applied' and ($1::uuid is null or agency_id = $1) order by agency_id, pack_id, installed_at desc, id desc) i join agency a on a.id = i.agency_id and a.status <> 'closed' join pc_pack p on p.id = i.pack_id and not p.archived left join pc_pack_drift d on d.agency_id = i.agency_id and d.pack_id = i.pack_id order by lower(a.name), lower(p.name)`, [only]);
/** A result counts only for the install and the version that it was worked out for. */
const fresh = (l: Line) => l.d_state !== null && l.d_install === l.install_id && l.d_latest === l.latest;
function shown(l: Line) {
  const state = fresh(l) ? l.d_state! : 'unknown'; const items = fresh(l) ? l.items ?? [] : []; const n = (w: What[]) => items.filter((i) => !i.kept && w.includes(i.what)).length;
  return { id: `${l.agency_id}:${l.pack_id}`, agencyId: l.agency_id, agency: l.agency, packId: l.pack_id, pack: l.pack, version: l.version, latest: l.latest, state, stateLabel: STATE[state], installedAt: l.at, checkedAt: l.computed_at, problem: fresh(l) ? l.problem : null, updates: n(['new', 'changed']), own: n(['own', 'left']), gone: n(['gone']), kept: items.filter((i) => i.kept).length };
}
const list = async (o: Operator) => ({ rows: (await lines(o.scopeAgencyId)).map(shown), states: Object.entries(STATE).map(([value, label]) => ({ value, label })) });
async function detail(o: Operator, agencyId: string, packId: string) {
  assertAgencyScope(o, agencyId); const l = (await lines(agencyId)).find((x) => x.pack_id === packId); if (!l) throw notFound('Setup of this agency'); const version = (await packAt(packId)).version;
  return { ...shown(l), notes: version.notes, items: fresh(l) ? l.items ?? [] : [] };
}
async function check(o: Operator, agencyId: string): Promise<{ ok: true }> { assertAgencyScope(o, agencyId); if (!(await packsOf(agencyId)).length) throw badRequest('This agency has no setup pack.'); await compareAgency(o, agencyId); return { ok: true }; }

async function offer(o: Operator, agencyId: string, packId: string) {
  assertAgencyScope(o, agencyId); const { pack, version } = await packAt(packId); const plan = await planFor(o, agencyId, version.content);
  return { pack: pack.name, version: version.version, notes: version.notes, token: plan.token, items: plan.items.filter((i) => i.fate !== 'same').map((i) => ({ id: i.id, section: i.sectionLabel, label: i.label, does: i.here ? 'Changed' : 'Added', why: i.why, blocked: i.fate === 'blocked', /** Chosen from the start. What is the agency's own has to be chosen by a person. */ chosen: i.fate === 'add' || i.fate === 'update', warnings: i.warnings, lines: i.here ? changeLines(i.section, i.here, i.next) : itemLines(i.section, i.next) })) };
}
const updateInput = z.object({ version: z.number().int().min(1), token: z.string().max(200), items: z.array(z.string().max(400)).max(1000) });
async function update(o: Operator, agencyId: string, packId: string, b: z.infer<typeof updateInput>, confirmed: () => Promise<void>) {
  assertAgencyScope(o, agencyId); const { pack, version } = await packAt(packId); if (version.version !== b.version) throw conflict('A newer version came out since you looked. Look at the update again.'); if (!b.items.length) throw badRequest('Choose at least one item, or keep the agency’s own.');
  if (!(await packsOf(agencyId)).includes(packId)) throw badRequest('This agency was not set up with this pack.'); const chosen = new Set(b.items);
  // Putting something in place of the agency's own work takes that work away. The token makes sure that the plan read here is the one that is installed.
  if ((await planFor(o, agencyId, version.content)).items.some((i) => chosen.has(i.id) && (i.fate === 'own' || i.fate === 'gone'))) await confirmed();
  const { result } = await oneAtATime(agencyId, () => installPlanned(o, agencyId, pack, version, { only: chosen, also: chosen, note: true, token: b.token })); if (!result.ok) throw badRequest(result.message ?? 'It could not be installed.'); await compareOne(o, agencyId, packId);
  return { applied: result.applied ?? 0, skipped: result.skipped ?? [] };
}
const keepInput = z.object({ version: z.number().int().min(1), items: z.array(z.string().max(400)).min(1, 'Choose at least one item.').max(1000), reason: z.string().trim().min(3, 'Reason is required.').max(500) });
/** Remembered up to this version. The next version asks again, because it can bring a reason to think otherwise. */
async function keep(o: Operator, agencyId: string, packId: string, b: z.infer<typeof keepInput>): Promise<{ ok: true }> {
  const d = await detail(o, agencyId, packId); if (d.latest !== b.version) throw conflict('A newer version came out since you looked. Look at the differences again.'); const names = d.items.filter((i) => b.items.includes(i.id)); if (names.length !== new Set(b.items).size) throw conflict('The differences changed since you looked. Open them again.');
  await query(`insert into pc_drift_keep (agency_id, pack_id, item, version, reason, kept_at, kept_by, kept_by_name) select $1, $2, x, $4, $5, $6, $7, $8 from unnest($3::text[]) as x on conflict (agency_id, pack_id, item) do update set version = excluded.version, reason = excluded.reason, kept_at = excluded.kept_at, kept_by = excluded.kept_by, kept_by_name = excluded.kept_by_name`, [agencyId, packId, [...new Set(b.items)], b.version, b.reason, now(), o.user.id, o.user.name]);
  await consoleAudit(o, { action: 'pack.keep_own', area: 'packs', agencyId, target: d.pack, summary: `Kept ${d.agency}’s own setup at ${count(names.length, 'item')} of the pack “${d.pack}”.`, reason: b.reason, after: { version: b.version, items: names.map((i) => `${i.section}: ${i.label}`) } }); await compareOne(o, agencyId, packId); return { ok: true };
}
async function askAgain(o: Operator, agencyId: string, packId: string, item: string): Promise<{ ok: true }> {
  assertAgencyScope(o, agencyId); const [gone] = await query(`delete from pc_drift_keep where agency_id = $1 and pack_id = $2 and item = $3 returning item`, [agencyId, packId, item]); if (!gone) throw notFound('Item'); await consoleAudit(o, { action: 'pack.keep_own_end', area: 'packs', agencyId, target: item, summary: 'Asks again about an item that the agency kept.' }); await compareOne(o, agencyId, packId); return { ok: true };
}
/** Copies the agency's better version into a draft. It never leaves the agency with its name, and no source counts as confirmed for it. A built-in pack stays as it is: the item goes into its copy. */
export async function takeIn(o: Operator, agencyId: string, packId: string, itemId: string): Promise<{ packId: string; name: string; copied: boolean }> {
  forAll(o); assertAgencyScope(o, agencyId); const { pack, version } = await packAt(packId); const plan = await planFor(o, agencyId, version.content); const i = plan.items.find((x) => x.id === itemId); if (!i?.here || i.fate === 'same') throw conflict('The agency no longer has its own version of this item.');
  if (JSON.stringify([i.here.label, i.here.data]).toLowerCase().includes(plan.agency.name.toLowerCase())) throw badRequest('This item names the agency. Change the pack by hand.');
  const inPack = version.content.sections[i.section]!.find((x) => idOf(i.section, x.key) === itemId)!; const s = inPack.source; const item: PackItem = { key: inPack.key, label: i.section === 'program_rules' || i.section === 'note_rules' ? inPack.label : i.here.label, data: i.here.data, ...(inPack.refs ? { refs: inPack.refs } : {}), ...(s ? { source: s.kind === 'supportsync' ? s : { ...s, confirmed: false, open: 'Taken from an agency. Check it against the source.' } } : {}) };
  let to = { id: pack.id, name: pack.name }; let copied = false;
  if (pack.kind === 'starter') { const [own] = await query<{ id: string; name: string }>(`select id, name from pc_pack where copied_from = $1 and not archived order by created_at limit 1`, [pack.id]); if (own) to = own; else { const name = `${pack.name}, our copy`; to = { ...(await copyPack(o, pack.id, name)), name }; copied = true; } }
  const [draft] = await query<{ rev: number }>(`select rev from pc_pack_draft where pack_id = $1`, [to.id]); await putWhole(o, to.id, draft?.rev ?? 0, [{ section: i.section, item }]);
  await consoleAudit(o, { action: 'pack.take_in', area: 'packs', agencyId, target: (await getPack(to.id)).key, summary: `Took ${i.sectionLabel.toLowerCase()} “${i.label}” from ${plan.agency.name} into the draft of “${to.name}”.`, after: { hash: itemHash(item) } }); return { packId: to.id, name: to.name, copied };
}

/** A released update that waited two weeks, or a removed item that others still name. Everything else can be looked up and is nobody's task. */
const WAITS_DAYS = 14;
addWaiting('pack-drift', { label: 'Differences from setup packs', needs: 'packs.manage', read: async (o) => {
  const all = (await lines(o.scopeAgencyId)).filter(fresh); if (!all.length) return []; const before = addDays(dayIn(DEFAULT_ZONE), -WAITS_DAYS); const out: Waiting[] = [];
  const released = await query<{ pack_id: string; version: number; ring: Ring; at: Date }>(`select pack_id, version, ring, finished_at as at from pc_pack_release where state = 'done' and finished_at is not null order by finished_at`); const rings = new Map((await query<{ id: string; settings: Record<string, unknown>; ring: Ring | null }>(`select a.id, a.settings, r.ring from agency a left join pc_agency_ring r on r.agency_id = a.id where a.id = any($1)`, [[...new Set(all.map((l) => l.agency_id))]])).map((a) => [a.id, ringOf(a)]));
  for (const l of all) {
    const to = `/console/drift?agency=${l.agency_id}&pack=${l.pack_id}`; const r = l.d_state === 'update' ? released.find((x) => x.pack_id === l.pack_id && x.version > l.version && RINGS.indexOf(rings.get(l.agency_id)!) <= RINGS.indexOf(x.ring)) : undefined;
    if (r && dayIn(DEFAULT_ZONE, r.at) <= before) out.push({ key: `drift-update:${l.agency_id}:${l.pack_id}`, group: 'agency', title: `${l.agency}: update of ${l.pack} waits`, why: `Version ${r.version} was released and is not installed here`, to, agencyId: l.agency_id, agency: l.agency, since: r.at, tone: 'warn' });
    if (l.relied) out.push({ key: `drift-gone:${l.agency_id}:${l.pack_id}`, group: 'agency', title: `${l.agency}: ${count(l.relied, 'removed item is', 'removed items are')} still in use`, why: `${l.pack}: other parts of the setup name what was removed`, to, agencyId: l.agency_id, agency: l.agency, since: l.relied_since, tone: 'warn' });
  }
  return out;
} });

type P = { Params: { id: string; packId: string } }; const uuid = z.uuid('This address is not valid.');
export async function driftRoutes(app: FastifyInstance): Promise<void> {
  const op = (request: FastifyRequest) => requireOperator(request, 'packs.manage'); const at = (r: { params: P['Params'] }): [string, string] => [uuid.parse(r.params.id), uuid.parse(r.params.packId)];
  app.get('/api/console/drift', async (request) => list(await op(request)));
  app.get<P>('/api/console/agencies/:id/drift/:packId', async (request) => detail(await op(request), ...at(request)));
  app.post<P>('/api/console/agencies/:id/drift/check', async (request) => check(await op(request), uuid.parse(request.params.id)));
  app.get<P>('/api/console/agencies/:id/drift/:packId/update', async (request) => offer(await op(request), ...at(request)));
  app.post<P>('/api/console/agencies/:id/drift/:packId/update', async (request) => { const o = await op(request); return update(o, ...at(request), updateInput.parse(request.body), async () => { await requireConfirmed(request, o); }); });
  app.post<P>('/api/console/agencies/:id/drift/:packId/keep', async (request) => keep(await op(request), ...at(request), keepInput.parse(request.body)));
  app.post<P>('/api/console/agencies/:id/drift/:packId/ask-again', async (request) => askAgain(await op(request), ...at(request), z.object({ item: z.string().max(400) }).parse(request.body).item));
  app.post<P>('/api/console/agencies/:id/drift/:packId/take', async (request) => takeIn(await op(request), ...at(request), z.object({ item: z.string().max(400) }).parse(request.body).item));
}
