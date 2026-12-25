// Cells: one agency x one health plan x one program. Stores each cell's facts and level, the statewide components
// recorded as built, the form research per plan and program, and the history of every level change.
import { query, queryAs } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import type { SessionUser } from '../../../lib/context.js';
import { badRequest, logFailure, notFound } from '../../../lib/errors.js';
import { inAgency } from '../../../db/scope.js';
import { createRecord } from '../../../platform/engine.js';
import { systemCtx } from '../../workflow/store.js';
import { registerDdl } from '../../../platform/ddl.js';
import { audit } from '../../../platform/audit.js';
import { consoleAudit, type ConsoleAuditEntry, type Operator } from '../access.js';
import { PLANS, PROGRAMS, STATEWIDE_COMPONENTS, planById, planNamed, programByKey } from '../registry.js';
import { platformInfo } from '../tenant-info.js';
import { researchDefault, type KnownForm, type PlanResearch, type ResearchStatus } from './defaults.js';
import { cellIsLive, STATUS_LABEL, type Approval, type GoLiveStatus } from './golive-rules.js';
import { cellRefusal, computeLevel, emptyFacts, levelChangeReason, type Fact, type FactKey, type Facts, type LevelResult } from './levels.js';

registerDdl(
  `create table if not exists pc_readiness_setting (key text primary key, value jsonb not null, updated_by text, updated_by_name text, updated_at timestamptz not null)`,
  `create table if not exists pc_cell (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, plan_id text not null, program text not null,
     level integer not null default 0, facts jsonb not null default '{}', golive_status text not null default 'in_progress', production text not null default 'hold',
     approvals jsonb not null default '{}', production_info jsonb, last_hash text, created_at timestamptz not null, created_by text, created_by_name text,
     unique (agency_id, plan_id, program))`,
  `create table if not exists pc_cell_history (
     id bigserial primary key, cell_id uuid not null, agency_id uuid not null, at timestamptz not null, from_level integer, to_level integer not null,
     reason text not null, by_id text, by_name text)`,
  `create index if not exists pc_cell_history_cell_idx on pc_cell_history (cell_id, id)`,
  `create table if not exists pc_plan_research (
     plan_id text not null, program text not null, status text not null, forms jsonb not null default '[]', note text,
     updated_by text, updated_by_name text, updated_at timestamptz not null, primary key (plan_id, program))`,
  `create table if not exists pc_cell_request (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, plan_id text not null, program text not null, note text,
     requested_by text, requested_by_name text, requested_at timestamptz not null, status text not null default 'pending',
     decided_by text, decided_by_name text, decided_at timestamptz, order_reference text, decision_note text)`,
);

/** Who did something: an Operator, an agency user, or (null) the system. */
export type Actor = { user: SessionUser; ip: string } | Operator | null;

/**
 * Writes a change to the console audit trail. A change made by SupportSync is also written, in plain words, to the
 * agency's own change history by consoleAudit; a change made by an agency user is written there under their own name.
 */
export async function recordChange(actor: Actor, entry: ConsoleAuditEntry, fromAgency = false): Promise<void> {
  if (!fromAgency) return consoleAudit(actor, entry);
  await consoleAudit(actor, { ...entry, agencySummary: null });
  if (entry.agencyId && entry.agencySummary) await audit({ agencyId: entry.agencyId, userId: actor?.user.id ?? null, userName: actor?.user.name ?? null, action: 'platform', summary: entry.agencySummary, reason: entry.reason ?? null, ip: actor?.ip ?? null });
}

// ---- settings ----
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const [row] = await queryAs<{ value: T }>('controls', `select value from pc_readiness_setting where key = $1`, [key]);
  return row ? row.value : fallback;
}
export async function setSetting(key: string, value: unknown, actor: Actor): Promise<void> {
  await query(
    `insert into pc_readiness_setting (key, value, updated_by, updated_by_name, updated_at) values ($1,$2,$3,$4,$5)
     on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), actor?.user.id ?? null, actor?.user.name ?? 'System', now()]);
}

// ---- statewide components (platform-wide). Nothing is built until an Operator records that it is. ----
export interface ComponentState { built: boolean; by: string | null; at: string | null; note: string | null }
export async function statewideState(): Promise<Record<string, ComponentState & { label: string }>> {
  const stored = await getSetting<Record<string, ComponentState>>('statewide_built', {});
  return Object.fromEntries(Object.entries(STATEWIDE_COMPONENTS).map(([key, label]) => [key, { label, built: stored[key]?.built ?? false, by: stored[key]?.by ?? null, at: stored[key]?.at ?? null, note: stored[key]?.note ?? null }]));
}
export async function setStatewideBuilt(key: string, built: boolean, note: string | null, operator: Operator): Promise<void> {
  if (!STATEWIDE_COMPONENTS[key]) throw badRequest('That statewide part isn’t in the list.');
  const stored = await getSetting<Record<string, ComponentState>>('statewide_built', {});
  const before = stored[key]?.built ?? false;
  stored[key] = { built, by: operator.user.name, at: now().toISOString(), note };
  await setSetting('statewide_built', stored, operator);
  await consoleAudit(operator, { action: 'statewide.set', area: 'readiness', target: key, summary: `Statewide part "${STATEWIDE_COMPONENTS[key]}" recorded as ${built ? 'built' : 'not built'}.`, before: { built: before }, after: { built }, reason: note });
  await syncLevels(await cellRows(), operator, `Statewide part "${STATEWIDE_COMPONENTS[key]}" was recorded as ${built ? 'built' : 'not built'}.`);
}

// ---- form research per plan and program ----
const researchKey = (planId: string, program: string) => `${planId}|${program}`;
export async function researchMap(): Promise<Map<string, PlanResearch & { recorded: boolean; updatedBy?: string | null; updatedAt?: string | null }>> {
  const rows = await queryAs<{ plan_id: string; program: string; status: ResearchStatus; forms: KnownForm[]; note: string | null; updated_by_name: string | null; updated_at: Date }>('controls', `select * from pc_plan_research`);
  const map = new Map<string, PlanResearch & { recorded: boolean; updatedBy?: string | null; updatedAt?: string | null }>();
  for (const plan of PLANS) for (const program of PROGRAMS) {
    const fallback = researchDefault(plan.id, program.key);
    if (fallback) map.set(researchKey(plan.id, program.key), { ...fallback, recorded: false });
  }
  for (const row of rows) map.set(researchKey(row.plan_id, row.program), { status: row.status, forms: row.forms ?? [], note: row.note, recorded: true, updatedBy: row.updated_by_name, updatedAt: new Date(row.updated_at).toISOString() });
  return map;
}
export async function saveResearch(planId: string, program: string, input: { status: ResearchStatus; forms: Array<{ id: string; title: string; mapped: boolean; confirmed: boolean }>; note?: string | null; reason?: string | null }, operator: Operator): Promise<void> {
  const refusal = cellRefusal(planId, program, PLANS, PROGRAMS);
  if (refusal) throw badRequest(refusal);
  const previous = (await researchMap()).get(researchKey(planId, program));
  const ids = new Set<string>();
  const forms: KnownForm[] = input.forms.map((form) => {
    if (!form.id.trim() || !form.title.trim()) throw badRequest('Each form needs an ID and a title.');
    if (ids.has(form.id)) throw badRequest(`The form ID "${form.id}" is listed twice.`);
    ids.add(form.id);
    if (form.confirmed && !form.mapped) throw badRequest(`"${form.title}" cannot be confirmed before it is mapped.`);
    const was = previous?.forms.find((f) => f.id === form.id);
    // A confirmation always carries the name of the signed-in person who gave it. A name cannot be typed for someone else.
    const keep = form.confirmed && was?.confirmedBy && was.mapped;
    return { id: form.id.trim(), title: form.title.trim(), mapped: form.mapped, confirmedBy: form.confirmed ? (keep ? was!.confirmedBy : operator.user.name) : null, confirmedAt: form.confirmed ? (keep ? was!.confirmedAt : now().toISOString()) : null };
  });
  await query(
    `insert into pc_plan_research (plan_id, program, status, forms, note, updated_by, updated_by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (plan_id, program) do update set status = excluded.status, forms = excluded.forms, note = excluded.note, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`,
    [planId, program, input.status, JSON.stringify(forms), input.note ?? null, operator.user.id, operator.user.name, now()]);
  const label = `${planById(planId)!.shortName} ${programByKey(program)!.name}`;
  await consoleAudit(operator, { action: 'research.save', area: 'readiness', target: researchKey(planId, program), summary: `Form research for ${label} saved as "${input.status.replace('_', ' ')}" with ${forms.length} known form(s).`, before: previous ? { status: previous.status, forms: previous.forms } : null, after: { status: input.status, forms }, reason: input.reason ?? null });
  await syncLevels((await cellRows()).filter((c) => c.plan_id === planId && c.program === program), operator, `Form research for ${label} changed.`);
}

// ---- cells ----
export interface CellRow {
  id: string; agency_id: string; plan_id: string; program: string; level: number; facts: Partial<Facts>; golive_status: GoLiveStatus; production: 'hold' | 'on';
  approvals: { agency?: Approval; supportsync?: Approval }; production_info: { by: string; goAheadRef: string; at: string } | null; last_hash: string | null;
  created_at: Date; created_by_name: string | null; agency_name: string; agency_settings: Record<string, unknown> | null; checked: number;
}
export interface CellView {
  id: string; agencyId: string; agencyName: string; agencyKind: string; planId: string; planName: string; program: string; programName: string;
  level: number; levelName: string; steps: LevelResult['steps']; whatMovesUp: LevelResult['whatMovesUp']; capped: string | null; facts: Facts;
  goLive: { status: GoLiveStatus; statusLabel: string; production: 'hold' | 'on'; live: boolean; checked: number; total: number; approvals: { agency: { name: string; at: string } | null; supportsync: { name: string; at: string } | null }; productionInfo: CellRow['production_info'] };
  createdAt: string;
}

const CELL_SELECT = `select c.*, a.name as agency_name, a.settings as agency_settings, (select count(*) from pc_golive_check k where k.cell_id = c.id)::int as checked from pc_cell c join agency a on a.id = c.agency_id`;

export async function cellRows(where = '', params: unknown[] = []): Promise<CellRow[]> {
  return query<CellRow>(`${CELL_SELECT} ${where} order by a.name, c.plan_id, c.program`, params);
}

interface LevelContext { built: string[]; research: Awaited<ReturnType<typeof researchMap>> }
async function levelContext(): Promise<LevelContext> {
  const state = await statewideState();
  return { built: Object.keys(state).filter((k) => state[k]!.built), research: await researchMap() };
}
const factsOf = (row: Pick<CellRow, 'facts'>): Facts => ({ ...emptyFacts(), ...(row.facts ?? {}) });

function evaluate(row: CellRow, context: LevelContext): LevelResult {
  return computeLevel({
    plan: planById(row.plan_id) ?? { id: row.plan_id, name: row.plan_id, shortName: row.plan_id, formsCollected: false },
    program: programByKey(row.program) ?? { key: row.program, name: row.program, recordType: row.program, statewide: null },
    builtComponents: context.built, research: context.research.get(researchKey(row.plan_id, row.program)) ?? null,
    agencyKind: platformInfo({ settings: row.agency_settings }).kind, facts: factsOf(row),
  });
}

function toView(row: CellRow, result: LevelResult, total: number): CellView {
  const brief = (a?: Approval) => (a ? { name: a.name, at: a.at } : null);
  return {
    id: row.id, agencyId: row.agency_id, agencyName: row.agency_name, agencyKind: platformInfo({ settings: row.agency_settings }).kind,
    planId: row.plan_id, planName: planById(row.plan_id)?.shortName ?? row.plan_id, program: row.program, programName: programByKey(row.program)?.name ?? row.program,
    level: result.level, levelName: result.name, steps: result.steps, whatMovesUp: result.whatMovesUp, capped: result.capped, facts: factsOf(row),
    goLive: { status: row.golive_status, statusLabel: STATUS_LABEL[row.golive_status], production: row.production, live: cellIsLive({ status: row.golive_status, production: row.production, level: result.level }), checked: row.checked, total, approvals: { agency: brief(row.approvals?.agency), supportsync: brief(row.approvals?.supportsync) }, productionInfo: row.production_info },
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * Recomputes each cell's level and, where it changed (up or down), stores it, writes the cell history with the reason,
 * records it in the console audit trail and the agency's own change history, and tells the agency's administrators.
 */
export async function syncLevels(rows: CellRow[], actor: Actor = null, reason?: string, context?: LevelContext): Promise<Map<string, LevelResult>> {
  const ctx = context ?? (await levelContext());
  const results = new Map<string, LevelResult>();
  for (const row of rows) {
    const result = evaluate(row, ctx);
    results.set(row.id, result);
    if (result.level === row.level) continue;
    const why = [reason, levelChangeReason(row.level, result.level, result)].filter(Boolean).join(' ');
    const label = `${planById(row.plan_id)?.shortName ?? row.plan_id} × ${programByKey(row.program)?.name ?? row.program}`;
    const summary = `Readiness of ${label} ${result.level > row.level ? 'rose' : 'dropped'} from level ${row.level} to level ${result.level}.`;
    await query(`update pc_cell set level = $2 where id = $1`, [row.id, result.level]);
    await query(`insert into pc_cell_history (cell_id, agency_id, at, from_level, to_level, reason, by_id, by_name) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [row.id, row.agency_id, now(), row.level, result.level, why, actor?.user.id ?? null, actor?.user.name ?? 'System']);
    await consoleAudit(actor, { action: 'cell.level', area: 'readiness', agencyId: row.agency_id, target: row.id, summary: `${row.agency_name}: ${summary}`, before: { level: row.level }, after: { level: result.level }, reason: why, agencySummary: `${summary} ${why}` });
    await query(
      `insert into notification (agency_id, user_id, kind, title, body, link, created_at)
       select m.agency_id, m.user_id, $2, $3, $4, '/readiness', $5 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'setup.agency' = any(held_permissions(m.agency_id, m.user_id))`,
      [row.agency_id, result.level > row.level ? 'info' : 'warning', summary, why, now()]).catch(() => undefined);
    row.level = result.level;
  }
  return results;
}

export async function checklistSize(): Promise<number> {
  return (await getSetting<unknown[]>('checklist', [])).length || 18;
}

export async function listCells(agencyId?: string): Promise<CellView[]> {
  const rows = agencyId ? await cellRows(`where c.agency_id = $1`, [agencyId]) : await cellRows();
  const results = await syncLevels(rows);
  const total = await checklistSize();
  return rows.map((row) => toView(row, results.get(row.id)!, total));
}

export async function getCell(id: string, agencyId?: string): Promise<CellView> {
  const [row] = await cellRows(`where c.id = $1 ${agencyId ? 'and c.agency_id = $2' : ''}`, agencyId ? [id, agencyId] : [id]);
  if (!row) throw notFound('Cell');
  const results = await syncLevels([row]);
  return toView(row, results.get(row.id)!, await checklistSize());
}

/**
 * Opens a cell for an agency. Idempotent. A new cell always starts at level 0, whatever was bought.
 * "All plans", "all programs", wildcards and IDs that are not in the plan or program list are refused.
 */
export async function openCell(input: { agencyId: string; planId: string; program: string; operator: Operator | null; /** The administrator who added it, when the agency did. */ member?: { user: SessionUser; ip: string } | null; /** False when the agency gets its example records, which bring their own. */ prepare?: boolean }): Promise<{ id: string; created: boolean }> {
  const who = input.operator ?? input.member ?? null;
  const refusal = cellRefusal(input.planId, input.program, PLANS, PROGRAMS);
  if (refusal) throw badRequest(refusal);
  const [made] = await query<{ id: string }>(
    `insert into pc_cell (agency_id, plan_id, program, level, facts, created_at, created_by, created_by_name) values ($1,$2,$3,0,$4,$5,$6,$7) on conflict (agency_id, plan_id, program) do nothing returning id`,
    [input.agencyId, input.planId, input.program, JSON.stringify(emptyFacts()), now(), who?.user.id ?? null, who?.user.name ?? 'System']);
  if (!made) {
    const [existing] = await query<{ id: string }>(`select id from pc_cell where agency_id = $1 and plan_id = $2 and program = $3`, [input.agencyId, input.planId, input.program]);
    return { id: existing!.id, created: false };
  }
  const label = `${planById(input.planId)!.shortName} × ${programByKey(input.program)!.name}`;
  await query(`insert into pc_cell_history (cell_id, agency_id, at, from_level, to_level, reason, by_id, by_name) values ($1,$2,$3,null,0,$4,$5,$6)`, [made.id, input.agencyId, now(), 'Added at level 0.', who?.user.id ?? null, who?.user.name ?? 'System']);
  await recordChange(who, { action: 'cell.open', area: 'readiness', agencyId: input.agencyId, target: made.id, summary: `${label} added at readiness level 0.`, after: { planId: input.planId, program: input.program, level: 0 }, agencySummary: `${input.member ? 'Added' : 'SupportSync added'} ${label} at readiness level 0. You can work manually starting today.` }, Boolean(input.member));
  if (input.prepare !== false) await preparePayerAndProgram(input.agencyId, input.planId, input.program).catch(logFailure('A payer and program could not be prepared'));
  // The level is computed straight away: it rises only as far as what is already true allows.
  await syncLevels(await cellRows(`where c.id = $1`, [made.id]), input.operator, 'First calculation for the new combination.');
  return { id: made.id, created: true };
}

/** A health plan and program added for an agency stand in its own lists as payer and program, so that nobody types them again. What is on file is left as it is. */
async function preparePayerAndProgram(agencyId: string, planId: string, program: string): Promise<void> {
  const plan = planById(planId)!; const entry = programByKey(program)!;
  await inAgency(agencyId, async () => {
    const ctx = await systemCtx(agencyId);
    const payers = await query<{ name: string; short_name: string | null }>(`select name, short_name from o_payer where agency_id = $1 and deleted_at is null`, [agencyId]);
    if (!payers.some((p) => planNamed(p.name, p.short_name) === planId)) await createRecord(ctx, 'payer', { name: plan.name, short_name: plan.shortName, type: 'medi_cal_mcp' }, { system: true });
    const [has] = await query(`select 1 from o_program where agency_id = $1 and type = $2 and deleted_at is null limit 1`, [agencyId, entry.recordType]);
    if (!has) await createRecord(ctx, 'program', { name: entry.name, type: entry.recordType }, { system: true });
  });
}

/** Records or withdraws one fact of a cell. "Confirmed" is accepted only with the document reference of the written confirmation. */
export async function setFact(cellId: string, key: FactKey, input: { status: 'unknown' | 'confirmed'; documentRef?: string | null; note?: string | null; reason?: string | null; source?: Fact['source'] }, actor: Actor, fromAgency = false): Promise<void> {
  const [row] = await cellRows(`where c.id = $1`, [cellId]);
  if (!row) throw notFound('Cell');
  if (input.status === 'confirmed' && !input.documentRef?.trim()) throw badRequest('Document reference for the written confirmation is required. “Yes” alone doesn’t count.');
  if (input.status === 'unknown' && !input.reason?.trim() && input.source !== 'questionnaire') throw badRequest('Reason for withdrawing the confirmation is required.');
  const facts = factsOf(row);
  const before = facts[key];
  const next: Fact = input.status === 'confirmed'
    ? { status: 'confirmed', documentRef: input.documentRef!.trim(), source: input.source ?? 'operator', by: actor?.user.name ?? 'System', at: now().toISOString(), note: input.note?.trim() || null }
    : { status: 'unknown', documentRef: null, source: input.source ?? 'operator', by: actor?.user.name ?? 'System', at: now().toISOString(), note: input.reason?.trim() || null };
  if (before.status === next.status && before.documentRef === next.documentRef && (before.note ?? null) === (next.note ?? null)) return;
  facts[key] = next;
  await query(`update pc_cell set facts = $2 where id = $1`, [cellId, JSON.stringify(facts)]);
  row.facts = facts;
  const names: Record<FactKey, string> = { contract: 'contract confirmation', route: 'approved way to send', users: 'named portal users' };
  const label = `${planById(row.plan_id)?.shortName} × ${programByKey(row.program)?.name}`;
  const summary = next.status === 'confirmed' ? `The ${names[key]} for ${label} was recorded with document reference ${next.documentRef}.` : `The ${names[key]} for ${label} was withdrawn.`;
  await recordChange(actor, { action: 'cell.fact', area: 'readiness', agencyId: row.agency_id, target: cellId, summary: `${row.agency_name}: ${summary}`, before, after: next, reason: input.reason ?? null, agencySummary: summary }, fromAgency);
  await syncLevels([row], fromAgency ? null : actor, summary);
}

export async function cellHistory(cellId: string) {
  return query<{ id: number; at: Date; from_level: number | null; to_level: number; reason: string; by_name: string | null }>(`select id, at, from_level, to_level, reason, by_name from pc_cell_history where cell_id = $1 order by id desc`, [cellId]);
}

/** The cells of one health plan in an agency, with what the send gate needs to know of each. */
export async function cellsForPlan(agencyId: string, planId: string): Promise<Array<{ program: string; approved: boolean; live: boolean }>> {
  const rows = await cellRows(`where c.agency_id = $1 and c.plan_id = $2`, [agencyId, planId]); if (!rows.length) return []; const context = await levelContext();
  return rows.map((row) => ({ program: row.program, approved: row.golive_status === 'approved', live: Boolean(platformInfo({ settings: row.agency_settings }).baaReference) && cellIsLive({ status: row.golive_status, production: row.production, level: evaluate(row, context).level }) }));
}

/** For other modules: may real sending happen for this agency, plan and program? Approved, switched on and still at level 3. */
export async function isCellLive(agencyId: string, planId: string, program: string): Promise<boolean> {
  const [row] = await cellRows(`where c.agency_id = $1 and c.plan_id = $2 and c.program = $3`, [agencyId, planId, program]);
  if (!row) return false;
  const result = evaluate(row, await levelContext());
  const info = platformInfo({ settings: row.agency_settings });
  return !!info.baaReference && cellIsLive({ status: row.golive_status, production: row.production, level: result.level });
}

// ---- requests for a new cell, made by an agency administrator and confirmed by an Operator ----
export interface CellRequest { id: string; agency_id: string; agency_name?: string; plan_id: string; program: string; note: string | null; requested_by_name: string | null; requested_at: Date; status: 'pending' | 'confirmed' | 'declined'; decided_by_name: string | null; decided_at: Date | null; order_reference: string | null; decision_note: string | null }

export async function requestCell(input: { agencyId: string; planId: string; program: string; note?: string | null }, actor: { user: SessionUser; ip: string }): Promise<CellRequest> {
  const refusal = cellRefusal(input.planId, input.program, PLANS, PROGRAMS);
  if (refusal) throw badRequest(refusal);
  const [cell] = await query(`select 1 from pc_cell where agency_id = $1 and plan_id = $2 and program = $3`, [input.agencyId, input.planId, input.program]);
  if (cell) throw badRequest('Your agency already has this health plan and program.');
  const [pending] = await query(`select 1 from pc_cell_request where agency_id = $1 and plan_id = $2 and program = $3 and status = 'pending'`, [input.agencyId, input.planId, input.program]);
  if (pending) throw badRequest('This health plan and program has already been requested and is waiting for SupportSync.');
  const [row] = await query<CellRequest>(`insert into pc_cell_request (agency_id, plan_id, program, note, requested_by, requested_by_name, requested_at) values ($1,$2,$3,$4,$5,$6,$7) returning *`, [input.agencyId, input.planId, input.program, input.note?.trim() || null, actor.user.id, actor.user.name, now()]);
  const label = `${planById(input.planId)!.shortName} × ${programByKey(input.program)!.name}`;
  await recordChange(actor, { action: 'cell.request', area: 'readiness', agencyId: input.agencyId, target: row!.id, summary: `An agency administrator asked for ${label}.`, agencySummary: `Asked SupportSync for ${label}.` }, true);
  // Staff work by hand from the first day. What SupportSync still decides is the order, and nothing is sent electronically before go-live (PROG-013).
  await openCell({ agencyId: input.agencyId, planId: input.planId, program: input.program, operator: null, member: actor });
  return row!;
}

export async function listCellRequests(filter: { agencyId?: string; status?: string } = {}): Promise<CellRequest[]> {
  const where: string[] = []; const params: unknown[] = [];
  if (filter.agencyId) { params.push(filter.agencyId); where.push(`q.agency_id = $${params.length}`); }
  if (filter.status) { params.push(filter.status); where.push(`q.status = $${params.length}`); }
  return query<CellRequest>(`select q.*, a.name as agency_name from pc_cell_request q join agency a on a.id = q.agency_id ${where.length ? `where ${where.join(' and ')}` : ''} order by q.requested_at desc limit 500`, params);
}

export async function decideCellRequest(id: string, input: { confirm: boolean; orderReference?: string | null; note?: string | null }, operator: Operator): Promise<{ cellId: string | null }> {
  const [request] = await query<CellRequest>(`select * from pc_cell_request where id = $1`, [id]);
  if (!request) throw notFound('Request');
  if (request.status !== 'pending') throw badRequest('This request has already been decided.');
  if (input.confirm && !input.orderReference?.trim()) throw badRequest('Order change reference for adding this health plan is required.');
  if (!input.confirm && !input.note?.trim()) throw badRequest('Decline reason is required.');
  await query(`update pc_cell_request set status = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, order_reference = $6, decision_note = $7 where id = $1`, [id, input.confirm ? 'confirmed' : 'declined', operator.user.id, operator.user.name, now(), input.orderReference?.trim() || null, input.note?.trim() || null]);
  const label = `${planById(request.plan_id)?.shortName} × ${programByKey(request.program)?.name}`;
  await consoleAudit(operator, { action: input.confirm ? 'cell.request.confirm' : 'cell.request.decline', area: 'readiness', agencyId: request.agency_id, target: id, summary: `Request for ${label} ${input.confirm ? `confirmed (order ${input.orderReference})` : 'declined'}.`, reason: input.note ?? null, agencySummary: `SupportSync ${input.confirm ? 'confirmed' : 'declined'} your request for ${label}.${input.note ? ` ${input.note}` : ''}` });
  if (!input.confirm) {
    // Declined before anybody recorded anything on it: it leaves the list again. One with work on it stays, for manual work only.
    await query(`delete from pc_cell c where c.agency_id = $1 and c.plan_id = $2 and c.program = $3 and c.golive_status = 'in_progress' and not exists (select 1 from jsonb_each(c.facts) f where f.value ->> 'status' = 'confirmed') and not exists (select 1 from pc_golive_check k where k.cell_id = c.id) and not exists (select 1 from pc_golive_chain k where k.cell_id = c.id)`, [request.agency_id, request.plan_id, request.program]);
    return { cellId: null };
  }
  const cell = await openCell({ agencyId: request.agency_id, planId: request.plan_id, program: request.program, operator });
  return { cellId: cell.id };
}
