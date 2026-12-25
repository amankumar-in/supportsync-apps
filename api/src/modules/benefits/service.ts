// Community health worker, doula and asthma services on a member: the proof they need (a licensed provider's recommendation, a written plan of
// care, a plan's exception), what was used before this agency, and how much of each limit is used. The charge check reads the same facts, so
// the card on the member and the hold on the charge never disagree. Precedent: the authorization panel with units used against units approved.
import { stateCodes, stateNumber } from '../../lib/state-values.js';
import { isEcmSql } from '../casework/program-rules.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { reserved } from '../programs/remediation.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { careManagerOf, closeTask, createTask } from '../clinical/common.js';
import { ASTHMA, benefitOf, CHW, chwYear, DOULA, limitsFor, type Benefit, type Evidence, type EvidenceKind, type Facts, type Limit, type Numbers, type Service } from './rules.js';

registerDdl(
  `create table if not exists benefit_evidence (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, benefit text not null, kind text not null, pregnancy_id uuid,
     basis text not null, provider_name text, provider_license text, starts_on date not null, ends_on date, content jsonb not null default '{}', document_id uuid, created_by text not null, created_by_name text not null, created_at timestamptz not null,
     ended_at timestamptz, ended_by_name text, ended_reason text)`,
  `create index if not exists benefit_evidence_member on benefit_evidence (agency_id, member_id)`,
  `create table if not exists benefit_prior_use (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, benefit text not null, pregnancy_id uuid, amount numeric not null, source text not null,
     created_by text not null, created_by_name text not null, created_at timestamptz not null, replaced_at timestamptz)`,
  `create index if not exists benefit_prior_use_member on benefit_prior_use (agency_id, member_id)`,
);

type Row = Record<string, any>;
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const LABEL: Record<Benefit, string> = { chw: 'Community health worker services', doula: 'Doula services', asthma: 'Asthma services' };

interface Pregnancy { id: string; number: string; status: string; from: string | null; to: string | null }
const pregnancies = (agencyId: string, memberId: string) => query<Pregnancy>(
  `select id, number, status, to_char(coalesce(identified_on, agency_day(agency_id, created_at)), 'YYYY-MM-DD') as from, to_char(case when ended_on is not null then greatest(ended_on + interval '1 year', support_until) when outcome is null then closed_on end, 'YYYY-MM-DD') as to from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at desc`, [agencyId, memberId]);
/** The pregnancy a day belongs to: while pregnant and for a year after it ended, however it ended (PROG-158). With none or two that fit, nobody guesses. */
export function pregnancyOn(list: Pregnancy[], on: string): string | null { const fit = list.filter((p) => (!p.to || p.to >= on) && (list.length === 1 || !p.from || p.from <= on)); return fit.length === 1 ? fit[0]!.id : null; }

/** Services of one benefit on a member, from the charges. A denied charge still counts as use; its money does not. A signed visit goes on counting when its charge is marked not billable
 *  or voided without another in its place: only a note entered in error takes the use back (PROG-162). */
const USED = `((l.voided_at is null and l.status <> 'non_billable') or (n.signed_at is not null and coalesce(n.status, '') <> 'entered_in_error' and (l.voided_at is null or not exists (select 1 from o_service_line x where x.note_id = l.note_id and x.id <> l.id and x.service_code = l.service_code and x.deleted_at is null and (x.voided_at is null or x.created_at > l.created_at)))))`;
async function services(agencyId: string, memberId: string, benefit: Benefit, preg: Pregnancy[]): Promise<Service[]> {
  const rows = await query<Row>(
    `select l.id, l.number, to_char(l.service_date, 'YYYY-MM-DD') as on, l.service_code as code, l.units::float as units, l.minutes::float as minutes, l.status, l.voided_at, l.paid::float as paid, l.charge::float as charge, l.rendering_user_id, l.supervising_user_id, l.service_address,
            (select count(*)::int from o_note g where g.group_session_id = n.group_session_id and g.deleted_at is null) as people, n.group_session_id
       from o_service_line l join o_program p on p.id = l.program_id left join o_note n on n.id = l.note_id
      where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and ${USED} and p.type = $3 and l.service_code is not null order by l.service_date, l.number`, [agencyId, memberId, benefit]);
  return rows.map((r) => ({
    id: r.id, number: r.number, on: r.on, code: r.code, units: Number(r.units ?? 0), minutes: r.minutes === null ? null : Number(r.minutes), amount: r.status === 'paid' ? Number(r.paid ?? 0) : r.voided_at || ['denied', 'written_off', 'non_billable'].includes(r.status) ? 0 : Number(r.charge ?? 0),
    staff_id: r.rendering_user_id, supervisor_id: r.supervising_user_id, pregnancy_id: benefit === 'doula' ? pregnancyOn(preg, r.on) : null, group_size: r.group_session_id ? r.people : null, address: r.service_address,
  }));
}
async function priorUse(agencyId: string, memberId: string, pregnancyId: string | null): Promise<Facts['prior']> {
  const rows = await query<{ benefit: Benefit; pregnancy_id: string | null; amount: number }>(`select benefit, pregnancy_id, amount::float as amount from benefit_prior_use where agency_id = $1 and member_id = $2 and replaced_at is null`, [agencyId, memberId]);
  const of = (b: Benefit) => rows.filter((r) => r.benefit === b && (b !== 'doula' || r.pregnancy_id === pregnancyId)).reduce((n, r) => n + r.amount, 0); return { chw_units: of('chw'), doula_visits: of('doula'), remediation: of('asthma') };
}
const evidenceOf = (agencyId: string, memberId: string, benefit: Benefit) => query<Row>(
  `select *, to_char(starts_on, 'YYYY-MM-DD') as from, to_char(least(ends_on, agency_day(agency_id, ended_at)), 'YYYY-MM-DD') as to, to_char(ends_on, 'YYYY-MM-DD') as ends from benefit_evidence where agency_id = $1 and member_id = $2 and benefit = $3 order by starts_on desc, created_at desc`, [agencyId, memberId, benefit]);
const asEvidence = (r: Row): Evidence => ({ kind: r.kind as EvidenceKind, from: r.from, to: r.to, pregnancy_id: r.pregnancy_id });
async function ecmOn(agencyId: string, memberId: string, on: string): Promise<string | null> {
  const [e] = await query<{ number: string }>(`select e.number from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and ${isEcmSql('p')} and e.enrolled_on <= $3::date and (e.closed_on is null or e.closed_on >= $3::date) limit 1`, [agencyId, memberId, on]); return e?.number ?? null;
}

/** What the plan asks for so that the service may go on (rule chw_continuation, PROG-157). */
const CONTINUE: Record<string, string> = { attest: 'Once the plan of care is on file, attest in the plan’s portal that services continue.', request: 'Send the plan of care to the health plan and ask to continue services.', none: 'The plan needs no further step.' };
/** The limits one charge meets, for the charge check. Null when its program is none of these benefits. */
/** The state's numbers as the program's rules hold them on that day, for its health plan. */
async function numbersFor(agencyId: string, at: Row, on: string): Promise<Numbers> {
  const n = async (key: string, otherwise: number) => ruleNumber(await ruleFor(query, agencyId, at, key, on)) ?? otherwise;
  return {
    chw: { ...CHW, day: await n('chw_day_units', CHW.day), group: await n('chw_group_size', CHW.group), planFrom: await n('chw_plan_from_unit', CHW.planFrom) },
    doula: { ...DOULA, visits: await n('doula_visits', DOULA.visits), more: await n('doula_more_visits', DOULA.more) },
    asthma: { ...ASTHMA, day: await n('asthma_day_units', ASTHMA.day), assessments: await n('asthma_assessments', ASTHMA.assessments), lifetime: await n('asthma_lifetime', ASTHMA.lifetime) },
  };
}

export async function benefitLimits(ctx: Ctx, line: Row, programType: string | null): Promise<Limit[] | null> {
  const benefit = benefitOf(programType); if (!benefit || !line.service_code) return null; const memberId = String(line.member_id);
  const preg = benefit === 'doula' ? await openTags('billing', () => pregnancies(ctx.agency.id, memberId)) : []; const all = await services(ctx.agency.id, memberId, benefit, preg); const service = all.find((x) => x.id === line.id); if (!service) return null;
  const [evidence, prior, ecm] = await Promise.all([evidenceOf(ctx.agency.id, memberId, benefit), priorUse(ctx.agency.id, memberId, service.pregnancy_id), ecmOn(ctx.agency.id, memberId, service.on)]);
  const warn = benefit === 'chw' ? ruleNumber(await ruleFor(query, ctx.agency.id, line, 'chw_warn_units', service.on)) : null; const held = benefit === 'asthma' ? await reserved(ctx.agency.id, memberId, String(line.id)) : 0;
  const found = limitsFor(benefit, { service, others: all.filter((x) => x.id !== line.id), evidence: evidence.map(asEvidence), prior, ecm, reserved: held, numbers: await numbersFor(ctx.agency.id, line, service.on), ...(warn !== null ? { chwWarnAt: warn } : {}) });
  // Before the thirteenth unit somebody asks for the written plan of care, while there is time.
  const today = agencyToday(ctx); const planned = evidence.some((e) => e.kind === 'chw_plan' && e.from <= today && (!e.to || e.to >= today));
  if (!planned && found.some((x) => x.code === 'chw_near' || x.code === 'chw_plan')) { const step = await ruleFor(query, ctx.agency.id, line, 'chw_continuation', today); await createTask(ctx, { description: step?.value && CONTINUE[step.value] ? `${CONTINUE[step.value]}${step.confirmed ? '' : ' The plan has not confirmed that this is the step it wants.'}` : null, subject: 'Get a written plan of care for community health worker services', short: 'Get the written plan of care', assignee_id: (await careManagerOf(ctx, line.episode_id as string | null)) ?? (line.rendering_user_id as string | null), due_date: agencyToday(ctx), priority: 'high', member_id: memberId, episode_id: (line.episode_id as string | null) ?? null, source: 'Benefit limits', source_key: `benefit:${memberId}:chw_plan` }); }
  return found;
}
/** Which home the assessment or remediation was in: a fingerprint of the address kept on the charge, so that a later move does not change it and the address itself is not copied. */
export async function addressFor(line: Row): Promise<string | null> {
  if (line.service_address || ![...stateCodes('codes_home_assessment'), ...stateCodes('codes_remediation')].includes(String(line.service_code))) return null;
  const [m] = await query<Row>(`select street, unit, city, zip from o_member where id = $1`, [line.member_id]); const t = [m?.street, m?.unit, m?.city, m?.zip].filter(Boolean).join(', ').toLowerCase(); return m?.street ? createHash('sha256').update(`${String(line.member_id)}:${t}`).digest('hex').slice(0, 32) : null;
}

export interface Meter { key: string; label: string; used: number; limit: number | null; money?: boolean; note?: string }
function metersFor(benefit: Benefit, list: Service[], prior: Facts['prior'], evidence: Evidence[], today: string, pregnancyId: string | null, numbers: Numbers): Meter[] {
  const { chw, doula, asthma } = numbers;
  const total = (l: Service[], f: (s: Service) => number) => l.reduce((n, s) => n + f(s), 0); const has = (k: EvidenceKind) => evidence.some((e) => e.kind === k && e.from <= today && (!e.to || e.to >= today) && (!e.pregnancy_id || e.pregnancy_id === pregnancyId));
  if (benefit === 'chw') { const std = list.filter((s) => stateCodes('codes_education').includes(s.code)); const year = std.length ? chwYear(std[0]!.on, today) : null; const used = year ? total(std.filter((s) => s.on >= year.from && s.on <= year.to), (s) => s.units) + (year.from === std[0]!.on ? prior.chw_units : 0) : prior.chw_units; return [{ key: 'chw', label: year ? `Units since ${year.from}` : 'Units this year', used, limit: has('chw_plan') ? null : chw.planFrom - 1, note: has('chw_plan') ? 'A plan of care is on file' : `A plan of care is needed from unit ${chw.planFrom}` }]; }
  if (benefit === 'doula') { const mine = list.filter((s) => s.pregnancy_id === pregnancyId); const n = mine.filter((s) => stateCodes('codes_doula_regular').includes(s.code)).length + prior.doula_visits; return [{ key: 'first', label: 'Initial visit', used: mine.filter((s) => s.code === 'Z1032').length, limit: 1 }, { key: 'visits', label: 'Prenatal and postpartum visits', used: n, limit: has('doula_additional') ? doula.visits + doula.more : doula.visits }, { key: 'long', label: 'Extended postpartum visits', used: new Set(mine.filter((s) => s.code === 'T1032').map((s) => s.on)).size, limit: stateNumber('doula_long_dates') }]; }
  const from = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`; const year = list.filter((s) => s.on > from); const days = (codes: string[]) => new Set(year.filter((s) => codes.includes(s.code)).map((s) => s.on)).size;
  return [{ key: 'education', label: 'Education days in 12 months', used: days(stateCodes('codes_education')), limit: stateNumber('asthma_occasions') }, { key: 'home', label: 'Home assessments in 12 months', used: days(['T1028']), limit: asthma.assessments }, { key: 'money', label: 'Remediation in a lifetime', used: total(list.filter((s) => s.code === 'S5165'), (s) => s.amount) + prior.remediation, limit: asthma.lifetime, money: true }];
}

const BENEFIT = z.enum(['chw', 'doula', 'asthma']);
defineAction({
  name: 'get_member_benefits', title: 'Get benefit limits', effect: 'read', permission: ['member.view'], description: 'For a member in community health worker, doula or asthma services: how much of each limit is used, and the recommendations and plans of care on file.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const today = agencyToday(ctx);
    const types = (await query<{ type: string }>(`select distinct p.type from o_program p where p.agency_id = $1 and p.type = any($3::text[]) and (exists (select 1 from o_episode e where e.program_id = p.id and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed') or exists (select 1 from o_service_line l where l.program_id = p.id and l.member_id = $2 and l.deleted_at is null))`, [ctx.agency.id, i.member_id, ['chw', 'doula', 'asthma']])).map((r) => r.type as Benefit);
    const benefits = [];
    for (const benefit of (['chw', 'doula', 'asthma'] as const).filter((b) => types.includes(b))) {
      const preg = benefit === 'doula' ? await pregnancies(ctx.agency.id, i.member_id) : []; const pid = benefit === 'doula' ? pregnancyOn(preg, today) : null;
      const [list, rows, prior] = await Promise.all([services(ctx.agency.id, i.member_id, benefit, preg), evidenceOf(ctx.agency.id, i.member_id, benefit), priorUse(ctx.agency.id, i.member_id, pid)]);
      benefits.push({ benefit, label: LABEL[benefit], pregnancy_missing: benefit === 'doula' && !pid, prior: benefit === 'chw' ? prior.chw_units : benefit === 'doula' ? prior.doula_visits : prior.remediation, meters: metersFor(benefit, list, prior, rows.map(asEvidence), today, pid, await numbersFor(ctx.agency.id, { program_id: (await query<{ id: string }>(`select p.id from o_program p join o_episode e on e.program_id = p.id and e.agency_id = p.agency_id and e.deleted_at is null where p.agency_id = $1 and p.type = $2 and e.member_id = $3 order by e.created_at desc limit 1`, [ctx.agency.id, benefit, i.member_id]))[0]?.id }, today)),
        recommended: rows.some((r) => r.kind === 'recommendation' && r.from <= today && (!r.to || r.to >= today)),
        evidence: rows.map((r) => ({ id: r.id as string, kind: r.kind as string, basis: r.basis as string, provider: r.provider_name as string | null, license: r.provider_license as string | null, from: r.from as string, to: r.ends as string | null, content: r.content as Record<string, string>, ended: day(r.ended_at), ended_reason: r.ended_reason as string | null, by: r.created_by_name as string })) });
    }
    return { benefits, can_edit: ctx.can('episode.edit') };
  },
});

const KIND_WORDS: Record<string, string> = { recommendation: 'recommendation', chw_plan: 'plan of care', doula_additional: 'more postpartum visits', asthma_exception: 'exception to the remediation limit' };
const PLAN = ['condition', 'other_providers', 'objectives', 'services', 'frequency', 'duration'] as const;
const PLAN_LABEL: Record<(typeof PLAN)[number], string> = { condition: 'Condition', other_providers: 'Other providers involved', objectives: 'Measurable objectives', services: 'Services', frequency: 'Frequency', duration: 'Duration' };
defineAction({
  name: 'record_benefit_evidence', title: 'Record a recommendation or plan of care', effect: 'change', permission: ['episode.edit'], description: 'Records what a licensed provider or the health plan put in writing for community health worker, doula or asthma services.',
  input: z.object({
    member_id: z.uuid('Member is required.').describe('The member.'), benefit: BENEFIT.describe('The benefit.'), kind: z.enum(['recommendation', 'chw_plan', 'doula_additional', 'asthma_exception']).describe('A recommendation for the service, a plan of care for community health worker services, a recommendation for more postpartum doula visits, or the plan’s exception to the remediation limit.'),
    basis: z.enum(['written', 'standing']).describe('Written for this member, or the statewide standing recommendation.'), provider_name: z.string().trim().max(200).nullish().describe('The licensed provider who wrote it, or the person at the plan.'), provider_license: z.string().trim().max(60).nullish().describe('License or NPI.'),
    starts_on: z.iso.date('Enter a date.').describe('First day it covers.'), ends_on: z.iso.date('Enter a date.').nullish().describe('Last day it covers.'), content: z.record(z.string(), z.string().max(4000)).nullish().describe('For a plan of care: condition, other_providers, objectives, services, frequency and duration. For an exception to the remediation limit: change, the significant change in the member’s condition.'), document_id: z.uuid().nullish().describe('The filed document.'),
  }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const need: Record<string, Benefit> = { chw_plan: 'chw', doula_additional: 'doula', asthma_exception: 'asthma' }; if (need[i.kind] && need[i.kind] !== i.benefit) throw fieldError('kind', 'This record isn’t part of the selected benefit.');
    if (i.basis === 'standing' && (i.kind !== 'recommendation' || i.benefit === 'asthma')) throw fieldError('basis', 'The statewide standing recommendation does not cover this. It must be written for the member.');
    if (i.basis === 'written' && !i.provider_name) throw fieldError('provider_name', 'Provider is required.'); if (i.ends_on && i.ends_on < i.starts_on) throw fieldError('ends_on', 'The last day can’t be before the first.');
    if (i.kind === 'chw_plan') for (const k of PLAN) if (!i.content?.[k]?.trim()) throw fieldError(k, `${PLAN_LABEL[k]} is required.`);
    if (i.kind === 'asthma_exception' && !i.content?.change?.trim()) throw fieldError('change', 'Significant change in condition is required.');
    if (i.document_id) await getRecord(ctx, 'document', i.document_id);
    const preg = i.benefit === 'doula' ? pregnancyOn(await pregnancies(ctx.agency.id, i.member_id), i.starts_on) : null; if (i.kind === 'doula_additional' && !preg) throw badRequest('Record the pregnancy first. A recommendation covers one pregnancy.');
    const [row] = await query<{ id: string }>(`insert into benefit_evidence (agency_id, member_id, benefit, kind, pregnancy_id, basis, provider_name, provider_license, starts_on, ends_on, content, document_id, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
      [ctx.agency.id, i.member_id, i.benefit, i.kind, preg, i.basis, i.provider_name ?? null, i.provider_license ?? null, i.starts_on, i.ends_on ?? null, JSON.stringify(i.kind === 'chw_plan' ? Object.fromEntries(PLAN.map((k) => [k, i.content![k]!.trim()])) : i.kind === 'asthma_exception' ? { change: i.content!.change!.trim() } : {}), i.document_id ?? null, ctx.user.id, ctx.user.name, now()]);
    await note(ctx, i.member_id, `Recorded for ${LABEL[i.benefit].toLowerCase()}: ${KIND_WORDS[i.kind]}`); if (i.kind === 'chw_plan') await closeTask(ctx, `benefit:${i.member_id}:chw_plan`); await recheck(ctx, i.member_id, i.benefit); return { id: row!.id };
  },
});
defineAction({
  name: 'end_benefit_evidence', title: 'End a recommendation or plan of care', effect: 'change', permission: ['episode.edit'], description: 'Ends a recommendation, plan of care or exception that no longer holds or was recorded by mistake. It stays in the history.',
  input: z.object({ id: z.uuid().describe('The recommendation or plan of care.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it ends.') }),
  run: async (ctx, i) => {
    const [row] = await query<Row>(`select * from benefit_evidence where agency_id = $1 and id = $2`, [ctx.agency.id, i.id]); if (!row) throw notFound('Recommendation'); await getRecord(ctx, 'member', row.member_id); if (row.ended_at) return { ok: true };
    await query(`update benefit_evidence set ended_at = $2, ended_by_name = $3, ended_reason = $4 where id = $1`, [i.id, now(), ctx.user.name, i.reason]); await note(ctx, row.member_id, `Ended for ${LABEL[row.benefit as Benefit].toLowerCase()}: ${KIND_WORDS[row.kind as string] ?? 'entry'}. ${i.reason}`); await recheck(ctx, row.member_id, row.benefit); return { ok: true };
  },
});
defineAction({
  name: 'record_prior_benefit_use', title: 'Record earlier use', effect: 'change', permission: ['episode.edit'], description: 'What another provider already used of the member’s limit: community health worker units this year, regular doula visits in this pregnancy, or dollars of asthma remediation.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), benefit: BENEFIT.describe('The benefit.'), amount: z.number('Amount is required.').min(0).max(100000).describe('Units, visits or dollars. It replaces the amount recorded before.'), source: z.string().trim().min(3, 'Source is required.').max(300).describe('Who said so: the plan, the other provider or the member.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const preg = i.benefit === 'doula' ? pregnancyOn(await pregnancies(ctx.agency.id, i.member_id), agencyToday(ctx)) : null; if (i.benefit === 'doula' && !preg) throw badRequest('Record the pregnancy first. Visit limits apply to each pregnancy.');
    await query(`update benefit_prior_use set replaced_at = $5 where agency_id = $1 and member_id = $2 and benefit = $3 and pregnancy_id is not distinct from $4 and replaced_at is null`, [ctx.agency.id, i.member_id, i.benefit, preg, now()]);
    await query(`insert into benefit_prior_use (agency_id, member_id, benefit, pregnancy_id, amount, source, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ctx.agency.id, i.member_id, i.benefit, preg, i.amount, i.source, ctx.user.id, ctx.user.name, now()]);
    await note(ctx, i.member_id, `Recorded earlier use of ${LABEL[i.benefit].toLowerCase()}: ${i.amount}. Source: ${i.source}`); await recheck(ctx, i.member_id, i.benefit); return { ok: true };
  },
});

const note = (ctx: Ctx, memberId: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary, ip: ctx.ip, userAgent: ctx.userAgent });
/** Charges of the benefit that are not on a claim yet are checked again when the proof or the earlier use changes. */
async function recheck(ctx: Ctx, memberId: string, benefit: Benefit): Promise<void> {
  const { recheckLine } = await import('../billing/lines.js');
  for (const l of await query<{ id: string }>(`select l.id from o_service_line l join o_program p on p.id = l.program_id where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and l.claim_id is null and l.status in ('ready', 'held') and p.type = $3 order by l.service_date`, [ctx.agency.id, memberId, benefit])) await recheckLine(ctx, l.id).catch((e) => console.error('Benefit limits: charge could not be checked again', e));
}
