// Case overview (research CM-S06): everything a staff member needs to know about a member's case on one screen, in
// the order they act on it. The open episode's stage with what the next stage still needs (the same gates the record
// enforces), the next three tasks, the consent and authorization summaries, the last contacts, the care team, and
// every hold with its reason. Each part is read with the person's own access, so nothing they may not see appears.
import { CALL_CARE_TEAM } from '../../platform/alarm.js';
import { blockers, held, taskOf, type Blocker } from '../billing/blockers.js';
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { answersForSql, finishedSql, currentSql } from '../eligibility/latest.js';
import { clockSources } from './due-dates.js';
import { contactSource } from './engine.js';
import { ifMissing } from '../../lib/errors.js';
import { addressLacks } from '../../lib/address.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { count, longDay, usDays } from '../../lib/words.js';
import { authSettings } from './auth-use.js';
import { query } from '../../db/client.js';
import { caseDocuments } from './case-documents.js';
import type { Ctx } from '../../lib/context.js';
import { getRecord, listRecords, RESTRICTED } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { careManaged, unknownFacts } from './care-rules.js';
import { outreachPeriod } from '../programs/outreach.js';
import { enrollmentGaps } from './gates.js';
import { leadFor, type Lead } from './lead.js';
import { assessmentWork, lastContact, nextStep, planWork } from './next-step.js';
import { asksCoverage, type ProgramRules, rulesFor } from './program-rules.js';
import { caseProgram } from '../programs/case.js';
import { amendmentsOf } from './amendments.js';


const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const OPEN_STAGES = ['referral', 'outreach', 'enrolled', 'closing'];
const STAGES = [
  { key: 'referral', label: 'Referral' }, { key: 'outreach', label: 'Outreach' }, { key: 'enrolled', label: 'Enrolled' }, { key: 'closing', label: 'Closing' }, { key: 'closed', label: 'Closed' },
];

/** A missing item stands on a line of its own here, so it starts like a sentence. */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => fn().catch(ifMissing(fallback)); /* what the role may not see is left out; a fault is said, not shown as nothing */

/** Without what belongs to a case this person may not open: a warning about it would tell that there is one. */
const withoutClosed = (rows: RecordRow[]) => rows.filter((r) => (r._labels as Record<string, string> | undefined)?.episode_id !== RESTRICTED && (r._labels as Record<string, string> | undefined)?.program_id !== RESTRICTED);
/** The names of a case's steps say what the care is: a role without clinical records reads only that a step is open. */
const plain = <T extends { title: string }>(ctx: Ctx, step: T): T => (ctx.can('note.view') || step.title === CALL_CARE_TEAM ? step : { ...step, title: 'A step of the case is open' });

/** The same lead as on the member's page (lead.ts), for a page of a list. */
export async function leadOf(ctx: Ctx, memberId: string): Promise<Lead | null> {
  const episodes = await safe(async () => (await listRecords(ctx, 'episode', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 })).records, [] as RecordRow[]);
  const episode = episodes.find((e) => OPEN_STAGES.includes(String(e.stage ?? 'referral'))) ?? null;
  const lead = await leadFor(ctx, memberId, episode, episode ? { assessment: await assessmentWork(ctx, episode), plan: await planWork(ctx, episode), last: await lastContact(ctx, episode) } : null, agencyToday(ctx));
  return lead && plain(ctx, { ...lead, link: lead.link?.startsWith('#') || !lead.link ? `/o/member/${memberId}` : lead.link });
}
defineAction({
  name: 'list_next_steps', title: 'See the next step of several members', effect: 'read', permission: ['member.view'],
  description: 'For each member, the one next step that the member’s page shows first: the work that is late, else the work that is due first, with its day and whose it is.',
  input: z.object({ member_ids: z.array(z.uuid()).min(1).max(200).describe('The members.') }),
  run: async (ctx, input) => {
    const steps: Record<string, { title: string; tone: string; link: string | null; due: string | null; name: string | null; who: string | null; task_id: string | null; late: number } | null> = {}; const ids = [...new Set(input.member_ids)];
    // A few at a time: each member asks several questions.
    for (let i = 0; i < ids.length; i += 8) await Promise.all(ids.slice(i, i + 8).map(async (id) => { const lead = await safe(() => leadOf(ctx, id), null); steps[id] = lead ? { title: lead.title, tone: lead.tone, link: lead.link, due: lead.due, name: lead.name ?? null, who: lead.who, task_id: lead.task_id, late: lead.late } : null; }));
    return { today: agencyToday(ctx), steps };
  },
});

/** `episodeId` chooses one of the member's cases; without it the newest open one leads. */
export async function caseOverview(ctx: Ctx, memberId: string, episodeId?: string) {
  const member = await getRecord(ctx, 'member', memberId);
  const today = agencyToday(ctx);
  const episodes = await safe(async () => (await listRecords(ctx, 'episode', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 })).records, [] as RecordRow[]);
  const episode = (episodeId && episodes.find((e) => e.id === episodeId)) || (episodes.find((e) => OPEN_STAGES.includes(String(e.stage ?? 'referral'))) ?? episodes[0] ?? null);
  // Every case of the member, for the choice on the Case tab. The program reads as the engine names it for this person.
  const cases = episodes.map((e) => ({ id: String(e.id), number: String(e.number ?? ''), program: (e._labels as Record<string, string> | undefined)?.program_id ?? null, stage: String(e.stage ?? 'referral') }));
  const stage = episode ? String(episode.stage ?? 'referral') : null;

  // Read from the records, so that a finished assessment or plan is never asked for again.
  const work = episode ? { assessment: await assessmentWork(ctx, episode), plan: await planWork(ctx, episode), last: await lastContact(ctx, episode) } : null;
  // What the next stage still needs, in plain words (the gates in gates.ts).
  let next: { stage: string; needs: string[] } | null = null;
  if (episode && (stage === 'referral' || stage === 'outreach')) {
    const needs = [
      ...(!episode.care_manager_id ? ['no lead care manager is assigned'] : []),
      ...(await enrollmentGaps(query, ctx.agency.id, episode, today)),
    ];
    next = { stage: 'enrolled', needs: needs.map(sentence) };
  } else if (episode && stage === 'enrolled' && (await rulesFor(query, ctx.agency.id, episode.program_id)).planClocks) {
    const needs = [...(work!.assessment.state !== 'done' ? [`Assessment${episode.assessment_due ? ` (due ${day(episode.assessment_due)})` : ''}`] : []), ...(work!.plan.state !== 'done' ? [`Care plan${episode.care_plan_due ? ` (due ${day(episode.care_plan_due)})` : ''}`] : [])];
    next = needs.length ? { stage: 'assessed and planned', needs } : null;
  }

  // Urgent work stands first: the three shown are never three that leave an urgent one out.
  const tasks = await safe(async () => {
    const open: Array<{ field: string; op: 'eq' | 'in'; value: unknown }> = [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }];
    const ask = (filters: typeof open) => listRecords(ctx, 'task', { filters, sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 3 });
    const [all, urgent] = await Promise.all([ask(open), ask([...open, { field: 'priority', op: 'eq', value: 'urgent' }])]);
    return { records: [...urgent.records, ...all.records.filter((t) => !urgent.records.some((u) => u.id === t.id))].slice(0, 3), total: all.total };
  }, { records: [] as RecordRow[], total: 0 } as { records: RecordRow[]; total: number });

  const consents = await safe(async () => withoutClosed((await listRecords(ctx, 'consent', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 })).records), [] as RecordRow[]);
  const ascmi = consents.find((c) => String(c.type ?? '').startsWith('ascmi')) ?? null;
  // What the member's head warns about, each with the page that settles it (MEMB-220). The lead time is the agency's own (authorization warnings).
  const alerts: Array<{ text: string; path: string; on?: string; kind?: 'authorization' }> = [];
  const lead = authSettings(ctx.agency).alertDays[0]!;
  const missed = ctx.can('calendar_event.view') ? await safe(async () => withoutClosed((await listRecords(ctx, 'calendar_event', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'eq', value: 'no_show' }, { field: 'start_at', op: 'gte', value: addDays(today, -30) }], pageSize: 20 })).records), []) : [];
  if (missed.length) alerts.push({ text: `${count(missed.length, 'missed appointment')} in 30 days`, path: `/o/member/${memberId}?tab=visits` });
  const ending = consents.filter((c) => c.status === 'expiring');
  if (ending.length) alerts.push({ text: `${count(ending.length, 'consent')} expiring`, path: `/o/member/${memberId}?tab=documents` });
  const releases = consents.filter((c) => c.type === 'release_of_information' && ['active', 'expiring'].includes(String(c.status)));

  const auths = await safe(async () => withoutClosed((await listRecords(ctx, 'authorization', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'start_date', dir: 'desc' }], pageSize: 20 })).records), [] as RecordRow[]);
  const current = (type: (a: RecordRow) => boolean) => auths.find((a) => type(a) && ['approved', 'partial'].includes(String(a.status)) && (!a.end_date || String(day(a.end_date)) >= today))
    ?? auths.find((a) => type(a) && ['draft', 'submitted', 'pended'].includes(String(a.status))) ?? null;
  const service = current((a) => String(a.type ?? 'initial') !== 'outreach');
  const approvalEnds = day(service?.end_date);
  if (approvalEnds && ['approved', 'partial'].includes(String(service!.status)) && approvalEnds >= today && approvalEnds <= addDays(today, lead)) alerts.push({ text: 'Approval ends', kind: 'authorization', on: approvalEnds, path: `/o/authorization/${String(service!.id)}` });
  const outreach = current((a) => String(a.type) === 'outreach');

  const coverage = await safe(async () => (await query<{ active: boolean | null; payer_id: string | null; run_at: string; payer: string | null }>(
    `select c.active, c.payer_id, to_char(agency_day(c.agency_id, c.run_at), 'YYYY-MM-DD') as run_at, (select name from o_payer p where p.id = c.payer_id) as payer from o_eligibility_check c where c.agency_id = $1 and c.member_id = $2 and ${finishedSql('c')} order by ${answersForSql('c', '$3::uuid')} desc, ${currentSql('c')} limit 1`, [ctx.agency.id, memberId, episode?.payer_id ?? null]))[0] ?? null, null);

  // Last contacts: outreach attempts, signed notes and answered calls together, newest first.
  const attempts = await safe(async () => (await listRecords(ctx, 'outreach_attempt', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'attempted_at', dir: 'desc' }], pageSize: 5 })).records, [] as RecordRow[]);
  const notes = await safe(async () => (await listRecords(ctx, 'note', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 5 })).records, [] as RecordRow[]);
  const calls = ctx.can('outreach_attempt.view') || ctx.can('note.view') ? await safe(async () => (await import('../messaging/calls.js')).answeredCalls(ctx, cases.map((c) => c.id)), []) : [];
  // One text form for both kinds of date, or a time written out in words sorts by its weekday.
  const stamp = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? ''));
  const contacts = [
    ...attempts.map((a) => ({ kind: 'attempt' as const, id: String(a.id), date: stamp(a.attempted_at), method: (a.method as string) ?? null, outcome: (a.outcome as string) ?? null, by: (a.staff_id as string) ?? null })),
    ...notes.map((n) => ({ kind: 'note' as const, id: String(n.id), date: stamp(n.service_date), method: (n.contact_method as string) ?? null, outcome: (n.type as string) ?? null, by: (n.author_id as string) ?? null, number: n.number as string })),
    ...calls.map((c) => ({ kind: 'call' as const, id: c.id, date: c.attempted_at, method: 'phone', outcome: c.outcome, by: c.staff_id })),
  ].sort((x, y) => y.date.localeCompare(x.date)).slice(0, 5);

  const team = await safe(async () => (await listRecords(ctx, 'care_team_member', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 20 })).records, [] as RecordRow[]);

  // Holds: anything stopping care or payment, each with its reason and where it is fixed.
  const holds: Array<{ kind: string; reason: string; link: string | null; owner?: string | null; /** The task among those listed that asks for the same thing, so that the page names it once. */ task_id?: string | null; /** That task's day: a hold whose task is late says so where it stands. */ due?: string | null }> = [];
  // A coverage hold names who settles it (ELIG-090): the person with the coverage task, or else whoever leads the case.
  const [settles] = episode ? await query<{ name: string }>(`select u.name from "user" u where u.id = coalesce((select t.assignee_id from o_task t where t.agency_id = $1 and t.source_key = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') limit 1), $3)`, [ctx.agency.id, `episode:${String(episode.id)}:coverage`, episode.care_manager_id ?? null]) : [];
  const covered = (reason: string) => holds.push({ kind: 'Coverage', reason, link: `/o/member/${memberId}?tab=coverage&add=check`, owner: settles?.name ?? null });
  if (coverage && coverage.active === false) covered(`The latest eligibility check (${longDay(coverage.run_at)}) says coverage is not active.`);
  else if (coverage && coverage.active === null) covered(`The latest eligibility check (${longDay(coverage.run_at)}) gave no clear answer.`);
  else if (coverage && episode && stage !== 'closed' && episode.payer_id && coverage.payer_id && coverage.payer_id !== episode.payer_id) covered('Plan not verified: the latest eligibility check was with another payer than the case’s health plan.');
  // What the plan is billed on must be known: who it is and how old the member is (PROG-050). Care goes on; the task names who settles it.
  if (episode && stage !== 'closed') for (const gap of await unknownFacts(query, ctx.agency.id, episode)) holds.push({ kind: gap.kind, reason: gap.reason, link: gap.key === 'plan' ? `/o/episode/${String(episode.id)}?edit=1` : `/o/member/${memberId}?edit=1` });
  // A started address that lacks a part holds every claim. It is named here and never filled in by guessing.
  const closedTo = (member._masked ?? []) as string[];
  if (episode && stage !== 'closed' && !['street', 'city', 'state', 'zip'].some((k) => closedTo.includes(k))) {
    const lacks = addressLacks(member as Record<string, unknown>);
    if (lacks.length) holds.push({ kind: 'Address', reason: `Add ${lacks.map((l) => `a ${l}`).join(' and ')} to the address. Claims need it.`, link: `/o/member/${memberId}?edit=1&field=${lacks[0] === 'ZIP code' ? 'zip' : lacks[0]}` });
  }
  // Only a case that an insurer pays for waits for a coverage answer.
  if (!coverage && (!episode || await asksCoverage(query, ctx.agency.id, await rulesFor(query, ctx.agency.id, episode.program_id), episode.payer_id))) covered('Plan not verified: coverage has not been checked.');
  if (episode && ['outreach', 'enrolled'].includes(String(stage)) && !episode.backup_care_manager_id && careManaged(await rulesFor(query, ctx.agency.id, episode.program_id))) holds.push({ kind: 'Care team', reason: 'No backup care manager.', link: `/o/episode/${String(episode.id)}?edit=1` });
  if (stage === 'enrolled' && (await rulesFor(query, ctx.agency.id, episode!.program_id)).ecm) { const [rec] = await query(`select 1 from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and service_key = 'recuperative_care' and coalesce(stage, '') not in ('closed') limit 1`, [ctx.agency.id, memberId]); if (rec) holds.push({ kind: 'Duplicate care', reason: 'The member also has recuperative care. Check that the two don’t cover the same work.', link: `/tasks?member=${memberId}` }); }
  const charges = await safe(async () => query<{ n: number }>(`select count(*)::int as n from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'held'`, [ctx.agency.id, memberId]), [] as Array<{ n: number }>);
  // A problem that holds several charges is said once, with whoever puts it right; the rest is one number.
  const shared = (await safe(async () => blockers(ctx, { memberId }), [] as Blocker[])).filter((b) => b.kind !== 'charge'); const chargeList = ctx.can('service_line.view') ? `/billing/charges?show=held&member=${memberId}` : null;
  for (const b of shared) holds.push({ kind: b.kind === 'authorization' ? 'Authorization' : 'Billing', reason: `${b.title}: ${held(b.charges)}.`, link: b.kind === 'authorization' ? (b.link_to ? `/o/authorization/${b.link_to}` : `/o/member/${memberId}?tab=authorization`) : chargeList, owner: b.owner, ...(await safe(async () => { const id = await taskOf(ctx, b); const task = id ? tasks.records.find((t) => t.id === id) : undefined; return { task_id: task ? id : null, due: task?.due_date ? String(task.due_date).slice(0, 10) : null }; }, { task_id: null, due: null })) });
  const named = shared.length ? (await query<{ n: number }>(`select count(distinct l.id)::int as n from o_service_line l join billing_fix f on f.line_id = l.id and f.problem = any($3::text[]) where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and l.status = 'held'`, [ctx.agency.id, memberId, shared.map((b) => b.key)]))[0]!.n : 0;
  const rest = (charges[0]?.n ?? 0) - named;
  // The care team reads that money waits, as a number; the list of charges opens for who bills.
  if (rest > 0) holds.push({ kind: 'Billing', reason: `${rest}${named ? ' more' : ''} charge${rest === 1 ? ' is' : 's are'} on hold.`, link: chargeList });
  if (ctx.can('custody_stay.view')) { const { asksPlanAboutYouth } = await import('../programs/reentry.js'); const [stay] = await query<{ facility_type: string; plan_instruction: string | null; released_on: string | null; expected_release_on: string | null }>(`select facility_type, plan_instruction, to_char(released_on, 'YYYY-MM-DD') as released_on, to_char(expected_release_on, 'YYYY-MM-DD') as expected_release_on from o_custody_stay where agency_id = $1 and member_id = $2 and deleted_at is null and status <> 'transferred' and (status = 'in_custody' or released_on >= $3::date - 90) order by created_at desc limit 1`, [ctx.agency.id, memberId, today]); if (stay && asksPlanAboutYouth(stay, day(member.date_of_birth), today)) holds.push({ kind: 'Plan’s instruction', reason: 'The plan hasn’t said how to refer a youth or former foster youth leaving jail or state prison. Ask the plan, and don’t check any box that isn’t true.', link: '#custody' }); }
  if (member.safety_hold === true) holds.push({ kind: 'Safety', reason: 'Contact is restricted for this member.', link: null });

  // The workflow step the case is on, if a workflow runs on it. A step whose task is open is that task, whatever words it carries, and is not told a second time.
  const steps = episode ? await safe(async () => query<{ title: string; owner_id: string | null; due_date: string | null }>(
    `select coalesce(s.task_name, s.title) as title, s.owner_id, to_char(s.due_date, 'YYYY-MM-DD') as due_date from wf_step s join wf_instance i on i.id = s.instance_id and i.status = 'active'
      where i.subject_id = $1 and s.status in ('available','in_progress') and not coalesce(s.routine, false) and not ($2::boolean and exists (select 1 from o_task t where t.id = s.task_id and t.deleted_at is null and t.status not in ('done', 'cancelled'))) order by s.due_date nulls last limit 3`, [episode.id, ctx.can('task.view')]), []) : [];

  // The comprehensive assessment and the care plan come after enrollment: until then their pages lead to the step toward it, also while a task leads the overview.
  const first = await leadFor(ctx, memberId, episode && OPEN_STAGES.includes(String(stage)) ? episode : null, work, today); const early = Boolean(episode && ['referral', 'outreach'].includes(String(stage))); const asks = Boolean(episode?.program_id && (await rulesFor(query, ctx.agency.id, episode.program_id)).planClocks);
  const toward = !early || !asks ? null : first && !first.key.endsWith('task') ? first : await nextStep(ctx, episode as RecordRow, today, work!);
  return {
    cases,
    member: { id: memberId, name: [member.first_name, member.last_name].filter(Boolean).join(' '), status: member.status, care_manager_id: member.care_manager_id ?? null },
    episode: episode ? {
      id: String(episode.id), number: episode.number, stage, ecm: episode.program_id ? (await rulesFor(query, ctx.agency.id, episode.program_id)).ecm : false, program_type: episode.program_id ? (await rulesFor(query, ctx.agency.id, episode.program_id)).type : null, engagement_status: episode.engagement_status ?? null, program_id: episode.program_id ?? null, payer_id: episode.payer_id ?? null,
      care_manager_id: episode.care_manager_id ?? null, backup_care_manager_id: episode.backup_care_manager_id ?? null, supervisor_id: episode.supervisor_id ?? null,
      billable_status: episode.benefit_start_suggested ? await billableStatus(ctx.agency.id, String(episode.id), String(day(episode.benefit_start_suggested))) : null,
      clock_sources: { ...(await clockSources(ctx.agency.id, episode as RecordRow)), ...(await contactSource(ctx.agency.id, episode as RecordRow)) },
      key_dates: await keyDates(ctx.agency.id, episode), documents: await caseDocuments(ctx, episode),
      enrolled_on: day(episode.enrolled_on), benefit_start_suggested: day(episode.benefit_start_suggested), outreach_period: stage === 'outreach' ? await outreachPeriod(query, ctx.agency.id, episode, today) : null, outreach_attempts: episode.outreach_attempts ?? 0, outreach_attempts_required: episode.outreach_attempts_required ?? null,
      last_contact_on: work!.last, next_contact_due: day(episode.next_contact_due), assessment_due: day(episode.assessment_due), care_plan_due: day(episode.care_plan_due), assessment_done: work!.assessment.on, care_plan_done: work!.plan.on, assessment_state: work!.assessment.state, care_plan_state: work!.plan.state, populations: episode.populations ?? [],
    } : null,
    stages: STAGES.map((s) => ({ ...s, state: !stage ? 'todo' : s.key === stage ? 'current' : STAGES.findIndex((x) => x.key === s.key) < STAGES.findIndex((x) => x.key === stage) ? 'done' : 'todo' })),
    next, lead: first && plain(ctx, first), /** The step toward enrollment, before it. */ toward: toward && plain(ctx, toward), asks_assessment: asks, steps: steps.map((s) => plain(ctx, s)),
    tasks: { rows: tasks.records.map((t) => ({ id: String(t.id), subject: t.subject, due_date: day(t.due_date), assignee_id: t.assignee_id ?? null, priority: t.priority })), total: tasks.total },
    consent: { ascmi: ascmi ? { id: String(ascmi.id), status: ascmi.status, signed_on: day(ascmi.signed_on), expires_on: day(ascmi.expires_on), type: ascmi.type } : null, releases: releases.length },
    authorizations: {
      service: service ? { id: String(service.id), number: service.number, status: service.status, start_date: day(service.start_date), end_date: day(service.end_date), units_authorized: service.units_authorized ?? null, units_used: service.units_used ?? null, plan_reference: service.plan_reference ?? null } : null,
      outreach: outreach ? { id: String(outreach.id), number: outreach.number, status: outreach.status, start_date: day(outreach.start_date), end_date: day(outreach.end_date), plan_reference: outreach.plan_reference ?? null } : null,
    },
    coverage, contacts, /** Calls from the member that were answered: they count as contacts and are kept in their conversation. */ answered_calls: calls, alerts,
    team: team.map((t) => ({ id: String(t.id), name: t.user_id ? null : t.name, user_id: t.user_id ?? null, role: t.role ?? null, organization: t.organization_name ?? null, phone: t.phone ?? null })),
    holds, today, program: episode ? await caseProgram(ctx, episode) : null, amendments: episode && stage === 'closed' ? await amendmentsOf(ctx.agency.id, String(episode.id)) : [],
  };
}

/** Whether billing counts the service the suggested benefit start comes from. Billing answers; without an answer it is "not known" (MEMB-207). */
async function billableStatus(agencyId: string, episodeId: string, on: string): Promise<'yes' | 'no' | 'unknown'> {
  const [r] = await query<{ status: string | null }>(
    `select l.status from o_note n left join o_service_line l on l.note_id = n.id and l.deleted_at is null and l.voided_at is null where n.agency_id = $1 and n.episode_id = $2 and n.deleted_at is null and n.service_date = $3::date
      order by (l.status is null), (l.status = 'non_billable') limit 1`, [agencyId, episodeId, on]);
  return !r?.status ? 'unknown' : r.status === 'non_billable' ? 'no' : 'yes';
}

/** The program's dates in the order they happen (MEMB-147). One that has not happened is left out. */
async function keyDates(agencyId: string, episode: Record<string, unknown>): Promise<Array<{ label: string; on: string }>> {
  const [r] = await query<{ received: string | null; first_attempt: string | null; authorization_end: string | null }>(
    `select (select agency_day($1, received_at)::text from o_referral where agency_id = $1 and id = $2) as received,
            (select min(agency_day($1, attempted_at))::text from o_outreach_attempt where agency_id = $1 and episode_id = $3 and deleted_at is null) as first_attempt,
            (select max(end_date)::text from o_authorization where agency_id = $1 and episode_id = $3 and deleted_at is null and status in ('approved', 'partial')) as authorization_end`,
    [agencyId, episode.referral_id ?? null, episode.id]);
  return ([['Referral received', r?.received], ['Assigned', day(episode.assigned_on)], ['First attempt', r?.first_attempt], ['Engaged', episode.engagement_status === 'accepted' ? day(episode.engagement_status_date) : null], ['Enrolled', day(episode.enrolled_on)], ['Benefit started', day(episode.benefit_start)],
    ['Authorization ends', r?.authorization_end], ['Closing started', day(episode.closing_started_on)], ['Closed', day(episode.closed_on)]] as Array<[string, string | null | undefined]>).flatMap(([label, on]) => (on ? [{ label, on }] : []));
}
