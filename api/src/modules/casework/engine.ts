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
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';

const OPEN_STAGES = ['referral', 'outreach', 'enrolled', 'closing'];
/** CenCal Health ECM FAQ (P-CS-ECMFAQ-0125 E, page 7): at least three attempts, one of them in person; at least four for
 *  homeless or other hard-to-reach members (literacy or language barriers, addiction or serious mental illness, remote locations). */
const HARD_TO_REACH_POPULATIONS = ['homeless_adult', 'homeless_child', 'smi_sud_adult', 'smi_sud_child'];
const IN_PERSON_METHODS = ['in_person', 'street'];
const NEXT_CONTACT_DAYS = 30;
/** Medi-Cal county codes (as returned in 271 answers) for the counties in the agency's county list. */
const COUNTY_BY_CODE: Record<string, string> = { '42': 'santa_barbara', '40': 'san_luis_obispo', '56': 'ventura', '15': 'kern', '19': 'los_angeles', '33': 'riverside', '36': 'san_bernardino', '30': 'orange', '37': 'san_diego', '27': 'monterey', '10': 'fresno' };

const SYS = { system: true } as const;
const day = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : v instanceof Date ? v.toISOString().slice(0, 10) : null);
const todayIn = (ctx: Ctx) => new Intl.DateTimeFormat('en-CA', { timeZone: ctx.agency.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now());
const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const maxDay = (a: string | null, b: string | null) => (!a ? b : !b ? a : a > b ? a : b);

async function openEpisodes(ctx: Ctx, memberId: string, programId?: string | null) {
  return query<{ id: string }>(
    `select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') = any($3::text[]) ${programId ? 'and program_id = $4' : ''} order by created_at desc`,
    programId ? [ctx.agency.id, memberId, OPEN_STAGES, programId] : [ctx.agency.id, memberId, OPEN_STAGES]);
}

/** The episode a record belongs to: its own episode_id, else the member's only open episode. */
async function episodeFor(ctx: Ctx, record: RecordRow): Promise<RecordRow | null> {
  if (typeof record.episode_id === 'string') return getRecord(ctx, 'episode', record.episode_id, SYS).catch(() => null);
  if (typeof record.member_id !== 'string') return null;
  const open = await openEpisodes(ctx, record.member_id);
  return open.length === 1 ? getRecord(ctx, 'episode', open[0]!.id, SYS).catch(() => null) : null;
}

async function patchEpisode(ctx: Ctx, episode: RecordRow, patch: Record<string, unknown>, reason: string) {
  const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(episode[k] ?? null) !== JSON.stringify(v ?? null)));
  if (Object.keys(changed).length) await updateRecord(ctx, 'episode', String(episode.id), changed, { ...SYS, reason });
}

/** Enrolled once the member has accepted and an authorization is approved. */
async function maybeEnroll(ctx: Ctx, episode: RecordRow) {
  if (!['referral', 'outreach'].includes(String(episode.stage ?? 'referral')) || episode.engagement_status !== 'accepted') return;
  const [auth] = await query<{ start_date: string | null }>(
    `select to_char(start_date, 'YYYY-MM-DD') as start_date from o_authorization where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('approved', 'partial') order by start_date desc nulls last limit 1`, [ctx.agency.id, episode.id]);
  if (!auth) return;
  const enrolled = auth.start_date ?? todayIn(ctx);
  await patchEpisode(ctx, episode, { stage: 'enrolled', enrolled_on: day(episode.enrolled_on) ?? enrolled }, 'Enrolled: the member accepted and the authorization is approved');
  if (typeof episode.member_id === 'string') {
    const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(() => null);
    if (member && member.status === 'prospect') await updateRecord(ctx, 'member', episode.member_id, { status: 'active' }, { ...SYS, reason: 'Enrolled in an episode' });
  }
}

/** Three attempts, or four for hard-to-reach members (see HARD_TO_REACH_POPULATIONS). */
async function attemptsRequired(ctx: Ctx, episode: RecordRow): Promise<number> {
  const populations = Array.isArray(episode.populations) ? (episode.populations as string[]) : [];
  let hard = episode.hard_to_reach === true || populations.some((p) => HARD_TO_REACH_POPULATIONS.includes(p));
  if (!hard && typeof episode.member_id === 'string') {
    const [m] = await query<{ interpreter_needed: boolean | null }>(`select interpreter_needed from o_member where id = $1 and agency_id = $2`, [episode.member_id, ctx.agency.id]);
    hard = m?.interpreter_needed === true;
  }
  return hard ? 4 : 3;
}

export async function onReferral(ctx: Ctx, referral: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  if (changes.status?.to !== 'converted') return;
  const patch: Record<string, unknown> = {};
  if (!referral.decided_at) patch.decided_at = now().toISOString();
  if (typeof referral.member_id === 'string' && !referral.episode_id) {
    const open = await openEpisodes(ctx, referral.member_id, typeof referral.program_id === 'string' ? referral.program_id : null);
    const episodeId = open[0]?.id ?? (await createRecord(ctx, 'episode', {
      member_id: referral.member_id, program_id: referral.program_id ?? null, payer_id: referral.payer_id ?? null, referral_id: referral.id, stage: 'referral', engagement_status: 'pending',
      care_manager_id: referral.owner_id ?? null,
    }, { ...SYS, reason: 'Opened when the referral was accepted' })).id;
    patch.episode_id = episodeId;
  }
  if (Object.keys(patch).length) await updateRecord(ctx, 'referral', String(referral.id), patch, { ...SYS, reason: 'Referral accepted' });
}

export async function onEpisode(ctx: Ctx, episode: RecordRow, changes: Record<string, { from: unknown; to: unknown }>, created: boolean) {
  const patch: Record<string, unknown> = {};
  const stage = String(episode.stage ?? 'referral');
  if ((created || changes.care_manager_id) && typeof episode.care_manager_id === 'string') {
    if (!episode.assigned_on) patch.assigned_on = todayIn(ctx);
    if (stage === 'referral') patch.stage = 'outreach';
  }
  if (changes.stage?.to === 'enrolled' && !episode.enrolled_on) patch.enrolled_on = todayIn(ctx);
  if (changes.stage?.to === 'closing' && !episode.closing_started_on) patch.closing_started_on = todayIn(ctx);
  if (changes.stage?.to === 'closed' && !episode.closed_on) patch.closed_on = todayIn(ctx);
  // Referral back-link: the referral knows which episode it opened.
  if ((created || changes.referral_id) && typeof episode.referral_id === 'string') {
    const referral = await getRecord(ctx, 'referral', episode.referral_id, SYS).catch(() => null);
    if (referral && !referral.episode_id) await updateRecord(ctx, 'referral', episode.referral_id, { episode_id: episode.id }, { ...SYS, reason: 'Episode opened from this referral' });
  }
  if (created || changes.populations || changes.hard_to_reach) {
    const required = await attemptsRequired(ctx, episode);
    patch.outreach_attempts_required = required;
    patch.outreach_minimum_met = Number(episode.outreach_attempts ?? 0) >= required && Number(episode.outreach_in_person ?? 0) >= 1;
  }
  if (Object.keys(patch).length) await patchEpisode(ctx, episode, patch, 'Case milestones');
  if (changes.engagement_status?.to === 'accepted') await maybeEnroll(ctx, { ...episode, ...patch });
  if (changes.stage?.to === 'enrolled' && typeof episode.member_id === 'string') {
    const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(() => null);
    if (member?.status === 'prospect') await updateRecord(ctx, 'member', episode.member_id, { status: 'active' }, { ...SYS, reason: 'Enrolled in an episode' });
  }
  if (changes.stage?.to === 'closed' && typeof episode.member_id === 'string' && (await openEpisodes(ctx, episode.member_id)).length === 0) {
    const member = await getRecord(ctx, 'member', episode.member_id, SYS).catch(() => null);
    if (member?.status === 'active') await updateRecord(ctx, 'member', episode.member_id, { status: 'inactive' }, { ...SYS, reason: 'No open episodes' });
  }
}

export async function onOutreach(ctx: Ctx, attempt: RecordRow) {
  const episode = await episodeFor(ctx, attempt);
  if (!episode) return;
  // Link first, so the count below includes this attempt.
  if (!attempt.episode_id) await updateRecord(ctx, 'outreach_attempt', String(attempt.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' });
  const [stats] = await query<{ n: number; in_person: number; first: string | null; reached: string | null }>(
    `select count(*)::int as n, count(*) filter (where method = any($4::text[]))::int as in_person, to_char(min(attempted_at at time zone $3), 'YYYY-MM-DD') as first,
            to_char(max(attempted_at at time zone $3) filter (where outcome in ('reached', 'reached_helper', 'booked')), 'YYYY-MM-DD') as reached
       from o_outreach_attempt where agency_id = $1 and episode_id = $2 and deleted_at is null and corrects_id is null`, [ctx.agency.id, episode.id, ctx.agency.timezone, IN_PERSON_METHODS]);
  const required = await attemptsRequired(ctx, episode);
  const patch: Record<string, unknown> = { outreach_attempts: stats?.n ?? 0, outreach_in_person: stats?.in_person ?? 0, outreach_attempts_required: required, outreach_minimum_met: (stats?.n ?? 0) >= required && (stats?.in_person ?? 0) >= 1, outreach_started_on: day(episode.outreach_started_on) ?? stats?.first ?? null };
  if (stats?.reached) patch.last_contact_on = maxDay(day(episode.last_contact_on), stats.reached);
  if (String(episode.stage ?? 'referral') === 'referral') patch.stage = 'outreach';
  if (!episode.engagement_status || episode.engagement_status === 'pending') patch.engagement_status = 'outreach_initiated';
  if (attempt.outcome === 'declined') { patch.engagement_status = 'declined'; patch.engagement_status_date = day(attempt.attempted_at) ?? todayIn(ctx); }
  await patchEpisode(ctx, episode, patch, 'Outreach attempt recorded');
}

export async function onNote(ctx: Ctx, note: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  const signedNow = ['signed', 'amended'].includes(String(changes.status?.to ?? '')) && !['signed', 'amended'].includes(String(changes.status?.from ?? ''));
  const episode = await episodeFor(ctx, note);
  if (!episode) return;
  if (!note.episode_id) await updateRecord(ctx, 'note', String(note.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' }).catch(() => undefined);
  if (!signedNow) return;
  const served = day(note.service_date) ?? todayIn(ctx);
  const last = maxDay(day(episode.last_contact_on), served)!;
  const due = maxDay(day(episode.next_contact_due), addDays(last, NEXT_CONTACT_DAYS));
  await patchEpisode(ctx, episode, { last_contact_on: last, next_contact_due: due, ...(String(episode.stage ?? 'referral') === 'referral' ? { stage: 'outreach' } : {}) }, 'Signed note recorded a contact');
}

export async function onAuthorization(ctx: Ctx, auth: RecordRow, changes: Record<string, { from: unknown; to: unknown }>) {
  if (!['approved', 'partial'].includes(String(auth.status))) return;
  if (!changes.status && !changes.start_date && !changes.end_date && !changes.episode_id) return;
  const episode = await episodeFor(ctx, auth);
  if (!episode) return;
  if (!auth.episode_id) await updateRecord(ctx, 'authorization', String(auth.id), { episode_id: episode.id }, { ...SYS, reason: 'Linked to the member’s open episode' });
  await patchEpisode(ctx, episode, { benefit_start: day(auth.start_date) ?? day(episode.benefit_start), benefit_end: day(auth.end_date) ?? day(episode.benefit_end) }, 'Authorization approved');
  await maybeEnroll(ctx, await getRecord(ctx, 'episode', String(episode.id), SYS));
}

export async function onEligibility(ctx: Ctx, check: RecordRow) {
  if (check.active !== true || typeof check.member_id !== 'string') return;
  if (typeof check.coverage_id === 'string') {
    const coverage = await getRecord(ctx, 'coverage', check.coverage_id, SYS).catch(() => null);
    if (coverage) {
      const patch: Record<string, unknown> = {};
      if (day(check.coverage_start) && day(check.coverage_start) !== day(coverage.effective_date)) patch.effective_date = day(check.coverage_start);
      if (day(check.coverage_end) && day(check.coverage_end) !== day(coverage.end_date)) patch.end_date = day(check.coverage_end);
      const county = COUNTY_BY_CODE[String(check.county_code ?? '').padStart(2, '0')];
      if (county && coverage.county !== county) patch.county = county;
      if (Object.keys(patch).length) await updateRecord(ctx, 'coverage', check.coverage_id, patch, { ...SYS, reason: `From eligibility answer ${String(check.number ?? '')}`.trim() });
    }
  }
  const county = COUNTY_BY_CODE[String(check.county_code ?? '').padStart(2, '0')];
  const member = await getRecord(ctx, 'member', check.member_id, SYS).catch(() => null);
  if (member && county && !member.county) await updateRecord(ctx, 'member', check.member_id, { county }, { ...SYS, reason: 'County from the eligibility answer' });
  for (const { id } of await openEpisodes(ctx, check.member_id)) {
    const episode = await getRecord(ctx, 'episode', id, SYS);
    await patchEpisode(ctx, episode, { eligibility_verified_on: day(check.run_at) ?? todayIn(ctx) }, 'Eligibility verified');
  }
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
      case 'authorization': return onAuthorization(ctx, record, changes);
      case 'eligibility_check': return event.type === 'created' || changes.active ? onEligibility(ctx, record) : undefined;
      default: return undefined;
    }
  });
}
