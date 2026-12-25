// Custody and release. Each time in custody is its own record (PROG-179, PROG-186). The meeting dates count from the release date and are review dates with their source, never contract terms
// (PROG-181); the meetings after release are asked for only when the member received pre-release services (PROG-182). A late notice moves nothing back (PROG-183).
import { addDays, todayAt } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { onRecordEvent } from '../../platform/engine.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { isEcmSql } from '../casework/program-rules.js';
import { closeTask, createTask, said, type Said } from '../clinical/common.js';
import { transitionsOf } from './custody-link.js';
import { ruleFor, ruleNumber } from './rules.js';

type Q = HookContext['query'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
/** The case whose rules count after release: an open ECM or reentry case, else any program of the kind. */
async function rulesCase(q: Q, agencyId: string, memberId: unknown): Promise<{ program_id: string; payer_id: string | null; episode_id: string | null; lead: string | null } | null> {
  const [e] = await q<{ program_id: string; payer_id: string | null; episode_id: string; lead: string | null }>(`select e.program_id, e.payer_id, e.id as episode_id, e.care_manager_id as lead from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and ${isEcmSql('p')} order by (p.type = 'reentry') desc, e.created_at desc limit 1`, [agencyId, memberId]);
  if (e) return e; const [p] = await q<{ id: string }>(`select id from o_program where agency_id = $1 and deleted_at is null and type in ('reentry', 'prerelease', 'ecm') order by (type = 'reentry') desc, (type = 'prerelease') desc limit 1`, [agencyId]); return p ? { program_id: p.id, payer_id: null, episode_id: null, lead: null } : null;
}

/** A plan's form may name youth facilities only. A member under 21, or under 26, who leaves a jail or state prison may still meet the state's criteria as a youth or former foster youth: nobody is turned
 *  away and no box is ticked that is not true; the plan says how it wants the referral (PROG-184). */
export function asksPlanAboutYouth(stay: Record<string, unknown>, born: string | null, today: string): boolean {
  if (!born || !['jail', 'prison'].includes(String(stay.facility_type)) || String(stay.plan_instruction ?? '').trim()) return false; const on = day(stay.released_on) ?? day(stay.expected_release_on) ?? today;
  return `${Number(born.slice(0, 4)) + 26}${born.slice(4)}` > on;
}
export async function checkCustody(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const v = { ...(existing ?? {}), ...next } as Record<string, unknown>; const today = await todayAt(ctx.query, ctx.agencyId); const released = day(v.released_on);
  if (!v.facility_id && !String(v.facility_name ?? '').trim()) throw badRequest('Facility is required.');
  if (v.facility_id && !v.facility_name) { const [f] = await ctx.query<{ name: string }>(`select name from o_facility_readiness where id = $1 and agency_id = $2`, [v.facility_id, ctx.agencyId]); next.facility_name = f?.name ?? null; }
  if (released && released > today) throw badRequest('Release date can’t be in the future. Use Expected release date.'); if (released && v.booked_on && released < day(v.booked_on)!) throw badRequest('Release date can’t be before Entry date.');
  if (existing?.released_on && next.released_on === null) throw badRequest('Record each new custody period separately.'); if (existing && existing.status !== 'in_custody' && next.status === 'in_custody') throw badRequest('Record each new custody period separately.');
  if (released && v.status === 'in_custody') next.status = 'released'; if (v.status === 'released' && !released) throw badRequest('Release date is required.');
  const [other] = await ctx.query<{ number: string }>(`select number from o_custody_stay where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'in_custody' and ($3::uuid is null or id <> $3) limit 1`, [ctx.agencyId, v.member_id, existing?.id ?? null]);
  if (other && (next.status ?? v.status) === 'in_custody') throw badRequest(`The member is already recorded as in custody (${other.number}). Record that release or transfer first.`);
  const at = await rulesCase(ctx.query, ctx.agencyId, v.member_id); const days = async (key: string) => (at ? ruleNumber(await ruleFor(ctx.query, ctx.agencyId, at, key, today)) : null);
  const handoff = await days('reentry_handoff_days'); next.handoff_due = v.expected_release_on && !released && handoff !== null ? addDays(day(v.expected_release_on)!, -handoff) : (existing?.handoff_due ?? null);
  // The meetings belong to people who had pre-release services. "Not known" asks the question; it is never taken for no.
  const after = released && v.prerelease_services === 'yes'; const first = await days('reentry_first_meeting_days'); const second = await days('reentry_second_meeting_days');
  next.first_meeting_due = after && first !== null ? addDays(released, first) : null; next.second_meeting_due = after && second !== null ? addDays(released, second) : null;
  const recovery = await days('reentry_notice_recovery_days'); const notice = day(v.notice_received_on);
  next.recovery_due = after && recovery !== null && notice && next.first_meeting_due && notice > String(next.first_meeting_due) ? addDays(notice, recovery) : null;
}

async function followCustody(ctx: Ctx, stay: RecordRow, moved: Record<string, unknown> = {}): Promise<void> {
  const at = await rulesCase(query, ctx.agency.id, stay.member_id); const today = await todayAt(query as Q, ctx.agency.id); const base = { member_id: String(stay.member_id), episode_id: at?.episode_id ?? (stay.episode_id as string | null) ?? null, assignee_id: (stay.owner_user_id as string | null) ?? at?.lead ?? null, source: 'Release from custody', priority: 'high' };
  const key = (step: string) => `custody:${stay.id}:${step}`; 
  // A task carries the real date, late or not, and follows it when the release date moves. Staff may set an earlier day, never a later one.
  const ask = async (step: string, on: boolean, words: Said, due: string | null, field?: string) => {
    if (!on) return closeTask(ctx, key(step)); const { subject, short } = said(words); const task = await createTask(ctx, { ...base, subject, short, due_date: due ?? today, source_key: key(step) }); if (!due) return; const at = day(task.due_date);
    const date = !at || at > due || (field && moved[field]); if (task.subject !== subject || (date && at !== due)) { const { updateRecord } = await import('../../platform/engine.js'); await updateRecord(ctx, 'task', task.id, { subject, short, ...(date ? { due_date: due } : {}) }, { system: true, reason: `From custody stay ${String(stay.number)}` }); }
  };
  const inside = stay.status === 'in_custody'; const released = day(stay.released_on);
  await ask('handoff', inside && Boolean(stay.handoff_due) && !stay.handoff_on, ['Do the warm handoff before release', 'Do the warm handoff'], day(stay.handoff_due), 'handoff_due');
  await ask('prerelease', Boolean(released) && (stay.prerelease_services ?? 'unknown') === 'unknown', ['Find out whether the member received pre-release services', 'Ask about services in custody'], today);
  // One task for the first contact after a release: the meeting when there were pre-release services, else the agency's own contact. The earlier of the two dates counts.
  const contact = released && released >= addDays(today, -60) ? (await import('../clinical/transitions.js')).releaseContact(ctx) : null; const meeting = day(stay.recovery_due) ?? day(stay.first_meeting_due);
  const dues = [meeting, contact ? addDays(released!, contact.days) : null].filter((x): x is string => Boolean(x)).sort(); const spoken = !meeting && dues.length ? await query(`select 1 from o_transition_event where agency_id = $1 and custody_stay_id = $2 and type = 'custody_release' and deleted_at is null and follow_up_done_on is not null`, [ctx.agency.id, stay.id]) : [];
  const words: Said = meeting ? ['Hold the first meeting after release', 'Hold the first meeting'] : [contact?.subject ?? '', 'Contact after release']; await ask('first', dues.length > 0 && !stay.first_meeting_on && !spoken.length, words, dues[0] ?? null);
  await ask('second', Boolean(stay.second_meeting_due) && !stay.second_meeting_on, ['Hold the second meeting and reassess after release', 'Hold the second meeting'], day(stay.second_meeting_due), 'second_meeting_due');
  const [who] = await query<{ born: string | null }>(`select to_char(date_of_birth, 'YYYY-MM-DD') as born from o_member where id = $1`, [stay.member_id]);
  await ask('youth', stay.status !== 'transferred' && asksPlanAboutYouth(stay, who?.born ?? null, today), ['Ask the health plan how to refer a youth or former foster youth who leaves a jail or state prison', 'Ask how to refer a youth'], addDays(today, 2));
  // The case knows it too, so that the member's page and the care team do not ask again.
  if (at?.episode_id && stay.prerelease_services && stay.prerelease_services !== 'unknown') { const { updateRecord, getRecord } = await import('../../platform/engine.js'); const e = await getRecord(ctx, 'episode', at.episode_id, { system: true }); if (e.prerelease_services !== stay.prerelease_services) await updateRecord(ctx, 'episode', at.episode_id, { prerelease_services: stay.prerelease_services }, { system: true, reason: `From custody stay ${String(stay.number)}` }); }
}

/** A signed note of a visit after the release is the meeting: nobody ticks it (the first note, then the next one on a later day). */
async function meetingsFromNote(ctx: Ctx, note: RecordRow): Promise<void> {
  if (!['signed', 'amended'].includes(String(note.status)) || note.member_present === false || ['no_show', 'cancelled', 'failed', 'attempted'].includes(String(note.encounter_status ?? 'completed'))) return; const on = day(note.service_date); if (!on) return;
  const [stay] = await query<{ id: string; released_on: string; first: string | null; second: string | null }>(`select id, to_char(released_on, 'YYYY-MM-DD') as released_on, to_char(first_meeting_on, 'YYYY-MM-DD') as first, to_char(second_meeting_on, 'YYYY-MM-DD') as second from o_custody_stay where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'released' and released_on <= $3::date and released_on >= $3::date - 60 order by released_on desc limit 1`, [ctx.agency.id, note.member_id, on]);
  if (!stay || stay.second) return; const { updateRecord } = await import('../../platform/engine.js');
  if (!stay.first) await updateRecord(ctx, 'custody_stay', stay.id, { first_meeting_on: on }, { system: true, reason: `From note ${String(note.number)}` }); else if (on > stay.first) await updateRecord(ctx, 'custody_stay', stay.id, { second_meeting_on: on }, { system: true, reason: `From note ${String(note.number)}` });
}
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (type === 'deleted') return; if (object === 'custody_stay') { await transitionsOf(ctx, record); await followCustody(ctx, record, changes); }
  // A conversation on the transition's contact log is the contact after release.
  if (object === 'transition_event' && record.custody_stay_id && changes.follow_up_done_on) { const { getRecord } = await import('../../platform/engine.js'); await followCustody(ctx, await getRecord(ctx, 'custody_stay', String(record.custody_stay_id), { system: true })); }
  if (object === 'note' && changes.status) await meetingsFromNote(ctx, record);
});
