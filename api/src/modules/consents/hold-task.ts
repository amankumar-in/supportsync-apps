// A safety hold on a child can leave nobody who may sign. Then one task goes to the supervisor, and it closes by itself when
// somebody may sign or the hold is lifted. Nothing about care, notes or visits waits for it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { onRecordEvent } from '../../platform/engine.js';
import { closeTask, createTask, supervisorOf, todayOf } from '../clinical/common.js';
import { authorityFor, helperProblem, HOLD_WHY, type HelperFacts, type MemberFacts } from '../documents/who-signs.js';

/** Whether a safety hold leaves nobody who may sign for this child. */
export async function nobodyMaySign(agencyId: string, memberId: string, today: string): Promise<boolean> {
  const [member] = await query<MemberFacts>(`select date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent, emancipated_basis, emancipated_on::text as emancipated_on from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [memberId, agencyId]);
  if (!member) return false;
  const authority = authorityFor(member, today);
  if (!authority.held) return false;
  // Every column, so that the fact about the hold is read as soon as the record holds it.
  const rows = await query<Record<string, unknown>>(`select * from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId]);
  const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
  return !rows.some((r) => !helperProblem({ ...r, valid_from: day(r.valid_from), valid_until: day(r.valid_until), revoked_on: day(r.revoked_on), authority_verified_on: day(r.authority_verified_on) } as unknown as HelperFacts, today, authority));
}

export const NOBODY_WORDS = `No one can sign for this member yet: ${HOLD_WHY.charAt(0).toLowerCase()}${HOLD_WHY.slice(1)} Your supervisor has a task to decide who can.`;

async function settle(ctx: Ctx, memberId: string): Promise<void> {
  const key = `consent_hold:${memberId}`;
  if (!(await nobodyMaySign(ctx.agency.id, memberId, todayOf(ctx)))) { await closeTask(ctx, key); return; }
  const [m] = await query<{ who: string | null }>(`select coalesce(care_manager_id, backup_care_manager_id) as who from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agency.id]);
  const assignee = (await supervisorOf(ctx, m?.who ?? ctx.user.id)) ?? m?.who ?? null;
  await createTask(ctx, { subject: 'Decide who can sign for a member with a safety hold', short: 'Decide who can sign', type: 'follow_up', due_date: todayOf(ctx), member_id: memberId, assignee_id: assignee, source: 'Consents', source_key: key,
    description: `${HOLD_WHY} Record the court order or county papers on that person’s record.` });
}

onRecordEvent(async ({ ctx, object, record, changes, type }) => {
  if (object === 'member' && (type === 'created' || changes.safety_hold || changes.date_of_birth || changes.is_minor_consent)) await settle(ctx, record.id);
  else if (object === 'member_contact' && record.member_id) await settle(ctx, String(record.member_id));
});
