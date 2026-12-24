// A second person's approval of a helper's access (MEMB-051, 058), through the agency's one approvals list: the request is on
// the helper's record, whoever checked the proof cannot approve it, and a refusal ends the grant with the reason.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { agencyToday } from '../../lib/agency-date.js';
import { holdersOf } from '../../platform/by-role.js';
import { offOn, outNow } from '../tasks/away.js';
import { decide, fixApprover, onApprovalDecided, recall, submitForApproval, type RequestRow } from '../workflow/approvals.js';

export const GRANT_PROCESS = 'helper_access';
const BODY = { steps: [{ label: 'Check the proof and approve', approver: { type: 'supervisor_of_submitter' } }], lockFields: [] };
const APPROVERS = ['supervisor', 'agency_admin', 'privacy_officer'];
fixApprover(GRANT_PROCESS, APPROVERS);

/** One person may check the proof and approve it only if they may approve at all and nobody else who may is at work now. */
export async function mayDoBoth(ctx: Ctx): Promise<boolean> {
  const all = [...new Set((await holdersOf(ctx.agency.id, APPROVERS)).map((h) => h.user_id))]; if (!all.includes(ctx.user.id)) return false;
  const others = all.filter((id) => id !== ctx.user.id); if (!others.length) return true;
  const off = new Set([...(await outNow(ctx.agency.id, ctx.agency.timezone, others)), ...(await offOn(ctx.agency.id, ctx.agency.timezone, agencyToday(ctx), others))]); return others.every((id) => off.has(id));
}

const pending = async (agencyId: string, contactId: string): Promise<RequestRow | null> => (await query<RequestRow>(
  `select r.* from approval_request r join approval_process p on p.id = r.process_id and p.key = $3 where r.agency_id = $1 and r.record_id = $2 and r.status = 'pending'`, [agencyId, contactId, GRANT_PROCESS]))[0] ?? null;

/** Asks for the approval. An earlier request for the same helper is taken back first: what is approved is what stands now. */
export async function askForApproval(ctx: Ctx, contactId: string, comment: string): Promise<void> {
  await query(`insert into approval_process (agency_id, key, name, description, object, enabled, body, created_at, updated_at)
    select $1, $2, 'Helper access', 'A second person approves what a family member or helper may see.', 'member_contact', true, $3::jsonb, $4, $4
     where not exists (select 1 from approval_process where agency_id = $1 and key = $2)`, [ctx.agency.id, GRANT_PROCESS, JSON.stringify(BODY), now()]);
  await withdrawApproval(ctx, contactId);
  await submitForApproval(ctx, GRANT_PROCESS, contactId, comment);
}

export async function withdrawApproval(ctx: Ctx, contactId: string): Promise<void> {
  const request = await pending(ctx.agency.id, contactId);
  if (request) await recall({ ...ctx, can: () => true }, request.id);
}

/** The Approve button on the member's record decides the same request as the Approvals list. */
export async function approveAsked(ctx: Ctx, contactId: string): Promise<void> {
  const request = await pending(ctx.agency.id, contactId);
  if (!request) throw forbidden('No approval is waiting for this helper.');
  await decide(ctx, request.id, 'approve');
}

/** The helpers whose request the person may decide now. */
export async function mayApprove(ctx: Ctx): Promise<Set<string>> {
  const rows = await query<RequestRow>(`select r.* from approval_request r join approval_process p on p.id = r.process_id and p.key = $2 where r.agency_id = $1 and r.status = 'pending'`, [ctx.agency.id, GRANT_PROCESS]);
  return new Set(rows.filter((r) => r.submitted_by !== ctx.user.id && r.steps[r.current_step]?.approverIds.includes(ctx.user.id)).map((r) => r.record_id));
}

onApprovalDecided(async (ctx, request, processKey, comment) => {
  if (processKey !== GRANT_PROCESS) return;
  if (request.status === 'approved') await query(`update portal_grant set approved_at = $3, approved_by = $4, approved_by_name = $5, updated_at = $3 where agency_id = $1 and contact_id = $2 and revoked_at is null and approved_at is null`, [ctx.agency.id, request.record_id, now(), ctx.user.id, ctx.user.name]);
  // A request taken back leaves the grant waiting; saving it again asks again.
  else if (request.status === 'rejected') await query(`update portal_grant set revoked_at = $3, revoked_by = $4, revoked_by_name = $5, revoked_reason = $6, updated_at = $3 where agency_id = $1 and contact_id = $2 and revoked_at is null and approved_at is null`, [ctx.agency.id, request.record_id, now(), ctx.user.id, ctx.user.name, `Approval refused: ${comment ?? ''}`.slice(0, 500)]);
});
