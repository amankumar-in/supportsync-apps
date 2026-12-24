// Stores the go-live record of a cell: who checked each item with what evidence, the two approvals, the production
// switch and the chain that proves nothing was changed afterwards. The rules themselves are in golive-rules.ts.
import { count } from '../../../lib/words.js';
import { query, transaction } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { SessionUser } from '../../../lib/context.js';
import { inAgency } from '../../../db/scope.js';
import { badRequest, logFailure, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { missingSpanish } from '../../languages/review.js';
import { FORMS_ITEM } from './review.js';
import { chainHash, type Operator } from '../access.js';
import { PLANS, planById, programByKey } from '../registry.js';
import { platformInfo } from '../tenant-info.js';
import { getCell, getSetting, recordChange, setSetting, type Actor } from './cells.js';
import { DEFAULT_CHECKLIST, type ChecklistItem } from './defaults.js';
import { GoLiveRecord, Refused, verifyChain, type Approval, type Check, type GoLiveStatus } from './golive-rules.js';
import { goLiveApproverName } from './questionnaire.js';

registerDdl(
  `create table if not exists pc_golive_check (cell_id uuid not null references pc_cell(id) on delete cascade, item_id text not null, by_name text not null, by_id text, at timestamptz not null, evidence_ref text not null, primary key (cell_id, item_id))`,
  `create table if not exists pc_golive_chain (id bigserial primary key, cell_id uuid not null references pc_cell(id) on delete cascade, body text not null, prev_hash text, hash text not null, at timestamptz not null)`,
  `create index if not exists pc_golive_chain_cell_idx on pc_golive_chain (cell_id, id)`,
);

export const checklist = () => getSetting<ChecklistItem[]>('checklist', DEFAULT_CHECKLIST);
export async function saveChecklist(items: ChecklistItem[], operator: Operator): Promise<void> {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item.id.trim() || !item.item.trim()) throw badRequest('Every item needs an ID and its wording.');
    if (ids.has(item.id)) throw badRequest(`The item ID ${item.id} is listed twice.`);
    ids.add(item.id);
  }
  if (!items.length) throw badRequest('The checklist needs at least one item.');
  await setSetting('checklist', items, operator);
  await recordChange(operator, { action: 'checklist.save', area: 'readiness', summary: `Go-live checklist saved with ${count(items.length, 'item')}.`, after: items.map((i) => i.id) });
}

type Side = 'agency' | 'supportsync';
/** Loads the record under a lock, lets `change` act on it, and stores what changed together with the new chain entries. */
async function withRecord<T>(cellId: string, agencyId: string | null, change: (record: GoLiveRecord, cell: { agency_id: string; label: string; settings: Record<string, unknown> | null; info: Record<string, unknown> | null }) => T): Promise<T> {
  const items = (await checklist()).map((i) => i.id);
  return transaction(async (q) => {
    const [cell] = await q<{ id: string; agency_id: string; plan_id: string; program: string; golive_status: GoLiveStatus; production: 'hold' | 'on'; approvals: { agency?: Approval; supportsync?: Approval }; production_info: Record<string, unknown> | null; last_hash: string | null }>(
      `select * from pc_cell where id = $1 for update`, [cellId]);
    if (!cell || (agencyId && cell.agency_id !== agencyId)) throw notFound('Cell');
    const [agency] = await q<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [cell.agency_id]);
    const rows = await q<{ item_id: string; by_name: string; by_id: string | null; at: Date; evidence_ref: string }>(`select * from pc_golive_check where cell_id = $1`, [cellId]);
    const checks: Record<string, Check> = Object.fromEntries(rows.map((r) => [r.item_id, { itemId: r.item_id, by: r.by_name, byId: r.by_id, at: new Date(r.at).toISOString(), evidenceRef: r.evidence_ref }]));
    const record = new GoLiveRecord({ status: cell.golive_status, production: cell.production, checks: { ...checks }, approvals: { ...cell.approvals }, lastHash: cell.last_hash }, items, chainHash);
    const holder = { agency_id: cell.agency_id, label: `${planById(cell.plan_id)?.shortName ?? cell.plan_id} × ${programByKey(cell.program)?.name ?? cell.program}`, settings: agency?.settings ?? null, info: cell.production_info };
    let result: T;
    try { result = change(record, holder); } catch (error) { if (error instanceof Refused) throw badRequest(error.message); throw error; }
    for (const id of Object.keys(checks)) if (!record.state.checks[id]) await q(`delete from pc_golive_check where cell_id = $1 and item_id = $2`, [cellId, id]);
    for (const c of Object.values(record.state.checks)) {
      if (JSON.stringify(c) === JSON.stringify(checks[c.itemId])) continue;
      await q(`insert into pc_golive_check (cell_id, item_id, by_name, by_id, at, evidence_ref) values ($1,$2,$3,$4,$5,$6)
        on conflict (cell_id, item_id) do update set by_name = excluded.by_name, by_id = excluded.by_id, at = excluded.at, evidence_ref = excluded.evidence_ref`, [cellId, c.itemId, c.by, c.byId ?? null, c.at, c.evidenceRef]);
    }
    for (const entry of record.appended) await q(`insert into pc_golive_chain (cell_id, body, prev_hash, hash, at) values ($1,$2,$3,$4,$5)`, [cellId, entry.body, entry.prevHash, entry.hash, now()]);
    await q(`update pc_cell set golive_status = $2, production = $3, approvals = $4, production_info = $5, last_hash = $6 where id = $1`,
      [cellId, record.state.status, record.state.production, JSON.stringify(record.state.approvals), holder.info ? JSON.stringify(holder.info) : null, record.state.lastHash]);
    return result;
  }).then(async (result) => { await planGoesLive(cellId); return result; });
}

/** A plan and program that went into production has its funding source from that moment (WORK-181). */
async function planGoesLive(cellId: string): Promise<void> {
  const [cell] = await query<{ agency_id: string; production: string }>(`select agency_id, production from pc_cell where id = $1`, [cellId]); if (!cell || cell.production === 'hold') return;
  await inAgency(cell.agency_id, async () => (await import('../../time/cost-codes.js')).sourcesOfAgency(cell.agency_id)).catch(logFailure('funding source of a plan in production'));
}

export async function goLiveView(cellId: string, agencyId?: string) {
  const cell = await getCell(cellId, agencyId);
  const items = await checklist();
  const checks = await query<{ item_id: string; by_name: string; at: Date; evidence_ref: string }>(`select item_id, by_name, at, evidence_ref from pc_golive_check where cell_id = $1`, [cellId]);
  const chain = await query<{ body: string; prev_hash: string | null; hash: string; at: Date }>(`select body, prev_hash, hash, at from pc_golive_chain where cell_id = $1 order by id`, [cellId]);
  const proof = verifyChain(chain.map((c) => ({ body: c.body, prevHash: c.prev_hash, hash: c.hash })), chainHash);
  return {
    cell, spanish_missing: await missingSpanish(), approver: await goLiveApproverName(cell.agencyId), intact: proof.intact,
    formsReview: (await query<{ forms_review: string | null }>(`select forms_review from pc_cell where id = $1`, [cellId]))[0]?.forms_review ?? null,
    items: items.map((item) => { const c = checks.find((x) => x.item_id === item.id); return { ...item, check: c ? { by: c.by_name, at: new Date(c.at).toISOString(), evidenceRef: c.evidence_ref } : null }; }),
    history: chain.map((c) => ({ at: new Date(c.at).toISOString(), ...(JSON.parse(c.body) as { kind: string }) })).reverse(),
  };
}

export async function checkItem(cellId: string, itemId: string, evidenceRef: string, actor: NonNullable<Actor>, agencyId: string | null): Promise<void> {
  const item = (await checklist()).find((i) => i.id === itemId);
  if (!item) throw notFound('Checklist item');
  // Each side checks its own items; an item owned by both can be checked by either.
  if (agencyId && item.owner === 'supportsync') throw badRequest('SupportSync checks this item.');
  const cell = await withRecord(cellId, agencyId, (record, c) => { record.check({ itemId, by: actor.user.name, byId: actor.user.id, at: now().toISOString(), evidenceRef }); return c; });
  if (itemId === FORMS_ITEM) await query(`update pc_cell set forms_review = null where id = $1`, [cellId]);
  const summary = `Go-live item ${itemId} for ${cell.label} was checked with reference ${evidenceRef.trim()}.`;
  await recordChange(actor, { action: 'golive.check', area: 'readiness', agencyId: cell.agency_id, target: cellId, summary, agencySummary: summary }, Boolean(agencyId));
}

export async function approveGoLive(cellId: string, side: Side, typedName: string, actor: { user: SessionUser; ip: string } | Operator, context: { agencyId: string | null; isAdministrator?: boolean }): Promise<{ approved: boolean }> {
  const view = await getCell(cellId, context.agencyId ?? undefined);
  const named = await goLiveApproverName(view.agencyId);
  const same = (a: string | null, b: string) => Boolean(a) && a!.trim().toLowerCase() === b.trim().toLowerCase();
  const [platform] = await query(`select 1 from platform_admin where user_id = $1`, [actor.user.id]);
  const approver = side === 'agency'
    ? { userId: actor.user.id, accountName: actor.user.name, typedName, isPlatformAdmin: Boolean(platform), mayApproveForAgency: named ? same(named, actor.user.name) : context.isAdministrator === true }
    : { userId: actor.user.id, accountName: actor.user.name, typedName, isOperator: Boolean(platform), holdsApproveKey: 'can' in actor && actor.can('golive.approve') };
  const done = await withRecord(cellId, context.agencyId, (record, cell) => ({ ...record.approve(side, approver, { level: view.level, at: now().toISOString() }), cell }));
  const summary = `${actor.user.name} approved go-live of ${done.cell.label} for ${side === 'agency' ? 'the agency' : 'SupportSync'}.`;
  await recordChange(actor, { action: 'golive.approve', area: 'readiness', agencyId: done.cell.agency_id, target: cellId, summary, agencySummary: summary }, side === 'agency');
  return { approved: done.approved };
}

export async function switchProductionOn(cellId: string, input: { goAheadRef: string; confirmed: boolean }, operator: Operator): Promise<void> {
  const view = await getCell(cellId);
  // Members of a real agency read Spanish from the first day (NFR-184).
  const missing = await missingSpanish(); if (missing.length) throw badRequest(`Spanish wording is not approved yet: ${missing.join(', ')}. Approve it under Spanish wording first.`);
  const cell = await withRecord(cellId, null, (record, c) => {
    const at = now().toISOString();
    record.switchOn({ by: operator.user.name, goAheadRef: input.goAheadRef, confirmed: input.confirmed, baaReference: platformInfo({ settings: c.settings }).baaReference, level: view.level, at });
    c.info = { by: operator.user.name, goAheadRef: input.goAheadRef.trim(), at };
    return c;
  });
  const summary = `Production was switched on for ${cell.label}.`;
  await recordChange(operator, { action: 'golive.production', area: 'readiness', agencyId: cell.agency_id, target: cellId, summary, reason: input.goAheadRef, agencySummary: summary });
}

export async function reopenGoLive(cellId: string, reason: string, operator: Operator): Promise<void> {
  const cell = await withRecord(cellId, null, (record, c) => { record.reopen({ by: operator.user.name, reason, at: now().toISOString() }); c.info = null; return c; });
  const summary = `Go-live of ${cell.label} was reopened. Production is on hold.`;
  await recordChange(operator, { action: 'golive.reopen', area: 'readiness', agencyId: cell.agency_id, target: cellId, summary, reason, agencySummary: summary });
}

export const planOptions = () => PLANS.map((p) => ({ value: p.id, label: p.name }));
/** Recomputes the go-live chain of every health plan and program of an agency. */
export async function goLiveChains(agencyId: string): Promise<Array<{ intact: boolean }>> { const out = []; for (const c of await query<{ id: string }>(`select id from pc_cell where agency_id = $1`, [agencyId])) { const chain = await query<{ body: string; prev_hash: string | null; hash: string }>(`select body, prev_hash, hash from pc_golive_chain where cell_id = $1 order by id`, [c.id]); out.push(verifyChain(chain.map((x) => ({ body: x.body, prevHash: x.prev_hash, hash: x.hash })), chainHash)); } return out; }
