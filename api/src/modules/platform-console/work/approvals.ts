// A change that reaches many agencies, or that others rely on, needs a second person. What was asked is kept exactly as it will be applied; whoever approves sees
// that and nothing can change in between. The person who asked can take it back and never approves it. Precedents: GitHub's required review and Google Workspace's multi-party approval.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { HttpError, badRequest, conflict, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { assertAgencyScope, consoleAudit, OPERATOR_KEYS, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { addWaiting, mayAny } from './waiting.js';

registerDdl(
  `create table if not exists pc_approval (id uuid primary key default gen_random_uuid(), kind text not null, title text not null, summary text not null, changes jsonb not null default '[]', payload jsonb not null, agency_id uuid references agency(id) on delete cascade,
     reach integer not null default 0, state text not null default 'waiting', reason text, asked_by text not null, asked_by_name text not null, asked_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz, decision_reason text, result text)`,
  `create index if not exists pc_approval_state_idx on pc_approval (state, asked_at desc)`,
);

export type ApprovalState = 'waiting' | 'applying' | 'done' | 'refused' | 'withdrawn' | 'failed';
/** One line of what will change, in words, for the person who decides. */
export interface ApprovalChange { what: string; before?: string | null; after?: string | null }
interface Kind { label: string; /** The permission that the person who decides needs. */ needs: string; /** Does what was asked. It says in one sentence what was done, and throws with a sentence for people when it cannot. */ apply: (payload: never, approver: Operator, asked: { by: string; byName: string }) => Promise<string>; /** Called when it was refused or taken back, to free what it held. */ dropped?: (payload: never) => Promise<void> }
const kinds = new Map<string, Kind>();
/** Called once by each part when its file loads. */
export function approvalKind<P>(key: string, kind: Omit<Kind, 'apply' | 'dropped'> & { apply: (payload: P, approver: Operator, asked: { by: string; byName: string }) => Promise<string>; dropped?: (payload: P) => Promise<void> }): void { kinds.set(key, kind as unknown as Kind); }

export interface Ask { kind: string; title: string; summary: string; changes?: ApprovalChange[]; payload: unknown; agencyId?: string | null; /** How many agencies it touches. */ reach?: number; reason?: string | null }
export async function askApproval(o: Operator, a: Ask): Promise<{ id: string }> {
  const kind = kinds.get(a.kind); if (!kind) throw new Error(`No approval is called ${a.kind}`); if (a.agencyId) assertAgencyScope(o, a.agencyId); else if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
  const [row] = await query<{ id: string }>(`insert into pc_approval (kind, title, summary, changes, payload, agency_id, reach, reason, asked_by, asked_by_name, asked_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [a.kind, a.title, a.summary, JSON.stringify(a.changes ?? []), JSON.stringify(a.payload), a.agencyId ?? null, a.reach ?? (a.agencyId ? 1 : 0), a.reason?.trim() || null, o.user.id, o.user.name, now()]);
  await consoleAudit(o, { action: 'approval.ask', area: 'approvals', agencyId: a.agencyId ?? null, target: row!.id, summary: `Asked for approval: ${a.title}.`, after: { kind: a.kind, changes: a.changes ?? [], reach: a.reach ?? 0 }, reason: a.reason ?? null });
  return { id: row!.id };
}

interface Row { id: string; kind: string; title: string; summary: string; changes: ApprovalChange[]; payload: unknown; agency_id: string | null; agency: string | null; reach: number; state: ApprovalState; reason: string | null; asked_by: string; asked_by_name: string; asked_at: Date; decided_by_name: string | null; decided_at: Date | null; decision_reason: string | null; result: string | null }
const SELECT = `select p.*, a.name as agency from pc_approval p left join agency a on a.id = p.agency_id`;
const shown = (r: Row, o: Operator) => {
  const kind = kinds.get(r.kind); const own = r.asked_by === o.user.id; const allowed = Boolean(kind && o.can(kind.needs)); const open = r.state === 'waiting' || r.state === 'failed';
  return { id: r.id, kind: r.kind, kindLabel: kind?.label ?? r.kind, title: r.title, summary: r.summary, changes: r.changes, agencyId: r.agency_id, agency: r.agency, reach: r.reach, state: r.state, reason: r.reason, askedBy: r.asked_by_name, askedAt: r.asked_at, decidedBy: r.decided_by_name, decidedAt: r.decided_at, decisionReason: r.decision_reason, result: r.result,
    own, mayDecide: open && !own && allowed, mayWithdraw: open && own, /** Why this person cannot decide. */ why: !open ? null : own ? 'Somebody else has to approve what you asked for.' : allowed ? null : `Needs the permission: ${kind ? OPERATOR_KEYS[kind.needs] ?? kind.needs : 'unknown'}.` };
};
export async function listApprovals(o: Operator) {
  const rows = await query<Row>(`${SELECT} where ($1::uuid is null or p.agency_id = $1) and (p.state in ('waiting', 'applying', 'failed') or p.asked_at > $2::timestamptz - interval '90 days') order by (p.state in ('waiting', 'applying', 'failed')) desc, p.asked_at desc limit 300`, [o.scopeAgencyId, now()]);
  return { approvals: rows.map((r) => shown(r, o)) };
}
/** For a part that wants to show that its thing already waits for approval. */
export const openApprovals = (kind: string) => query<{ id: string; title: string; payload: unknown; asked_by_name: string; asked_at: Date }>(`select id, title, payload, asked_by_name, asked_at from pc_approval where kind = $1 and state in ('waiting', 'applying', 'failed') order by asked_at`, [kind]);

async function load(o: Operator, id: string): Promise<Row> { const [r] = await query<Row>(`${SELECT} where p.id::text = $1`, [id]); if (!r) throw notFound('Approval'); if (o.scopeAgencyId && r.agency_id !== o.scopeAgencyId) throw notFound('Approval'); return r; }
export async function decide(o: Operator, id: string, yes: boolean, reason: string | null): Promise<{ state: ApprovalState; result: string | null }> {
  const r = await load(o, id); const kind = kinds.get(r.kind); if (!kind) throw badRequest('This kind of approval is no longer used.');
  if (r.asked_by === o.user.id) throw forbidden('Somebody else has to approve what you asked for.'); if (!o.can(kind.needs)) throw forbidden(`Your Operator account does not have this permission: ${OPERATOR_KEYS[kind.needs] ?? kind.needs}.`); if (!yes && !reason) throw badRequest('Reason is required.');
  // Taken in one step, so that two people who press at the same moment cannot apply it twice.
  const [mine] = await query<{ id: string }>(`update pc_approval set state = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, decision_reason = $6, result = null where id = $1 and state in ('waiting', 'failed') returning id`, [r.id, yes ? 'applying' : 'refused', o.user.id, o.user.name, now(), reason]);
  if (!mine) throw conflict('Somebody already decided this.');
  if (!yes) { await kind.dropped?.(r.payload as never); await consoleAudit(o, { action: 'approval.refuse', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Did not approve: ${r.title}.`, reason }); return { state: 'refused', result: null }; }
  let state: ApprovalState = 'done'; let result: string;
  try { result = await kind.apply(r.payload as never, o, { by: r.asked_by, byName: r.asked_by_name }); } catch (e) { state = 'failed'; if (!(e instanceof HttpError)) logFailure(`Applying the approval ${r.kind}`)(e); result = e instanceof HttpError ? e.message : 'It could not be applied. Nothing more was changed.'; }
  await query(`update pc_approval set state = $2, result = $3 where id = $1`, [r.id, state, result]);
  await consoleAudit(o, { action: state === 'done' ? 'approval.approve' : 'approval.failed', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: state === 'done' ? `Approved: ${r.title}. ${result}` : `Approved, but it could not be applied: ${r.title}. ${result}`, reason, after: { asked_by: r.asked_by_name } });
  return { state, result };
}
export async function withdraw(o: Operator, id: string): Promise<void> {
  const r = await load(o, id); if (r.asked_by !== o.user.id) throw forbidden('Only the person who asked can take it back.');
  const [gone] = await query(`update pc_approval set state = 'withdrawn', decided_at = $2 where id = $1 and state in ('waiting', 'failed') returning id`, [r.id, now()]); if (!gone) throw conflict('Somebody already decided this.');
  await kinds.get(r.kind)?.dropped?.(r.payload as never); await consoleAudit(o, { action: 'approval.withdraw', area: 'approvals', agencyId: r.agency_id, target: r.id, summary: `Took back the request: ${r.title}.` });
}

addWaiting('approvals', { read: async (o) => (await query<Row>(`${SELECT} where p.state in ('waiting', 'failed') order by p.asked_at`)).flatMap((r) => {
  const kind = kinds.get(r.kind); if (!kind || r.asked_by === o.user.id || !mayAny(o, kind.needs)) return [];
  return [{ key: `approval:${r.id}`, group: 'approval' as const, title: r.title, why: r.state === 'failed' ? r.result : `${r.asked_by_name} asked`, to: `/console/approvals?id=${r.id}`, agencyId: r.agency_id, agency: r.agency, since: r.asked_at, tone: r.state === 'failed' ? 'bad' as const : null }];
}) });

type P = { Params: { id: string } }; const words = z.string().trim().max(1000).nullish().transform((x) => x || null);
export async function approvalRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/console/approvals', async (request) => listApprovals(await requireOperator(request)));
  app.post<P>('/api/console/approvals/:id/approve', async (request) => { const o = await requireOperator(request); const b = z.object({ reason: words }).parse(request.body ?? {}); await requireConfirmed(request, o); return decide(o, request.params.id, true, b.reason); });
  app.post<P>('/api/console/approvals/:id/refuse', async (request) => { const o = await requireOperator(request); const b = z.object({ reason: words }).parse(request.body ?? {}); return decide(o, request.params.id, false, b.reason); });
  app.post<P>('/api/console/approvals/:id/withdraw', async (request) => { await withdraw(await requireOperator(request), request.params.id); return { ok: true }; });
}
