// One release, one record of its dates. The custody stay owns the dates; the transition of care is how the care team hears of it and follows up. Whichever is entered first makes the
// other, so staff never type a release twice and the first meeting is asked for once.
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';

const SYS = { system: true } as const; const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
export const CUSTODY_TYPES = ['incarceration', 'custody_release'];
/** Two entries this close together are the same event told twice. */
const NEAR = 30; const RECENT = 60;

/** The stay behind a transition into or out of custody. Without one it is opened from what the transition says; an open stay takes the release date. */
export async function stayOf(ctx: Ctx, event: RecordRow): Promise<RecordRow | null> {
  const type = String(event.type); if (!CUSTODY_TYPES.includes(type)) return null; if (event.custody_stay_id) return getRecord(ctx, 'custody_stay', String(event.custody_stay_id), SYS);
  const today = agencyToday(ctx); const on = day(event.admit_date) ?? day(event.learned_on) ?? today; if (on < addDays(today, -RECENT)) return null; const out = type === 'custody_release';
  const [near] = await query<{ id: string; status: string; booked_on: string | null }>(
    `select s.id, s.status, to_char(s.booked_on, 'YYYY-MM-DD') as booked_on from o_custody_stay s where s.agency_id = $1 and s.member_id = $2 and s.deleted_at is null and (s.status = 'in_custody' or abs($3::date - (case when $4 then s.released_on else s.booked_on end)) <= ${NEAR})
       and not exists (select 1 from o_transition_event t where t.custody_stay_id = s.id and t.type = $5 and t.deleted_at is null) order by (s.status = 'in_custody') desc, s.created_at desc limit 1`, [ctx.agency.id, event.member_id, on, out, type]);
  const reason = `From transition ${String(event.number)}`; const link = (id: string) => updateRecord(ctx, 'transition_event', event.id, { custody_stay_id: id }, { ...SYS, reason: 'Linked to the custody stay' });
  if (near) {
    await link(near.id); if (!out || near.status !== 'in_custody') return getRecord(ctx, 'custody_stay', near.id, SYS);
    // A day that lies ahead is an expected release, and one before the entry date is left for a person.
    if (on > today) return updateRecord(ctx, 'custody_stay', near.id, { expected_release_on: on }, { ...SYS, reason }); if (near.booked_on && on < near.booked_on) return getRecord(ctx, 'custody_stay', near.id, SYS);
    return updateRecord(ctx, 'custody_stay', near.id, { released_on: on }, { ...SYS, reason });
  }
  const dates = !out ? { status: 'in_custody', booked_on: event.admit_date ? on : null } : on > today ? { status: 'in_custody', expected_release_on: on } : { status: 'released', released_on: on };
  const stay = await createRecord(ctx, 'custody_stay', { member_id: event.member_id, episode_id: event.episode_id ?? null, ...dates, facility_name: String(event.facility ?? '').trim() || 'Not recorded', facility_type: 'unknown', source: String(event.source_detail ?? '').trim() || reason, owner_user_id: event.owner_user_id ?? null, backup_user_id: event.backup_user_id ?? null }, { ...SYS, reason });
  await link(stay.id); return stay;
}

/** The transition of a stay: made when it is missing, and moved when the stay's date is corrected. */
export async function transitionsOf(ctx: Ctx, stay: RecordRow): Promise<void> {
  const today = agencyToday(ctx); const [ongoing] = await query<{ id: string; early: boolean }>(`select e.id, p.type in ('prerelease', 'reentry') as early from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' order by (p.type in ('prerelease', 'reentry')), e.created_at desc limit 1`, [ctx.agency.id, stay.member_id]);
  const one = async (type: string, on: string | null, make: boolean) => {
    const [had] = await query<{ id: string; on: string | null }>(
      `select id, to_char(admit_date, 'YYYY-MM-DD') as on from o_transition_event where agency_id = $1 and member_id = $2 and type = $3 and deleted_at is null and (custody_stay_id = $4 or (custody_stay_id is null and abs(coalesce(admit_date, learned_on) - $5::date) <= ${NEAR})) order by (custody_stay_id = $4) desc nulls last, created_at desc limit 1`, [ctx.agency.id, stay.member_id, type, stay.id, on ?? today]);
    if (had) { const [row] = await query(`select 1 from o_transition_event where id = $1 and custody_stay_id = $2`, [had.id, stay.id]); const moved = on && had.on !== on; if (!row || moved) await updateRecord(ctx, 'transition_event', had.id, { custody_stay_id: stay.id, ...(moved ? { admit_date: on } : {}) }, { ...SYS, reason: `From custody stay ${String(stay.number)}` }); return; }
    if (make) await createRecord(ctx, 'transition_event', { member_id: stay.member_id, episode_id: ongoing?.id ?? null, type, admit_date: on, facility: stay.facility_name ?? null, source: 'staff', source_detail: stay.source ?? null, owner_user_id: stay.owner_user_id ?? null, backup_user_id: stay.backup_user_id ?? null, custody_stay_id: stay.id }, { ...SYS, reason: `From custody stay ${String(stay.number)}` });
  };
  const booked = day(stay.booked_on); const released = day(stay.released_on); const recent = addDays(today, -RECENT);
  // Entering custody is news for a case that was open in the community, not for one that began with the release in mind.
  if (stay.status === 'in_custody') await one('incarceration', booked, Boolean(ongoing && !ongoing.early) && (!booked || booked >= recent));
  if (stay.status === 'released' && released) await one('custody_release', released, released >= recent);
}
