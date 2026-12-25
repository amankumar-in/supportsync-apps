// One contact log (flow phase 3: c_plan, c_attempt, c_log). Every attempt to reach a member is an outreach attempt
// record, whichever screen it is logged from: quick capture, the Activity box on the member, or a text or email that
// really went out from the Inbox. The record drives the outreach count, the clocks, the workflow and billing, so a
// call is never written in one place and missing from another.
import { hasAgreed } from './engagement.js';
import { addDays, agencyDay, agencyToday, dayIn, todayAt } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../platform/actions.js';
import { listWords, picklistOptions } from '../../platform/engine.js';
import { mayBeTold } from '../portal/service.js';
import { consentGap } from '../members/contact-use.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { createRecord, getRecord, onRecordEvent, updateRecord, listRecords, openSql } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { openReview } from '../clinical/common.js';
import { notify } from '../messaging/notify.js';
import { onDelivered } from '../messaging/sender.js';
import { systemCtx } from '../workflow/store.js';
import { codeFor } from './closing-reasons.js';
import { rulesFor } from './program-rules.js';
import { attemptCountsSql, outreachMade, outreachNeeds, outreachRule } from '../programs/outreach.js';

/** Outcomes of an attempt in which somebody spoke with the member or with who speaks for them. */
export const REACHED = ['reached', 'reached_helper', 'booked'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** The case a contact counts for: one this person works on, so that work in one program never lands on another program's case (PROG-038). */
async function openCase(ctx: Ctx, memberId: string) {
  const agencyId = ctx.agency.id; const params: unknown[] = [agencyId, memberId];
  const [episode] = await query<RecordRow>(
    `select e.* from o_episode e where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and ${openSql(ctx, 'episode', 'e.id', (v) => `$${params.push(v)}`)} order by (e.stage in ('referral', 'outreach')) desc, e.created_at desc limit 1`, params);
  const [referral] = episode?.referral_id ? [] : await query<{ id: string }>(
    `select id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('new', 'in_review', 'waiting') and coalesce(direction, 'in') <> 'out' order by received_at desc limit 1`, [agencyId, memberId]);
  return { episode: episode ?? null, referralId: (episode?.referral_id as string | null) ?? referral?.id ?? null };
}

/** Whether "unable to reach" can be proposed for a case (flow c_d3, c_utr), and if not, what is still needed. */
async function unableToReach(agencyId: string, episode: RecordRow | null) {
  if (!episode || String(episode.stage) !== 'outreach') return { applies: false, eligible: false, needs: [] as string[], review: null as null | { id: string; status: string; comment: string | null; decided_at: unknown } };
  const [review] = await query<{ id: string; status: string; comment: string | null; decided_at: unknown }>(
    `select id, status, comment, decided_at from o_review_item where agency_id = $1 and episode_id = $2 and type = 'unable_to_reach' and deleted_at is null order by created_at desc limit 1`, [agencyId, episode.id]);
  // Only the plan's own minimum is counted; a program without one needs at least one attempt.
  const needs = outreachNeeds(await outreachRule(query, agencyId, episode, await todayAt(query, agencyId)), await outreachMade(query, agencyId, String(episode.id)));
  if (hasAgreed(episode)) needs.push('nothing: the member agreed to take part');
  return { applies: true, eligible: needs.length === 0 && review?.status !== 'pending', needs, review: review ?? null };
}

/** Each helper with what staff may tell them (MEMB-049). */
async function withSharing<T extends { id?: unknown }>(ctx: Ctx, memberId: string, helpers: T[]) {
  const told = await mayBeTold(ctx, memberId);
  return helpers.map((h) => ({ ...h, may_be_told: told.get(String(h.id)) ?? null }));
}

/** Proposes "unable to reach" to the supervisor, with the attempts as the evidence. Nothing closes until they decide. */
export async function proposeUnableToReach(ctx: Ctx, memberId: string, note: string, early?: string | null) {
  if (!ctx.can('outreach_attempt.create')) throw forbidden('Your role cannot propose this.');
  await getRecord(ctx, 'member', memberId);
  const { episode } = await openCase(ctx, memberId);
  const state = await unableToReach(ctx.agency.id, episode);
  if (!episode || !state.applies) throw badRequest('“Unable to reach” is proposed for a member in outreach.');
  if (state.review?.status === 'pending') throw badRequest('A proposal is already waiting for the supervisor.');
  // Before the minimum, only with the reason for proposing early; never for a member who agreed (MEMB-196).
  if (state.needs.length && (!early?.trim() || state.needs.some((n) => n.startsWith('nothing')))) throw badRequest(`Not yet. Still needed: ${state.needs.join('; ')}. To propose it anyway, explain why it can’t wait.`);
  if (!note.trim()) throw badRequest('Describe what was tried and why more attempts wouldn’t help.');
  const attempts = await query<{ attempted_at: Date; method: string; outcome: string; outcome_own: string | null; contact_used: string | null }>(
    `select attempted_at, method, outcome, outcome_own, contact_used from o_outreach_attempt o where agency_id = $1 and episode_id = $2 and ${attemptCountsSql('o')} order by attempted_at`, [ctx.agency.id, episode.id]);
  const words = await listWords(ctx.agency.id);
  const review = await openReview(ctx, {
    object: 'episode', record_id: String(episode.id), type: 'unable_to_reach', member_id: memberId, episode_id: String(episode.id),
    summary: `Unable to reach after ${count(attempts.length, 'attempt')}: ${note.trim()}${state.needs.length ? ` Proposed before the minimum (${state.needs.join('; ')}): ${early!.trim()}` : ''}`.slice(0, 480),
    checklist: attempts.map((a) => ({ label: `${agencyDay(ctx, a.attempted_at)} ${words('outreach_method', a.method)}: ${words('outreach_outcome', a.outcome_own ?? a.outcome)}${a.contact_used ? ` (${a.contact_used})` : ''}`, done: true })),
  });
  return { reviewId: review.id };
}

/** What a person needs in front of them before they try to reach a member (c_plan): how and when it is safe to make
 *  contact, the numbers on file, what has been tried, and when the next attempt is due. */
export async function contactContext(ctx: Ctx, memberId: string) {
  const member = await getRecord(ctx, 'member', memberId);
  const { episode, referralId } = await openCase(ctx, memberId);
  const helpers = ctx.can('member_contact.view') ? await query<{ id: string; first_name: string | null; last_name: string | null; relationship: string | null; phone: string | null; may_discuss: boolean | null; language: string | null }>(
    `select id, first_name, last_name, relationship, phone, may_discuss, language from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null and revoked_on is null order by is_emergency desc nulls last, created_at`, [ctx.agency.id, memberId]) : [];
  const attempts = ctx.can('outreach_attempt.view') ? await query<{ id: string; attempted_at: Date; method: string; outcome: string; staff_id: string | null; duration_minutes: number | null; comment: string | null; next_attempt_on: string | null; contact_used: string | null; source: string | null }>(
    `select id, attempted_at, method, outcome, outcome_own, staff_id, duration_minutes, comment, to_char(next_attempt_on, 'YYYY-MM-DD') as next_attempt_on, contact_used, source, consent_exception, corrects_id from o_outreach_attempt
      where agency_id = $1 and member_id = $2 and deleted_at is null order by attempted_at desc limit 25`, [ctx.agency.id, memberId]) : [];
  const next = attempts.find((a) => a.next_attempt_on)?.next_attempt_on ?? null;
  const cautions: string[] = [];
  if (member.safety_hold) cautions.push('A safety hold is on this member. Check the safety notes before any contact, and do not leave messages.');
  // How to reach them, as staff wrote it on the chart: it is read where the call is made.
  const notes = ctx.can('sticky_note.view') ? (await listRecords(ctx, 'sticky_note', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 })).records.filter((n) => n.category === 'contact' && (!n.show_until || String(n.show_until).slice(0, 10) >= agencyToday(ctx))).map((n) => String(n.text)) : [];
  if (member.interpreter_needed) cautions.push('The member needs an interpreter.');
  if (member.date_of_death) cautions.push('The member is recorded as deceased.');
  return {
    member: {
      id: member.id, name: [member.preferred_name || member.first_name, member.last_name].filter(Boolean).join(' '), phone: member.phone ?? null, phone_alt: member.phone_alt ?? null, email: member.email ?? null,
      language: member.spoken_language ?? null, best_time: member.best_time ?? null, preferred_contact: member.preferred_contact ?? null,
      ok_voicemail: (member.ok_voicemail as boolean | null) ?? null, ok_text: (member.ok_text as boolean | null) ?? null, ok_email: (member.ok_email as boolean | null) ?? null, ok_mail: (member.ok_mail as boolean | null) ?? null,
      text_gap: (await consentGap(ctx.agency.id, member, 'text', null))?.why ?? null, email_gap: (await consentGap(ctx.agency.id, member, 'email', null))?.why ?? null,
      phone_no_calls: member.phone_no_calls === true, phone_alt_no_calls: member.phone_alt_no_calls === true, phone_alt_ok_voicemail: (member.phone_alt_ok_voicemail as boolean | null) ?? null, quiet_start: member.quiet_start ?? null, quiet_end: member.quiet_end ?? null, no_fixed_address: member.no_fixed_address === true, location_notes: member.location_notes ?? null, mail_returned_on: member.mail_returned_on ?? null, location_times: member.location_times ?? null, location_ask_for: member.location_ask_for ?? null, safety_hold: member.safety_hold === true,
    },
    notes, cautions, helpers: await withSharing(ctx, memberId, helpers),
    episode: episode ? { agreed: hasAgreed(episode), id: episode.id, number: episode.number, stage: episode.stage, attempts: Number(episode.outreach_attempts ?? 0), required: episode.outreach_attempts_required ?? null, in_person: Number(episode.outreach_in_person ?? 0), minimum_met: episode.outreach_minimum_met === true, started: day(episode.outreach_started_on), last_contact_on: day(episode.last_contact_on), engagement_status: episode.engagement_status ?? null } : null,
    referralId, attempts, nextAttemptOn: next, unableToReach: await unableToReach(ctx.agency.id, episode), cadence: episode ? await outreachRule(query, ctx.agency.id, episode, agencyToday(ctx)) : null, today: agencyToday(ctx), canLog: ctx.can('outreach_attempt.create'),
    startable: await (await import('../programs/from-contact.js')).startable(ctx, memberId),
  };
}

export interface ContactInput {
  /** Programs to start a referral to, from a contact in person, and why. */
  startPrograms?: string[] | null; startReason?: string | null;
  tookPlace?: 'in_person' | 'phone' | 'electronic' | null; method: string; outcome: string; attemptedAt?: string | null; minutes?: number | null; contactUsed?: string | null; comment?: string | null; nextAttemptOn?: string | null; placeOfService?: string | null; mobileTeam?: boolean | null;
  source?: string; messageId?: string | null; staffId?: string | null;
  /** Why a contact was made a way the member had not agreed to. */
  consentException?: string | null;
  /** When the member was reached before enrollment: did they agree to take part? */
  agreed?: 'yes' | 'not_yet' | null;
  /** Who agreed (MEMB-204), a value of “participation_basis”. An adult agrees for themselves unless said otherwise. */
  consentBasis?: string | null;
  /** For a decline: who decided, and whether they want to hear about other programs. */
  declinedBy?: 'member' | 'representative' | null;
  declinedContactId?: string | null;
  wantsOtherPrograms?: boolean | null;
  /** The attempt this one corrects. The original stays on record beside it. */
  correctsId?: string | null;
}

/** Logs one attempt to reach a member on their open case. Returns the attempt and what should happen next. */
export async function logContact(ctx: Ctx, memberId: string, input: ContactInput, options: { system?: boolean } = {}) {
  if (!options.system && !ctx.can('outreach_attempt.create')) throw forbidden('Your role cannot log contact attempts.');
  const member = await getRecord(ctx, 'member', memberId, { system: options.system });
  const at = input.attemptedAt ? new Date(input.attemptedAt) : now();
  if (Number.isNaN(at.getTime()) || at.getTime() > now().getTime() + 5 * 60_000) throw badRequest('The time of the attempt cannot be in the future.');
  if (input.nextAttemptOn && input.nextAttemptOn < dayIn(ctx.agency.timezone, at)) throw badRequest('The next attempt cannot be before this one.');
  if (input.method === 'mass') throw badRequest('A mass mailing or bulk text is not an attempt to reach one member. Send it from Broadcasts.');
  // An outcome the agency added is kept under its own name and counts as the built-in one it was added as (COMM-224).
  const chosen = (await picklistOptions(ctx.agency.id, 'outreach_outcome')).find((o) => o.value === input.outcome);
  const own = chosen?.counts_as ? input.outcome : null; if (chosen?.counts_as) input = { ...input, outcome: chosen.counts_as };
  if (input.outcome === 'declined' && !input.comment?.trim()) throw badRequest('Write the reason the member gave for declining.');
  // What the Inbox sent has passed the sending rules already. A contact made by hand against the member's answers is recorded with its reason (MEMB-187).
  const gap = options.system ? null : await consentGap(ctx.agency.id, member, input.method, input.outcome);
  if (gap && !input.consentException?.trim()) throw fieldError('consent_exception', `${gap.why} If this contact did happen, explain why.`);
  if (input.startPrograms?.length && !['in_person', 'street'].includes(input.method)) throw badRequest('A referral is started here from a contact in person.');
  const { episode, referralId } = await openCase(ctx, memberId);
  // The program's spacing between attempts gives the next date when the person names none (MEMB-193).
  const cadence = episode ? await outreachRule(query, ctx.agency.id, episode, agencyToday(ctx)) : null;
  const born = String(member.date_of_birth ?? '').slice(0, 10); const today = agencyToday(ctx);
  const adult = born ? born <= `${Number(today.slice(0, 4)) - 18}${today.slice(4)}` : null;
  const basis = input.agreed === 'yes' ? input.consentBasis ?? (adult === false ? null : 'adult_self') : null;
  if (input.agreed === 'yes' && !basis) throw fieldError('consent_basis', 'This member is under 18. Enter who consented.');
  if (adult === false && basis === 'adult_self') throw fieldError('consent_basis', 'This member is under 18. Choose the law that lets them consent, or who consents for them.');
  if (adult === true && basis === 'minor_self') throw fieldError('consent_basis', 'This member is 18 or older.');
  const attempt = await createRecord(ctx, 'outreach_attempt', {
    member_id: memberId, episode_id: episode?.id ?? null, referral_id: referralId, attempted_at: at.toISOString(), method: input.method, outcome_own: own, took_place: input.method === 'collateral' ? input.tookPlace ?? null : null, outcome: input.outcome,
    duration_minutes: input.minutes ?? null, contact_used: input.contactUsed?.trim() || null, comment: input.comment?.trim() || null, next_attempt_on: input.nextAttemptOn ?? (cadence?.spacing ? addDays(dayIn(ctx.agency.timezone, at), cadence.spacing) : null),
    consent_exception: gap ? input.consentException!.trim() : null,
    place_of_service: input.placeOfService ?? null, mobile_team: input.method === 'in_person' || input.method === 'street' ? input.mobileTeam ?? false : null, staff_id: input.staffId ?? ctx.user.id, source: input.source ?? 'quick_capture', message_id: input.messageId ?? null, corrects_id: input.correctsId ?? null,
    declined_by: input.declinedBy ?? (input.outcome === 'declined' ? 'member' : null), declined_contact_id: input.declinedContactId ?? null, wants_other_programs: input.wantsOtherPrograms ?? null,
  }, { system: true });
  // “Do not call me” is kept on the number that was called, at once: every place that shows the number then says so.
  if (input.outcome === 'do_not_call') {
    const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10); const other = Boolean(digits(member.phone_alt)) && digits(input.contactUsed) === digits(member.phone_alt);
    await updateRecord(ctx, 'member', memberId, { [other ? 'phone_alt_no_calls' : 'phone_no_calls']: true }, { system: true, reason: 'The member asked not to be called (recorded with the contact)' });
  }
  const stage = String(episode?.stage ?? '');
  const reached = REACHED.includes(input.outcome);
  const next: Array<{ label: string; path: string }> = [];
  // The member's answer is recorded with the contact that got it: the case shows Accepted from that day, in the member's words through the comment.
  if (reached && episode && ['referral', 'outreach'].includes(stage) && input.agreed === 'yes' && !hasAgreed(episode)) {
    await updateRecord(ctx, 'episode', String(episode.id), { engagement_status: 'accepted', engagement_status_date: dayIn(ctx.agency.timezone, at), consent_basis: basis }, { system: true, reason: 'The member agreed to take part (recorded with the contact)' });
    next.push({ label: 'Record the consent', path: `/o/member/${memberId}?group=documents&tab=chart-consents` });
  } else if (reached && episode && ['referral', 'outreach'].includes(stage) && !hasAgreed(episode)) next.push({ label: 'Record whether the member agreed', path: `/o/member/${memberId}?contact=1` });
  if (reached && episode && stage === 'enrolled') next.push({ label: 'Write the note for this contact', path: `/notes/new?member=${memberId}&episode=${String(episode.id)}` });
  if (input.outcome === 'declined' && episode && ['referral', 'outreach'].includes(stage)) next.push({ label: 'Continue closing the case', path: `/closing/${String(episode.id)}` });
  if (input.outcome === 'wrong_number') next.push({ label: 'Correct the member’s phone number', path: `/o/member/${memberId}?edit=1` });
  if (input.outcome === 'deceased') next.push({ label: 'Record the date of death', path: `/o/member/${memberId}?edit=1` });
  // From a contact in the field, a referral to another program (PROG-177).
  if (input.startPrograms?.length && !options.system) for (const r of await (await import('../programs/from-contact.js')).startFromContact(ctx, member, input.startPrograms, input.startReason?.trim() || null)) next.push({ label: `Referral ${r.number} to ${r.program}`, path: `/referrals/${r.id}` });
  return { attempt, next, episodeId: episode?.id ?? null };
}

let installed = false;
/** A text or email that really left for one member counts as an attempt to reach them while they are in outreach. */
export function installContactLog(): void {
  if (installed) return;
  installed = true;
  // The supervisor's decision on an "unable to reach" proposal (flow c_sup): approval starts the closing with the DHCS
  // reason; a return goes back to the person who proposed it as a task with what was asked.
  onRecordEvent(async (event) => {
    if (event.object !== 'review_item' || event.type !== 'updated' || event.record.type !== 'unable_to_reach' || !event.changes.status || !event.record.episode_id) return;
    const { ctx, record } = event;
    const who = String(record.requested_by ?? '');
    if (record.status === 'approved') {
      await updateRecord(ctx, 'episode', String(record.episode_id), { stage: 'closing', closure_reason: codeFor((await rulesFor(query, ctx.agency.id, (await getRecord(ctx, 'episode', String(record.episode_id), { system: true })).program_id)).type, 'unreachable') }, { system: true, reason: 'Unable to reach, approved by the supervisor' });
      // The closing starts with that decision already on record; the rest of its steps follow on the closing page.
      await (await import('./closing.js')).startDecided(ctx, String(record.episode_id), { from: 'The supervisor approved “unable to reach”', why: `Unable to reach after the plan’s minimum outreach.${record.comment ? ` ${String(record.comment)}` : ''}`, means: 'unreachable' });
      if (who) await notify(ctx.agency.id, who, { event: 'outreach.unable_to_reach', kind: 'info', title: 'Unable to reach was approved', body: 'Closing has started on the case. Finish the closing steps.', link: `/closing/${String(record.episode_id)}` });
    } else if (record.status === 'returned' && who) {
      await createRecord(ctx, 'task', { subject: 'Contact the member again: your supervisor wants more tries before the case closes', short: 'Contact the member again', description: String(record.comment ?? ''), assignee_id: who, member_id: record.member_id ?? null, episode_id: record.episode_id, due_date: addDays(agencyToday(ctx), 2), priority: 'high', status: 'open' }, { system: true });
    }
  });
  onDelivered(async (event) => {
    // Nothing is counted for a bulk send (DHCS: a mass text or email is not outreach), a system message, or a message
    // that did not leave because the channel is not connected.
    if (!event.memberId || event.broadcast || event.simulated || event.kind !== 'conversation') return;
    const { episode } = await openCase(await systemCtx(event.agencyId), event.memberId);
    if (!episode || !['referral', 'outreach'].includes(String(episode.stage))) return;
    if (event.messageId && (await openTags('messages', () => query(`select 1 from o_outreach_attempt where agency_id = $1 and message_id = $2 and deleted_at is null limit 1`, [event.agencyId, event.messageId]))).length) return;
    const ctx = await systemCtx(event.agencyId);
    await logContact(ctx, event.memberId, { method: event.channel === 'sms' ? 'text' : 'email', outcome: 'left_message', contactUsed: event.address, comment: 'Sent from the Inbox.', source: 'message', messageId: event.messageId, staffId: event.userId }, { system: true });
  });
}
