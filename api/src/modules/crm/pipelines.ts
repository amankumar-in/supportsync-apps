// Opportunity pipelines. An agency can run more than one: partnerships and contracts, grants, or (for SupportSync's own
// workspace) new and existing agencies. Each stage in the dropdown list says which pipelines use it.
import { badRequest, fieldError } from '../../lib/errors.js';
import { inProcess, resultOf } from '../../platform/stages.js';
import type { HookContext, PicklistOption, RecordRow } from '../../platform/types.js';

export const DEFAULT_PIPELINE = 'partnerships';
export const inPipeline = (stage: PicklistOption, pipeline: string | null | undefined) => inProcess(stage, pipeline || DEFAULT_PIPELINE);

/** The stage a save ends with, or the reason it is refused. Moving to another pipeline starts at its first stage. */
export function stageFor(stages: PicklistOption[], pipeline: string, wanted: string | null, before: { stage: string | null; pipeline: string } | null): { stage: string } | { problem: string } {
  const open = stages.filter((s) => s.active !== false && inPipeline(s, pipeline));
  const current = stages.find((s) => s.value === wanted);
  if (current && inPipeline(current, pipeline)) return { stage: current.value };
  const moved = !before || before.pipeline !== pipeline;
  if (moved && open[0]) return { stage: open[0].value };
  return { problem: `The stage ${current?.label ?? wanted ?? ''} is not part of this pipeline.` };
}

type Guard = (ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null) => Promise<void> | void;
const guards: Guard[] = [];
/** Other parts of the product add their own conditions, such as what must be on file before a sale is won. */
export const onOpportunitySave = (guard: Guard) => { guards.push(guard); };

export async function checkOpportunity(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  if (!existing || next.stage !== undefined || next.pipeline !== undefined) {
    const { picklistOptions } = await import('../../platform/engine.js');
    const stages = await picklistOptions(ctx.agencyId, 'opportunity_stage');
    const pipeline = String((next.pipeline === undefined ? existing?.pipeline : next.pipeline) || DEFAULT_PIPELINE);
    const wanted = (next.stage === undefined ? existing?.stage : next.stage) as string | null | undefined;
    const answer = stageFor(stages, pipeline, wanted ?? null, existing ? { stage: existing.stage as string | null, pipeline: String(existing.pipeline || DEFAULT_PIPELINE) } : null);
    if ('problem' in answer) throw badRequest(answer.problem);
    next.stage = answer.stage;
    next.result = resultOf(stages.find((s) => s.value === answer.stage));
    // The stage sets the chance and the forecast category. A figure someone types in the same save stays.
    const stage = stages.find((s) => s.value === answer.stage);
    if (!existing || existing.stage !== answer.stage) {
      if ((next.probability === undefined || next.probability === null) && stage?.probability != null) next.probability = stage.probability;
      if (!next.forecast) next.forecast = stage?.closed ? null : stage?.forecast ?? 'pipeline';
    }
    if (resultOf(stage) === 'lost' && existing?.stage !== answer.stage && !(next.lost_reason ?? existing?.lost_reason)) throw fieldError('lost_reason', 'Lost reason is required.');
    if (stage?.closed && !(next.close_date ?? existing?.close_date)) {
      const { todayAt } = await import('../../lib/agency-date.js');
      next.close_date = await todayAt(ctx.query as Parameters<typeof todayAt>[0], ctx.agencyId);
    }
  }
  for (const guard of guards) await guard(ctx, next, existing);
}
