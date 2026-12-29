// Letting a version of a pack out to the agencies that were set up with it, a ring at a time: our demo agencies, pilot agencies, everyone. Each agency is worked through by itself and has its
// own result; what an agency changed itself stays; the whole release can be taken back. More than one production agency needs a second person.
// Precedents: Microsoft Intune's deployment rings; LaunchDarkly's percentage rollouts; Salesforce push upgrades, which list the result for each subscriber.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, transaction, whenKept } from '../../../db/client.js';
import { onOneServer } from '../../../db/locks.js';
import { across } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, forbidden, HttpError, logFailure, notFound } from '../../../lib/errors.js';
import { every, inBackground } from '../../../lib/jobs.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { getPack, rollbackInstall } from '../packs/store.js';
import { platformInfo } from '../tenant-info.js';
import { approvalKind, askApproval } from './approvals.js';
import { goesIn, installPlanned, oneAtATime, packAt, planFor, staysOut } from './pack-plan.js';
import { changeLines, itemLines } from './pack-words.js';

registerDdl(
  `create table if not exists pc_agency_ring (agency_id uuid primary key references agency(id) on delete cascade, ring text not null, updated_at timestamptz not null, updated_by_name text)`,
  `create table if not exists pc_pack_release (id uuid primary key default gen_random_uuid(), pack_id uuid not null references pc_pack(id) on delete cascade, version integer not null, ring text not null, state text not null, notes text, asked_by text not null, asked_by_name text not null,
     asked_at timestamptz not null, started_at timestamptz, finished_at timestamptz, back_reason text, back_by text, back_by_name text, back_at timestamptz, reference text, back_reference text)`,
  `alter table pc_pack_release add column if not exists reference text, add column if not exists back_reference text`,
  // Two releases of one pack at the same time would each count on a state the other is changing.
  `create unique index if not exists pc_pack_release_one on pc_pack_release (pack_id) where state in ('approval', 'running', 'taking_back')`,
  `create table if not exists pc_pack_release_agency (release_id uuid not null references pc_pack_release(id) on delete cascade, agency_id uuid not null references agency(id) on delete cascade, state text not null default 'waiting', from_version integer, install_id uuid, added integer not null default 0, changed integer not null default 0,
     kept jsonb not null default '[]', message text, at timestamptz, primary key (release_id, agency_id))`,
);

export const RINGS = ['demo', 'pilot', 'everyone'] as const; export type Ring = (typeof RINGS)[number];
export const RING_NAMES: Record<Ring, string> = { demo: 'Demo agencies', pilot: 'Pilot agencies', everyone: 'Everyone' };
interface Lite { id: string; name: string; status: string; settings: Record<string, unknown>; ring: Ring | null }
/** Nobody has to sort anything: an agency without real records tries things first, and every other one comes last. */
export const ringOf = (a: Pick<Lite, 'ring' | 'settings'>): Ring => a.ring ?? (platformInfo(a).kind === 'production' ? 'everyone' : 'demo');
const isReal = (a: Pick<Lite, 'settings'>) => platformInfo(a).kind === 'production';
const agencies = (o: Pick<Operator, 'scopeAgencyId'>, only?: string[]) => query<Lite>(`select a.id, a.name, a.status, a.settings, r.ring from agency a left join pc_agency_ring r on r.agency_id = a.id where a.settings->'platform'->>'company' is distinct from 'true' and ($1::uuid is null or a.id = $1) and ($2::uuid[] is null or a.id = any($2)) order by lower(a.name)`, [o.scopeAgencyId, only ?? null]);
async function listRings(o: Operator) { return { rings: RINGS.map((r) => ({ value: r, label: RING_NAMES[r] })), agencies: (await agencies(o)).filter((a) => a.status !== 'closed').map((a) => ({ id: a.id, name: a.name, ring: ringOf(a), chosen: a.ring !== null, real: isReal(a) })) }; }
async function setRing(o: Operator, id: string, ring: Ring): Promise<{ ok: true }> {
  assertAgencyScope(o, id); forAll(o); const [a] = await agencies(o, [id]); if (!a) throw notFound('Agency'); const was = ringOf(a); if (was === ring && a.ring) return { ok: true };
  await query(`insert into pc_agency_ring (agency_id, ring, updated_at, updated_by_name) values ($1,$2,$3,$4) on conflict (agency_id) do update set ring = excluded.ring, updated_at = excluded.updated_at, updated_by_name = excluded.updated_by_name`, [id, ring, now(), o.user.name]);
  await consoleAudit(o, { action: 'pack.ring', area: 'packs', agencyId: id, summary: `Moved ${a.name} to the ring “${RING_NAMES[ring]}”.`, before: { ring: was }, after: { ring } }); return { ok: true };
}
const forAll = (o: Operator): void => { if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); };

/** The agencies of a ring, and of those before it, that have the pack in an earlier version. */
async function reached(packId: string, version: number, ring: Ring): Promise<Array<Lite & { version: number; at: Ring }>> {
  const have = await query<{ agency_id: string; version: number }>(`select distinct on (agency_id) agency_id, version from pc_pack_install where pack_id = $1 and status = 'applied' order by agency_id, installed_at desc`, [packId]); const old = new Map(have.filter((h) => h.version < version).map((h) => [h.agency_id, h.version])); if (!old.size) return [];
  return (await agencies({ scopeAgencyId: null }, [...old.keys()])).filter((a) => a.status !== 'closed').map((a) => ({ ...a, version: old.get(a.id)!, at: ringOf(a) })).filter((a) => RINGS.indexOf(a.at) <= RINGS.indexOf(ring));
}
async function plan(id: string, version: number | null, ring: Ring) {
  const p = await packAt(id, version); const list = await reached(p.pack.id, p.version.version, ring); const all = await reached(p.pack.id, p.version.version, 'everyone'); const real = list.filter(isReal).length;
  const [tried] = await query<{ n: number }>(`select count(*)::int as n from pc_pack_release where pack_id = $1 and version = $2 and state = 'done'`, [p.pack.id, p.version.version]);
  return { version: p.version.version, ring, agencies: list.map((a) => ({ id: a.id, name: a.name, ring: RING_NAMES[a.at], version: a.version, real: isReal(a) })), real, second: real > 1, tried: tried!.n > 0, counts: RINGS.map((r) => ({ ring: r, label: RING_NAMES[r], n: all.filter((a) => a.at === r).length })) };
}
/** What one agency would get, and what it keeps. The page asks for one agency after the other, never for all of them at once. */
export async function planAt(o: Operator, id: string, version: number | null, agencyId: string) {
  assertAgencyScope(o, agencyId); const p = await packAt(id, version); const { items } = await planFor(o, agencyId, p.version.content);
  return { added: items.filter((i) => i.fate === 'add').length, changed: items.filter((i) => i.fate === 'update').length, kept: items.filter((i) => i.why).length, same: items.filter((i) => i.fate === 'same').length,
    items: items.filter((i) => i.fate !== 'same').map((i) => ({ id: i.id, section: i.sectionLabel, label: i.label, does: i.fate === 'add' ? 'Added' : i.fate === 'update' ? 'Changed' : 'Stays as it is', why: i.why, lines: i.here ? changeLines(i.section, i.here, i.next) : itemLines(i.section, i.next) })) };
}

const releaseInput = z.object({ version: z.number().int().min(1), ring: z.enum(RINGS), notes: z.string().trim().max(1000).nullish().transform((x) => x || null) });
export async function askRelease(o: Operator, id: string, i: z.infer<typeof releaseInput>): Promise<{ id: string; waits: boolean }> {
  forAll(o); const p = await packAt(id, i.version); const list = await reached(p.pack.id, p.version.version, i.ring); if (!list.length) throw badRequest('No agency in this ring has an earlier version of this pack.'); const real = list.filter(isReal); const waits = real.length > 1;
  // The release and its agencies become visible together: one without agencies would count as finished.
  return transaction(async () => {
  const [r] = await query<{ id: string }>(`insert into pc_pack_release (pack_id, version, ring, state, notes, asked_by, asked_by_name, asked_at, reference) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (pack_id) where state in ('approval', 'running', 'taking_back') do nothing returning id`, [p.pack.id, p.version.version, i.ring, waits ? 'approval' : 'running', i.notes, o.user.id, o.user.name, now(), o.reference ?? null]); if (!r) throw conflict('Another release of this pack is not finished yet.');
  // The agencies are written down now, so that whoever approves decides about exactly these.
  await query(`insert into pc_pack_release_agency (release_id, agency_id, from_version) select $1, x.id, x.v from unnest($2::uuid[], $3::int[]) as x(id, v)`, [r.id, list.map((a) => a.id), list.map((a) => a.version)]);
  const title = `Release “${p.pack.name}” version ${p.version.version} to ${count(list.length, 'agency', 'agencies')}`;
  if (waits) {
    await askApproval(o, { kind: 'pack_release', title, summary: `${RING_NAMES[i.ring]}. What an agency changed itself stays as it is, and the release can be taken back.`, changes: list.map((a) => ({ what: a.name, before: `Version ${a.version}`, after: `Version ${p.version.version}` })), payload: { id: r.id }, reach: list.length, reason: i.notes });
  } else { await consoleAudit(o, { action: 'pack.release', area: 'packs', target: `${p.pack.key}@${p.version.version}`, summary: `${title}.`, reason: i.notes, after: { ring: i.ring, agencies: list.map((a) => a.name) } }); await begin(r.id); }
  return { id: r.id, waits };
  });
}
approvalKind<{ id: string }>('pack_release', { label: 'Release of a setup pack', needs: 'packs.manage',
  apply: async ({ id }) => { const [r] = await query<{ id: string }>(`update pc_pack_release set state = 'running' where id = $1 and state = 'approval' returning id`, [id]); if (!r) throw conflict('This release was taken back or has started already.'); const [n] = await query<{ n: number }>(`select count(*)::int as n from pc_pack_release_agency where release_id = $1`, [id]); await begin(id); return `The release has started at ${count(n!.n, 'agency', 'agencies')}.`; },
  dropped: async ({ id }) => { await query(`update pc_pack_release set state = 'withdrawn', finished_at = $2 where id = $1 and state = 'approval'`, [id, now()]); } });

interface Release { id: string; pack_id: string; version: number; ring: Ring; state: string; asked_by: string; asked_by_name: string; back_by: string | null; back_by_name: string | null; back_reason: string | null; reference: string | null; back_reference: string | null }
/** In the background, and only once what asked for it is kept. */
const begin = (id: string): Promise<void> => whenKept(() => inBackground(runRelease(id).catch(logFailure('A release of a setup pack'))));
/** A server that stopped in the middle left an agency marked as being worked on. After this long it is taken up again. */
const LOST_MS = 15 * 60_000;
/** Works through the agencies that wait, one at a time. Safe to run twice at once: each agency is taken by one of them. */
export async function runRelease(id: string): Promise<void> {
  const [r] = await query<Release>(`select * from pc_pack_release where id = $1 and state in ('running', 'taking_back')`, [id]); if (!r) return; const back = r.state === 'taking_back';
  const by = { user: { id: back ? r.back_by! : r.asked_by, name: back ? r.back_by_name! : r.asked_by_name, email: '' }, ip: '', scopeAgencyId: null, reference: (back ? r.back_reference : r.reference) ?? undefined } as unknown as Operator; const [from, during, after] = back ? ['back_waiting', 'back_running', 'taken_back'] : ['waiting', 'running', 'done'];
  if (!back) await query(`update pc_pack_release set started_at = coalesce(started_at, $2) where id = $1`, [id, now()]);
  for (;;) {
    const at = now(); const [mine] = await query<{ agency_id: string; install_id: string | null }>(`update pc_pack_release_agency set state = $3, at = $4 where release_id = $1 and agency_id = (select agency_id from pc_pack_release_agency where release_id = $1 and (state = $2 or (state = $3 and at < $5)) order by agency_id limit 1 for update skip locked) returning agency_id, install_id`, [id, from, during, at, new Date(at.getTime() - LOST_MS)]);
    if (!mine) break;
    const end = (state: string, x: { install?: string | null; added?: number; changed?: number; kept?: unknown[]; message?: string | null } = {}) => query(`update pc_pack_release_agency set state = $3, install_id = coalesce($4, install_id), added = coalesce($5, added), changed = coalesce($6, changed), kept = coalesce($7, kept), message = $8, at = $9 where release_id = $1 and agency_id = $2`, [id, mine.agency_id, state, x.install ?? null, x.added ?? null, x.changed ?? null, x.kept ? JSON.stringify(x.kept) : null, x.message ?? null, now()]);
    try {
      await oneAtATime(mine.agency_id, async () => {
        if (back) {
          const [i] = await query<{ status: string; n: number }>(`select status, jsonb_array_length(snapshot) as n from pc_pack_install where id = $1`, [mine.install_id]);
          if (i?.status === 'applied' && i.n > 0) { const done = await rollbackInstall(by, mine.install_id!, { confirm: true, reason: r.back_reason!, allMayStay: true }); await end(after, { kept: done.kept.map((k) => ({ label: k.label, reason: k.reason })) }); return; }
          if (i?.status === 'applied') await query(`update pc_pack_install set status = 'rolled_back', rolled_back_at = $2, rolled_back_by = $3, rolled_back_by_name = $4 where id = $1`, [mine.install_id, now(), by.user.id, by.user.name]); await end(after); return;
        }
        // Between asking and now the agency can have got this version or a newer one. An older one never goes over it.
        const [has] = await query<{ version: number }>(`select version from pc_pack_install where pack_id = $1 and agency_id = $2 and status = 'applied' order by installed_at desc, id desc limit 1`, [r.pack_id, mine.agency_id]); if (has && has.version >= r.version) { await end(after, { message: `The agency has version ${has.version} already. Nothing was changed.` }); return; }
        const p = await packAt(r.pack_id, r.version); const { plan: seen, result } = await installPlanned(by, mine.agency_id, p.pack, p.version, { note: true }); const failed = new Set((result.skipped ?? []).map((x) => `${x.section}|${x.label}`)); const did = goesIn(seen.items).filter((x) => !failed.has(`${x.sectionLabel}|${x.label}`));
        const kept = [...staysOut(seen.items), ...(result.skipped ?? []).map((x) => ({ label: x.label, reason: x.reason }))];
        await end(result.ok ? 'done' : 'failed', { install: result.installId ?? null, added: did.filter((x) => x.fate === 'add').length, changed: did.filter((x) => x.fate === 'update').length, kept, message: result.ok ? null : result.message ?? 'It could not be installed.' });
      });
    } catch (e) { if (!(e instanceof HttpError)) logFailure('Releasing a setup pack to an agency')(e); await end(back ? 'back_failed' : 'failed', { message: e instanceof HttpError ? e.message : 'It could not be finished. Try again.' }); }
  }
  // Whoever takes the last agency closes the release.
  await query(`update pc_pack_release set state = $2, finished_at = $3 where id = $1 and state = $4 and not exists (select 1 from pc_pack_release_agency where release_id = $1 and state = any($5))`, [id, back ? 'taken_back' : 'done', now(), r.state, [from, during]]);
}
/** A release that a server left in the middle goes on. */
export async function goOn(): Promise<void> { for (const r of await query<{ id: string }>(`select id from pc_pack_release where state in ('running', 'taking_back') order by asked_at`)) await runRelease(r.id); }
every(() => across('jobs', () => onOneServer('pack releases', goOn)).catch(logFailure('Releases of setup packs')), 5 * 60_000);

async function load(o: Operator, id: string): Promise<Release & { pack: string; key: string }> { forAll(o); const [r] = await query<Release & { pack: string; key: string }>(`select r.*, p.name as pack, p.key from pc_pack_release r join pc_pack p on p.id = r.pack_id where r.id = $1`, [id]); if (!r) throw notFound('Release'); return r; }
const busy = (e: unknown): never => { if ((e as { code?: string }).code === '23505') throw conflict('Another release of this pack is not finished yet.'); throw e; };
async function again(o: Operator, id: string): Promise<{ ok: true }> {
  const r = await load(o, id); if (!['done', 'taken_back'].includes(r.state)) throw badRequest('This release is still running.'); const back = r.state === 'taken_back';
  return transaction(async () => {
  const [mine] = await query(`update pc_pack_release set state = $2, finished_at = null, reference = case when $4 then reference else coalesce($5, reference) end, back_reference = case when $4 then coalesce($5, back_reference) else back_reference end where id = $1 and state = $3 returning id`, [id, back ? 'taking_back' : 'running', r.state, back, o.reference ?? null]).catch(busy); if (!mine) throw conflict('Somebody is trying this release again already.');
  const rows = await query(`update pc_pack_release_agency set state = $3, message = null where release_id = $1 and state = $2 returning agency_id`, [id, back ? 'back_failed' : 'failed', back ? 'back_waiting' : 'waiting']); if (!rows.length) throw badRequest('It worked at every agency.');
  await consoleAudit(o, { action: 'pack.release_again', area: 'packs', target: `${r.key}@${r.version}`, summary: `Tried the release of “${r.pack}” version ${r.version} again at ${count(rows.length, 'agency', 'agencies')}.` }); await begin(id); return { ok: true as const };
  });
}
export async function takeBack(o: Operator, id: string, reason: string): Promise<{ ok: true }> {
  const r = await load(o, id); if (r.state !== 'done') throw badRequest(r.state === 'running' ? 'The release is still running. Take it back when it has finished.' : 'This release was taken back already.');
  const [n] = await query<{ n: number }>(`select count(*)::int as n from pc_pack_release_agency where release_id = $1 and state = 'done' and install_id is not null`, [id]); if (!n!.n) throw badRequest('This release changed nothing.');
  return transaction(async () => {
  const [mine] = await query(`update pc_pack_release set state = 'taking_back', back_reason = $2, back_by = $3, back_by_name = $4, back_at = $5, back_reference = $6 where id = $1 and state = 'done' returning id`, [id, reason, o.user.id, o.user.name, now(), o.reference ?? null]).catch(busy); if (!mine) throw conflict('Somebody is taking this release back already.');
  await query(`update pc_pack_release_agency set state = 'back_waiting' where release_id = $1 and state = 'done' and install_id is not null`, [id]); await consoleAudit(o, { action: 'pack.release_back', area: 'packs', target: `${r.key}@${r.version}`, summary: `Took back the release of “${r.pack}” version ${r.version} at ${count(n!.n, 'agency', 'agencies')}.`, reason }); await begin(id); return { ok: true as const };
  });
}
const STATES: Record<string, string> = { approval: 'Waits for approval', running: 'Running', done: 'Released', withdrawn: 'Not approved', taking_back: 'Being taken back', taken_back: 'Taken back' };
const AT: Record<string, string> = { waiting: 'Waits', running: 'Running', done: 'Done', failed: 'Did not work', back_waiting: 'Waits', back_running: 'Running', taken_back: 'Taken back', back_failed: 'Not taken back' };
export async function listReleases(o: Operator, id: string) {
  const pack = await getPack(id);
  const rows = await query<Release & { asked_at: Date; finished_at: Date | null; notes: string | null; agencies: Array<{ id: string; name: string; state: string; from: number | null; added: number; changed: number; kept: Array<{ label: string; reason: string }>; message: string | null }> }>(`select r.*, coalesce((select jsonb_agg(jsonb_build_object('id', x.agency_id, 'name', a.name, 'state', x.state, 'from', x.from_version, 'added', x.added, 'changed', x.changed, 'kept', x.kept, 'message', x.message) order by lower(a.name)) from pc_pack_release_agency x join agency a on a.id = x.agency_id where x.release_id = r.id and ($2::uuid is null or x.agency_id = $2)), '[]') as agencies from pc_pack_release r where r.pack_id = $1 order by r.asked_at desc limit 50`, [pack.id, o.scopeAgencyId]);
  return { releases: rows.filter((r) => !o.scopeAgencyId || r.agencies.length).map((r) => ({ id: r.id, version: r.version, ring: RING_NAMES[r.ring], state: r.state, stateLabel: STATES[r.state] ?? r.state, notes: r.notes, by: r.asked_by_name, at: r.asked_at, finishedAt: r.finished_at, backReason: r.back_reason, backBy: r.back_by_name, running: ['running', 'taking_back'].includes(r.state), agencies: r.agencies.map((a) => ({ ...a, stateLabel: AT[a.state] ?? a.state, failed: ['failed', 'back_failed'].includes(a.state) })) })) };
}

type P = { Params: { id: string; agencyId: string }; Querystring: Record<string, string | undefined> }; const ver = z.coerce.number().int().min(1).optional().transform((x) => x ?? null); const uuid = z.uuid('This address is not valid.');
export async function releaseRoutes(app: FastifyInstance): Promise<void> {
  const op = (request: FastifyRequest) => requireOperator(request, 'packs.manage');
  app.get<P>('/api/console/packs/:id/release-plan', async (request) => { forAll(await op(request)); const q = z.object({ version: ver, ring: z.enum(RINGS).default('demo') }).parse(request.query); return plan(request.params.id, q.version, q.ring); });
  app.get<P>('/api/console/packs/:id/release-plan/:agencyId', async (request) => planAt(await op(request), request.params.id, ver.parse(request.query.version), uuid.parse(request.params.agencyId)));
  app.get<P>('/api/console/packs/:id/releases', async (request) => listReleases(await op(request), request.params.id));
  app.post<P>('/api/console/packs/:id/releases', async (request) => { const o = await op(request); const b = releaseInput.parse(request.body); forAll(o); await requireConfirmed(request, o); return askRelease(o, request.params.id, b); });
  app.post<P>('/api/console/pack-releases/:id/again', async (request) => { const o = await op(request); forAll(o); await requireConfirmed(request, o); return again(o, uuid.parse(request.params.id)); });
  app.post<P>('/api/console/pack-releases/:id/take-back', async (request) => { const o = await op(request); const b = z.object({ reason: z.string().trim().min(5, 'Reason is required.').max(1000) }).parse(request.body); forAll(o); await requireConfirmed(request, o); return takeBack(o, uuid.parse(request.params.id), b.reason); });
  app.get('/api/console/agency-rings', async (request) => listRings(await op(request)));
  app.put<P>('/api/console/agency-rings/:id', async (request) => setRing(await op(request), uuid.parse(request.params.id), z.object({ ring: z.enum(RINGS) }).parse(request.body).ring));
}
