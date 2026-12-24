// Contact details a member sent and staff have not verified yet. One waits per member; a later change is added to it.
// Precedent: MyChart, where a demographic change goes to registration staff to accept before the chart carries it.
import { securityMail } from './security-mail.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import { updateRecord } from '../../platform/engine.js';
import { closeTask } from '../clinical/common.js';
import { sendToPerson } from '../messaging/send.js';
import { logEvent, type View } from './service.js';

export const CHANGE_WORDS: Record<string, string> = { phone: 'Phone', email: 'Email', street: 'Street', unit: 'Unit', city: 'City', state: 'State', zip: 'ZIP code', mailing_street: 'Mailing street', mailing_unit: 'Mailing unit', mailing_city: 'Mailing city', mailing_state: 'Mailing state', mailing_zip: 'Mailing ZIP code' };
export interface PendingChange { id: string; fields: Array<{ field: string; label: string; now: string | null; sent: string | null }>; at: Date }

const waiting = async (agencyId: string, memberId: string) => (await query<{ id: string; patch: Record<string, string | null>; updated_at: Date }>(`select id, patch, updated_at from portal_change where agency_id = $1 and member_id = $2 and status = 'pending'`, [agencyId, memberId]))[0] ?? null;

/** What the member sees: what is being checked, and why the last one was not made (for a month). */
export async function checking(agencyId: string, memberId: string): Promise<{ patch: Record<string, string | null>; declined: string | null }> {
  const [last] = await query<{ status: string; reason: string | null }>(`select status, reason from portal_change where agency_id = $1 and member_id = $2 and updated_at > $3 order by updated_at desc limit 1`, [agencyId, memberId, new Date(now().getTime() - 30 * 86_400_000)]);
  return { patch: (await waiting(agencyId, memberId))?.patch ?? {}, declined: last?.status === 'declined' ? last.reason : null };
}

export async function holdChange(view: View, patch: Record<string, string | null>): Promise<string> {
  const [row] = await query<{ id: string }>(`insert into portal_change (agency_id, member_id, account_id, patch, created_at, updated_at) values ($1, $2, $3, $4, $5, $5)
    on conflict (agency_id, member_id) where status = 'pending' do update set patch = portal_change.patch || excluded.patch, updated_at = excluded.updated_at returning id`, [view.agency.id, view.member.id, view.account?.id ?? null, JSON.stringify(patch), now()]);
  return row!.id;
}

export const shown = (field: string, value: string | null) => (field === 'phone' && value ? value.replace(/^(\+1)?(\d{3})(\d{3})(\d{4})$/, '($2) $3-$4') : value);

const CHANGED = { en: 'Your contact details were changed', es: 'Se cambiaron sus datos de contacto' };
/** Tells the phone or email on the record, before it is replaced, that it is being changed (PORT-038, COMP-164). Call it while the record still has the old one. The way that changes is told
 *  first; when the rules do not let it, the other one is. */
export async function warnOldContact(agencyId: string, memberId: string, changed: Array<'phone' | 'email'> = ['phone', 'email'], account = true): Promise<boolean> {
  const tell = (channel: 'sms' | 'email' | 'either') => sendToPerson({ agencyId, userId: null, to: { memberId }, channel, use: account ? 'security_notice' : 'contact_notice', beforeItChanges: true,
    subject: CHANGED, mail: securityMail(CHANGED, { en: 'The phone number or email address on your account was changed.', es: 'Se cambió el teléfono o el correo electrónico de su cuenta.' }),
    words: { en: 'Your contact details were changed. If this was not you, please call us.', es: 'Se cambiaron sus datos de contacto. Si no fue usted, llámenos.' } }).then((r) => r.sent).catch((error: unknown) => { logFailure('Contact change notice')(error); return false; });
  if (changed.length > 1) return tell('either');
  return (await tell(changed[0] === 'email' ? 'email' : 'sms')) || (account ? tell('either') : false);
}

/** For staff: each new value beside what the record says now. */
export async function pendingChange(agencyId: string, memberId: string): Promise<PendingChange | null> {
  const change = await waiting(agencyId, memberId);
  if (!change) return null;
  const [record] = await query<Record<string, string | null>>(`select ${Object.keys(CHANGE_WORDS).join(', ')} from o_member where agency_id = $1 and id = $2`, [agencyId, memberId]);
  return { id: change.id, at: change.updated_at, fields: Object.entries(change.patch).filter(([field]) => field in CHANGE_WORDS).map(([field, sent]) => ({ field, label: CHANGE_WORDS[field]!, now: shown(field, record?.[field] ?? null), sent: shown(field, sent) })) };
}

export async function decideChange(ctx: Ctx, memberId: string, changeId: string, action: 'verify' | 'decline', reason: string | null, noNotice: string | null = null) {
  const change = await waiting(ctx.agency.id, memberId);
  if (!change || change.id !== changeId) throw notFound('Change');
  const why = (reason ?? '').trim().slice(0, 500);
  if (action === 'decline' && !why) throw badRequest('Reason is required. The member will see it.');
  // The phone or email on the record is told before it is replaced (PORT-038). Staff leave it untold only by writing why that would put the member in danger.
  const contact = action === 'verify' && Boolean(change.patch.phone !== undefined || change.patch.email !== undefined);
  const untold = contact ? (noNotice ?? '').trim().slice(0, 500) : '';
  let notTold = false;
  if (contact && !untold) {
    notTold = !(await warnOldContact(ctx.agency.id, memberId, (['phone', 'email'] as const).filter((k) => change.patch[k] !== undefined)));
  }
  // The member sent it while signed in, so the identity check is the sign-in (PORT-037).
  if (action === 'verify') await updateRecord(ctx, 'member', memberId, { ...change.patch, contact_checked: 'member_sent_it' }, { reason: 'Sent by the member in the member website and verified' });
  await query(`update portal_change set status = $3, reason = $4, decided_by_name = $5, decided_at = $6, updated_at = $6 where id = $1 and agency_id = $2`, [change.id, ctx.agency.id, action === 'verify' ? 'verified' : 'declined', why || null, ctx.user.name, now()]);
  await closeTask(ctx, `portal_change:${change.id}`);
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: `change_${action}`, detail: { id: change.id, ...(untold ? { old_contact_not_told: untold } : notTold ? { old_contact_not_told: 'Blocked by sending rules' } : {}) } });
  return { ok: true, not_told: notTold };
}
