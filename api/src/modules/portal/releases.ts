// "Send my records to someone else" (PORT-157): the member says to whom, staff send the release form to sign, and the records go
// only when the signed form is on file. The member sees where it stands. Precedent: MyChart's record release requests.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { closeTask } from '../clinical/common.js';
import { followUp, logEvent, portalCtx, type View } from './service.js';

export interface Release { id: string; member_id: string; recipient: string; contact: string; what: string; purpose: string | null; status: 'asked' | 'form_sent' | 'sent' | 'declined'; reason: string | null; created_at: Date; updated_at: Date; signed: boolean }
/** Signed means a release of information the member signed after asking, still in force. */
const SIGNED = `exists (select 1 from o_consent c where c.agency_id = r.agency_id and c.member_id = r.member_id and c.deleted_at is null and c.type = 'release_of_information' and c.status in ('active', 'expiring') and c.signed_on >= r.created_at::date - 1) as signed`;
const list = (agencyId: string, where: string, params: unknown[]) => query<Release>(`select r.*, ${SIGNED} from portal_release r where r.agency_id = $1 and ${where} order by r.created_at desc limit 200`, [agencyId, ...params]);
export const releaseKey = (id: string) => `portal_release:${id}`;

const own = (view: View) => { if (!view.self) throw forbidden('Only the member can ask for this.'); };

export async function myReleases(view: View) {
  own(view);
  return { releases: (await list(view.agency.id, 'r.member_id = $2', [view.member.id])).map((r) => ({ id: r.id, recipient: r.recipient, what: r.what, asked_on: r.created_at, stage: r.status === 'form_sent' && r.signed ? 'signed' : r.status, reason: r.reason })) };
}

export async function askRelease(view: View, input: { recipient: string; contact: string; what: string; purpose?: string | null }) {
  if (view.preview) throw badRequest('This is a preview. Nothing can be sent.');
  own(view);
  const at = now();
  const [row] = await query<{ id: string }>(`insert into portal_release (agency_id, member_id, account_id, recipient, contact, what, purpose, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$8) returning id`,
    [view.agency.id, view.member.id, view.account?.id ?? null, input.recipient, input.contact, input.what, input.purpose ?? null, at]);
  await followUp(view, 'Send the member a release form for their records', `To: ${input.recipient} (${input.contact}). What: ${input.what}. ${input.purpose ? `Why: ${input.purpose}. ` : ''}Send nothing until the signed release is on file.`, 'follow_up', releaseKey(row!.id));
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'release_asked', detail: { id: row!.id } });
  return { ok: true };
}

export async function staffReleases(agencyId: string, memberId: string | null) {
  return list(agencyId, `r.status in ('asked', 'form_sent') and ($2::uuid is null or r.member_id = $2)`, [memberId]);
}

export async function decideRelease(ctx: Ctx, memberId: string, id: string, action: 'form_sent' | 'sent' | 'declined', reason: string | null) {
  const [row] = await list(ctx.agency.id, 'r.member_id = $2 and r.id = $3', [memberId, id]);
  if (!row) throw notFound('Request');
  if (row.status === 'sent' || row.status === 'declined') throw conflict('This request is already finished.');
  if (action === 'sent' && !row.signed) throw badRequest('There is no signed release of information on file yet. Send nothing until there is.');
  if (action === 'declined' && !reason?.trim()) throw badRequest('Say why. The member sees it.');
  await query(`update portal_release set status = $3, reason = $4, decided_by_name = $5, updated_at = $6 where agency_id = $1 and id = $2`, [ctx.agency.id, id, action, action === 'declined' ? reason!.trim() : null, ctx.user.name, now()]);
  await closeTask(portalCtx(ctx.agency, ctx.user.name, ctx.ip, ctx.user.id), releaseKey(id)).catch(() => undefined);
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: `release_${action}`, detail: { id } });
  return { ok: true };
}
