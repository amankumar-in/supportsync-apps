// Whether the agency may give a service itself. The catalog holds one line per service, health plan and county with the contract that names it. Without a line in
// effect the service is a referral to somebody else: no case is enrolled, no authorization asked for and no charge billed (PROG-129, PROG-130, PROG-150, PROG-151).
// What a plan prints in its own list is kept beside it and never counts as the agency's contract (PROG-017, PROG-131).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { usDay } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { HookContext } from '../../platform/types.js';
import { NO_COVERAGE } from '../casework/program-rules.js';
import { CONTRACTED, planService, servicesOf } from './services-list.js';

type Q = HookContext['query'];
export interface ServiceLine { id: string; service: string; payer_id: string; counties: string[] | null; site_id: string | null; product: string | null; mode: string; election: string | null; contract_id: string | null; effective_from: string | null; effective_to: string | null; offer: string | null; offer_text: string | null; offer_source: string | null; offer_date: string | null }
export interface ServiceAsk { service?: string | null; programType: string | null; payer_id: string | null; county: string | null; site_id?: string | null; on: string }
export interface ServiceAnswer { ok: boolean; line: ServiceLine | null; why: string | null }

const COLUMNS = `s.id, s.service, s.payer_id, s.counties, s.site_id, s.product, s.mode, s.election, s.contract_id, to_char(s.effective_from, 'YYYY-MM-DD') as effective_from, to_char(s.effective_to, 'YYYY-MM-DD') as effective_to, s.offer, s.offer_text, s.offer_source, to_char(s.offer_date, 'YYYY-MM-DD') as offer_date`;

/** Finds the one contract line for a service on a day. A program with a single service needs no choice; one with several (Community Supports) must name it. */
export async function serviceAnswer(q: Q, agencyId: string, ask: ServiceAsk): Promise<ServiceAnswer> {
  const no = (why: string): ServiceAnswer => ({ ok: false, line: null, why });
  const choices = servicesOf(ask.programType); if (!choices.length || !CONTRACTED.includes(String(ask.programType))) return { ok: true, line: null, why: null };
  // What the member, a grant or the county pays for needs no contract with a health plan.
  if (ask.payer_id && (await q(`select 1 from o_payer where id = $1 and agency_id = $2 and type = any($3)`, [ask.payer_id, agencyId, NO_COVERAGE])).length) return { ok: true, line: null, why: null };
  const service = ask.service ?? (choices.length === 1 ? choices[0]!.key : null); if (!service) return no('no service is chosen on the case'); const name = planService(service)?.label ?? service;
  if (!ask.payer_id) return no('the case has no health plan');
  const lines = await q<ServiceLine & { contract_ok: boolean }>(
    `select ${COLUMNS}, exists (select 1 from o_payer_contract c where c.id = s.contract_id and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.effective_from <= $4::date and (c.effective_to is null or c.effective_to >= $4::date)) as contract_ok
       from o_program_service s join o_payer p on p.id = s.payer_id where s.agency_id = $1 and s.service = $2 and s.payer_id = $3 and s.deleted_at is null and (s.product is null or s.product = p.type)`, [agencyId, service, ask.payer_id, ask.on]);
  const given = lines.filter((l) => l.mode !== 'referral_only'); if (!given.length) return no(`no contract on file covers ${name} with this plan. Refer the member out, or add the contract`);
  const here = given.filter((l) => !l.counties?.length || (ask.county && l.counties.includes(ask.county))); if (!here.length) return no(ask.county ? `the contract for ${name} does not cover the member’s county` : `the member’s county is not recorded, and the contract for ${name} names its counties`);
  const site = here.filter((l) => !l.site_id || l.site_id === ask.site_id); if (!site.length) return no(`the contract for ${name} is for another site`);
  const dated = site.filter((l) => (!l.effective_from || l.effective_from <= ask.on) && (!l.effective_to || l.effective_to >= ask.on)); if (!dated.length) return no(`the contract for ${name} is not in effect on ${usDay(ask.on)}`);
  // Field Medicine depends on the plan's own election of the benefit, kept apart from the agency's contract (PROG-172).
  if (service === 'field_medicine' && !dated.some((l) => l.election === 'yes')) return no(dated.some((l) => l.election === 'no') ? `the plan has not elected ${name}` : `it is not known whether the plan elected ${name}`);
  const line = dated.find((l) => l.contract_ok); return line ? { ok: true, line, why: null } : no(`the payer contract behind ${name} is not in effect on ${usDay(ask.on)}`);
}

/** The same question for a case: its program, plan, service, site and the member's county. */
export async function serviceOfCase(q: Q, agencyId: string, episode: Record<string, unknown>, on: string): Promise<ServiceAnswer> {
  const [p] = episode.program_id ? await q<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [episode.program_id, agencyId]) : [];
  // What the member or a grant pays for needs no contract with a plan.
  if (episode.payer_id && (await q(`select 1 from o_payer where id = $1 and agency_id = $2 and type in ('self_pay', 'grant')`, [episode.payer_id, agencyId])).length) return { ok: true, line: null, why: null };
  const [m] = episode.member_id ? await q<{ county: string | null }>(`select coalesce(m.county, (select c.county from o_coverage c where c.member_id = m.id and c.deleted_at is null and c.county is not null order by c.rank nulls last limit 1)) as county from o_member m where m.id = $1 and m.agency_id = $2`, [episode.member_id, agencyId]) : [];
  return serviceAnswer(q, agencyId, { service: (episode.service_key as string | null) ?? null, programType: p?.type ?? null, payer_id: (episode.payer_id as string | null) ?? null, county: m?.county ?? null, site_id: (episode.site_id as string | null) ?? null, on });
}

/** The services of a program as its page shows them, a plan at a time. */
export async function programServices(ctx: Ctx, programType: string | null) {
  const keys = servicesOf(programType).map((s) => s.key); if (!keys.length) return { services: [], can_edit: false, contracted: false, choices: [] };
  const rows = await query<ServiceLine & { payer: string; contract: string | null; site: string | null; contract_evidence: string | null; approval_reference: string | null; subcontractor: string | null; notes: string | null; guide_limits: string | null; guide_attachments: string | null; guide_source: string | null; guide_date: string | null; guide_document_id: string | null; guide_document: string | null }>(`select ${COLUMNS}, s.contract_evidence, s.approval_reference, s.subcontractor, s.notes, s.guide_limits, s.guide_attachments, s.guide_source, to_char(s.guide_date, 'YYYY-MM-DD') as guide_date, s.guide_document_id, (select d.name from o_document d where d.id = s.guide_document_id) as guide_document, p.name as payer, c.name as contract, (select x.name from o_site x where x.id = s.site_id) as site from o_program_service s join o_payer p on p.id = s.payer_id left join o_payer_contract c on c.id = s.contract_id where s.agency_id = $1 and s.deleted_at is null and s.service = any($2::text[]) order by p.name, array_position($2::text[], s.service)`, [ctx.agency.id, keys]);
  const today = agencyToday(ctx);
  return { can_edit: ctx.can('program_service.edit'), contracted: CONTRACTED.includes(String(programType)), services: rows.map((r) => ({ ...r, label: planService(r.service)?.label ?? r.service, state: r.mode === 'referral_only' ? 'referral' : r.effective_from && r.effective_from > today ? 'later' : r.effective_to && r.effective_to < today ? 'ended' : 'current' })), choices: servicesOf(programType).map((s) => ({ value: s.key, label: s.label })) };
}

defineAction({
  name: 'show_program_services', title: 'View contracted services', effect: 'read', permission: ['program_service.view'], description: 'The services of a program by health plan: whether the agency gives each one itself, under which contract, in which counties and for which days, and what the plan prints in its own list.',
  input: z.object({ program_id: z.uuid('Program is required.').describe('The program.') }),
  run: async (ctx, i) => { const program = await getRecord(ctx, 'program', i.program_id); return programServices(ctx, (program.type as string | null) ?? null); },
});
