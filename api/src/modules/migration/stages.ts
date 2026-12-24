// The stages of a migration as the agency works them: the fixed ones carry the rules and can be renamed, its own ones stand between them.
// Precedent: Salesforce Setup, sales process and Path.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { recordSetupChange, registerSetupItem, type SetupSource, type SetupState } from '../../platform/setup-history.js';
import { isFixed, log, openProject, openStages, STAGES, stagesOf, wholeStages, type AgencyStage, type Project } from './tables.js';

const LABEL = 'Migration stages'; const own = (key: string) => /^own_[a-z0-9]{6,20}$/.test(key);

async function save(ctx: Ctx, list: AgencyStage[] | null, how: { source?: SetupSource; note?: string | null } = {}): Promise<AgencyStage[]> {
  const next = list?.map((s) => ({ key: s.key, label: s.label.trim() })) ?? null; const names = next?.map((s) => s.label.toLowerCase()) ?? [];
  if (next) {
    if (next.some((s) => !s.label)) throw badRequest('Every stage needs a name.'); if (new Set(names).size < names.length) throw badRequest('Two stages have the same name.');
    if (next.some((s) => !isFixed(s.key) && !own(s.key)) || new Set(next.map((s) => s.key)).size < next.length) throw badRequest('This list of stages is not valid.');
    if (next.filter((s) => isFixed(s.key)).map((s) => s.key).join() !== Object.keys(STAGES).join()) throw badRequest('The standard stages stay on the list, in their order. They can be renamed.');
    if (next.at(-1)!.key !== 'closed') throw badRequest(`“${next.find((s) => s.key === 'closed')!.label}” is the last stage.`); if (next[0]!.key !== 'planned') throw badRequest(`“${next.find((s) => s.key === 'planned')!.label}” is the first stage.`);
  }
  await transaction(async (q) => {
    const [row] = await q<{ was: unknown }>(`select settings->'migration_stages' as was from agency where id = $1 for update`, [ctx.agency.id]); const before = wholeStages(row?.was); const after = wholeStages(next); const gone = before.filter((s) => !after.some((x) => x.key === s.key));
    const [there] = gone.length ? await q<{ name: string; stage: string }>(`select name, stage from mig_project where agency_id = $1 and stage = any($2) limit 1`, [ctx.agency.id, gone.map((s) => s.key)]) : [];
    if (there) throw conflict(`The migration “${there.name}” stands in “${gone.find((s) => s.key === there.stage)!.label}”. Move it to another stage first.`);
    // A migration in one of the agency's own stages keeps its place in the work: that stage may not pass a fixed one.
    const base = (l: AgencyStage[], key: string) => openStages(l, key)[0]!.key; for (const p of await q<{ name: string; stage: string }>(`select name, stage from mig_project where agency_id = $1 and stage like 'own\\_%'`, [ctx.agency.id])) if (base(before, p.stage) !== base(after, p.stage)) throw conflict(`The migration “${p.name}” stands in “${before.find((s) => s.key === p.stage)!.label}”. Move it to another stage first.`);
    await q(`update agency set settings = case when $2::jsonb is null then settings - 'migration_stages' else settings || jsonb_build_object('migration_stages', $2::jsonb) end, updated_at = $3 where id = $1`, [ctx.agency.id, next ? JSON.stringify(next) : null, now()]);
    await recordSetupChange(ctx, { kind: 'migration_stages', item: 'migration_stages', label: LABEL, before: { stages: before }, after: { stages: after }, ...how }, q);
  });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: 'Changed the stages of migrations', ip: ctx.ip }); return stagesOf(ctx.agency.id);
}
registerSetupItem({ kind: 'migration_stages', label: LABEL, permission: 'setup.agency', read: async (ctx) => ({ stages: await stagesOf(ctx.agency.id) }) as unknown as SetupState, apply: async (ctx, _item, state, how) => { await save(ctx, (state?.stages as AgencyStage[] | undefined) ?? null, how); } });

defineAction({ name: 'get_migration_stages', title: 'View migration stages', effect: 'read', permission: ['setup.agency'], description: 'The stages a migration goes through at this agency.', input: z.object({}), run: async (ctx) => ({ stages: await stagesOf(ctx.agency.id), standard: Object.entries(STAGES).map(([key, label]) => ({ key, label })) }) });
defineAction({
  name: 'save_migration_stages', title: 'Change migration stages', effect: 'change', permission: ['setup.agency'], description: 'Renames the standard stages of a migration, and adds, moves or removes the agency’s own ones between them.',
  input: z.object({ stages: z.array(z.object({ key: z.string().max(40).optional().describe('Key of an existing stage. Left out for a new one.'), label: z.string().trim().min(1, 'Every stage needs a name.').max(40, 'Use 40 characters or fewer.').describe('Name.') })).max(20, 'Up to 20 stages.').describe('The whole list, in order.') }),
  run: async (ctx, i) => ({ stages: await save(ctx, i.stages.map((s) => ({ key: s.key ?? `own_${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`, label: s.label }))) }),
});

/** A person moves the migration within what its work has reached. The fixed stages move by themselves. */
export async function moveStage(ctx: Ctx, id: string, stage: string): Promise<void> {
  const p: Project = await openProject(ctx, id, { lead: true }); if (p.closed_at) throw conflict('This migration is closed.'); if (p.stage === stage) return;
  const stages = await stagesOf(p.agency_id); const to = openStages(stages, p.stage).find((s) => s.key === stage); if (!to) throw badRequest('This stage is reached when its work is done.');
  const rows = await query(`update mig_project set stage = $2, updated_at = $3 where id = $1 and stage = $4 returning 1`, [p.id, stage, now(), p.stage]); if (!rows.length) throw conflict('The stage changed meanwhile.');
  await log(ctx, p.id, 'stage', `${stages.find((s) => s.key === p.stage)?.label ?? p.stage} to ${to.label}`);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'migration', object: 'migration', recordId: p.id, recordLabel: p.name, summary: `Moved a migration to ${to.label}`, ip: ctx.ip, userAgent: ctx.userAgent });
}
