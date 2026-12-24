// What a stage asks for, for every record type that moves through stages. The rules stand on the stage itself in the dropdown list,
// so the record page, the list, the board, the API and the assistant all follow the same ones.
import type { Ctx } from '../lib/context.js';
import { HttpError, badRequest } from '../lib/errors.js';
import type { PicklistOption, RecordRow } from './types.js';

type Row = Record<string, unknown>;
const blank = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
/** Open, won or lost, for counting. A closed value that says nothing more was neither. */
export const stageCategory = (o: Pick<PicklistOption, 'closed' | 'outcome'> | undefined): 'open' | 'won' | 'lost' | 'closed' => (o?.outcome ?? (o?.closed ? 'closed' : 'open'));
/** What a lead or an opportunity keeps as its result, so no report or rule has to know the agency's own stages. */
export const resultOf = (o: Pick<PicklistOption, 'closed' | 'outcome'> | undefined): 'open' | 'won' | 'lost' => (o?.outcome ?? (o?.closed ? 'lost' : 'open'));

/** The lists whose stages an agency sorts into open, won and lost, and the tables that keep the result. */
const RESULT_LISTS: Record<string, { table: string; column: string }> = { lead_status: { table: 'o_lead', column: 'status' }, opportunity_stage: { table: 'o_opportunity', column: 'stage' } };
/** Why a list of stages cannot be saved: the product needs somewhere to start and somewhere to end, and only converting a lead converts it. */
export function stageListProblem(key: string, options: PicklistOption[]): string | null {
  if (!RESULT_LISTS[key]) return null;
  const on = options.filter((o) => o.active !== false); const has = (r: string) => on.some((o) => resultOf(o) === r);
  if (key === 'lead_status') {
    if (options.some((o) => resultOf(o) === 'won' && o.value !== 'converted') || resultOf(on.find((o) => o.value === 'converted')) !== 'won') return 'Converted is the only converted status, and it’s always on. Converting a lead sets it.';
    return !on.some((o) => o.value === 'new') ? 'New is always on. Every lead starts with it.' : has('lost') ? null : 'Keep at least one closed status.';
  }
  return has('open') && has('won') && has('lost') ? null : 'Keep at least one open, one won and one lost stage.';
}
/** After the list changed, every record gets the result its stage now stands for. */
export async function refreshResults(agencyId: string, key: string, options: PicklistOption[]): Promise<void> {
  const at = RESULT_LISTS[key]; if (!at) return;
  const { query } = await import('../db/client.js'); const of = (r: string) => options.filter((o) => resultOf(o) === r).map((o) => o.value);
  await query(`update ${at.table} set result = case when ${at.column} = any($2) then 'won' when ${at.column} = any($3) then 'lost' else 'open' end
     where agency_id = $1 and result is distinct from (case when ${at.column} = any($2) then 'won' when ${at.column} = any($3) then 'lost' else 'open' end)`, [agencyId, of('won'), of('lost')]);
}
/** A stage without processes of its own belongs to all of them: pipelines for opportunities, types for leads. */
export const inProcess = (o: PicklistOption, process: unknown) => !o.pipelines?.length || !process || o.pipelines.includes(String(process));

const listOf = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] ?? '');

export interface StageMove {
  stages: PicklistOption[]; from: string | null; to: string;
  /** The pipeline or type, and whether it only moves forward. */
  process?: string | null; forwardOnly?: boolean;
  roles: string[]; roleNames?: Record<string, string>;
  value: (field: string) => unknown; label: (field: string) => string | undefined;
}

/** The fields still missing, or the rule that stops the move. Null when it may go ahead. */
export function stageProblem(m: StageMove): { message: string; fields: Array<{ path: string; message: string }> } | null {
  const to = m.stages.find((s) => s.value === m.to); const from = m.stages.find((s) => s.value === m.from);
  if (!to) return null;
  if (!inProcess(to, m.process)) return { message: `${to.label} is not part of this process.`, fields: [] };
  if (from && m.forwardOnly && !to.closed) {
    const order = m.stages.filter((s) => inProcess(s, m.process)); const at = (v: string) => order.findIndex((s) => s.value === v);
    if (from.closed || at(to.value) < at(from.value)) return { message: `This pipeline only moves forward, from ${from.label} to a later stage.`, fields: [] };
  }
  if (from?.moves_to?.length && !from.moves_to.includes(to.value)) return { message: `From ${from.label}, a record moves only to ${listOf(from.moves_to.map((v) => m.stages.find((s) => s.value === v)?.label ?? v))}.`, fields: [] };
  if (to.roles?.length && !to.roles.some((r) => m.roles.includes(r))) return { message: `Only ${to.roles.map((r) => m.roleNames?.[r] ?? r).join(' or ')} can move a record to ${to.label}.`, fields: [] };
  const missing = (to.required ?? []).filter((k) => m.label(k) && blank(m.value(k)));
  if (!missing.length) return null;
  const names = missing.map((k) => m.label(k)!);
  return { message: `Before ${to.label}, add ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}.`, fields: missing.map((k) => ({ path: k, message: `${m.label(k)} is required for ${to.label}.` })) };
}

/** Called by the engine for every save a person makes that puts a record in another stage. */
export async function checkStageMove(ctx: Ctx, object: { base: { key: string; stageField?: string; processField?: string }; fields: Array<{ key: string; label: string; custom?: boolean; picklist?: string }> }, next: Row, existing: RecordRow | null, options: (key: string) => Promise<PicklistOption[]>): Promise<void> {
  const { stageField, processField } = object.base; const field = object.fields.find((f) => f.key === stageField);
  // A referral that was declined is kept as it was (ELIG-092). Only reopening it, a change of status, is let through.
  if (object.base.key === 'referral' && existing?.status === 'declined' && (next.status === undefined || next.status === 'declined')) throw badRequest('This referral was declined and is kept as it was.');
  const to = stageField ? next[stageField] : undefined;
  if (!stageField || !field?.picklist || blank(to) || (existing && existing[stageField] === to)) return;
  const stages = await options(field.picklist); const custom = (existing?.custom ?? {}) as Row;
  const value = (k: string) => (next[k] !== undefined ? next[k] : object.fields.find((f) => f.key === k)?.custom ? custom[k] : existing?.[k]);
  const process = processField ? (value(processField) as string | null) : null;
  const processList = object.fields.find((f) => f.key === processField)?.picklist;
  const samePipeline = !processField || !existing || existing[processField] === process;
  const forwardOnly = Boolean(existing && samePipeline && processList && (await options(processList)).find((o) => o.value === process)?.forward_only);
  const needsRoles = stages.find((s) => s.value === to)?.roles?.length;
  const roleNames = needsRoles ? Object.fromEntries((await (await import('../db/client.js')).query<{ key: string; name: string }>(`select key, name from role where agency_id = $1`, [ctx.agency.id])).map((r) => [r.key, r.name])) : undefined;
  const problem = stageProblem({ stages, from: (existing?.[stageField] as string | null) ?? null, to: String(to), process, forwardOnly, roles: ctx.role.held?.length ? ctx.role.held.map((r) => r.key) : [ctx.role.key], roleNames, value, label: (k) => object.fields.find((f) => f.key === k)?.label });
  if (!problem) return;
  if (!problem.fields.length) throw badRequest(problem.message);
  const error = new HttpError(400, 'invalid_input', problem.message); (error as HttpError & { fields?: unknown }).fields = problem.fields; throw error;
}
