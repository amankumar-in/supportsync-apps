// What a case page says about its program and plan: which combination it is and how far it is set up, where each date comes from, the contacts of the last months, the papers the program
// asks for, and what the plan's rules still leave open (PROG-001, PROG-004, PROG-008, PROG-027, PROG-084).
import { programNameSql } from '../../platform/program-name.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { onRecordEvent, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { clockSources } from '../casework/due-dates.js';
import { isEcmType } from '../casework/program-rules.js';
import { closeTask, createTask } from '../clinical/common.js';
import { LEVEL_WORKS } from '../platform-console/readiness/levels.js';
import { PLANS, PROGRAMS } from '../platform-console/registry.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import { memberContactSql } from '../casework/standing.js';
import { housingUse } from './deliveries.js';
import { outreachMade, outreachRule } from './outreach.js';
import { ruleFor, ruleNumber } from './rules.js';
import { serviceOfCase } from './services.js';
import { planService } from './services-list.js';
import { transferOf } from './transfers.js';

/** The set-up of an agency for one plan and program, with its level in one line of plain words. */
async function setup(ctx: Ctx, episode: RecordRow, type: string | null) {
  const plan = episode.payer_id ? await planOfPayer(ctx.agency, String(episode.payer_id)) : null; const program = PROGRAMS.find((p) => p.recordType === type) ?? null; if (!plan || plan === 'other' || !program) return null;
  const [cell] = await query<{ id: string; level: number }>(`select id, level from pc_cell where agency_id = $1 and plan_id = $2 and program = $3`, [ctx.agency.id, plan, program.key]);
  return { plan_id: plan, plan: PLANS.find((p) => p.id === plan)?.shortName ?? plan, level: cell?.level ?? null, meaning: cell ? LEVEL_WORKS[cell.level] ?? null : 'This plan and program are not set up yet.', rules_researched: program.statewide !== null };
}
/** Signed contacts with the member, by month: this month and the two before it. An indicator for staff, never a billing rule. */
async function contacts(ctx: Ctx, episode: RecordRow, today: string) {
  const rule = await ruleFor(query, ctx.agency.id, episode, 'monthly_contacts', today); const least = ruleNumber(rule); if (least === null || episode.stage !== 'enrolled') return null;
  const rows = await query<{ month: string; n: number }>(`select to_char(m, 'YYYY-MM') as month, (select count(*)::int from o_note n where n.agency_id = $1 and n.episode_id = $2 and ${memberContactSql('n')} and to_char(n.service_date, 'YYYY-MM') = to_char(m, 'YYYY-MM')) as n
    from generate_series(date_trunc('month', $3::date) - interval '2 months', date_trunc('month', $3::date), interval '1 month') m where to_char(m, 'YYYY-MM') >= to_char($4::date, 'YYYY-MM') order by 1`, [ctx.agency.id, episode.id, today, episode.enrolled_on ?? today]);
  const whole = rows.slice(0, -1); const average = whole.length ? Math.round((whole.reduce((n, r) => n + r.n, 0) / whole.length) * 10) / 10 : null;
  return { months: rows, least, average, low: average !== null && average < least };
}

/** What the plan's own guide says about this service: help for staff, never a rule (PROG-140). */
async function guideOf(ctx: Ctx, episode: RecordRow) {
  if (!episode.service_key || !episode.payer_id) return null;
  const [g] = await query<{ limits: string | null; attachments: string | null; source: string; date: string; document_id: string | null }>(`select guide_limits as limits, guide_attachments as attachments, guide_source as source, to_char(guide_date, 'YYYY-MM-DD') as date, guide_document_id as document_id from o_program_service where agency_id = $1 and service = $2 and payer_id = $3 and deleted_at is null and guide_source is not null and coalesce(guide_limits, guide_attachments) is not null order by guide_date desc limit 1`, [ctx.agency.id, episode.service_key, episode.payer_id]);
  return g ? { ...g, document_id: ctx.can('document.view') ? g.document_id : null } : null;
}

export async function caseProgram(ctx: Ctx, episode: RecordRow) {
  const today = agencyToday(ctx); const [p] = await query<{ id: string; name: string; type: string; word_member: string | null; word_episode: string | null; word_visit: string | null; research: string | null }>(`select p.id, ${programNameSql('p', '$3::uuid')} as name, p.type, p.word_member, p.word_episode, p.word_visit, p.research from o_program p where p.id = $1 and p.agency_id = $2`, [episode.program_id, ctx.agency.id, episode.member_id]); if (!p) return null;
  const [cell, months, contract, outreach, made, transfer, sources] = await Promise.all([setup(ctx, episode, p.type), contacts(ctx, episode, today), serviceOfCase(query, ctx.agency.id, episode, today), outreachRule(query, ctx.agency.id, episode, today), outreachMade(query, ctx.agency.id, String(episode.id)), transferOf(ctx, String(episode.id)), clockSources(ctx.agency.id, episode)]);
  const { memberChecklist } = await import('../documents/files.js'); const papers = ctx.can('document.view') ? (await memberChecklist(ctx, String(episode.member_id))).filter((x) => (!x.program || x.program === p.name) && (!x.service || x.service === episode.service_key)) : [];
  const [stay] = ctx.can('custody_stay.view') ? await query<{ id: string; number: string; status: string; facility: string | null; expected: string | null; released: string | null; first_due: string | null; first_on: string | null; second_due: string | null; second_on: string | null; recovery: string | null; prerelease: string | null }>(`select id, number, status, facility_name as facility, to_char(expected_release_on, 'YYYY-MM-DD') as expected, to_char(released_on, 'YYYY-MM-DD') as released, to_char(first_meeting_due, 'YYYY-MM-DD') as first_due, to_char(first_meeting_on, 'YYYY-MM-DD') as first_on, to_char(second_meeting_due, 'YYYY-MM-DD') as second_due, to_char(second_meeting_on, 'YYYY-MM-DD') as second_on, to_char(recovery_due, 'YYYY-MM-DD') as recovery, prerelease_services as prerelease from o_custody_stay where agency_id = $1 and member_id = $2 and deleted_at is null and (status = 'in_custody' or released_on >= $3::date) order by created_at desc limit 1`, [ctx.agency.id, episode.member_id, addDays(today, -90)]) : [];
  return {
    id: p.id, name: p.name, type: p.type, words: { member: p.word_member, episode: p.word_episode, visit: p.word_visit }, cell, contacts: months, sources,
    service: episode.service_key ? { key: episode.service_key, label: planService(episode.service_key)?.label ?? String(episode.service_key) } : null, contract: { ok: contract.ok, why: contract.why }, guide: await guideOf(ctx, episode),
    outreach: outreach ? { ...outreach, made } : null, papers: papers.map((x) => ({ id: x.id, label: x.label, state: x.state })), transfer, custody: stay ?? null, housing: p.type === 'cs' ? await housingUse(ctx, String(episode.member_id)) : [],
    can_transfer: ctx.can('episode.edit') && (isEcmType(p.type) || p.type === 'ccm') && ['outreach', 'enrolled'].includes(String(episode.stage)) && !transfer,
  };
}

// A case whose program and plan have no workflow gets one task that says so. Nothing is borrowed from another plan or program (PROG-007).
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'episode' || (type !== 'created' && !(type === 'updated' && changes.stage)) || record.stage === 'closed') return; const { matchingDefinitions } = await import('../workflow/runtime.js'); if ((await matchingDefinitions(ctx.agency.id, 'episode', record)).length) return;
  const [names] = await query<{ program: string | null; payer: string | null }>(`select (select name from o_program where id = $1) as program, (select name from o_payer where id = $2) as payer`, [record.program_id ?? null, record.payer_id ?? null]); if (!names?.program) return;
  const [admin] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id)) order by (r.key = 'agency_admin') desc, m.created_at limit 1`, [ctx.agency.id]);
  // One task per program, plan and stage, not one per case.
  const stage = type === 'created' ? null : (await picklistOptions(ctx.agency.id, 'episode_stage')).find((o) => o.value === record.stage)?.label ?? null;
  await createTask(ctx, { subject: `Set up the ${stage ? `${stage} ` : ''}steps for ${names.program}${names.payer ? ` with ${names.payer}` : ''}: not yet researched`, assignee_id: admin?.user_id ?? null, source: 'Program setup', source_key: `program:${String(record.program_id)}:${String(record.payer_id ?? 'any')}:workflow${stage ? `:${String(record.stage)}` : ''}` });
});

// A referral that arrived by itself is kept without a second person; an administrator is asked for one (PROG-043).
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'referral' || type === 'deleted') return; const key = `referral:${String(record.id)}:backup`;
  if (record.owner_id && record.backup_owner_id) { if (type === 'updated') await closeTask(ctx, key); return; }
  if (type !== 'created') return; const [admin] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin' order by m.created_at limit 1`, [ctx.agency.id]);
  await createTask(ctx, { subject: `Choose ${record.owner_id ? 'a backup owner' : 'an owner and a backup owner'} for referral ${String(record.number)}`, assignee_id: admin?.user_id ?? null, source: 'Referral', source_key: key, links: { referral_id: record.id } });
});
