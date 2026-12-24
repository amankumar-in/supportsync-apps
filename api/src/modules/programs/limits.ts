// What the program of a charge adds to the billing check: a contract that names the service, a delivery on file, rules still to be confirmed, and work that another program already did.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { benefitLimits } from '../benefits/service.js';
import type { Limit } from '../benefits/rules.js';
import { ECM_TYPES, isEcmType } from '../casework/program-rules.js';
import { serviceOfCase } from './services.js';
import { CONTRACTED, planService } from './services-list.js';
import { hasAgreed } from '../casework/engagement.js';
import { POST_HOSPITAL_ENDS } from './deliveries.js';
import { ruleFor } from './rules.js';
import { openTags } from '../../db/scope.js';

type Row = Record<string, any>; const MEDICARE_CARE = ['99490', '99491', '99437', '99439', '99487', '99489', 'G0556', 'G0557', 'G0558'];
/** Add-on codes stand beside their base code in the same month; the timed base code of the first 20 minutes. */
const ADD_ON = ['99437', '99439', '99489']; const TIMED = ['99490'];
const FAMILY: Record<string, string> = { dyadic: 'dyadic services', family_therapy: 'family therapy' }; /** Family psychotherapy in CPT: without the patient, with the patient, and in a group of families. */ const CPT_FAMILY = ['90846', '90847', '90849'];
const day = (v: unknown) => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

export async function programLimits(ctx: Ctx, line: Row, programType: string | null): Promise<Limit[] | null> {
  const out: Limit[] = [...((await benefitLimits(ctx, line, programType)) ?? [])]; const hold = (code: string, message: string) => out.push({ code, level: 'hold', message }); const on = day(line.service_date);
  const [e] = line.episode_id ? await openTags('billing', () => query<Row>(`select * from o_episode where id = $1 and agency_id = $2`, [line.episode_id, ctx.agency.id])) : [];
  if (e && programType && CONTRACTED.includes(programType) && !line.is_outreach) { const a = await serviceOfCase(query, ctx.agency.id, e, on); if (!a.ok) hold('service_contract', `This service can’t be billed yet: ${a.why}.`); }
  if (e?.service_key === 'post_hospital_housing' && on >= POST_HOSPITAL_ENDS) hold('post_hospital_ended', 'Short-Term Post-Hospitalization Housing has no service dates from January 1, 2027.');
  // A code may belong to one behavioral health route, or to dyadic services or family therapy alone. It is never used for the other (PROG-230, PROG-231).
  if (line.service_code) {
    const codes = await query<{ service_key: string | null; family_work: string | null }>(`select service_key, family_work from o_service_code where agency_id = $1 and code = $2 and deleted_at is null and coalesce(status, 'active') = 'active' and (effective_from is null or effective_from <= $3::date) and (effective_to is null or effective_to >= $3::date)`, [ctx.agency.id, line.service_code, on]);
    const routes = codes.map((c) => c.service_key).filter(Boolean); if (routes.length === codes.length && routes.length && !routes.includes(e?.service_key ?? null)) hold('code_service', `${line.service_code} belongs to ${[...new Set(routes)].map((k) => planService(k)?.label ?? k).join(' or ')}, and the case is ${e?.service_key ? `for ${planService(e.service_key)?.label ?? 'another service'}` : 'for no service yet'}.`);
    const [n] = line.note_id ? await openTags('billing', () => query<{ type: string }>(`select type from o_note where id = $1 and agency_id = $2`, [line.note_id, ctx.agency.id])) : []; const kind = n && FAMILY[n.type] ? n.type : null; const kinds = [...new Set([...codes.map((c) => c.family_work), CPT_FAMILY.includes(String(line.service_code)) ? 'family_therapy' : null].filter(Boolean))] as string[];
    if (n && kinds.length && !kinds.includes(n.type)) hold('family_work', `${line.service_code} is a code for ${kinds.map((k) => FAMILY[k]).join(' and ')}. The note is ${kind ? `for ${FAMILY[kind]}` : 'of another type'}.`); else if (kind && !kinds.length) hold('family_work', `${line.service_code} is not marked as a code for ${FAMILY[kind]}. A biller marks it under Service codes.`);
  }
  // Medicare care management: agreement, the initiating visit, the month's time, and one base charge a month (PROG-248).
  if (programType === 'medicare' && MEDICARE_CARE.includes(String(line.service_code))) {
    if (!e || !hasAgreed(e)) hold('medicare_agreement', 'The member’s agreement to Medicare care management is not recorded on the case.');
    const [minutes, months] = await Promise.all([ruleFor(query, ctx.agency.id, line, 'medicare_minutes', on), ruleFor(query, ctx.agency.id, line, 'medicare_visit_months', on)]); const start = e?.enrolled_on ? day(e.enrolled_on) : on;
    if (e && !e.initiating_visit_on) hold('medicare_visit', 'The initiating visit is not recorded on the case.'); else if (e && months?.value) { const [v] = await query<{ old: boolean }>(`select $1::date < $2::date - make_interval(months => $3::int) as old`, [day(e.initiating_visit_on), start, Number(months.value)]); if (v?.old || day(e.initiating_visit_on) > on) hold('medicare_visit', v?.old ? `The initiating visit was more than ${months.value} months before the service started.` : 'The initiating visit is after this service date.'); }
    if (TIMED.includes(String(line.service_code)) && minutes?.value) { const [t] = await openTags('billing', () => query<{ n: number }>(`select coalesce(sum(duration_minutes), 0)::int as n from o_note where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('signed', 'amended') and to_char(service_date, 'YYYY-MM') = $3`, [ctx.agency.id, line.episode_id ?? null, on.slice(0, 7)])); if ((t?.n ?? 0) < Number(minutes.value)) hold('medicare_minutes', `${t?.n ?? 0} minutes are recorded in signed notes this month. ${line.service_code} needs ${minutes.value}.`); }
    if (!ADD_ON.includes(String(line.service_code))) { const [other] = await query<{ service_code: string }>(`select service_code from o_service_line where agency_id = $1 and member_id = $2 and id <> $3 and service_code = any($4::text[]) and deleted_at is null and voided_at is null and status <> 'non_billable' and to_char(service_date, 'YYYY-MM') = $5 limit 1`, [ctx.agency.id, line.member_id, line.id, MEDICARE_CARE.filter((c) => !ADD_ON.includes(c)), on.slice(0, 7)]); if (other) hold('medicare_month', `${other.service_code} is already charged for this member this month. Medicare pays one care management service a month.`); }
  }
  // Community Supports is billed for what was delivered, with its evidence, never from a plan or a canceled delivery (PROG-142).
  if (programType === 'cs' && e && !line.is_outreach) {
    const [d] = await openTags('billing', () => query<Row>(`select number, outcome, quantity::float as quantity from o_service_delivery where agency_id = $1 and episode_id = $2 and deleted_at is null and (note_id = $3::uuid or $4::date between delivered_on and coalesce(delivered_to, delivered_on)) order by (note_id = $3::uuid) desc nulls last, (outcome in ('delivered', 'partial')) desc limit 1`, [ctx.agency.id, e.id, line.note_id ?? null, on]));
    if (!d) hold('no_delivery', `No delivery is recorded for ${usDay(on)}. Record what was delivered on the case.`); else if (!['delivered', 'partial'].includes(d.outcome)) hold('no_delivery', `Delivery ${d.number} wasn’t completed, so there’s nothing to bill.`);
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
