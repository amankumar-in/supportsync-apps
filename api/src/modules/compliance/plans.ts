// What each health plan asks for, as set up on its requirement: how fast it wants to hear of a privacy incident, and who decides its members'
// grievances. The published terms of plans we know are offered as a start; they stay "Not confirmed" until the agency enters its contract.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { sysCreate } from '../clinical/common.js';
import { manages } from './flow.js';

export interface PlanRequirement {
  id: string; payer_id: string; payer: string; source: string | null; source_edition: string | null; contract_reference: string | null; confirmed: boolean;
  incident_hours: number | null; incident_phone: string | null; incident_email: string | null; incident_web: string | null; incident_fax: string | null; incident_address: string | null; incident_source: string | null;
  grievances: 'plan' | 'agency'; grievance_phone: string | null; grievance_web: string | null; grievance_address: string | null;
  refer_business_days: number | null; ack_days: number | null; resolution_days: number | null; expedited_hours: number | null; appeal_days: number | null; hearing_days: number | null; grievance_source: string | null; quality_email: string | null; quality_source: string | null;
}
export async function planRequirements(ctx: Ctx, payerIds?: string[]): Promise<PlanRequirement[]> {
  const rows = await query<Omit<PlanRequirement, 'confirmed'>>(`select r.*, y.name as payer from o_plan_requirement r join o_payer y on y.id = r.payer_id where r.agency_id = $1 and r.deleted_at is null and y.deleted_at is null and ($2::uuid[] is null or r.payer_id = any($2::uuid[])) order by y.name`, [ctx.agency.id, payerIds ?? null]);
  return rows.map((r) => ({ ...r, incident_hours: r.incident_hours === null ? null : Number(r.incident_hours), confirmed: Boolean(r.contract_reference?.trim()) }));
}

/** The plans whose members are affected: the coverage in force on the day, or the latest one before it. */
export const plansOf = async (ctx: Ctx, memberIds: string[], day: string): Promise<string[]> => (memberIds.length ? await query<{ payer_id: string }>(
  `select distinct c.payer_id from o_coverage c join o_payer y on y.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = any($2::uuid[]) and (c.effective_date is null or c.effective_date <= $3::date) and (c.end_date is null or c.end_date >= $3::date)`, [ctx.agency.id, memberIds, day]) : []).map((r) => r.payer_id);

interface Published { match: RegExp; terms: Record<string, unknown>; /** The plan's Medicare members, whose appeals have their own dates and address. */ medicare?: Record<string, unknown> }
/** Published terms, read in the plan's own document on 2026-12-23. */
const PUBLISHED: Published[] = [{
  match: /cencal/i,
  terms: {
    source: 'CenCal Health Provider Manual', source_edition: '2027', incident_hours: 24, incident_phone: '8667753944', incident_email: 'HIPAATeam@cencalhealth.org', incident_web: 'https://cencalhealth.alertline.com/gcs/overview', incident_fax: '(805) 681-8279', incident_address: 'Privacy Office\n4050 Calle Real\nSanta Barbara, CA 93110', incident_source: 'Section Q',
    grievances: 'plan', grievance_phone: '8778141861', grievance_web: 'https://www.cencalhealth.org/members/file-complaint/', grievance_address: 'Attn: Grievance & Appeals\n4050 Calle Real\nSanta Barbara, CA 93110', ack_days: 5, resolution_days: 30, expedited_hours: 72, appeal_days: 60, hearing_days: 120, grievance_source: 'Section O2',
    quality_email: 'PQI@cencalhealth.org', quality_source: 'Section L2',
  },
  medicare: { appeal_days: 65, hearing_days: null, grievance_address: 'CareConnect Grievance & Appeals\n4050 Calle Real\nSanta Barbara, CA 93110' },
}];
/** Adds the published terms of the plans the agency works with. What is on file already is left as it is. */
export async function addPublishedTerms(ctx: Ctx): Promise<{ added: number }> {
  if (!manages(ctx)) throw forbidden('Your role cannot change health plan requirements.');
  let added = 0;
  for (const y of await query<{ id: string; name: string; type: string }>(`select y.id, y.name, y.type from o_payer y where y.agency_id = $1 and y.deleted_at is null and not exists (select 1 from o_plan_requirement r where r.agency_id = $1 and r.payer_id = y.id and r.deleted_at is null) order by y.name`, [ctx.agency.id])) {
    const found = PUBLISHED.find((p) => p.match.test(y.name)); if (!found) continue;
    await sysCreate(ctx, 'plan_requirement', { payer_id: y.id, ...found.terms, ...(y.type === 'medicare_advantage' ? found.medicare : {}) }); added += 1;
  }
  return { added };
}
