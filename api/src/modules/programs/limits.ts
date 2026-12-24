// What the program of a charge adds to the billing check: a contract that names the service, a delivery on file, rules still to be confirmed, and work that another program already did.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { benefitLimits } from '../benefits/service.js';
import type { Limit } from '../benefits/rules.js';
import { ECM_TYPES, isEcmType } from '../casework/program-rules.js';
import { serviceOfCase } from './services.js';
import { CONTRACTED } from './services-list.js';
import { POST_HOSPITAL_ENDS } from './deliveries.js';
import { ruleFor } from './rules.js';
import { openTags } from '../../db/scope.js';

type Row = Record<string, any>; const MEDICARE_CARE = ['99490', '99491', '99437', '99439', '99487', '99489', 'G0556', 'G0557', 'G0558'];
const day = (v: unknown) => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

export async function programLimits(ctx: Ctx, line: Row, programType: string | null): Promise<Limit[] | null> {
  const out: Limit[] = [...((await benefitLimits(ctx, line, programType)) ?? [])]; const hold = (code: string, message: string) => out.push({ code, level: 'hold', message }); const on = day(line.service_date);
  const [e] = line.episode_id ? await openTags('billing', () => query<Row>(`select * from o_episode where id = $1 and agency_id = $2`, [line.episode_id, ctx.agency.id])) : [];
  if (e && programType && CONTRACTED.includes(programType) && !line.is_outreach) { const a = await serviceOfCase(query, ctx.agency.id, e, on); if (!a.ok) hold('service_contract', `This service can’t be billed yet: ${a.why}.`); }
  if (e?.service_key === 'post_hospital_housing' && on >= POST_HOSPITAL_ENDS) hold('post_hospital_ended', 'Short-Term Post-Hospitalization Housing has no service dates from January 1, 2027.');
  // Community Supports is billed for what was delivered, with its evidence, never from a plan or a canceled delivery (PROG-142).
  if (programType === 'cs' && e && !line.is_outreach) {
    const [d] = await openTags('billing', () => query<Row>(`select number, outcome, quantity::float as quantity from o_service_delivery where agency_id = $1 and episode_id = $2 and deleted_at is null and (note_id = $3::uuid or $4::date between delivered_on and coalesce(delivered_to, delivered_on)) order by (note_id = $3::uuid) desc nulls last, (outcome in ('delivered', 'partial')) desc limit 1`, [ctx.agency.id, e.id, line.note_id ?? null, on]));
    if (!d) hold('no_delivery', `No delivery is recorded for ${usDay(on)}. Record what was delivered on the case.`); else if (!['delivered', 'partial'].includes(d.outcome)) hold('no_delivery', `Delivery ${d.number} was not made, so there is nothing to bill.`);
  }
  if (programType === 'reentry' || programType === 'prerelease') { const [rule, limit, modifier] = await Promise.all(['reentry_billing', 'reentry_bundle_limit', 'reentry_modifier'].map((k) => ruleFor(query, ctx.agency.id, line, k, on)));
    if (!(rule?.value === 'yes' && rule.confirmed && limit?.confirmed && limit.value && modifier?.confirmed && modifier.value)) hold('reentry_unconfirmed', 'The reentry billing rules for this plan are not confirmed. An administrator confirms them on the program’s Rules tab.');
    else {
      const [n] = await query<Row>(`select count(*)::int as n from o_service_line where agency_id = $1 and episode_id = $2 and id <> $3 and service_code = $4 and deleted_at is null and voided_at is null and status <> 'non_billable'`, [ctx.agency.id, line.episode_id ?? null, line.id, line.service_code]); if ((n?.n ?? 0) >= Number(limit.value)) hold('reentry_bundles', `${n!.n} reentry bundles are already charged for this case. The plan’s limit is ${limit.value}.`);
      const has = [line.modifier_1, line.modifier_2, line.modifier_3, line.modifier_4].filter(Boolean); if (modifier.value !== 'none' && !has.includes(modifier.value)) hold('reentry_modifier', `Reentry bundles carry the modifier ${modifier.value} for this plan.`);
    } }
  if ((programType === 'ccm' || isEcmType(programType)) && MEDICARE_CARE.includes(String(line.service_code))) { const [p] = await query<Row>(`select type from o_payer where id = $1`, [line.payer_id]); if (String(p?.type ?? '').startsWith('medi_cal')) hold('medicare_code', `${line.service_code} is a Medicare care management code. It is not billed in a Medi-Cal program.`); }
  // The CHW monthly base code: once a month or once a day, as the plan's rule says; and an add-on needs its base (PROG-156).
  if (programType === 'chw' && ['G0019', 'G0022'].includes(String(line.service_code))) {
    const rule = await ruleFor(query, ctx.agency.id, line, 'chw_base_frequency', on); const [same] = await query<Row>(`select count(*) filter (where service_code = 'G0019' and id <> $5)::int as bases, count(*) filter (where service_code = 'G0019' and id <> $5 and service_date = $4::date)::int as today from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null and voided_at is null and status <> 'non_billable' and to_char(service_date, 'YYYY-MM') = $3`, [ctx.agency.id, line.member_id, on.slice(0, 7), on, line.id]);
    if (line.service_code === 'G0022' && !same?.bases) hold('chw_no_base', 'The add-on G0022 has no base code G0019 in this month.'); if (line.service_code === 'G0019' && (rule?.value === 'day' && rule.confirmed ? same?.today : same?.bases)) hold('chw_base_repeat', `G0019 is already charged ${rule?.value === 'day' && rule.confirmed ? 'on this day' : 'in this month'}.${rule?.confirmed ? '' : ' The plan has not confirmed how often it may be billed.'}`);
  }
  // Doula work and ECM for the same hour, by the same person on a day without times, or from the same note. The message names no record of the other program (PROG-165).
  if (programType === 'doula' || isEcmType(programType)) {
    const [other] = await query<Row>(`select 1 from o_service_line l join o_program p on p.id = l.program_id where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and l.voided_at is null and l.status <> 'non_billable' and p.type = any($3::text[]) and l.service_date = $4::date and ((l.start_time < $6::time and l.end_time > $5::time) or ((l.start_time is null or $5::time is null) and l.rendering_user_id = $7) or (l.note_id is not null and l.note_id = $8::uuid)) limit 1`, [ctx.agency.id, line.member_id, programType === 'doula' ? ECM_TYPES : ['doula'], on, line.start_time ?? null, line.end_time ?? null, line.rendering_user_id ?? null, line.note_id ?? null]);
    if (other) hold('doula_ecm_same_time', 'Another program recorded work with this member at the same time. Confirm that the services were separate.');
  }
  return out.length ? out : null;
}
