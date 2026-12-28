// A change that reaches many agencies, or that others rely on, needs a second person. What was asked is kept exactly as it will be applied; whoever approves sees
// that and nothing can change in between. The person who asked can take it back and never approves it. Precedents: GitHub's required review and Google Workspace's multi-party approval.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { HttpError, badRequest, conflict, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { every } from '../../../lib/jobs.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, OPERATOR_KEYS, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { addWaiting, mayAny, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_approval (id uuid primary key default gen_random_uuid(), kind text not null, title text not null, summary text not null, changes jsonb not null default '[]', payload jsonb not null, agency_id uuid references agency(id) on delete cascade,
     reach integer not null default 0, state text not null default 'waiting', reason text, asked_by text not null, asked_by_name text not null, asked_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decision_reason text, result text)`,
  `create index if not exists pc_approval_state_idx on pc_approval (state, asked_at desc)`,
  // The last sign of life from the server that applies it.
  `alter table pc_approval add column if not exists beat_at timestamptz`,
);

export type ApprovalState = 'waiting' | 'applying' | 'done' | 'refused' | 'withdrawn' | 'failed' | 'expired';
/** One line of what will change, in words, for the person who decides. */
export interface ApprovalChange { what: string; before?: string | null; after?: string | null }
interface Kind { label: string; /** The permission that the person who decides needs. */ needs: string; /** Does what was asked. It says in one sentence what was done, and throws with a sentence for people when it cannot. */ apply: (payload: never, approver: Operator, asked: { by: string; byName: string }) => Promise<string>; /** Called when it was refused, taken back or ran out, to free what it held. */ dropped?: (payload: never) => Promise<void>;
  /** Why this person may not approve it although they hold the permission (they wrote it, or a reviewer is named), in one sentence. Null when they may. Asked before anything is applied. */ mayDecide?: (o: Decider, payload: never) => Promise<string | null> }
export type Decider = Pick<Operator, 'user'>;
const kinds = new Map<string, Kind>();
/** Called once by each part when its file loads. */
export function approvalKind<P>(key: string, kind: Omit<Kind, 'apply' | 'dropped' | 'mayDecide'> & { mayDecide?: (o: Decider, payload: P) => Promise<string | null>; apply: (payload: P, approver: Operator, asked: { by: string; byName: string }) => Promise<string>; dropped?: (payload: P) => Promise<void> }): void { kinds.set(key, kind as unknown as Kind); }

export interface Ask { kind: string; title: string; summary: string; changes?: ApprovalChange[]; payload: unknown; agencyId?: string | null; /** How many agencies it touches. */ reach?: number; reason?: string | null }
export async function askApproval(o: Operator, a: Ask): Promise<{ id: string; /** How many other Operators can approve it. With none, the page says so. */ approvers: number }> {
  const kind = kinds.get(a.kind); if (!kind) throw new Error(`No approval is called ${a.kind}`); if (a.agencyId) assertAgencyScope(o, a.agencyId); else if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
  const [row] = await query<{ id: string }>(`insert into pc_approval (kind, title, summary, changes, payload, agency_id, reach, reason, asked_by, asked_by_name, asked_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [a.kind, a.title, a.summary, JSON.stringify(a.changes ?? []), JSON.stringify(a.payload), a.agencyId ?? null, a.reach ?? (a.agencyId ? 1 : 0), a.reason?.trim() || null, o.user.id, o.user.name, now()]);
  await consoleAudit(o, { action: 'approval.ask', area: 'approvals', agencyId: a.agencyId ?? null, target: row!.id, summary: `Asked for approval: ${a.title}.`, after: { kind: a.kind, changes: a.changes ?? [], reach: a.reach ?? 0 }, reason: a.reason ?? null });
  return { id: row!.id, approvers: (await approversOf(await activeOperators(), kind, { asked_by: o.user.id, agency_id: a.agencyId ?? null, payload: a.payload })).length };
}

interface Holder { user_id: string; name: string; role: string; keys: string[]; scope_agency_id: string | null }
/** Operators whose account is open today, with what they hold. */
export const activeOperators = () => query<Holder>(`select a.user_id, u.name, a.role, coalesce(o.keys, '{}') as keys, o.scope_agency_id from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id where o.ends_on is null or o.ends_on >= $1 order by u.name`, [dayIn(DEFAULT_ZONE)]);
/** The people who could decide: by the same rules as `decide`, so that the page never names somebody who would then be refused. */
const approversOf = async (all: Holder[], kind: Kind, r: { asked_by: string; agency_id: string | null; payload: unknown }): Promise<Holder[]> => {
  const able = all.filter((h) => h.user_id !== r.asked_by && (h.role === 'admin' || kind.needs.split('|').some((k) => h.keys.includes(k))) && (!h.scope_agency_id || h.scope_agency_id === r.agency_id)); if (!kind.mayDecide) return able;
  const out: Holder[] = []; for (const h of able) if (!(await kind.mayDecide({ user: { id: h.user_id, name: h.name, email: '' } }, r.payload as never))) out.push(h); return out;
};
const permission = (needs: string): string => needs.split('|').map((k) => OPERATOR_KEYS[k] ?? k).join(', or ');

interface Row { id: string; kind: string; title: string; summary: string; changes: ApprovalChange[]; payload: unknown; agency_id: string | null; agency: string | null; reach: number; state: ApprovalState; reason: string | null; asked_by: string; asked_by_name: string; asked_at: Date; decided_by: string | null; decided_by_name: string | null; decided_at: Date | null; decision_reason: string | null; result: string | null }
/** Nobody decides about something asked long ago: the world has moved on. It can be asked again. */
const OPEN_MS = 30 * 86_400_000;
/** Without a sign of life for this long, the server that applied it has stopped. The sign is in the database, because another server may be the one that looks: slow work must never be offered again while it runs. */
const STUCK_MS = 15 * 60_000; const BEAT_MS = 60_000;
const SELECT = `select p.*, a.name as agency from pc_approval p left join agency a on a.id = p.agency_id`;
const shown = async (r: Row, o: Operator, holders: Holder[]) => {
  const kind = kinds.get(r.kind); const own = r.asked_by === o.user.id; const allowed = Boolean(kind && mayAny(o, kind.needs)); const open = r.state === 'waiting' || r.state === 'failed';
  const barred = open && !own && allowed ? (await kind?.mayDecide?.(o, r.payload as never)) ?? null : null;
  return { id: r.id, kind: r.kind, kindLabel: kind?.label ?? r.kind, title: r.title, summary: r.summary, changes: r.changes, agencyId: r.agency_id, agency: r.agency, reach: r.reach, state: r.state, reason: r.reason, askedBy: r.asked_by_name, askedAt: r.asked_at, decidedBy: r.decided_by_name, decidedAt: r.decided_at, decisionReason: r.decision_reason, result: r.result,
    own, mayDecide: open && !own && allowed && !barred, mayWithdraw: open && own, /** Why this person cannot decide. */ why: !open ? null : own ? 'Somebody else has to approve what you asked for.' : allowed ? barred : kind ? `Needs the permission: ${permission(kind.needs)}.` : 'This kind of approval is no longer used.',
    needs: kind ? permission(kind.needs) : null, /** Who could decide, by name. An empty list means that it will never be decided. */ approvers: open && kind ? (await approversOf(holders, kind, r)).map((h) => h.name) : [], expiresAt: open ? new Date(new Date(r.state === 'failed' && r.decided_at ? r.decided_at : r.asked_at).getTime() + OPEN_MS) : null };
};
export async function listApprovals(o: Operator) {
  const rows = await query<Row>(`${SELECT} where ($1::uuid is null or p.agency_id = $1) and (p.state in ('waiting', 'applying', 'failed') or p.asked_at > $2::timestamptz - interval '90 days') order by (p.state in ('waiting', 'applying', 'failed')) desc, p.asked_at desc limit 300`, [o.scopeAgencyId, now()]);
  const holders = await activeOperators(); return { approvals: await Promise.all(rows.map((r) => shown(r, o, holders))) };
}
/** One request with everything that was decided about it, first to last, from the audit trail: a second try never hides the first. */
export async function approvalOf(o: Operator, id: string) {
  const r = await load(o, id); const history = await query<{ at: Date; user_name: string; action: string; summary: string; reason: string | null }>(`select at, user_name, action, summary, reason from pc_audit where area = 'approvals' and target = $1 order by id`, [r.id]);
  return { ...(await shown(r, o, await activeOperators())), history: history.map((h) => ({ at: h.at, by: h.user_name, what: STEP[h.action] ?? h.summary, reason: h.reason })) };
}
const STEP: Record<string, string> = { 'approval.ask': 'Asked for approval', 'approval.approve': 'Approved and applied', 'approval.failed': 'Approved, but it could not be applied', 'approval.refuse': 'Did not approve', 'approval.withdraw': 'Took it back', 'approval.stopped': 'Stopped before it was finished', 'approval.expire': 'Ran out after 30 days' };
/** For a part that wants to show that its thing already waits for approval, with a link to `/console/approvals?id=`. */
export const openApprovals = (kind: string) => query<{ id: string; title: string; state: ApprovalState; agency_id: string | null; payload: unknown; asked_by_name: string; asked_at: Date }>(`select id, title, state, agency_id, payload, asked_by_name, asked_at from pc_approval where kind = $1 and state in ('waiting', 'applying', 'failed') order by asked_at`, [kind]);

async function load(o: Operator, id: string): Promise<Row> { const [r] = await query<Row>(`${SELECT} where p.id::text = $1`, [id]); if (!r) throw notFound('Approval'); if (o.scopeAgencyId && r.agency_id !== o.scopeAgencyId) throw notFound('Approval'); return r; }
/** Ends a request without applying it. What it held is freed too; if that fails the request is put back, so that nothing stays held by something that is over. */
async function close(r: Row, kind: Kind | undefined, to: ApprovalState, by: { id: string | null; name: string | null }, reason: string | null, only = ['waiting', 'failed']): Promise<boolean> {
  const [mine] = await query(`update pc_approval set state = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, decision_reason = $6 where id = $1 and state = any($7::text[]) returning id`, [r.id, to, by.id, by.name, now(), reason, only]); if (!mine) return false;
  try { await kind?.dropped?.(r.payload as never); } catch (e) { await query(`update pc_approval set state = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, decision_reason = $6 where id = $1 and state = $7`, [r.id, r.state, r.decided_by, r.decided_by_name, r.decided_at, r.decision_reason, to]); throw e; }
  return true;
}
export async function decide(o: Operator, id: string, yes: boolean, reason: string | null): Promise<{ state: ApprovalState; result: string | null }> {
  const r = await load(o, id); const kind = kinds.get(r.kind); if (!kind) throw badRequest('This kind of approval is no longer used.');
  if (r.asked_by === o.user.id) throw forbidden('Somebody else has to approve what you asked for.'); if (!mayAny(o, kind.needs)) throw forbidden(`Your Operator account does not have this permission: ${permission(kind.needs)}.`); if (!yes && !reason) throw fieldError('reason', 'Reason is required.');
  if (!yes) { if (!(await close(r, kind, 'refused', { id: o.user.id, name: o.user.name }, reason))) throw conflict('Somebody already decided this.'); await consoleAudit(o, { action: 'approval.refuse', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Did not approve: ${r.title}.`, reason }); return { state: 'refused', result: null }; }
  const barred = await kind.mayDecide?.(o, r.payload as never); if (barred) throw forbidden(barred);
  // Taken in one step, so that two people who press at the same moment cannot apply it twice. A request that ran out is not taken, also when the job that closes it has not come round.
  const at = now(); const [mine] = await query<{ id: string }>(`update pc_approval set state = 'applying', decided_by = $2, decided_by_name = $3, decided_at = $4, decision_reason = $5, result = null, beat_at = $4 where id = $1 and state in ('waiting', 'failed') and (case when state = 'failed' then coalesce(decided_at, asked_at) else asked_at end) > $6 returning id`, [r.id, o.user.id, o.user.name, at, reason, new Date(at.getTime() - OPEN_MS)]);
  if (!mine) throw conflict('Somebody already decided this, or it was asked more than 30 days ago.');
  let state: ApprovalState = 'done'; let result: string;
  const beat = every(() => query(`update pc_approval set beat_at = $3 where id = $1 and state = 'applying' and decided_at = $2`, [r.id, at, now()]).catch(logFailure('Keeping an approval alive')), BEAT_MS);
  try {
    try { result = await kind.apply(r.payload as never, o, { by: r.asked_by, byName: r.asked_by_name }); } catch (e) { state = 'failed'; if (!(e instanceof HttpError)) logFailure(`Applying the approval ${r.kind}`)(e); result = e instanceof HttpError ? e.message : 'It could not be applied. Nothing more was changed.'; }
    // Only this try writes its end: a later one has its own time.
    await query(`update pc_approval set state = $2, result = $3 where id = $1 and state in ('applying', 'failed') and decided_at = $4`, [r.id, state, result, at]);
  } finally { beat.stop(); }
  await consoleAudit(o, { action: state === 'done' ? 'approval.approve' : 'approval.failed', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: state === 'done' ? `Approved: ${r.title}. ${result}` : `Approved, but it could not be applied: ${r.title}. ${result}`, reason, after: { asked_by: r.asked_by_name } });
  return { state, result };
}
export async function withdraw(o: Operator, id: string): Promise<void> {
  const r = await load(o, id); if (r.asked_by !== o.user.id) throw forbidden('Only the person who asked can take it back.');
  if (!(await close(r, kinds.get(r.kind), 'withdrawn', { id: null, name: null }, null))) throw conflict('Somebody already decided this.');
  await consoleAudit(o, { action: 'approval.withdraw', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Took back the request: ${r.title}.` });
}
/** A change whose server stopped in the middle can be tried again, and what nobody decided in 30 days ends. */
export async function tidyApprovals(): Promise<void> {
  const at = now();
  for (const r of await query<{ id: string; title: string; agency_id: string | null }>(`update pc_approval set state = 'failed', result = 'It stopped before it was finished. Check what was changed, then try again.' where state = 'applying' and coalesce(beat_at, decided_at) < $1 returning id, title, agency_id`, [new Date(at.getTime() - STUCK_MS)]))
    await consoleAudit(null, { action: 'approval.stopped', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Stopped before it was finished: ${r.title}.` });
  for (const r of await query<Row>(`${SELECT} where (p.state = 'waiting' and p.asked_at < $1) or (p.state = 'failed' and coalesce(p.decided_at, p.asked_at) < $1)`, [new Date(at.getTime() - OPEN_MS)])) {
    // One that cannot be closed must not keep the others open.
    try { if (await close(r, kinds.get(r.kind), 'expired', { id: null, name: null }, null, [r.state])) await consoleAudit(null, { action: 'approval.expire', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Nobody decided in 30 days: ${r.title}.` }); } catch (e) { logFailure('Closing an approval that ran out')(e); }
  }
}
every(() => across('jobs', tidyApprovals), 5 * 60_000);

addWaiting('approvals', { label: 'Approvals', read: async (o) => {
  const rows = await query<Row>(`${SELECT} where p.state in ('waiting', 'failed') order by p.asked_at`); if (!rows.length) return []; const holders = await activeOperators();
  return (await Promise.all(rows.map(async (r): Promise<Waiting[]> => {
    const kind = kinds.get(r.kind); if (!kind) return []; const at = { key: `approval:${r.id}`, to: `/console/approvals?id=${r.id}`, agencyId: r.agency_id, agency: r.agency, since: r.asked_at };
    // The person who asked hears only what they can do something about: it failed, or nobody can ever approve it.
    if (r.asked_by === o.user.id) return r.state === 'failed' ? [{ ...at, group: 'now', title: `Could not be applied: ${r.title}`, why: r.result, ownerId: r.asked_by, tone: 'bad' }] : (await approversOf(holders, kind, r)).length ? [] : [{ ...at, group: 'now', title: `Nobody else can approve: ${r.title}`, why: `Another Operator needs the permission: ${permission(kind.needs)}.`, ownerId: r.asked_by, tone: 'warn' }];
    return mayAny(o, kind.needs) && !(await kind.mayDecide?.(o, r.payload as never)) ? [{ ...at, group: 'approval', title: r.title, why: r.state === 'failed' ? r.result : `${r.asked_by_name} asked`, tone: r.state === 'failed' ? 'bad' : null }] : [];
  }))).flat();
} });

type P = { Params: { id: string } }; const words = z.string().trim().max(1000).nullish().transform((x) => x || null);
export async function approvalRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/console/approvals', async (request) => listApprovals(await requireOperator(request)));
  app.get<P>('/api/console/approvals/:id', async (request) => approvalOf(await requireOperator(request), request.params.id));
  app.post<P>('/api/console/approvals/:id/approve', async (request) => { const o = await requireOperator(request); const b = z.object({ reason: words }).parse(request.body ?? {}); await requireConfirmed(request, o); return decide(o, request.params.id, true, b.reason); });
  app.post<P>('/api/console/approvals/:id/refuse', async (request) => { const o = await requireOperator(request); const b = z.object({ reason: words }).parse(request.body ?? {}); return decide(o, request.params.id, false, b.reason); });
  app.post<P>('/api/console/approvals/:id/withdraw', async (request) => { await withdraw(await requireOperator(request), request.params.id); return { ok: true }; });
}
