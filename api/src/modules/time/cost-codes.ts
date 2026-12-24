// Funding sources and cost codes on one page, with the program codes beside them (WORK-188 to WORK-190). An agency without cost codes sees no field for them;
// a default can be set for a health plan and program together; a retired code stays on the entries that have it. The product ships no codes.
// Precedent: the funding sources and GL codes page of CaseWorthy, and cost codes in Harvest and QuickBooks Time.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, onRecordEvent, picklistOptions } from '../../platform/engine.js';
import { slug } from '../../platform/registry.js';
import type { PicklistOption } from '../../platform/types.js';
import { applyPicklist } from '../setup/picklists.js';
import { systemCtx } from '../workflow/store.js';
import { ensureSources, programs, sources } from './funding.js';

const LIST = 'wf_cost_code'; const PERMISSION = 'funding.manage';
registerDdl(`create table if not exists cost_code_default (agency_id uuid not null references agency(id) on delete cascade, payer_id uuid not null, program_id uuid not null, cost_code text not null, primary key (agency_id, payer_id, program_id))`);

export interface CostCode { value: string; label: string; active: boolean }
export const costCodes = async (agencyId: string): Promise<CostCode[]> => (await picklistOptions(agencyId, LIST)).map((o) => ({ value: o.value, label: o.label, active: o.active !== false }));
export interface CostDefault { payer_id: string; program_id: string; cost_code: string }
const kept = (agencyId: string) => query<CostDefault & Record<string, unknown>>(`select payer_id, program_id, cost_code from cost_code_default where agency_id = $1`, [agencyId]);
/** The defaults that can still be chosen: one that names a retired code offers nothing. */
export async function costDefaults(agencyId: string, codes?: CostCode[]): Promise<CostDefault[]> { const live = new Set((codes ?? (await costCodes(agencyId))).filter((c) => c.active).map((c) => c.value)); return (await kept(agencyId)).filter((d) => live.has(d.cost_code)); }
/** What a new charge or entry of this plan and program is coded to, or null. */
export async function defaultCostCode(agencyId: string, payerId: unknown, programId: unknown): Promise<string | null> {
  if (!payerId || !programId) return null; return (await costDefaults(agencyId)).find((d) => d.payer_id === payerId && d.program_id === programId)?.cost_code ?? null;
}
/** A code on an entry is one of the agency's own; a retired one stays only where it was. */
export function checkCostCode(codes: CostCode[], code: string | null | undefined, before?: string | null): string | null {
  const wanted = code?.trim() || null; if (!wanted || wanted === before) return wanted; const found = codes.find((c) => c.value === wanted || c.label.toLowerCase() === wanted.toLowerCase());
  if (!found) throw fieldError('cost_code', 'Choose a cost code from the list.'); if (!found.active) throw fieldError('cost_code', `${found.label} is retired. Choose another cost code.`); return found.value;
}

defineAction({
  name: 'get_funding_setup', title: 'Funding sources and cost codes', effect: 'read', permission: [], description: 'The funding sources, cost codes, default cost codes by health plan and program, and the program codes.', input: z.object({}),
  run: async (ctx) => {
    if (!ctx.can(PERMISSION) && !ctx.can('grant.view')) throw forbidden(); const [list, codes, defaults, own, payers] = await Promise.all([sources(ctx), costCodes(ctx.agency.id), kept(ctx.agency.id), programs(ctx), query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null and type = 'medi_cal_mcp' and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id])]);
    const used = new Map((await query<{ code: string; n: number }>(`select cost_code as code, count(*)::int as n from (select cost_code from o_staff_time where agency_id = $1 and deleted_at is null union all select cost_code from o_staff_expense where agency_id = $1 and deleted_at is null union all select cost_code from o_service_line where agency_id = $1 and deleted_at is null union all select cost_code from o_funding_source where agency_id = $1 and deleted_at is null) x where cost_code is not null group by 1`, [ctx.agency.id])).map((r) => [r.code, r.n]));
    return { can_edit: ctx.can(PERMISSION), sources: list, cost_codes: codes.map((c) => ({ ...c, used: used.get(c.value) ?? 0 })), defaults, programs: own, payers };
  },
});

defineAction({
  name: 'save_cost_code', title: 'Save a cost code', effect: 'change', permission: [PERMISSION], description: 'Adds a cost code, renames one, retires it or brings it back. Entries keep their code, under its new name.',
  input: z.object({ value: z.string().max(80).optional().describe('An existing code, from get_funding_setup. Leave out to add one.'), label: z.string().trim().min(1, 'Cost code is required.').max(80).describe('The code as the agency writes it, such as 6100 Program salaries.'), active: z.boolean().optional().describe('False retires it.') }),
  run: async (ctx, i) => {
    const options: PicklistOption[] = [...(await picklistOptions(ctx.agency.id, LIST))]; if (options.some((o) => o.value !== i.value && o.label.trim().toLowerCase() === i.label.toLowerCase())) throw fieldError('label', 'This cost code is there already.');
    if (i.value) { const at = options.findIndex((o) => o.value === i.value); if (at < 0) throw notFound('Cost code'); options[at] = { ...options[at]!, label: i.label, active: i.active ?? options[at]!.active }; await applyPicklist(ctx, LIST, { options }, { source: 'change' }); return { value: i.value }; }
    if (options.length >= 300) throw conflict('An agency can have 300 cost codes.'); const root = slug(i.label) || 'code'; let value = root; for (let n = 2; options.some((o) => o.value === value); n++) value = `${root}_${n}`;
    await applyPicklist(ctx, LIST, { options: [...options, { value, label: i.label, active: true }] }, { source: 'change' }); return { value };
  },
});

defineAction({
  name: 'set_default_cost_code', title: 'Set a default cost code', effect: 'change', permission: [PERMISSION], description: 'The cost code that new charges and staff time of one health plan and program start with. Empty removes it.',
  input: z.object({ payer_id: z.uuid('Health plan is required.').describe('The health plan.'), program_id: z.uuid('Program is required.').describe('The program.'), cost_code: z.string().max(80).nullable().describe('The cost code, or null for none.') }),
  run: async (ctx, i) => {
    const [payer, program] = await Promise.all([getRecord(ctx, 'payer', i.payer_id, { system: true }), getRecord(ctx, 'program', i.program_id, { system: true })]); const code = checkCostCode(await costCodes(ctx.agency.id), i.cost_code);
    if (code) await query(`insert into cost_code_default (agency_id, payer_id, program_id, cost_code) values ($1,$2,$3,$4) on conflict (agency_id, payer_id, program_id) do update set cost_code = excluded.cost_code`, [ctx.agency.id, i.payer_id, i.program_id, code]);
    else await query(`delete from cost_code_default where agency_id = $1 and payer_id = $2 and program_id = $3`, [ctx.agency.id, i.payer_id, i.program_id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'settings', object: 'program', recordId: i.program_id, recordLabel: String(program.name), summary: code ? `Default cost code of ${String(payer.name)} and ${String(program.name)} set` : `Default cost code of ${String(payer.name)} and ${String(program.name)} removed` }); return { ok: true };
  },
});

// A health plan the agency starts to work with gets its funding source at once, and carries its new name when it is renamed (WORK-181, WORK-187).
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'payer' || type === 'deleted' || record.type !== 'medi_cal_mcp' || !(type === 'created' || changes.name || changes.status || changes.type)) return; await ensureSources(ctx);
  if (changes.name) await query(`update o_funding_source set name = $3 where agency_id = $1 and payer_id = $2 and type = 'medi_cal_plan' and system_created`, [ctx.agency.id, record.id, record.name]);
});
/** The same when the console puts a plan and program into production for an agency. */
export async function sourcesOfAgency(agencyId: string): Promise<void> { const ctx: Ctx = await systemCtx(agencyId); await ensureSources(ctx); }
