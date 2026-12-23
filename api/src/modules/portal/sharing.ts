// Staff choose what a member sees in Documents (PORT-149, PORT-153): a letter, a notice or any file on their record. The member is
// told in neutral words that something is there (PORT-150). Precedent: sharing a letter to MyChart from the chart.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import { getDocument } from '../documents/files.js';
import { sendToPerson } from '../messaging/send.js';
import { logEvent } from './service.js';

/** What a member may be shown: finished files. A blank form or a draft nobody checked is not. */
const SHAREABLE = ['file', 'generated', 'form_final', 'signed', 'record_copy'];

export async function staffDocuments(ctx: Ctx, memberId: string) {
  const rows = await query<{ id: string; name: string; kind: string; sensitive: boolean; created_at: Date; shared_at: Date | null; viewed_at: Date | null; shared_by_name: string | null }>(
    `select d.id, d.name, d.kind, d.created_at, coalesce(d.sensitive, false) as sensitive, s.shared_at, s.viewed_at, s.shared_by_name from o_document d
       left join portal_share s on s.agency_id = d.agency_id and s.kind = 'document' and s.ref_id = d.id and s.member_id = d.member_id
      where d.agency_id = $1 and d.member_id = $2 and d.deleted_at is null and d.kind = any($3::text[]) order by s.shared_at desc nulls last, d.created_at desc limit 200`, [ctx.agency.id, memberId, SHAREABLE]);
  // Only what this person may open themselves is offered or listed.
  const open = await Promise.all(rows.map((r) => getDocument(ctx, r.id).then(() => true).catch(() => false)));
  return { documents: rows.filter((_, i) => open[i]) };
}

export async function shareDocument(ctx: Ctx, memberId: string, documentId: string) {
  const doc = await getDocument(ctx, documentId);
  if (doc.member_id !== memberId) throw notFound('Document');
  if (!SHAREABLE.includes(doc.kind as string)) throw badRequest('This is not a finished file. Finish it first, then share it.');
  const added = await query(`insert into portal_share (agency_id, member_id, kind, ref_id, shared_by, shared_by_name, shared_at) values ($1,$2,'document',$3,$4,$5,$6) on conflict (agency_id, member_id, kind, ref_id) do nothing returning id`,
    [ctx.agency.id, memberId, documentId, ctx.user.id, ctx.user.name, now()]);
  if (!added.length) return { shared: true, told: false, reasons: [] as string[] };
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'document_shared', detail: { document: documentId } });
  let told = false; let reasons: string[] = [];
  const [account] = await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and status = 'active' limit 1`, [ctx.agency.id, memberId]);
  const [assisted] = account ? [] : await query(`select 1 from o_member where agency_id = $1 and id = $2 and staff_assisted = true`, [ctx.agency.id, memberId]);
  if (!account && !assisted) reasons = ['The member has no account on the member website yet.'];
  else {
    try {
      const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId }, channel: 'either', use: 'member_notice', event: 'document', tell: 'a new document', about: { object: 'member', id: memberId }, key: `document:${documentId}`, page: { item: `/documents/${documentId}`, section: '/documents' } });
      told = answer.sent; if (!answer.sent) reasons = answer.reasons;
    } catch (error) { logFailure('Member website: the document notice was not sent')(error); reasons = ['The notice could not be sent. Tell the member another way.']; }
  }
  return { shared: true, told, reasons };
}

export async function unshareDocument(ctx: Ctx, memberId: string, documentId: string) {
  const gone = await query(`delete from portal_share where agency_id = $1 and member_id = $2 and kind = 'document' and ref_id = $3 returning id`, [ctx.agency.id, memberId, documentId]);
  if (!gone.length) throw notFound('Shared document');
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'document_unshared', detail: { document: documentId } });
  return { ok: true };
}
