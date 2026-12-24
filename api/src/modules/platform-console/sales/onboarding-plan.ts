// The onboarding project of a sale, made at "Closed won" (SCRM-237): an owner, the template's stages with their dates,
// and what sales learned. When the operator makes the agency, the onboarding project of the console takes the same
// start date, so the dates agreed at the win stay.
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { agencyToday } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { registerDdl } from '../../../platform/ddl.js';
import { addBusinessDays } from '../../workflow/calendar.js';
import { agencySetup } from '../../workflow/store.js';
import { getTemplate } from '../onboarding/projects.js';
import { handoverOf } from './company.js';

registerDdl(
  `create table if not exists ob_sale_plan (
     agency_id uuid not null references agency(id) on delete cascade, opportunity_id uuid not null, owner_id text, started_on date not null, target_on date not null,
     handover jsonb, stages jsonb not null, created_at timestamptz not null, primary key (agency_id, opportunity_id))`,
);

export interface SalePlan {
  owner: string | null; started_on: string; target_on: string;
  handover: { organization: string | null; items: Array<[string, string]> } | null;
  stages: Array<{ name: string; tasks: Array<{ title: string; side: 'client' | 'supportsync'; due_on: string }> }>;
}

export async function planSale(ctx: Ctx, opportunity: { id: string; owner_id?: unknown }): Promise<void> {
  const template = await getTemplate(); const { calendar } = await agencySetup(ctx.agency.id); const start = agencyToday(ctx);
  const stages = template.map((s) => ({ name: s.name, tasks: s.tasks.map((t) => ({ title: t.title, side: t.side, due_on: addBusinessDays(start, t.day, calendar) })) }));
  const goLive = template.flatMap((s) => s.tasks).find((t) => t.auto === 'production_on')?.day ?? Math.max(1, ...template.flatMap((s) => s.tasks.map((t) => t.day)));
  await query(`insert into ob_sale_plan (agency_id, opportunity_id, owner_id, started_on, target_on, handover, stages, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
    [ctx.agency.id, opportunity.id, (opportunity.owner_id as string | null) ?? ctx.user.id, start, addBusinessDays(start, goLive, calendar), JSON.stringify(await handoverOf(opportunity.id)), JSON.stringify(stages), now()]);
}

export async function salePlan(companyId: string, opportunityId: string): Promise<SalePlan | null> {
  const [row] = await inAgency(companyId, () => query<SalePlan>(`select u.name as owner, p.started_on::text as started_on, p.target_on::text as target_on, p.handover, p.stages
    from ob_sale_plan p left join "user" u on u.id = p.owner_id where p.agency_id = $1 and p.opportunity_id = $2`, [companyId, opportunityId]));
  return row ?? null;
}
