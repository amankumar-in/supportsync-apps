// What a contact in the field can start: a referral to ECM, to Community Supports, or to community health worker services (PROG-177). Each is an ordinary referral and
// follows the rules of its own program from there. A homeless family goes to a person who decides the population from the whole situation, not from one age.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { createRecord, onRecordEvent } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { ECM_TYPES } from '../casework/program-rules.js';
import { createTask } from '../clinical/common.js';

const TYPES = [...ECM_TYPES.filter((t) => t === 'ecm'), 'cs', 'chw'];
export interface Startable { id: string; name: string; type: string }
/** Active programs of these kinds in which the member has no open case and no open referral. */
export async function startable(ctx: Ctx, memberId: string): Promise<Startable[]> {
  if (!ctx.can('referral.create')) return [];
  return query<Startable>(`select p.id, p.name, p.type from o_program p where p.agency_id = $1 and p.deleted_at is null and coalesce(p.status, 'active') = 'active' and p.type = any($3::text[])
      and not exists (select 1 from o_episode e where e.agency_id = p.agency_id and e.member_id = $2 and e.program_id = p.id and e.deleted_at is null and coalesce(e.stage, '') <> 'closed')
      and not exists (select 1 from o_referral r where r.agency_id = p.agency_id and r.member_id = $2 and r.program_id = p.id and r.deleted_at is null and coalesce(r.direction, 'in') <> 'out' and r.status not in ('converted', 'declined', 'duplicate'))
    order by array_position($3::text[], p.type), p.name`, [ctx.agency.id, memberId, TYPES]);
}
export async function startFromContact(ctx: Ctx, member: RecordRow, programIds: string[], reason: string | null): Promise<Array<{ id: string; number: string; program: string }>> {
  if (!programIds.length) return []; if (!ctx.can('referral.create')) throw forbidden('Your role cannot start referrals.');
  const may = await startable(ctx, String(member.id)); const out: Array<{ id: string; number: string; program: string }> = [];
  const [cover] = await query<{ payer_id: string }>(`select payer_id from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' order by rank nulls last, effective_date desc nulls last limit 1`, [ctx.agency.id, member.id]);
  for (const id of [...new Set(programIds)]) {
    const p = may.find((x) => x.id === id); if (!p) throw badRequest('The member already has an open case or referral in that program.');
    const r = await createRecord(ctx, 'referral', { direction: 'in', status: 'new', program_id: p.id, payer_id: cover?.payer_id ?? null, received_at: now().toISOString(), origin: 'staff_identified', member_id: member.id, person_first_name: member.first_name, person_last_name: member.last_name, person_dob: member.date_of_birth ?? null, person_phone: member.phone ?? null, person_cin: member.cin ?? null, reason: reason || 'Identified by staff during a contact in the field.' });
    out.push({ id: r.id, number: String(r.number), program: p.name });
  }
  return out;
}

/** Homeless, and a child or a household with others: adult and child populations have different criteria, so a supervisor decides (PROG-177). */
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'referral' || (type !== 'created' && type !== 'updated') || !record.member_id || !record.program_id || record.direction === 'out' || !['new', 'in_review'].includes(String(record.status))) return;
  const [m] = await query<{ family: boolean }>(`select (coalesce(m.no_fixed_address, false) or m.housing_status in ('shelter', 'unsheltered', 'vehicle')) and (coalesce(m.household_size, 1) > 1 or m.date_of_birth > agency_day(m.agency_id, $3::timestamptz) - interval '21 years'
        or exists (select 1 from o_member_contact c where c.member_id = m.id and c.agency_id = m.agency_id and c.deleted_at is null and c.lives_with)) as family
      from o_member m join o_program p on p.id = $4 and p.type = any($5::text[]) where m.id = $1 and m.agency_id = $2`, [record.member_id, ctx.agency.id, now(), record.program_id, ECM_TYPES]);
  if (!m?.family) return; const key = `referral:${record.id}:family-population`;
  if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, key])).length) return;
  const [boss] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'supervisor' order by m.created_at limit 1`, [ctx.agency.id]);
  await createTask(ctx, { subject: `Choose the population of focus for referral ${String(record.number)}`, assignee_id: boss?.user_id ?? (record.owner_id as string) ?? null, source: 'Referral', source_key: key, links: { referral_id: record.id }, description: 'A homeless family. Adults, families and children have different criteria. Look at the whole situation, not at one age.' });
});
