// From a placement request to the end of a placement. Matching and the call log follow Binti; the child's side (authority,
// moves, siblings) follows Streamline SmartCare. A move closes one placement and opens the next on the same day, through the
// same matching, so a child is never in two homes and never unplaced on the record by mistake.
import { query } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, bool, date, pick, text, user } from '../../objects/helpers.js';
import { closeTask, createTask, notify, supervisorOf, sysCreate, sysUpdate } from '../clinical/common.js';
import type { Ask } from '../compliance/flow.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { addRequirement, day, HOME, manages, openBlocks, peopleOf, requirementsOf, rulesFor, taskKey, type FosterStep } from './homes.js';
import { ageOn, dueDate, matchHome, updateWindow, type ChildFacts, type HomeFacts, type Match } from './rules.js';
import { fosterSettings, supervisorFor } from './settings.js';
import { openTags } from '../../db/scope.js';

export const REQUEST = 'foster_request'; export const PLACEMENT = 'foster_placement'; const OFFER = 'foster_offer';
export const requestPath = (id: string) => `/foster-care/requests/${id}`; export const placementPath = (id: string) => `/foster-care/placements/${id}`;
const past = { max: 0 } as const;
const memberOf = async (ctx: Ctx, id: unknown) => (await query<Record<string, unknown>>(`select id, number, date_of_birth::text as date_of_birth, sex_at_birth, gender_identity, spoken_language, county from o_member where id = $1 and agency_id = $2`, [id, ctx.agency.id]))[0]!;
export const nextBusinessDay = async (ctx: Ctx, n = 1) => addBusinessDays(agencyToday(ctx), n, (await agencySetup(ctx.agency.id)).calendar);
const task = (ctx: Ctx, object: string, r: Record<string, unknown> & { id: string }, step: string, subject: string, who: unknown, due: string | null, priority = 'normal') => (who ? createTask(ctx, { subject, assignee_id: String(who), due_date: due, member_id: (r.member_id as string) ?? null, episode_id: (r.episode_id as string) ?? null, source: 'Foster care', source_key: `${object}:${r.id}:${step}`, priority }) : null);

/** A child in care has one open foster care episode. It is opened with the first request and closed from the case, as any other. */
export async function ensureEpisode(ctx: Ctx, memberId: string, workerId: string): Promise<string> {
  const s = await fosterSettings(ctx.agency.id); if (!s.program_id) throw badRequest('Foster care has no program. Turn foster care on again in Admin.');
  const [open] = await query<{ id: string }>(`select e.id from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and p.type = 'foster' and coalesce(e.stage, 'referral') <> 'closed' order by e.created_at desc limit 1`, [ctx.agency.id, memberId]);
  if (open) return open.id;
  const made = await sysCreate(ctx, 'episode', { member_id: memberId, program_id: s.program_id, stage: 'referral', care_manager_id: workerId }); await (await import('../casework/engine.js')).handCase(ctx, made, workerId); return made.id;
}

export async function onRequest(ctx: Ctx, r: RecordRow): Promise<void> {
  const episode_id = await ensureEpisode(ctx, String(r.member_id), String(r.worker_id));
  if (!r.episode_id) await sysUpdate(ctx, REQUEST, r.id, { episode_id });
  await task(ctx, REQUEST, { ...r, episode_id }, 'match', `Find a home for placement request ${r.number}`, r.worker_id, day(r.needed_by), r.urgency === 'planned' ? 'normal' : 'urgent');
}

// ---------- Matching ----------
export const strings = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
async function childFacts(ctx: Ctx, r: RecordRow): Promise<ChildFacts & { member_id: string; siblings: string[] }> {
  const m = await memberOf(ctx, r.member_id); const needed = day(r.needed_by) ?? agencyToday(ctx);
  const siblings = await query<{ sibling_id: string | null; keep_together: boolean | null }>(`select sibling_id, keep_together from o_foster_sibling where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, r.member_id]);
  const gender = String(m.gender_identity ?? '') ; const sex = String(m.sex_at_birth ?? '');
  const is = (v: string) => (/non.?binary/.test(v) ? 'nonbinary' : /female|woman|girl/.test(v) ? 'female' : /male|man|boy/.test(v) ? 'male' : null);
  return { member_id: String(r.member_id), siblings: siblings.map((x) => x.sibling_id).filter((x): x is string => Boolean(x)), age: ageOn(String(m.date_of_birth), needed), gender: is(gender) ?? is(sex), language: (m.spoken_language as string) ?? null, needs: strings(r.needs), county: (m.county as string) ?? null, school_district: (r.school_district as string) ?? null,
    no_pets: r.no_pets === true, no_smoking: r.no_smoking === true, no_other_children: r.no_other_children === true, urgency: String(r.urgency), needed_by: needed, keep_with: siblings.filter((x) => x.keep_together).length };
}
async function homeFacts(ctx: Ctx, r: RecordRow, siblings: string[], only?: string): Promise<HomeFacts[]> {
  const today = agencyToday(ctx);
  const homes = await query<Record<string, unknown> & { id: string }>(`select h.*, h.on_hold_until::text as on_hold_until, h.update_due::text as update_due from o_foster_home h where h.agency_id = $1 and h.deleted_at is null and ($2::uuid is null or h.id = $2) and h.status in ('applicant','submitted','approved','inactive')`, [ctx.agency.id, only ?? null]);
  const placed = await openTags('capacity', () => query<{ home_id: string; member_id: string; status: string }>(`select home_id, member_id, status from o_foster_placement where agency_id = $1 and deleted_at is null and status in ('planned','placed')`, [ctx.agency.id]));
  // A bed another home has said yes to is not open for this child.
  const held = await openTags('capacity', () => query<{ home_id: string }>(`select o.home_id from o_foster_offer o join o_foster_request q on q.id = o.request_id where o.agency_id = $1 and o.deleted_at is null and o.status = 'accepted' and q.status = 'accepted' and q.id <> $2`, [ctx.agency.id, r.id]));
  const declined = await query<{ home_id: string }>(`select home_id from o_foster_offer where agency_id = $1 and request_id = $2 and deleted_at is null and status = 'declined'`, [ctx.agency.id, r.id]);
  const needs = await query<{ home_id: string; name: string; blocks: boolean | null; status: string; due_on: string | null; rule: string; person: string | null }>(`select r.home_id, r.name, r.blocks, r.status, r.due_on::text as due_on, r.rule, concat_ws(' ', p.first_name, p.last_name) as person from o_foster_requirement r left join o_foster_person p on p.id = r.person_id where r.agency_id = $1 and r.deleted_at is null and r.placement_id is null and r.home_id is not null and r.status in ('needed','failed')`, [ctx.agency.id]);
  const threats = await query<{ home_id: string }>(`select home_id from o_foster_plan where agency_id = $1 and deleted_at is null and status in ('open','review') and immediate`, [ctx.agency.id]);
  const kids = await query<{ home_id: string; n: number }>(`select home_id, count(*)::int as n from o_foster_person where agency_id = $1 and deleted_at is null and role = 'child' and (left_on is null or left_on > $2::date) group by 1`, [ctx.agency.id, today]);
  const mine = r.from_placement_id ? (await openTags('capacity', () => query<{ home_id: string }>(`select home_id from o_foster_placement where id = $1`, [r.from_placement_id])))[0]?.home_id : null;
  return homes.map((h) => {
    const here = placed.filter((p) => p.home_id === h.id);
    const open = needs.filter((n) => n.home_id === h.id);
    return {
      id: h.id, name: String(h.name), status: String(h.status), home_type: String(h.home_type), capacity: h.capacity === null ? null : Number(h.capacity), placed: here.length, held: held.filter((x) => x.home_id === h.id).length, placed_member_ids: here.map((p) => p.member_id),
      blockers: [...(h.status === 'applicant' ? [] : open.filter((n) => (n.blocks || n.status === 'failed') && !n.rule.startsWith('update:')).map((n) => `${n.name} needed${n.person ? ` for ${n.person}` : ''}`)), ...(threats.some((t) => t.home_id === h.id) ? ['Open corrective action plan for an immediate threat'] : [])],
      county: (h.county as string) ?? null, school_district: (h.school_district as string) ?? null, min_age: h.min_age === null ? null : Number(h.min_age), max_age: h.max_age === null ? null : Number(h.max_age), genders: strings(h.genders), languages: strings(h.languages), needs_accepted: strings(h.needs_accepted),
      siblings_max: h.siblings_max === null ? null : Number(h.siblings_max), emergency: h.emergency === true, pets: h.pets === true, smokers: h.smokers === true, other_children: kids.find((k) => k.home_id === h.id)?.n ?? 0, on_hold_until: h.on_hold_until as string | null, hold_reason: h.hold_reason as string | null, specific_child: h.specific_child === true,
      approval_closes: h.update_due ? updateWindow(String(h.update_due)).closes : null, declined: declined.some((d) => d.home_id === h.id), sibling_here: here.some((p) => siblings.includes(p.member_id)), is_current: mine === h.id, last_ended: null,
    };
  });
}
async function labels(ctx: Ctx): Promise<(list: string, value: string) => string> {
  const lists = await Promise.all(['foster_need', 'foster_gender', 'language'].map(async (k) => [k, await picklistOptions(ctx.agency.id, k)] as const));
  return (list, value) => lists.find(([k]) => k === list)?.[1].find((o) => o.value === value)?.label ?? value;
}
export async function matchesFor(ctx: Ctx, r: RecordRow, only?: string): Promise<Match[]> {
  const child = await childFacts(ctx, r); const label = await labels(ctx);
  return (await homeFacts(ctx, r, child.siblings, only)).map((h) => matchHome(h, child, label)).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}
export const offersOf = (ctx: Ctx, requestId: string) => query<{ id: string; home_id: string; home: string; status: string; asked_at: Date; asked_by_name: string | null; answered_at: Date | null; decline_reason: string | null; conflicts: string | null; override_reason: string | null; note: string | null }>(
  `select o.id, o.home_id, h.name as home, o.status, o.asked_at, u.name as asked_by_name, o.answered_at, o.decline_reason, o.conflicts, o.override_reason, o.note from o_foster_offer o join o_foster_home h on h.id = o.home_id left join "user" u on u.id = o.asked_by where o.agency_id = $1 and o.request_id = $2 and o.deleted_at is null order by o.asked_at desc`, [ctx.agency.id, requestId]);

const workable = (ctx: Ctx) => { if (!ctx.can('foster_request.edit')) throw forbidden('Your role cannot work on placement requests.'); };
/** Asks a home. A stop refuses whoever asks; a conflict needs a supervisor and a reason. */
export async function askHome(ctx: Ctx, requestId: string, homeId: string, reason: string | null): Promise<void> {
  workable(ctx); const r = await getRecord(ctx, REQUEST, requestId); if (r.status !== 'open') throw conflict('This request is closed.');
  const [m] = await matchesFor(ctx, r, homeId); if (!m) throw badRequest('Choose a home of this agency.');
  if (m.stops.length) throw badRequest(`This home cannot take the child: ${m.stops.join('; ')}.`);
  if (m.conflicts.length && !manages(ctx)) throw forbidden(`A supervisor must decide on this home: ${m.conflicts.join('; ')}.`);
  if (m.conflicts.length && !reason) throw badRequest('Reason is required.');
  if ((await offersOf(ctx, requestId)).some((o) => o.home_id === homeId && ['asked', 'accepted'].includes(o.status))) throw conflict('This home was already asked.');
  await sysCreate(ctx, OFFER, { request_id: requestId, member_id: r.member_id, home_id: homeId, status: 'asked', asked_at: now().toISOString(), asked_by: ctx.user.id, conflicts: m.conflicts.join('\n') || null, override_reason: reason });
}
export async function answerOffer(ctx: Ctx, offerId: string, v: { status: 'accepted' | 'declined' | 'withdrawn'; decline_reason: string | null; note: string | null }): Promise<string> {
  workable(ctx); const o = await getRecord(ctx, OFFER, offerId); const r = await getRecord(ctx, REQUEST, String(o.request_id));
  if (!['open', 'accepted'].includes(String(r.status))) throw conflict('This request is closed.');
  if (o.status !== 'asked' && !(o.status === 'accepted' && v.status !== 'accepted')) throw conflict('This answer is already recorded.');
  if (v.status === 'declined' && !v.decline_reason) throw badRequest('Decline reason is required.');
  if (v.status === 'accepted') {
    if (r.status === 'accepted') throw conflict('Another home already accepted. Withdraw it first.');
    const [m] = await matchesFor(ctx, r, String(o.home_id)); if (m?.stops.length) throw badRequest(`This home can no longer take the child: ${m.stops.join('; ')}.`);
  }
  await sysUpdate(ctx, OFFER, offerId, { ...v, answered_at: now().toISOString() });
  if (v.status === 'accepted') await sysUpdate(ctx, REQUEST, r.id, { status: 'accepted' }); else if (o.status === 'accepted') await sysUpdate(ctx, REQUEST, r.id, { status: 'open' });
  return r.id;
}

// ---------- Request steps ----------
async function withdrawOffers(ctx: Ctx, requestId: string, except?: string) { for (const o of await offersOf(ctx, requestId)) if (o.id !== except && o.status === 'asked') await sysUpdate(ctx, OFFER, o.id, { status: 'withdrawn', answered_at: now().toISOString() }); }
export const requestSteps: FosterStep[] = [
  {
    key: 'place', label: 'Place', primary: true, open: (r, ctx) => r.status === 'accepted' && ctx.can('foster_placement.create'),
    asks: async (r, ctx) => {
      const since = await approvedSince(ctx, (await offersOf(ctx, r.id)).find((o) => o.status === 'accepted')?.home_id);
      const prior = r.from_placement_id ? await getRecord(ctx, PLACEMENT, String(r.from_placement_id), { system: true }) : null;
      return [
        { ...date('start_on', 'Start date', { required: true }), initial: since && since > day(r.needed_by)! ? since : day(r.needed_by) }, { ...user('worker_id', 'Social worker', { required: true }), initial: r.worker_id }, { ...pick('authority', 'Placement authority', 'foster_authority', { required: true }), initial: prior?.authority }, { ...date('authority_on', 'Authority date', { required: true, ...past }), initial: day(prior?.authority_on) }, bool('authority_later', 'The authority was given after the start date'),
        { ...text('court_case', 'Court case number'), initial: prior?.court_case }, { ...text('representative', 'Authorized representative', { required: true, help: 'The person or agency that can sign for the child.' }), initial: prior?.representative }, { ...pick('goal', 'Permanency goal', 'foster_goal'), initial: prior?.goal },
        { ...bool('use_address', 'Use the home’s address as the member’s address'), initial: true },
      ] as Ask[];
    },
    run: async (ctx, r, v) => {
      const offer = (await offersOf(ctx, r.id)).find((o) => o.status === 'accepted'); if (!offer) throw badRequest('Record a home’s acceptance first.');
      const start = String(v.start_on); const today = agencyToday(ctx);
      const [m] = await matchesFor(ctx, { ...r, needed_by: start }, offer.home_id); if (m?.stops.length) throw badRequest(`This home can no longer take the child: ${m.stops.join('; ')}.`);
      await assertApprovedBy(ctx, offer.home_id, start);
      if (String(v.authority_on) > start && v.authority_later !== true) throw badRequest('The authority date is after the start date. Correct one of them, or choose Yes for “The authority was given after the start date”.');
      await checkWorker(ctx, String(v.worker_id), r.member_id as string);
      const others = await openTags('capacity', () => query<{ id: string; number: string; start_on: string; end_on: string | null }>(`select id, number, start_on::text as start_on, end_on::text as end_on from o_foster_placement where agency_id = $1 and member_id = $2 and deleted_at is null and status <> 'cancelled'`, [ctx.agency.id, r.member_id]));
      const clash = others.find((o) => o.id !== r.from_placement_id && (!o.end_on || o.end_on > start)); if (clash) throw badRequest(`${clash.number} covers this date. End it first, or start the move from that placement.`);
      const from = others.find((o) => o.id === r.from_placement_id); if (from && start < from.start_on) throw badRequest('The move cannot be before the current placement started.');
      const episode_id = (r.episode_id as string) ?? (await ensureEpisode(ctx, String(r.member_id), String(v.worker_id)));
      const { use_address, authority_later: _later, ...facts } = v; const later = start > today;
      const prior = from ? await getRecord(ctx, PLACEMENT, from.id, { system: true }) : null;
      const carry = prior ? Object.fromEntries(['court', 'attorney', 'state_id', 'concurrent_goal', 'goal_on', 'visit_order', 'iep', 'grade', 'backup_worker_id'].map((k) => [k, prior[k]])) : {};
      const p = await sysCreate(ctx, PLACEMENT, { ...carry, ...facts, member_id: r.member_id, episode_id, request_id: r.id, home_id: offer.home_id, previous_id: r.from_placement_id ?? null, status: 'planned', placing_agency_id: r.placing_agency_id, placing_worker: r.placing_worker, placing_phone: r.placing_phone, placing_email: r.placing_email, external_id: r.external_id, level_of_care: r.level_of_care, school: r.school });
      await withdrawOffers(ctx, r.id, offer.id); await closeTask(ctx, `${REQUEST}:${r.id}:match`);
      if (later) await task(ctx, PLACEMENT, p, 'start', `Confirm the start of placement ${p.number}`, v.worker_id, start, 'high'); else await begin(ctx, p, start, use_address === true, true);
      return { patch: { status: 'placed', closed_on: today, episode_id }, note: `${p.number}, ${offer.home}`, go: placementPath(p.id) };
    },
  },
  { key: 'not_placed', label: 'Close as not placed', open: (r) => ['open', 'accepted'].includes(String(r.status)), asks: () => [pick('not_placed_reason', 'Reason', 'foster_not_placed', { required: true })], run: async (ctx, r, v) => { for (const o of await offersOf(ctx, r.id)) if (['asked', 'accepted'].includes(o.status)) await sysUpdate(ctx, OFFER, o.id, { status: 'withdrawn', answered_at: now().toISOString() }); await closeTask(ctx, `${REQUEST}:${r.id}:match`); return { patch: { status: 'not_placed', not_placed_reason: v.not_placed_reason, closed_on: agencyToday(ctx) } }; } },
  { key: 'reopen', label: 'Reopen', open: (r) => r.status === 'not_placed', run: async (ctx, r) => { const [open] = await query<{ number: string }>(`select number from o_foster_request where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('open','accepted')`, [ctx.agency.id, r.member_id]); if (open) throw badRequest(`${open.number} is already open for this member.`); await task(ctx, REQUEST, r, 'match', `Find a home for placement request ${r.number}`, r.worker_id, day(r.needed_by)); return { patch: { status: 'open', not_placed_reason: null, closed_on: null } }; } },
];
const approvedSince = async (ctx: Ctx, homeId: string | undefined) => (homeId ? (await query<{ on: string | null }>(`select approved_on::text as on from o_foster_home where id = $1 and agency_id = $2`, [homeId, ctx.agency.id]))[0]?.on ?? null : null);
async function assertApprovedBy(ctx: Ctx, homeId: string, start: string): Promise<void> {
  const since = await approvedSince(ctx, homeId); if (since && start < since) throw badRequest(`This home was approved on ${usDay(since)}. A placement cannot start before that.`);
}
async function checkWorker(ctx: Ctx, workerId: string, memberId: string): Promise<void> {
  const s = await fosterSettings(ctx.agency.id);
  const [load] = await openTags('capacity', () => query<{ n: number }>(`select count(distinct member_id)::int as n from o_foster_placement where agency_id = $1 and deleted_at is null and status in ('planned','placed') and worker_id = $2 and member_id <> $3`, [ctx.agency.id, workerId, memberId]));
  if (load!.n >= s.children_per_worker) throw badRequest(`This social worker already has ${count(load!.n, 'child', 'children')}, the most allowed. Choose another social worker.`);
}

// ---------- The start and end of a placement ----------
const NO_ADDRESS = { street: null, unit: null, city: null, state: null, zip: null, county: null };
/** Whether the member's address is still the one of this placement's home. */
const livesThere = async (ctx: Ctx, placementId: string) => (await query(`select 1 from o_foster_placement x join o_foster_home h on h.id = x.home_id join o_member m on m.id = x.member_id where x.id = $1 and x.agency_id = $2 and m.street = h.street and m.zip is not distinct from h.zip`, [placementId, ctx.agency.id])).length > 0;
/** Starts a placement: ends the one before it, opens the case, lists what is due, and gives nobody new access by itself. */
async function begin(ctx: Ctx, p: RecordRow, start: string, useAddress: boolean, fromRequest = false): Promise<void> {
  const s = await fosterSettings(ctx.agency.id); const member = await memberOf(ctx, p.member_id); const home = await getRecord(ctx, HOME, String(p.home_id), { system: true });
  if (p.previous_id) { const old = await getRecord(ctx, PLACEMENT, String(p.previous_id), { system: true }); if (old.status === 'placed') await finishPlacement(ctx, old, { end_on: start, end_reason: 'moved', released_to: 'Another resource family of this agency', representative_told_on: day(old.notice_on) }, `Moved to ${p.number}`); }
  // A planned placement is started by its own step, which writes this line itself.
  const line = { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, step: 'started', label: 'Placement started', note: null };
  await sysUpdate(ctx, PLACEMENT, p.id, { status: 'placed', start_on: start, ...(fromRequest ? { steps: [line] } : {}) }, 'Placement started');
  await closeTask(ctx, `${PLACEMENT}:${p.id}:start`);
  // After a move the former home's address never stays, also when the new one is not to be used.
  const former = p.previous_id && !(useAddress && home.street) && (await livesThere(ctx, String(p.previous_id)));
  const address = useAddress && home.street ? { street: home.street, unit: home.unit ?? null, city: home.city, state: home.state, zip: home.zip, county: home.county, no_fixed_address: false } : former ? NO_ADDRESS : {};
  await sysUpdate(ctx, 'member', String(p.member_id), { status: 'active', ...address }, `Placement ${p.number} started`);
  if (p.episode_id) { const [e] = await query<{ stage: string | null }>(`select stage from o_episode where id = $1`, [p.episode_id]); if (['referral', 'outreach', null].includes(e?.stage ?? null)) await sysUpdate(ctx, 'episode', String(p.episode_id), { stage: 'enrolled', enrolled_on: start, benefit_start: start }, `Placement ${p.number} started`); }
  // The resource parents are contacts of the child. They get no authority to sign and no access to the record by being so.
  for (const person of (await peopleOf(ctx.agency.id, String(p.home_id))).filter((x) => x.role === 'applicant' && !x.left_on)) {
    const [who] = await query<{ first_name: string; last_name: string; phone: string | null; email: string | null }>(`select first_name, last_name, phone, email from o_foster_person where id = $1`, [person.id]);
    await sysCreate(ctx, 'member_contact', { member_id: p.member_id, first_name: who!.first_name, last_name: who!.last_name, phone: who!.phone ?? home.phone ?? null, email: who!.email ?? null, relationship: 'foster_parent', lives_with: true, valid_from: start, notes: `Resource parent, placement ${p.number}. No authority to sign for the member.` });
  }
  const rules = (await rulesFor(ctx.agency.id)).filter((x) => x.scope === 'placement');
  for (const rule of rules) await addRequirement(ctx, rule, { placement_id: p.id, member_id: String(p.member_id), due_on: dueDate(rule, s, start, null), key: `${p.id}:placement:${rule.key}:1` });
  if (p.previous_id) {
    const boss = (await supervisorFor(ctx.agency.id, p.worker_id)) ?? String(p.worker_id);
    await task(ctx, PLACEMENT, p, 'access', `Review who can open the record of ${member.number} after the move`, boss, await nextBusinessDay(ctx), 'high');
    await notify(ctx, boss, 'A foster care item needs your attention', 'Open it to see what is needed.', placementPath(p.id));
  }
  await task(ctx, PLACEMENT, p, 'state', `Enter placement ${p.number} in the state system`, p.worker_id, await nextBusinessDay(ctx));
}

async function finishPlacement(ctx: Ctx, p: RecordRow, v: Record<string, unknown>, why: string): Promise<void> {
  await sysUpdate(ctx, PLACEMENT, p.id, { ...v, status: 'ended' }, why); await afterEnd(ctx, p, String(v.end_on));
}
async function afterEnd(ctx: Ctx, p: RecordRow, end: string): Promise<void> {
  await query(`update o_member_contact set valid_until = $4::date, revoked_on = $4::date, lives_with = false, updated_at = $5, updated_by = $6 where agency_id = $1 and member_id = $2 and deleted_at is null and relationship = 'foster_parent' and revoked_on is null and notes like $3`, [ctx.agency.id, p.member_id, `Resource parent, placement ${p.number}.%`, end, now(), ctx.user.id]);
  // An absence still open ends with the placement.
  await query(`update o_foster_absence set to_on = $3::date, to_at = $3::date::timestamp at time zone $4, updated_at = $5, updated_by = $6 where agency_id = $1 and placement_id = $2 and deleted_at is null and to_at is null`, [ctx.agency.id, p.id, end, ctx.agency.timezone, now(), ctx.user.id]);
  for (const r of await requirementsOf(ctx.agency.id, 'placement_id', p.id)) if (r.status === 'needed') { await sysUpdate(ctx, 'foster_requirement', r.id, { status: 'not_applicable', note: `The placement ended ${usDay(end)}.` }, 'Placement ended'); await closeTask(ctx, taskKey(r.id)); }
}

export const placementSteps: FosterStep[] = [
  {
    key: 'start', label: 'Start placement', primary: true, open: (r, ctx) => r.status === 'planned' && ctx.can('foster_placement.edit'), asks: (r) => [{ ...date('start_on', 'Start date', { required: true, ...past }), initial: day(r.start_on) }, { ...bool('use_address', 'Use the home’s address as the member’s address'), initial: true }],
    run: async (ctx, r, v) => {
      const missing = openBlocks(await requirementsOf(ctx.agency.id, 'home_id', String(r.home_id))); const home = await getRecord(ctx, HOME, String(r.home_id), { system: true });
      if (home.status !== 'approved' || missing.length) throw badRequest(missing.length ? `The home is not ready: ${missing.join('; ')}.` : 'The home is not approved.');
      await assertApprovedBy(ctx, String(r.home_id), String(v.start_on));
      const [clash] = await openTags('capacity', () => query<{ number: string }>(`select number from o_foster_placement where agency_id = $1 and member_id = $2 and id <> $3 and id is distinct from $4 and deleted_at is null and status in ('placed','ended') and (end_on is null or end_on > $5::date)`, [ctx.agency.id, r.member_id, r.id, r.previous_id, v.start_on])); if (clash) throw badRequest(`${clash.number} covers this date.`);
      await begin(ctx, r, String(v.start_on), v.use_address === true); return { note: `Started ${usDay(String(v.start_on))}` };
    },
  },
  {
    key: 'move', label: 'Move to another home', open: (r, ctx) => r.status === 'placed' && ctx.can('foster_request.create'),
    asks: (_r, ctx) => [{ ...pick('urgency', 'Urgency', 'foster_urgency', { required: true }), initial: 'planned' }, { ...date('needed_by', 'Needed by', { required: true }), initial: agencyToday(ctx) }, area('reason', 'Reason for the move', { required: true }), date('notice_on', 'Notice to the authorized representative', { required: true, help: 'The date of the written notice.' }), text('notice_to', 'Notice sent to', { required: true })],
    run: async (ctx, r, v) => {
      const prior = r.request_id ? await getRecord(ctx, REQUEST, String(r.request_id), { system: true }) : null;
      const made = await sysCreate(ctx, REQUEST, { member_id: r.member_id, episode_id: r.episode_id, urgency: v.urgency, received_at: now().toISOString(), needed_by: v.needed_by, reason: v.reason, worker_id: r.worker_id, placing_agency_id: r.placing_agency_id ?? prior?.placing_agency_id, placing_worker: r.placing_worker, placing_phone: r.placing_phone, placing_email: r.placing_email, external_id: r.external_id, level_of_care: r.level_of_care, school: r.school, from_placement_id: r.id,
        ...(prior ? Object.fromEntries(['needs', 'school_district', 'no_pets', 'no_smoking', 'no_other_children', 'indian_child', 'tribe'].map((k) => [k, prior[k]])) : {}) });
      return { patch: { notice_on: v.notice_on, notice_to: v.notice_to, notice_reason: v.reason }, note: v.reason as string, go: requestPath(made.id) };
    },
  },
  {
    key: 'notice', label: 'Record removal notice', open: (r) => r.status === 'placed' && !r.notice_on, asks: (r, ctx) => [{ ...date('notice_on', 'Notice date', { required: true, ...past }), initial: agencyToday(ctx) }, { ...text('notice_to', 'Sent to', { required: true }), initial: r.representative }, area('notice_reason', 'Reason', { required: true }), area('transition_plan', 'Transition plan', { required: true })],
    run: async (_ctx, _r, v) => ({ patch: v, note: v.notice_reason as string }),
  },
  {
    key: 'end', label: 'End placement', open: (r) => r.status === 'placed',
    asks: (r, ctx) => [{ ...date('end_on', 'End date', { required: true, ...past }), initial: agencyToday(ctx) }, { ...pick('end_reason', 'Reason', 'foster_end_reason', { required: true }), choices: ENDS }, text('released_to', 'Released to', { required: true, visibleWhen: { field: 'end_reason', in: RELEASED } }), text('released_relationship', 'Relationship', { required: true, visibleWhen: { field: 'end_reason', in: RELEASED } }), ...released([text('released_street', 'Street', { required: true }), text('released_unit', 'Apartment or unit'), text('released_city', 'City', { required: true }), pick('released_state', 'State', 'us_state', { required: true }), text('released_zip', 'ZIP code', { required: true, format: 'zip' }), pick('released_county', 'County', 'county_ca')]), { ...date('representative_told_on', 'Authorized representative told', { required: true, ...past }), initial: day(r.notice_on) }, area('end_note', 'Note')],
    run: async (ctx, r, v) => {
      if (String(v.end_on) < day(r.start_on)!) throw badRequest('End date cannot be before the start date.');
      const [q] = await query<{ number: string }>(`select number from o_foster_request where agency_id = $1 and from_placement_id = $2 and deleted_at is null and status in ('open','accepted')`, [ctx.agency.id, r.id]); if (q) throw badRequest(`Close ${q.number} first. It is searching for the next home.`);
      await afterEnd(ctx, r, String(v.end_on));
      const boss = await supervisorOf(ctx, String(r.worker_id), r.episode_id as string | null);
      await task(ctx, PLACEMENT, r, 'state_end', `Enter the end of placement ${r.number} in the state system`, r.worker_id, await nextBusinessDay(ctx));
      await task(ctx, PLACEMENT, r, 'case', `Close the foster care case or open a new placement request after ${r.number}`, r.worker_id, await nextBusinessDay(ctx, 3)); if (boss) await notify(ctx, boss, 'A placement ended', 'Open it to see the details.', placementPath(r.id));
      const { released_street: street, released_unit: unit, released_city: city, released_state: state, released_zip: zip, released_county: county, ...facts } = v;
      // The member lives there from the end date on, so letters go there.
      // Without a new one the former home's address is taken off, as after a move.
      const left = !street && (await livesThere(ctx, r.id));
      if (left) await sysUpdate(ctx, 'member', String(r.member_id), NO_ADDRESS, `Placement ${r.number} ended`);
      if (street) await sysUpdate(ctx, 'member', String(r.member_id), { street, unit: unit ?? null, city, state, zip, county: county ?? null, no_fixed_address: false }, `Placement ${r.number} ended`);
      return { patch: { ...facts, ...(street ? { released_address: [street, unit, city, [state, zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') } : {}), status: 'ended' }, note: (v.end_note as string) ?? null };
    },
  },
  { key: 'cancel', label: 'Cancel placement', danger: true, open: (r) => r.status === 'planned', asks: () => [area('end_note', 'Reason', { required: true })], run: async (ctx, r, v) => { await closeTask(ctx, `${PLACEMENT}:${r.id}:start`); return { patch: { status: 'cancelled', end_note: v.end_note }, note: v.end_note as string }; } },
];
/** A move to another home of this agency has a step of its own, so that the next placement starts on the same day. */
const ENDS = ['reunified', 'relative', 'other_agency', 'adoption', 'guardianship', 'higher_care', 'left_care', 'ran_away', 'detained', 'death', 'other'];
const RELEASED = ['reunified', 'relative', 'other_agency', 'adoption', 'guardianship', 'higher_care', 'left_care', 'detained', 'other'];
function released(asks: Ask[]): Ask[] { return asks.map((a) => ({ ...a, visibleWhen: { field: 'end_reason', in: RELEASED } })); }

/** A child who is away without permission is reported the same day: the task does not wait for anyone inside the agency (PROG-239). */
export async function onAbsence(ctx: Ctx, r: RecordRow): Promise<void> {
  const p = await getRecord(ctx, PLACEMENT, String(r.placement_id), { system: true }); const due = await nextBusinessDay(ctx);
  if (r.type === 'unauthorized') { await task(ctx, 'foster_absence', { ...r, episode_id: p.episode_id }, 'report', `Report the absence in placement ${p.number} to licensing and the placement agency`, p.worker_id, dayIn(ctx.agency.timezone, now()) > due ? agencyToday(ctx) : due, 'urgent'); await task(ctx, 'foster_absence', { ...r, episode_id: p.episode_id }, 'incident', `Write the incident report for the absence in placement ${p.number}`, p.worker_id, agencyToday(ctx), 'urgent'); }
}
