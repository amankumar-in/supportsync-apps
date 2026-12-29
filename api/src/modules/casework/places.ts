// How each place of a member's page stands, in a word beside its name ("1 late", "In progress", "Until Jun 3"), and the member's way through the program: reached, covered, enrolled, assessed,
// planned, seen every month. Asked once for the whole page. Each part is read with the person's own access: what they may not see has no word, and nothing says that there is something.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { count, usDays } from '../../lib/words.js';
import { ifMissing } from '../../lib/errors.js';
import { answersForSql, finishedSql, newestSql } from '../eligibility/latest.js';
import { caseDocuments } from './case-documents.js';
import { assessmentWork, lastContact, planWork } from './next-step.js';
import { asksCoverage, rulesFor } from './program-rules.js';

export interface PlaceWord { words: string; tone?: 'late' | 'warn' | 'new' }
export interface PathStep { key: string; title: string; note: string | null; state: 'done' | 'now' | 'todo'; place: string; part?: string }
type Filter = { field: string; op: 'eq' | 'in' | 'gte' | 'lt' | 'is_empty' | 'is_not_empty'; value?: unknown };

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
/** "Jun 3", with the year when it is another one. */
const short = (d: string, today: string) => (d.slice(0, 4) === today.slice(0, 4) ? usDays(d).replace(/, \d{4}$/, '') : usDays(d));
const OPEN = ['referral', 'outreach', 'enrolled', 'closing'];

export async function memberPlaces(ctx: Ctx, memberId: string, episodeId?: string): Promise<{ places: Record<string, PlaceWord>; path: PathStep[] }> {
  await getRecord(ctx, 'member', memberId); const today = agencyToday(ctx); const mine: Filter = { field: 'member_id', op: 'eq', value: memberId };
  const safe = <T>(fn: () => Promise<T>, none: T): Promise<T> => fn().catch(ifMissing(none));
  const list = (object: string, filters: Filter[], sort?: { field: string; dir: 'asc' | 'desc' }, pageSize = 1) => (ctx.can(`${object}.view`) ? safe(async () => { const r = await listRecords(ctx, object, { filters: [mine, ...filters], ...(sort ? { sort: [sort] } : {}), pageSize }); return { rows: r.records, n: r.total }; }, { rows: [] as RecordRow[], n: 0 }) : Promise.resolve(null));
  const cases = (await list('episode', [], { field: 'created_at', dir: 'desc' }, 20))?.rows ?? []; const episode = (episodeId && cases.find((e) => e.id === episodeId)) || (cases.find((e) => OPEN.includes(String(e.stage ?? 'referral'))) ?? cases[0] ?? null);
  const rules = episode ? await rulesFor(query, ctx.agency.id, episode.program_id) : null;
  const [work, tasks, lateTasks, drafts, visit, waiting, referrals, orders, results, auths, coverage, claims, documents, allergies, meds] = await Promise.all([
    episode ? Promise.all([assessmentWork(ctx, episode), planWork(ctx, episode), lastContact(ctx, episode)]) : null,
    list('task', [{ field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }]), list('task', [{ field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }, { field: 'due_date', op: 'lt', value: today }]),
    list('note', [{ field: 'status', op: 'eq', value: 'draft' }]),
    list('calendar_event', [{ field: 'start_at', op: 'gte', value: `${today}T00:00:00` }, { field: 'status', op: 'in', value: ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'] }], { field: 'start_at', dir: 'asc' }),
    list('conversation', [{ field: 'status', op: 'eq', value: 'open' }, { field: 'waiting_since', op: 'is_not_empty' }]),
    list('referral_out', [{ field: 'closed_on', op: 'is_empty' }, { field: 'status', op: 'in', value: ['draft', 'sent', 'needs_action', 'in_review', 'accepted'] }]),
    list('clinical_order', [{ field: 'status', op: 'in', value: ['unsigned', 'ordered', 'collected', 'in_process', 'partial'] }]), list('lab_result', [{ field: 'review', op: 'eq', value: 'needed' }]),
    list('authorization', [], { field: 'start_date', dir: 'desc' }, 30).then((r) => r && { ...r, rows: r.rows.filter((a) => String(a.type ?? 'initial') !== 'outreach') }),
    ctx.can('coverage.view') ? safe(async () => (await query<{ active: boolean | null }>(`select c.active from o_eligibility_check c where c.agency_id = $1 and c.member_id = $2 and ${finishedSql('c')} order by ${answersForSql('c', '$3::uuid')} desc, ${newestSql('c')} limit 1`, [ctx.agency.id, memberId, episode?.payer_id ?? null]))[0] ?? null, null) : undefined,
    list('claim', [{ field: 'status', op: 'eq', value: 'rejected' }]),
    episode ? caseDocuments(ctx, episode) : [], list('allergy', []), list('medication', [{ field: 'status', op: 'eq', value: 'active' }]),
  ]);
  const [assessment, plan, last] = work ?? [null, null, null]; const stage = episode ? String(episode.stage ?? 'referral') : null; const enrolled = stage === 'enrolled';
  const places: Record<string, PlaceWord> = {}; const say = (place: string, words: string, tone?: PlaceWord['tone']) => { places[place] = tone ? { words, tone } : { words }; };
  const past = (d: unknown) => Boolean(d && day(d)! < today);

  if (assessment && ctx.can('form_response.view') && ((rules?.planClocks && enrolled) || assessment.state !== 'none')) {
    const due = enrolled && past(episode!.assessment_due); const words = { done: 'Done', review: 'In review', returned: 'Returned', signed: 'Signed', draft: assessment.toSign ? 'To sign' : 'In progress', none: 'Not started' }[assessment.state];
    say('assessments', words, assessment.state === 'done' ? undefined : due ? 'late' : ['returned', 'draft'].includes(assessment.state) ? 'new' : undefined);
  }
  if (plan && ctx.can('care_plan.view') && ((rules?.planClocks && enrolled) || plan.state !== 'none')) {
    const words = { done: 'Active', review: 'In review', returned: 'Returned', signed: 'Signed', draft: 'Draft', none: 'Not started' }[plan.state];
    say('care-plan', words, plan.state === 'done' ? undefined : enrolled && past(episode!.care_plan_due) ? 'late' : ['returned', 'draft'].includes(plan.state) ? 'new' : undefined);
  }
  // One place holds notes, contacts and messages, so one word says what waits most there: a late contact, an unread message, a draft, else the last contact.
  const open = episode && stage !== 'closed'; const lateContact = Boolean(open && past(episode!.next_contact_due) && (!last || last < day(episode!.next_contact_due)!));
  if (lateContact) say('notes', 'Late', 'late'); else if (waiting?.n) say('notes', `${waiting.n} new`, 'new'); else if (drafts?.n) say('notes', count(drafts.n, 'draft'), 'new'); else if (open && last) say('notes', last === today ? 'Today' : short(last, today));
  if (lateTasks?.n) say('tasks', `${lateTasks.n} late`, 'late'); else if (tasks?.n) say('tasks', String(tasks.n));
  if (referrals?.n) say('referrals', `${referrals.n} open`);
  if (visit?.rows[0]) { const on = day(await agencyDay(ctx, visit.rows[0].start_at))!; say('visits', on === today ? 'Today' : short(on, today), on === today ? 'new' : undefined); }
  // “No known allergies” is an entry of its own: with nothing at all on file nobody has asked.
  if (allergies && !allergies.n) say('health', 'To fill in', 'warn');
  if (meds?.n) say('medicines', String(meds.n));
  if (results?.n) say('orders', count(results.n, 'new result'), 'new'); else if (orders?.n) say('orders', `${orders.n} open`);
  const asks = !episode || Boolean(rules && await asksCoverage(query, ctx.agency.id, rules, episode.payer_id));
  if (coverage !== undefined) { if (coverage) say('coverage', coverage.active === true ? 'Active' : coverage.active === false ? 'Not active' : 'Unclear', coverage.active === true ? undefined : 'late'); else if (asks) say('coverage', 'Not checked', 'warn'); }
  const live = auths?.rows.find((a) => ['approved', 'partial'].includes(String(a.status)) && (!a.end_date || day(a.end_date)! >= today)); const pending = auths?.rows.find((a) => ['submitted', 'pended'].includes(String(a.status))); const ended = auths?.rows.find((a) => a.status === 'expired' || (['approved', 'partial'].includes(String(a.status)) && past(a.end_date)));
  if (live) { const ends = day(live.end_date); if (ends && ends <= addDays(today, 60)) say('authorization', `Until ${short(ends, today)}`, 'warn'); else say('authorization', 'Approved'); }
  else if (pending) say('authorization', 'Sent'); else if (auths?.rows.some((a) => a.status === 'denied')) say('authorization', 'Denied', 'late'); else if (ended && enrolled) say('authorization', 'Ended', 'late'); else if (auths && episode && rules?.ecm && enrolled) say('authorization', 'None', 'warn');
  if (claims?.n) say('charges', `${claims.n} rejected`, 'late');
  const missing = documents.filter((d) => d.state === 'missing' || d.state === 'expired').length; if (missing) say('documents', `${missing} missing`, 'warn');

  // The way through the program, only for one that asks for an assessment and a plan (ECM). A step a person may not open stays as words without what is in it.
  const path: PathStep[] = [];
  if (episode && rules?.planClocks && stage !== 'closed') {
    const agreed = episode.engagement_status === 'accepted' || Boolean(episode.enrolled_on); const covered = coverage === undefined ? Boolean(live || episode.enrolled_on) : coverage?.active === true && (!auths || Boolean(live) || !rules.ecm);
    const add = (key: string, title: string, done: boolean, note: string | null, place: string, part?: string) => path.push({ key, title, note, state: done ? 'done' : 'todo', place, ...(part ? { part } : {}) });
    add('reached', 'Reached and agreed', agreed, agreed ? (day(episode.engagement_status_date) ? `Agreed ${short(day(episode.engagement_status_date)!, today)}` : null) : last ? `Last try ${short(last, today)}` : 'Nobody has reached them yet', 'notes');
    add('covered', 'Coverage and authorization', covered, coverage === null ? 'Coverage not checked yet' : coverage && coverage.active !== true ? 'Coverage needs a look' : live?.end_date ? `Authorized until ${short(day(live.end_date)!, today)}` : pending ? 'Sent to the plan' : auths && !live && rules.ecm ? 'No authorization yet' : null, coverage === null || (coverage && coverage.active !== true) ? 'coverage' : 'authorization');
    add('enrolled', 'Enrolled', Boolean(episode.enrolled_on), day(episode.enrolled_on) ? `Since ${short(day(episode.enrolled_on)!, today)}` : null, 'story');
    add('assessed', 'Assessment', assessment!.state === 'done', assessment!.state === 'done' ? (assessment!.on ? `Signed ${short(assessment!.on, today)}` : null) : due(episode.assessment_due, today) ?? (assessment!.state === 'none' ? null : places.assessments?.words ?? null), 'assessments');
    add('planned', 'Care plan', plan!.state === 'done', plan!.state === 'done' ? (plan!.on ? `Approved ${short(plan!.on, today)}` : null) : due(episode.care_plan_due, today), 'care-plan');
    const fresh = enrolled && Boolean(last && last.slice(0, 7) === today.slice(0, 7)); add('monthly', 'Contact every month', fresh, last ? `Last ${last === today ? 'today' : short(last, today)}${episode.next_contact_due && !fresh ? `, next by ${short(day(episode.next_contact_due)!, today)}` : ''}` : 'None yet', 'notes');
    const now = path.find((p) => p.state === 'todo'); if (now) now.state = 'now';
  }
  return { places, path };
}
const due = (on: unknown, today: string) => { const d = day(on); return d ? `${d < today ? 'Was due' : 'Due'} ${short(d, today)}` : null; };
/** The day of a moment, on the agency's clock. */
async function agencyDay(ctx: Ctx, at: unknown): Promise<string | null> { return (await query<{ on: string }>(`select agency_day($1, $2::timestamptz)::text as on`, [ctx.agency.id, at]))[0]?.on ?? null; }

defineAction({
  name: 'get_member_places', title: 'See how each part of a member’s record stands', effect: 'read', permission: ['member.view'],
  description: 'For one member: a word on each part of the record (late tasks, a draft assessment, coverage, missing documents) and the steps of the program from the first contact to the monthly one, with what is done and what is next.',
  input: z.object({ member_id: z.uuid().describe('The member.'), episode_id: z.uuid().optional().describe('One of the member’s cases. Without it, the open one.') }),
  run: async (ctx, input) => memberPlaces(ctx, input.member_id, input.episode_id),
});
