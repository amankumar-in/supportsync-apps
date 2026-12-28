// Stuck work: everything that failed or waits too long, over all queues and links, grouped by cause, and what is safe to do about it. Nothing that may already have gone
// out is sent a second time from here, and claims and plan files are only shown: the agency answers for them. A job is a number, a kind and times; never who it is for.
// Precedents: Sidekiq's retry set, Temporal's reset of a workflow, and Stripe's "Resend" for events.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { inAgency, operatorWork } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, conflict, fieldError, HttpError, logFailure } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { sendAgain } from '../../developer/webhooks.js';
import { controlBatch } from '../../imports/service.js';
import { recount } from '../../messaging/broadcast.js';
import { cancelMessage } from '../../messaging/service.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { operatorCtx } from '../packs/sections.js';
import { loadAgency, platformInfo } from '../tenant-info.js';
import { CAUSES, EXPORT_SILENT, KINDS, ONE, rowsOf, type Kind } from './stuck-kinds.js';

/** How far back ended jobs are shown, when a job counts as old, how many go at once, and from how many the password is asked again. */
const SHOWN_DAYS = 30; const OLD_DAYS = 7; const AT_ONCE = 500; const ASK_FROM = 25;
const back = (days: number) => new Date(now().getTime() - days * 86_400_000); const base = (agencyId: string | null) => [agencyId, now(), back(SHOWN_DAYS)];
export type Act = 'retry' | 'stop' | 'release' | 'aside';
const STOPPABLE: Kind[] = ['messages', 'webhooks', 'reports', 'exports', 'imports', 'api_loads'];

interface Counted { agency_id: string; agency: string; settings: Record<string, unknown>; cause: string; n: number; old: number; live: number; dead: number; since: Date; tries: number | null; next_at: Date | null }
export interface StuckGroup { key: string; kind: Kind; kindName: string; cause: string; title: string; why: string; help: string; to: { path: string; label: string } | null; agencyId: string; agency: string; practice: boolean; n: number; old: number; since: Date; tries: number | null; next: Date | null; can: Act[] }
/** What may be done with a group. Setting aside is for what has ended or what only somebody else can repair. */
const mayDo = (kind: Kind, cause: string, live: number, dead: number): Act[] => [...(CAUSES[cause]?.retry ? ['retry' as const] : []), ...(dead ? ['release' as const] : []), ...(live && STOPPABLE.includes(kind) ? ['stop' as const] : []), ...(!live && !dead ? ['aside' as const] : [])];

export async function stuckGroups(agencyId: string | null): Promise<StuckGroup[]> {
  return operatorWork('figures', async () => {
    const out: StuckGroup[] = [];
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const rows = await query<Counted>(`select g.*, a.name as agency, a.settings from (select agency_id, cause, count(*)::int as n, count(*) filter (where since < $4)::int as old, count(*) filter (where live)::int as live, count(*) filter (where dead)::int as dead, min(since) as since, max(tries)::int as tries, min(next_at) as next_at from (${rowsOf(kind)}) j group by 1, 2) g join agency a on a.id = g.agency_id`, [...base(agencyId), back(OLD_DAYS)]);
      for (const r of rows) { const c = CAUSES[r.cause]!; out.push({ key: `${kind}:${r.cause}:${r.agency_id}`, kind, kindName: KINDS[kind], cause: r.cause, title: c.title, why: c.why, help: c.help, to: c.to ?? null, agencyId: r.agency_id, agency: r.agency, practice: platformInfo(r).kind !== 'production', n: r.n, old: r.old, since: r.since, tries: r.tries, next: r.next_at, can: mayDo(kind, r.cause, r.live, r.dead) }); }
    }
    // Real agencies first, and among them what has waited longest.
    return out.sort((a, b) => Number(a.practice) - Number(b.practice) || new Date(a.since).getTime() - new Date(b.since).getTime());
  });
}
interface JobRow { id: string; agency_id: string; cause: string; since: Date; tries: number | null; next_at: Date | null; live: boolean; dead: boolean }
/** One group, job by job, the oldest first. The short number is enough to find the job in a log. */
export async function stuckJobs(agencyId: string, kind: Kind, cause: string): Promise<{ jobs: Array<{ id: string; number: string; since: Date; tries: number | null; next: Date | null; old: boolean }>; more: number }> {
  return operatorWork('figures', async () => {
    const rows = await query<JobRow & { all: number }>(`select *, count(*) over ()::int as all from (${rowsOf(kind)}) j where cause = $4 order by since, id limit ${AT_ONCE}`, [...base(agencyId), cause]);
    return { jobs: rows.map((r) => ({ id: r.id, number: r.id.slice(0, 8), since: r.since, tries: r.tries, next: r.next_at, old: new Date(r.since) < back(OLD_DAYS) })), more: (rows[0]?.all ?? 0) - rows.length };
  });
}

// ---------- What is done with them ----------
export const wanted = z.object({ kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]], 'Kind is required.'), cause: z.string().max(40), ids: z.array(z.uuid()).min(1, 'Choose at least one job.').max(AT_ONCE, `At most ${AT_ONCE} at once.`).optional(), /** Also those older than a week. */ old: z.boolean().default(true) });
type Wanted = z.infer<typeof wanted>;
/** Exactly the jobs that the action would touch now, the oldest first. The trial and the action itself ask here, so they cannot differ. */
async function chosen(agencyId: string, act: Act, w: Wanted): Promise<{ rows: JobRow[]; all: number; old: number }> {
  const c = CAUSES[w.cause]; if (!c) throw badRequest('Choose a group from the list.');
  if (act === 'retry' && !c.retry) throw badRequest(`This cannot be tried again from here. ${c.help}`); if (act === 'stop' && !STOPPABLE.includes(w.kind)) throw badRequest('This cannot be stopped from here.');
  const only = { retry: 'true', stop: 'live', release: 'dead', aside: 'not live and not dead' }[act];
  const rows = await query<JobRow & { all: number; olds: number }>(`select *, count(*) over ()::int as all, (count(*) filter (where since < $5) over ())::int as olds from (${rowsOf(w.kind)}) j where cause = $4 and ${only} and ($6::uuid[] is null or id = any($6)) and ($7 or since >= $5) order by since, id limit ${AT_ONCE}`, [...base(agencyId), w.cause, back(OLD_DAYS), w.ids ?? null, w.old]);
  return { rows, all: rows[0]?.all ?? 0, old: rows[0]?.olds ?? 0 };
}
const things = (kind: Kind, n: number) => count(n, ONE[kind][0], ONE[kind][1]);
/** Said before anything happens. */
export async function trial(agencyId: string, act: Act, w: Wanted) {
  return operatorWork('figures', async () => {
    const c = await chosen(agencyId, act, w); const n = c.rows.length; const old = c.rows.filter((r) => new Date(r.since) < back(OLD_DAYS)).length;
    return { n, old, left: c.all - n, password: n > ASK_FROM, said: n ? `${things(w.kind, n)}${old ? `, ${old === n ? 'all' : old} of them older than ${OLD_DAYS} days` : ''}` : 'Nothing is left to do here' };
  });
}

const idsOf = (rows: Array<{ id: string }>) => rows.map((r) => r.id);
/** Each gives the jobs it really changed. It asks once more in the same statement whether the job still stands as it did, so that two Operators cannot both act on it. */
const RETRY: Partial<Record<Kind, (ctx: Ctx, ids: string[]) => Promise<string[]>>> = {
  messages: async (ctx, ids) => {
    // A message on its way holds a lease of five minutes (messaging/sender.ts). One that is due later than that is with nobody, so it can be brought forward.
    const waiting = await query<{ id: string }>(`update outbox_message set next_attempt_at = $3 where agency_id = $1 and id = any($2::uuid[]) and status = 'queued' and not (meta ? 'handed_over') and next_attempt_at > $4 returning id`, [ctx.agency.id, ids, now(), new Date(now().getTime() + 5 * 60_000)]);
    // The same as "Send again" in a conversation (routes/messaging.ts), and only for what was never handed to a carrier.
    const ended = await query<{ id: string; message: string | null; recipient: string | null }>(`update outbox_message set status = 'queued', attempts = 0, next_attempt_at = $3, error = null where agency_id = $1 and id = any($2::uuid[]) and status in ('failed', 'blocked') and provider_id is null and not (meta ? 'handed_over') returning id, meta->>'message_id' as message, meta->>'recipient_id' as recipient`, [ctx.agency.id, ids, now()]);
    await query(`update msg_message set status = 'queued', reasons = '[]' where agency_id = $1 and id::text = any($2::text[])`, [ctx.agency.id, ended.flatMap((r) => r.message ?? [])]);
    await query(`update msg_broadcast_recipient set status = 'queued', reasons = '[]' where id::text = any($1::text[])`, [ended.flatMap((r) => r.recipient ?? [])]); return idsOf([...waiting, ...ended]);
  },
  webhooks: async (ctx, ids) => {
    const waiting = await query<{ id: string }>(`update api_delivery set next_at = $3 where agency_id = $1 and id = any($2::uuid[]) and state = 'waiting' and next_at > $3 and (lease_until is null or lease_until < $3) returning id`, [ctx.agency.id, ids, now()]);
    const failed = idsOf(await query<{ id: string }>(`select id from api_delivery where agency_id = $1 and id = any($2::uuid[]) and state = 'failed'`, [ctx.agency.id, ids])); if (!failed.length) return idsOf(waiting);
    // The other system may take ten seconds for each: a few are waited for, many go on by themselves.
    const sending = sendAgain(ctx, failed); if (failed.length <= 5) await sending; else void sending.catch(logFailure('Sending events again')); return [...idsOf(waiting), ...failed];
  },
  // Only where nobody got a copy (stuck-kinds.ts). The schedule keeps its usual times: the run after this one is worked out again.
  reports: async (ctx, ids) => idsOf(await query<{ id: string }>(`update report_schedule set next_run_at = $3 where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and not paused and last_status = 'failed' and (next_run_at is null or next_run_at > $3) returning id`, [ctx.agency.id, ids, now()])),
  exports: async (ctx, ids) => idsOf(await query<{ id: string }>(`update data_export set state = 'queued', problem = null, finished_at = null, started_at = $3 where agency_id = $1 and id = any($2::uuid[]) and state = 'failed' and kind = 'agency' returning id`, [ctx.agency.id, ids, now()])),
  calendars: async (ctx, ids) => idsOf(await query<{ id: string }>(`update calendar_connection set retry_at = null where agency_id = $1 and id = any($2::uuid[]) and status = 'active' and not needs_sign_in and retry_at is not null returning id`, [ctx.agency.id, ids])),
};
const STOP: Partial<Record<Kind, (ctx: Ctx, ids: string[]) => Promise<string[]>>> = {
  messages: async (ctx, ids) => {
    const rows = await query<{ id: string; message: string | null; recipient: string | null; broadcast: string | null }>(`select id, meta->>'message_id' as message, meta->>'recipient_id' as recipient, meta->>'broadcast_id' as broadcast from outbox_message where agency_id = $1 and id = any($2::uuid[]) and status = 'queued' and not (meta ? 'handed_over')`, [ctx.agency.id, ids]); const done: string[] = [];
    for (const r of rows) {
      // A conversation that is private or restricted stays closed to this work too. Its message is left alone and counted as not stopped.
      if (r.message) { try { await cancelMessage(ctx, r.message); } catch (e) { if (e instanceof HttpError) continue; throw e; } } else if (!(await query(`update outbox_message set status = 'cancelled' where id = $1 and status = 'queued' returning id`, [r.id])).length) continue;
      if (r.recipient) await query(`update msg_broadcast_recipient set status = 'skipped', send_at = null, reasons = $2 where id::text = $1`, [r.recipient, JSON.stringify(['SupportSync stopped this message before it was sent.'])]); done.push(r.id);
    }
    for (const b of new Set(rows.flatMap((r) => r.broadcast ?? []))) await recount(b); return done;
  },
  webhooks: async (ctx, ids) => idsOf(await query<{ id: string }>(`update api_delivery set state = 'stopped', next_at = null, finished_at = $3 where agency_id = $1 and id = any($2::uuid[]) and state = 'waiting' and (lease_until is null or lease_until < $3) returning id`, [ctx.agency.id, ids, now()])),
  reports: async (ctx, ids) => idsOf(await query<{ id: string }>(`update report_schedule set paused = true, updated_at = $3 where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and not paused returning id`, [ctx.agency.id, ids, now()])),
  // The run asks before each step whether it may go on, and clears its files when it may not.
  exports: async (ctx, ids) => idsOf(await query<{ id: string }>(`update data_export set state = 'cancelled', finished_at = $3 where agency_id = $1 and id = any($2::uuid[]) and state in ('queued', 'running') returning id`, [ctx.agency.id, ids, now()])),
  imports: async (ctx, ids) => { const done: string[] = []; for (const id of ids) { try { await controlBatch(ctx, id, 'cancel'); done.push(id); } catch (e) { if (!(e instanceof HttpError)) throw e; } } return done; },
  api_loads: async (ctx, ids) => idsOf(await query<{ id: string }>(`update api_job set state = 'stopped', body = null, lease_until = null, finished_at = $3, problem = 'Stopped by SupportSync.' where agency_id = $1 and id = any($2::uuid[]) and state in ('queued', 'running') returning id`, [ctx.agency.id, ids, now()])),
};
/** Only where the lease is over: a server that still works keeps its job. */
const lease = (table: 'import_batch' | 'mig_run' | 'api_job', state: 'status' | 'state', states: string[]) => async (ctx: Ctx, ids: string[]) => idsOf(await query<{ id: string }>(`update ${table} set lease_until = null where agency_id = $1 and id = any($2::uuid[]) and ${state} = any($4::text[]) and lease_until < $3 returning id`, [ctx.agency.id, ids, now(), states]));
const RELEASE: Partial<Record<Kind, (ctx: Ctx, ids: string[]) => Promise<string[]>>> = {
  imports: lease('import_batch', 'status', ['checking', 'running', 'undoing']), migrations: lease('mig_run', 'status', ['running', 'undoing']), api_loads: lease('api_job', 'state', ['running']),
  exports: async (ctx, ids) => idsOf(await query<{ id: string }>(`update data_export set state = 'queued' where agency_id = $1 and id = any($2::uuid[]) and state = 'running' and started_at < $3 returning id`, [ctx.agency.id, ids, new Date(now().getTime() - EXPORT_SILENT * 60_000)])),
};
const DID: Record<Act, string> = { retry: 'Tried again', stop: 'Stopped', release: 'Released', aside: 'Set aside' };

export async function actOnStuck(o: Operator, agencyId: string, act: Act, w: Wanted & { expected: number; reason?: string | null }, confirm: () => Promise<void>): Promise<{ done: number; skipped: number; left: number }> {
  const agency = await loadAgency(agencyId); const reason = w.reason?.trim() || null; if ((act === 'stop' || act === 'aside') && (reason?.length ?? 0) < 3) throw fieldError('reason', 'Reason is required.');
  return operatorWork('figures', async () => {
    const c = await chosen(agencyId, act, w); const ids = idsOf(c.rows); if (!ids.length) throw conflict('Nothing is left to do here. The list has changed.');
    if (ids.length > w.expected) throw conflict('There are more jobs now than you were shown. Look at the number again.'); if (ids.length > ASK_FROM) await confirm();
    const ctx = operatorCtx(agency, o); let done: string[];
    if (act === 'aside') done = (await query<{ job_id: string }>(`insert into pc_stuck_aside (kind, job_id, agency_id, reason, by_name, at) select $1, x, $2, $4, $5, $6 from unnest($3::uuid[]) x on conflict (kind, job_id) do update set reason = excluded.reason, by_name = excluded.by_name, at = excluded.at returning job_id`, [w.kind, agencyId, ids, reason, o.user.name, now()])).map((r) => r.job_id);
    else { const run = { retry: RETRY, stop: STOP, release: RELEASE }[act][w.kind]; if (!run) throw badRequest('This cannot be done from here.'); done = await inAgency(agencyId, () => run(ctx, ids)); if (act === 'retry') await query(`delete from pc_stuck_aside where kind = $1 and job_id = any($2::uuid[])`, [w.kind, done]); }
    const what = things(w.kind, done.length); const cause = CAUSES[w.cause]!.title;
    if (done.length) await consoleAudit(o, { action: `stuck.${act}`, area: 'operations', agencyId, target: w.kind, summary: `${DID[act]}: ${what}. Cause: ${cause}.`, after: { cause: w.cause, asked: ids.length, done: done.length, jobs: done.slice(0, 50).map((id) => id.slice(0, 8)) }, reason, agencySummary: act === 'aside' ? null : `${{ retry: 'Tried again', stop: 'Stopped', release: 'Started again after a server had stopped' }[act]}: ${what}. ${cause}.` });
    return { done: done.length, skipped: ids.length - done.length, left: c.all - ids.length };
  });
}

type P = { Params: { id: string; act: string } };
export async function stuckRoutes(app: FastifyInstance): Promise<void> {
  const one = async (request: FastifyRequest<P>) => { const o = await requireOperator(request, 'operations.manage'); const id = z.uuid().parse(request.params.id); assertAgencyScope(o, id); return { o, id }; }; const act = z.enum(['retry', 'stop', 'release', 'aside'], 'Choose what to do.');
  app.get('/api/console/stuck-work', async (request) => { const o = await requireOperator(request, 'operations.manage'); return { groups: await stuckGroups(o.scopeAgencyId), kinds: Object.entries(KINDS).map(([value, label]) => ({ value, label })), days: SHOWN_DAYS }; });
  app.get<P>('/api/console/agencies/:id/stuck-work', async (request) => { const { id } = await one(request); const q = wanted.pick({ kind: true, cause: true }).parse(request.query); return stuckJobs(id, q.kind, q.cause); });
  app.post<P>('/api/console/agencies/:id/stuck-work/:act/preview', async (request) => { const { id } = await one(request); return trial(id, act.parse(request.params.act), wanted.parse(request.body)); });
  app.post<P>('/api/console/agencies/:id/stuck-work/:act', async (request) => { const { o, id } = await one(request); const body = wanted.extend({ expected: z.number().int().min(1).max(AT_ONCE), reason: z.string().max(500).nullish() }).parse(request.body); return actOnStuck(o, id, act.parse(request.params.act), body, () => requireConfirmed(request, o)); });
}
