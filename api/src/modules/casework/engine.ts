// The case reacts to real work. Records made elsewhere (a referral decision, an eligibility answer, an
// outreach attempt, an authorization decision, a signed note, a closed episode) move the episode's stage
// and milestone dates and the member's status forward, so nobody re-keys what already happened. Workflow
// steps watch those fields (see the ECM template), so the workflow moves with them.
//
// Rules, in plain words:
// - A referral marked Accepted records when it was decided and opens an episode for the member and program
//   unless one is already open; the referral and the episode point at each other.
// - Giving an episode a care manager records the assignment date and moves it from Referral to Outreach.
// - Each outreach attempt updates the attempt count, the outreach start date and, when the member was reached,
//   the last contact. "Declined services" marks the engagement declined.
// - A signed note is a contact: last contact and the next contact due (30 days later unless already later).
//   A note without an episode is linked to the member's only open episode.
// - An approved authorization sets the benefit dates. Once the member has accepted and the authorization is
//   approved, the episode is Enrolled (enrolled on the authorization start) and the member becomes Active.
// - An active eligibility answer updates the coverage dates and county, and the member's county when blank.
// - A closed episode records its closing date; a member with no other open episode becomes Inactive.
import { awaitingOutreach, hasAgreed } from './engagement.js';
import { ifMissing, logFailure } from '../../lib/errors.js';
import { addDays, agencyDay, agencyToday } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { NOT_A_CONTACT } from '../clinical/note-rules.js';
import { isMemberContact, provenContactSql } from './standing.js';
import { dueDatePatch, renewedPlanDue } from './due-dates.js';
import { firstEcmService } from './gates.js';
import { rulesFor } from './program-rules.js';
import { attemptCountsSql, outreachMade, outreachMet, outreachRule } from '../programs/outreach.js';

const OPEN_STAGES = ['referral', 'outreach', 'enrolled', 'closing'];
const NEXT_CONTACT_DAYS = 30;
/** How many days may pass between contacts: the program's own number for the case's acuity, else 30. */
async function contactDays(agencyId: string, episode: RecordRow): Promise<number> {
  const level = String(episode.acuity ?? '');
  if (!['low', 'normal', 'high', 'urgent'].includes(level) || !episode.program_id) return NEXT_CONTACT_DAYS;
  const [p] = await query<{ days: number | null }>(`select contact_days_${level} as days from o_program where agency_id = $1 and id = $2`, [agencyId, episode.program_id]);
  return Number(p?.days) > 0 ? Number(p!.days) : NEXT_CONTACT_DAYS;
}
/** Where the date of the next contact comes from, in words, for the label beside it (PROG-008). */
export async function contactSource(agencyId: string, episode: RecordRow): Promise<{ next_contact_due: { label: string; text: string } }> {
  const days = await contactDays(agencyId, episode); const own = days !== NEXT_CONTACT_DAYS;
  return { next_contact_due: { label: 'agency', text: own ? `${days} days after the last contact, as set on the program for this acuity` : `${days} days after the last contact, the usual setting` } };
}
/** Medi-Cal county codes (as returned in 271 answers) for the counties in the agency's county list. */
const COUNTY_BY_CODE: Record<string, string> = { '42': 'santa_barbara', '40': 'san_luis_obispo', '56': 'ventura', '15': 'kern', '19': 'los_angeles', '33': 'riverside', '36': 'san_bernardino', '30': 'orange', '37': 'san_diego', '27': 'monterey', '10': 'fresno' };

const SYS = { system: true } as const;
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : v instanceof Date ? v.toISOString().slice(0, 10) : null);
const todayIn = agencyToday;
const maxDay = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

async function openEpisodes(ctx: Ctx, memberId: string, programId?: string | null, service?: string | null) {
  // Each Community Supports service is a case of its own: a referral for meals never joins the case for housing (PROG-136).
  if (service && programId) return query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') = any($3::text[]) and program_id = $4 and (service_key = $5 or (service_key is null and stage = 'referral')) order by (service_key is null), created_at desc`, [ctx.agency.id, memberId, OPEN_STAGES, programId, service]);
  return query<{ id: string }>(
    `select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') = any($3::text[]) ${programId ? 'and program_id = $4' : ''} order by created_at desc`,
    programId ? [ctx.agency.id, memberId, OPEN_STAGES, programId] : [ctx.agency.id, memberId, OPEN_STAGES]);
}

/** The episode a record belongs to: its own episode_id, else the member's only open episode. */
async function episodeFor(ctx: Ctx, record: RecordRow): Promise<RecordRow | null> {
  if (typeof record.episode_id === 'string') return getRecord(ctx, 'episode', record.episode_id, SYS).catch(ifMissing(null));
  if (typeof record.member_id !== 'string') return null;
  const open = await openEpisodes(ctx, record.member_id);
  return open.length === 1 ? getRecord(ctx, 'episode', open[0]!.id, SYS).catch(ifMissing(null)) : null;
}

/** Outreach is a stage of a case with a lead and a coverage answer. Until both are there the case stays in Referral and somebody is asked; the work done meanwhile counts. */
async function leaveReferral(ctx: Ctx, episode: RecordRow): Promise<{ stage?: string }> {
  const { askForCoverage, coverageAnswered, outreachGaps } = await import('./care-rules.js'); const gaps = await outreachGaps(query, ctx.agency.id, episode); // The coverage task is about coverage alone: it closes with the answer, whatever else the case still waits for, and is not asked for another gap.
  const noAnswer = gaps.includes('check the member’s coverage'); if (!noAnswer) await coverageAnswered(ctx, String(episode.id)); if (!gaps.length) return { stage: 'outreach' };
  if (episode.care_manager_id && noAnswer) await askForCoverage(ctx, episode); return {};
}

async function patchEpisode(ctx: Ctx, episode: RecordRow, patch: Record<string, unknown>, reason: string) {
  const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(episode[k] ?? null) !== JSON.stringify(v ?? null)));
  if (Object.keys(changed).length) await updateRecord(ctx, 'episode', String(episode.id), changed, { ...SYS, reason });
}

/**
 * The first ECM service after the member agreed starts the benefit (the research dates enrollment from the first
 * billable service that is not outreach; DHCS reports it as the ECM benefit start). That date is kept as a suggestion and a
 * person is asked to confirm it, as the workflow's "Confirm benefit start date" step says.
 */
async function enrollFromService(ctx: Ctx, episode: RecordRow, serviceDate: string, noteNumber: string) {
  if (!['referral', 'outreach'].includes(String(episode.stage ?? 'referral')) || !hasAgreed(episode)) return;
  if (!(await rulesFor(query, ctx.agency.id, episode.program_id)).firstService) return; // the first service sets the date in ECM only
  const owner = typeof episode.care_manager_id === 'string' ? episode.care_manager_id : typeof episode.supervisor_id === 'string' ? episode.supervisor_id : null;
  try {
    // Everything enrollment needs is there. The lead care manager confirms it: the software does not enroll anyone (flow p4 d_enroll).
    const { enrollmentGaps } = await import('./gates.js'); const gaps = await enrollmentGaps(query, ctx.agency.id, { ...episode, benefit_start: serviceDate }, serviceDate); if (gaps.length) throw new Error(`The episode cannot be Enrolled yet: ${gaps.join('; ')}.`);
    // Only a suggestion: the benefit start and the status take effect together when a person confirms (MEMB-205, PROG-063).
    await patchEpisode(ctx, episode, { benefit_start_suggested: serviceDate }, `First ECM service (${noteNumber}) after the member agreed`);
  } catch (error) {
    // The enrollment gate refused (no consent choice, coverage or authorization): say what is missing, once.
    const reason = (error as Error).message;
    const open = await query(`select 1 from o_task where agency_id = $1 and episode_id = $2 and (subject like 'Enrollment on hold:%' or subject like 'Enrollment is waiting%') and status in ('open','in_progress','waiting') and deleted_at is null limit 1`, [ctx.agency.id, episode.id]);
    if (!open.length) await createRecord(ctx, 'task', {
      subject: 'Enrollment on hold: record the missing items', type: 'follow_up', priority: 'high', status: 'open', assignee_id: owner, member_id: episode.member_id, episode_id: episode.id, due_date: todayIn(ctx), source: 'Case',
      description: `Note ${noteNumber} on ${serviceDate} would be the first ECM service, but the member cannot be enrolled yet. ${reason}`,
    }, { ...SYS, reason: 'Enrollment gate' });
    return;
  }
  await createTask(ctx, { subject: `Confirm enrollment: first ECM service on ${serviceDate}`, type: 'review', assignee_id: owner, member_id: episode.member_id as string, episode_id: String(episode.id), due_date: todayIn(ctx), source: 'Case', source_key: `episode:${String(episode.id)}:enroll`,
    description: `The member agreed to ECM, and note ${noteNumber} on ${serviceDate} is the first ECM service. Confirm the enrollment on the case. If that service was still outreach, correct the note.` });
}

/** When the last missing piece arrives (the consent choice, an active coverage answer, the authorization), an episode
 *  whose first ECM service is already signed is enrolled from that service's date. */
async function retryEnrollment(ctx: Ctx, memberId: string) {
  for (const { id } of await openEpisodes(ctx, memberId)) {
    const episode = await getRecord(ctx, 'episode', id, SYS);
    if (!['referral', 'outreach'].includes(String(episode.stage ?? 'referral')) || !hasAgreed(episode)) continue;
    const first = await firstEcmService(query, ctx.agency.id, id);
    if (!first) continue;
    await enrollFromService(ctx, episode, first.service_date, first.number);
    // Nothing is missing any more: only the confirmation is left.
    if ((await getRecord(ctx, 'episode', id, SYS)).benefit_start_suggested) await closeTasks(ctx, `episode_id = $2 and (subject like 'Enrollment on hold:%' or subject like 'Enrollment is waiting%')`, [id], 'Done: nothing is missing');
  }
}

/** What the plan's rules ask of outreach on this case, and what was made of it so far. */
async function outreachState(ctx: Ctx, episode: RecordRow) {
  const rule = await outreachRule(query, ctx.agency.id, episode, todayIn(ctx)); const made = await outreachMade(query, ctx.agency.id, String(episode.id));
  return { made, patch: { outreach_attempts_required: rule?.attempts ?? null, outreach_minimum_met: outreachMet(rule, made) } };
}

async function memberCareManager(ctx: Ctx, memberId: string): Promise<string | null> {
  const [m] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agency.id]);
  return m?.care_manager_id ?? null;
}

/** Tasks that asked for this work are finished when the work is: the plan's "acknowledge and start outreach"
 *  task once the referral is decided, the "review for closure" task once the episode closes. */
async function closeTasks(ctx: Ctx, where: string, params: unknown[], why: string) {
  const open = await query<{ id: string }>(`select id from o_task where agency_id = $1 and deleted_at is null and status in ('open','in_progress','waiting') and ${where}`, [ctx.agency.id, ...params]);
  for (const t of open) await updateRecord(ctx, 'task', t.id, { status: 'done' }, { ...SYS, reason: why });
}

const lastClosedEpisode = async (ctx: Ctx, memberId: string): Promise<string | null> =>
  (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and stage = 'closed' order by created_at desc limit 1`, [ctx.agency.id, memberId]))[0]?.id ?? null;

export async function onReferral(ctx: Ctx, referral: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  const decided = changes.status && ['converted', 'declined', 'closed', 'withdrawn'].includes(String(changes.status.to));
  if (decided) await closeTasks(ctx, `referral_id = $2 and source = 'Plan data files'`, [referral.id], `Done: the referral was ${String(changes.status!.to) === 'converted' ? 'accepted' : String(changes.status!.to)}`);
  if (changes.status?.to !== 'converted') return;
  const patch: Record<string, unknown> = {};
  if (typeof referral.member_id === 'string' && !referral.episode_id) {
    const open = await openEpisodes(ctx, referral.member_id, typeof referral.program_id === 'string' ? referral.program_id : null, referral.service_key as string | null);
    const episodeId = open[0]?.id ?? (await createRecord(ctx, 'episode', {
      member_id: referral.member_id, program_id: referral.program_id ?? null, payer_id: referral.payer_id ?? null, service_key: referral.service_key ?? null, referral_id: referral.id, stage: 'referral', engagement_status: 'pending',
      prior_episode_id: await lastClosedEpisode(ctx, referral.member_id), // a new referral after a closed episode links the two (MEMB-140)
      // The care manager is whoever already leads the member's care; otherwise a supervisor assigns one (the workflow's assignment step).
      // The referral's owner is the person handling intake, not necessarily the care manager.
      care_manager_id: await memberCareManager(ctx, referral.member_id), populations: Array.isArray(referral.populations) ? referral.populations : null,
    }, { ...SYS, reason: 'Opened when the referral was accepted' })).id;
    patch.episode_id = episodeId;
  }
  if (Object.keys(patch).length) await updateRecord(ctx, 'referral', String(referral.id), patch, { ...SYS, reason: 'Referral accepted' });
}

/** Work done during intake, before the episode existed, joins the episode when it opens: the plan's approved
 *  authorization for the program and the latest active eligibility answer. */
async function adoptIntakeWork(ctx: Ctx, episode: RecordRow, patch: Record<string, unknown>) {
  const auths = await query<{ id: string }>(
    `select id from o_authorization where agency_id = $1 and member_id = $2 and episode_id is null and deleted_at is null and status in ('approved','partial','pending','submitted','proposed')
       and (program_id is null or program_id = $3) and (end_date is null or end_date >= $4::date - 30)`, [ctx.agency.id, episode.member_id, episode.program_id ?? null, todayIn(ctx)]);
  for (const a of auths) await updateRecord(ctx, 'authorization', a.id, { episode_id: episode.id }, { ...SYS, reason: 'Joined the episode opened for this member' });
  const [check] = await query<{ run_at: string }>(
    `select to_char(coalesce(run_at, created_at) at time zone $3, 'YYYY-MM-DD') as run_at from o_eligibility_check where agency_id = $1 and member_id = $2 and deleted_at is null and active is true
       order by coalesce(run_at, created_at) desc limit 1`, [ctx.agency.id, episode.member_id, ctx.agency.timezone]);
  if (check && !episode.eligibility_verified_on) patch.eligibility_verified_on = check.run_at;
}

/** The care managers on the member's case are the member's care managers. A member with a second open case led by someone else keeps the first lead. */
async function carryCareTeam(ctx: Ctx, episode: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  if (typeof episode.member_id !== 'string' || episode.stage === 'closed') return;
  const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(ifMissing(null));
  if (!member) return;
  const others = (await openEpisodes(ctx, episode.member_id)).filter((e) => e.id !== episode.id);
  const patch: Record<string, unknown> = {};
  for (const key of ['care_manager_id', 'backup_care_manager_id'] as const) {
    const now0 = member[key] ?? null; const next = episode[key] ?? null;
    if (now0 !== next && next && (!now0 || now0 === (changes[key]?.from ?? null) || !others.length)) patch[key] = next;
  }
  if (Object.keys(patch).length) await updateRecord(ctx, 'member', episode.member_id, patch, { ...SYS, reason: `Care team set on case ${String(episode.number)}` });
}

const TELL_BY: Record<string, string> = { phone: 'by phone', letter: 'by letter', text: 'by text message', visit: 'at a visit', portal: 'on the member website' };
/** The agency chooses, for each program, how members hear of a new care manager (PROG-121). */
async function tellNewLead(ctx: Ctx, episode: RecordRow): Promise<{ subject: string; description?: string }> {
  const [p] = await query<{ by: string | null }>(`select new_lead_notice as by from o_program where id = $1 and agency_id = $2`, [episode.program_id, ctx.agency.id]); const [s] = await query<{ name: string; phone: string | null }>(`select u.name, s.phone from "user" u left join staff_account s on s.user_id = u.id and s.agency_id = $2 where u.id = $1`, [episode.care_manager_id, ctx.agency.id]);
  return { subject: `Tell the member who their new care manager is${p?.by && TELL_BY[p.by] ? `, ${TELL_BY[p.by]}` : ''}`, ...(s ? { description: `New care manager: ${[s.name, s.phone].filter(Boolean).join(', ')}` } : {}) };
}

export async function onEpisode(ctx: Ctx, episode: RecordRow, changes: Record<string, { from: unknown; to: unknown }>, created: boolean) {
  const patch: Record<string, unknown> = {};
  const stage = String(episode.stage ?? 'referral');
  if ((created || changes.care_manager_id) && typeof episode.care_manager_id === 'string') {
    if (!episode.assigned_on) patch.assigned_on = todayIn(ctx);
    if (stage === 'referral') Object.assign(patch, await leaveReferral(ctx, { ...episode, ...patch } as RecordRow));
  }
  if (created || changes.care_manager_id || changes.backup_care_manager_id) await carryCareTeam(ctx, episode, changes);
  if ((created && stage === 'enrolled') || changes.stage?.to === 'enrolled') {
    await askAboutSharing(ctx, episode);
    if (!episode.enrolled_on) patch.enrolled_on = todayIn(ctx);
    Object.assign(patch, await dueDatePatch(ctx, episode));
  }
  if (changes.stage?.to === 'closing' && !episode.closing_started_on) patch.closing_started_on = todayIn(ctx);
  if (changes.stage?.to === 'closed' && !episode.closed_on) patch.closed_on = todayIn(ctx);
  // Referral back-link: the referral knows which episode it opened.
  if ((created || changes.referral_id) && typeof episode.referral_id === 'string') {
    const referral = await getRecord(ctx, 'referral', episode.referral_id, SYS).catch(ifMissing(null));
    if (referral && !referral.episode_id) await updateRecord(ctx, 'referral', episode.referral_id, { episode_id: episode.id }, { ...SYS, reason: 'Episode opened from this referral' });
  }
  if (created && typeof episode.member_id === 'string') await adoptIntakeWork(ctx, episode, patch);
  if (created || changes.payer_id) await (await import('./care-rules.js')).askForFacts(ctx, episode);
  if (created && stage === 'referral' && !patch.stage) { const { askForCoverage, outreachGaps } = await import('./care-rules.js'); if ((await outreachGaps(query, ctx.agency.id, { ...episode, ...patch })).includes('check the member’s coverage')) await askForCoverage(ctx, episode); }
  // A new lead: somebody tells the member who it is and how to reach them.
  if (!created && changes.care_manager_id?.from && changes.care_manager_id.to && ['outreach', 'enrolled', 'closing'].includes(stage)) await createTask(ctx, { ...(await tellNewLead(ctx, episode)), assignee_id: String(changes.care_manager_id.to), member_id: String(episode.member_id), episode_id: String(episode.id), due_date: addDays(todayIn(ctx), 2), source: 'Case', source_key: `episode:${String(episode.id)}:new-lead:${String(changes.care_manager_id.to)}` });
  // An enrolled case has a backup on record (MEMB-157): somebody is asked to name one.
  if (changes.stage?.to === 'enrolled' && !episode.backup_care_manager_id) {
    const to = (episode.supervisor_id as string | null) ?? (episode.care_manager_id as string | null);
    if (to) await createTask(ctx, { subject: 'Name a backup care manager', assignee_id: to, due_date: todayIn(ctx), member_id: String(episode.member_id), episode_id: episode.id, source: 'system', source_key: `episode:${episode.id}:backup` });
  }
  if (changes.backup_care_manager_id?.to) await closeTask(ctx, `episode:${episode.id}:backup`);
  // A new acuity changes when the next contact is due.
  if (!created && changes.acuity && episode.last_contact_on) patch.next_contact_due = addDays(day(episode.last_contact_on)!, await contactDays(ctx.agency.id, episode));
  if (created || changes.populations || changes.hard_to_reach) Object.assign(patch, (await outreachState(ctx, episode)).patch);
  if (changes.engagement_status?.to === 'accepted' && !episode.engagement_status_date) patch.engagement_status_date = todayIn(ctx);
  if (Object.keys(patch).length) await patchEpisode(ctx, episode, patch, 'Case milestones');
  if (changes.stage?.to === 'enrolled' && typeof episode.member_id === 'string') {
    const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(ifMissing(null));
    if (member?.status === 'prospect') await updateRecord(ctx, 'member', episode.member_id, { status: 'active' }, { ...SYS, reason: 'Enrolled in an episode' });
  }
  if (changes.stage?.to === 'closed' && typeof episode.member_id === 'string') await closeTasks(ctx, `member_id = $2 and source_key like 'MIF-termed:%'`, [episode.member_id], 'Done: the episode was closed');
  if (changes.stage?.to === 'closed' && typeof episode.member_id === 'string' && (await openEpisodes(ctx, episode.member_id)).length === 0) {
    const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(ifMissing(null));
    if (member?.status === 'active') await updateRecord(ctx, 'member', episode.member_id, { status: 'inactive' }, { ...SYS, reason: 'No open episodes' });
  }
}

/** A no ends the calls and visits still to make and the member's open to-dos for this case, without saying why to them; a wish to hear about other programs becomes a task (MEMB-210, 212). */
async function afterDecline(ctx: Ctx, episode: RecordRow, attempt: RecordRow) {
  const tasks = await query<{ id: string }>(`select id from o_task where agency_id = $1 and episode_id = $2 and deleted_at is null and type in ('outreach_attempt', 'call') and status not in ('done', 'cancelled')`, [ctx.agency.id, episode.id]);
  for (const t of tasks) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The member declined' }, { system: true, reason: 'The member declined' });
  await query(`update portal_todo set status = 'cancelled', cancel_reason = 'No longer needed', updated_at = $3 where agency_id = $1 and episode_id = $2 and status in ('open', 'reported', 'returned')`, [ctx.agency.id, episode.id, now()]);
  const lead = (episode.care_manager_id as string | null) ?? (attempt.staff_id as string | null) ?? ctx.user.id;
  if (attempt.wants_other_programs === true) await createTask(ctx, { subject: 'Offer other programs, and start a referral out if wanted', assignee_id: lead, due_date: addDays(todayIn(ctx), 7), member_id: String(attempt.member_id), episode_id: String(episode.id), source: 'outreach_attempt', source_key: `decline:${String(episode.id)}:other-programs` });
}

export async function onOutreach(ctx: Ctx, attempt: RecordRow) {
  const episode = await episodeFor(ctx, attempt);
  if (!episode) return;
  // Link first, so the count below includes this attempt.
  if (!attempt.episode_id) await updateRecord(ctx, 'outreach_attempt', String(attempt.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' });
  const [stats] = await query<{ first: string | null; reached: string | null }>(
    `select to_char(min(attempted_at at time zone $3), 'YYYY-MM-DD') as first,
            to_char(max(attempted_at at time zone $3) filter (where outcome in ('reached', 'reached_helper', 'booked')), 'YYYY-MM-DD') as reached
       from o_outreach_attempt o where agency_id = $1 and episode_id = $2 and ${attemptCountsSql('o')}`, [ctx.agency.id, episode.id, ctx.agency.timezone]);
  const { made, patch: standing } = await outreachState(ctx, episode);
  const patch: Record<string, unknown> = { outreach_attempts: made.n, outreach_in_person: made.in_person, ...standing, outreach_started_on: day(episode.outreach_started_on) ?? stats?.first ?? null };
  if (stats?.reached) patch.last_contact_on = maxDay(day(episode.last_contact_on), stats.reached);
  // A correction may take back the very contact the case shows as its last one. What is on file then says which day it is.
  if (attempt.corrects_id) { const wrong = await getRecord(ctx, 'outreach_attempt', String(attempt.corrects_id), SYS); if (agencyDay(ctx, wrong.attempted_at) === day(episode.last_contact_on)) patch.last_contact_on = (await query<{ on: string | null }>(`select to_char(${provenContactSql('e')}, 'YYYY-MM-DD') as on from o_episode e where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, episode.id]))[0]?.on ?? null; }
  // A mass mailing, or a contact without consent, does not begin the outreach.
  if (made.n && String(episode.stage ?? 'referral') === 'referral') Object.assign(patch, await leaveReferral(ctx, episode));
  // “Currently in outreach” is only suggested on the case; a person confirms it (MEMB-202).
  if (attempt.outcome === 'declined') { patch.engagement_status = 'declined'; patch.engagement_status_date = agencyDay(ctx, attempt.attempted_at) ?? todayIn(ctx); }
  await patchEpisode(ctx, episode, patch, 'Outreach attempt recorded');
  // The member said no before enrollment: the case goes to closing with the reason they gave.
  const said = String(attempt.comment ?? '').trim();
  if (attempt.outcome === 'declined') await afterDecline(ctx, episode, attempt);
  if (attempt.outcome === 'declined' && said && !attempt.corrects_id && ['referral', 'outreach'].includes(String(episode.stage ?? 'referral'))) await (await import('./care-rules.js')).closeAfterDecline(ctx, await getRecord(ctx, 'episode', String(episode.id), SYS), said);
}

export async function onNote(ctx: Ctx, note: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  const signedNow = ['signed', 'amended'].includes(String(changes.status?.to ?? '')) && !['signed', 'amended'].includes(String(changes.status?.from ?? ''));
  const episode = await episodeFor(ctx, note);
  if (!episode) return;
  if (!note.episode_id) await updateRecord(ctx, 'note', String(note.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' }).catch(logFailure('Linking a note to the open case'));
  if (!signedNow) return;
  const served = day(note.service_date) ?? todayIn(ctx);
  const last = maxDay(day(episode.last_contact_on), served)!;
  const due = maxDay(day(episode.next_contact_due), addDays(last, await contactDays(ctx.agency.id, episode)));
  // A contact only with other people (a discharge planner, family), a missed visit and paperwork are not a contact with the member. A visit that was tried still starts the outreach.
  const withMember = isMemberContact(note); const tried = note.member_present !== false && note.contact_method !== 'collateral' && !NOT_A_CONTACT.includes(String(note.type ?? ''));
  const patch = { ...(withMember ? { last_contact_on: last, next_contact_due: due } : {}), ...(tried && String(episode.stage ?? 'referral') === 'referral' ? await leaveReferral(ctx, episode) : {}) };
  if (Object.keys(patch).length) await patchEpisode(ctx, episode, patch, withMember ? 'Signed note recorded a contact' : 'Signed note recorded an attempt');
  // A completed service that is not outreach, after the member agreed, is the first ECM service.
  const service = withMember && note.type !== 'outreach' && note.billable !== false;
  if (service) await enrollFromService(ctx, await getRecord(ctx, 'episode', String(episode.id), SYS), served, String(note.number ?? 'the note'));
}

export async function onAuthorization(ctx: Ctx, auth: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  if (!['approved', 'partial'].includes(String(auth.status))) return;
  if (!changes.status && !changes.start_date && !changes.end_date && !changes.episode_id && !changes.decision_on) return;
  const episode = await episodeFor(ctx, auth);
  if (!episode) return;
  // The authorization joins the episode. Its dates are the authorized period, not the ECM benefit: the benefit starts
  // with the first ECM service after the member agrees (see onNote), so they are not copied to benefit start or end.
  if (!auth.episode_id) await updateRecord(ctx, 'authorization', String(auth.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' });
  // The plan's decision starts the assessment and care plan clocks, however the case was enrolled.
  if (String(auth.type) === 'reauthorization' && (changes.status || changes.decision_on)) await planAfterRenewal(ctx, episode, auth);
  if (['outreach', 'reauthorization', 'extension'].includes(String(auth.type ?? 'initial'))) return;
  const patch = await dueDatePatch(ctx, episode, Boolean(changes.decision_on));
  if (Object.keys(patch).length) await patchEpisode(ctx, episode, patch, `Due dates from the plan’s decision on ${String(auth.number ?? 'the authorization')}`);
}

/** The plan asks for the care management plan again with each renewal: one task, due by the same clock as the first one, counted from the renewal's decision (PROG-077). */
async function planAfterRenewal(ctx: Ctx, episode: RecordRow, auth: RecordRow): Promise<void> {
  const due = await renewedPlanDue(ctx, episode, day(auth.decision_on)); if (!due) return;
  await createTask(ctx, { subject: 'Update the care plan for the renewed authorization', assignee_id: (episode.care_manager_id as string | null) ?? null, due_date: due, member_id: String(episode.member_id), episode_id: String(episode.id), source: 'Authorization', source_key: `authorization:${String(auth.id)}:care-plan` });
}

export async function onEligibility(ctx: Ctx, check: RecordRow) {
  // Any answer about coverage lets a case with a lead go on to outreach.
  if (typeof check.active === 'boolean' && typeof check.member_id === 'string') for (const { id } of await openEpisodes(ctx, check.member_id)) { const e = await getRecord(ctx, 'episode', id, SYS); await (await import('./care-rules.js')).coverageAnswered(ctx, id); if (String(e.stage ?? 'referral') === 'referral') await patchEpisode(ctx, e, await leaveReferral(ctx, e), 'Coverage was checked'); }
  if (check.active !== true || typeof check.member_id !== 'string') return;
  if (typeof check.coverage_id === 'string') {
    const coverage = await getRecord(ctx, 'coverage', check.coverage_id, SYS).catch(ifMissing(null));
    if (coverage) {
      const patch: Record<string, unknown> = {};
      // Only what is empty is filled. A date that differs is a coverage change, which a person decides (eligibility/apply.ts).
      if (day(check.coverage_start) && !coverage.effective_date) patch.effective_date = day(check.coverage_start);
      if (day(check.coverage_end) && !coverage.end_date) patch.end_date = day(check.coverage_end);
      const county = COUNTY_BY_CODE[String(check.county_code ?? '').padStart(2, '0')];
      if (county && !coverage.county) patch.county = county;
      if (Object.keys(patch).length) await updateRecord(ctx, 'coverage', check.coverage_id, patch, { ...SYS, reason: `From eligibility answer ${String(check.number ?? '')}`.trim() });
    }
  }
  const county = COUNTY_BY_CODE[String(check.county_code ?? '').padStart(2, '0')];
  const member = await getRecord(ctx, 'member', check.member_id, SYS).catch(ifMissing(null));
  if (member && county && !member.county) await updateRecord(ctx, 'member', check.member_id, { county }, { ...SYS, reason: 'County from the eligibility answer' });
  for (const { id } of await openEpisodes(ctx, check.member_id)) {
    const episode = await getRecord(ctx, 'episode', id, SYS);
    await patchEpisode(ctx, episode, { eligibility_verified_on: agencyDay(ctx, check.run_at) ?? todayIn(ctx) }, 'Eligibility verified');
  }
  await retryEnrollment(ctx, check.member_id);
}

/** The sharing form is optional: nothing waits for it, and somebody is asked to offer it and record yes or no. */
async function askAboutSharing(ctx: Ctx, episode: RecordRow) {
  if (typeof episode.member_id !== 'string' || !(await rulesFor(query, ctx.agency.id, episode.program_id)).ascmi) return;
  const [on] = await openTags('consent check', () => query(`select 1 from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and type like 'ascmi%' and status in ('active', 'expiring', 'declined') limit 1`, [ctx.agency.id, episode.member_id]));
  if (on) return;
  await createTask(ctx, { subject: 'Ask about the ASCMI sharing form and record yes or no', type: 'signature_needed', assignee_id: (episode.care_manager_id as string | null) ?? null, member_id: episode.member_id, episode_id: episode.id, due_date: todayIn(ctx), source: 'Case', source_key: `episode:${episode.id}:ascmi` });
}

export async function onConsent(ctx: Ctx, consent: RecordRow) {
  if (typeof consent.member_id !== 'string' || !String(consent.type ?? '').startsWith('ascmi') || !['active', 'expiring', 'declined'].includes(String(consent.status))) return;
  for (const { id } of await openEpisodes(ctx, consent.member_id)) await closeTask(ctx, `episode:${id}:ascmi`);
  // However the consent was recorded (the consent screen, the state's PDF form, an electronic signature), the case carries
  // the result, so the case screen and the workflow's consent steps read the same fact.
  const status = consent.status === 'declined' ? 'declined' : 'signed';
  const on = day(consent.signed_on ?? consent.declined_on ?? consent.effective_date) ?? todayIn(ctx);
  for (const { id } of await openEpisodes(ctx, consent.member_id)) {
    const episode = await getRecord(ctx, 'episode', id, SYS);
    if (episode.consent_status !== status || day(episode.consent_recorded_on) !== on) await patchEpisode(ctx, episode, { consent_status: status, consent_recorded_on: on }, status === 'signed' ? 'ASCMI consent recorded as signed' : 'ASCMI consent recorded as not signed');
  }
  await retryEnrollment(ctx, consent.member_id);
}

let installed = false;
export function installCasework(): void {
  if (installed) return;
  installed = true;
  onRecordEvent(async (event) => {
    if (event.type === 'deleted') return;
    const { ctx, record, changes } = event;
    switch (event.object) {
      case 'referral': return onReferral(ctx, record, changes);
      case 'episode': return onEpisode(ctx, record, changes, event.type === 'created');
      case 'outreach_attempt': return event.type === 'created' || changes.outcome ? onOutreach(ctx, record) : undefined;
      case 'note': return onNote(ctx, record, changes);
      case 'authorization': await onAuthorization(ctx, record, changes); return typeof record.member_id === 'string' && ['approved', 'partial'].includes(String(record.status)) ? retryEnrollment(ctx, record.member_id) : undefined;
      case 'consent': return onConsent(ctx, record);
      case 'service_line': return event.type === 'created' ? (await import('./authorization.js')).askAfterFirstService(ctx, record) : undefined;
      case 'eligibility_check': return event.type === 'created' || changes.active ? onEligibility(ctx, record) : undefined;
      default: return undefined;
    }
  });
}
