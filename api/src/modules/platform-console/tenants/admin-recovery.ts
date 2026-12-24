// The only administrator of an agency lost their way in, and nobody there can let them back (PLAT-093). One Operator calls a contact that the agreement names for
// notices, on the number that was on file before, and writes down who confirmed it; a second Operator approves. Only then a code is made, and the old passkeys,
// authenticator app and sign-ins end. The contacts hear of it. Precedent: Okta's recovery of the last super administrator, which goes through named contacts.
import { auth } from '../../../auth/auth.js';
import { handOverLink } from '../../../auth/held-link.js';
import { endAllSessions, resetTwoStep } from '../../../auth/sessions.js';
import { query, transaction } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../../lib/errors.js';
import { audit } from '../../../platform/audit.js';
import { registerDdl } from '../../../platform/ddl.js';
import { newCode } from '../../portal/recovery.js';
import { publicBaseUrl } from '../../scheduling/access.js';
import { queueOutbox } from '../../scheduling/tables.js';
import { consoleAudit, type Operator } from '../access.js';
import { reachesOutside } from '../outside.js';
import { loadAgency } from '../tenant-info.js';

registerDdl(
  `create table if not exists pc_notice_contact (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, title text, phone text not null, email text not null, added_at timestamptz not null, added_by text not null)`,
  `create table if not exists pc_admin_recovery (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, user_name text not null, contact_name text not null, contact_phone text not null, how text not null, reason text not null,
     state text not null default 'asked', asked_at timestamptz not null, asked_by text not null, asked_by_name text not null, decided_at timestamptz, decided_by_name text, declined_reason text)`,
  `create unique index if not exists pc_admin_recovery_one on pc_admin_recovery (agency_id, user_id) where state = 'asked'`,
);

/** How the person was recognized, with the contact on the line. */
export const HOW = { call_with_contact: 'Call with the contact and the administrator', video_with_contact: 'Video call with the contact and the administrator' } as const;
export interface NoticeContact { id: string; name: string; title: string | null; phone: string; email: string; added_at: Date }
export interface AdminRecovery { id: string; user_id: string; user_name: string; contact_name: string; contact_phone: string; how: keyof typeof HOW; reason: string; state: 'asked' | 'approved' | 'declined'; asked_at: Date; asked_by: string; asked_by_name: string; decided_at: Date | null; decided_by_name: string | null; declined_reason: string | null }

const contactsOf = (agencyId: string) => query<NoticeContact>(`select id, name, title, phone, email, added_at from pc_notice_contact where agency_id = $1 order by added_at, name`, [agencyId]);
const ADMIN = `m.status = 'active' and held_permissions(m.agency_id, m.user_id) @> array['setup.users', 'setup.roles']`;
/** The one person who manages users there. With two or more, one lets the other back in, and SupportSync does nothing. */
async function onlyAdmin(agencyId: string): Promise<{ user_id: string; name: string; email: string } | null> {
  const all = await query<{ user_id: string; name: string; email: string }>(`select m.user_id, u.name, u.email from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and ${ADMIN} limit 2`, [agencyId]); return all.length === 1 ? all[0]! : null;
}

export async function recoveryOf(o: Operator, agencyId: string) {
  const admin = await onlyAdmin(agencyId); const rows = await query<AdminRecovery>(`select id, user_id, user_name, contact_name, contact_phone, how, reason, state, asked_at, asked_by, asked_by_name, decided_at, decided_by_name, declined_reason from pc_admin_recovery where agency_id = $1 order by asked_at desc limit 20`, [agencyId]);
  return { contacts: await contactsOf(agencyId), only_admin: admin && { user_id: admin.user_id, name: admin.name }, how: Object.entries(HOW).map(([value, label]) => ({ value, label })), requests: rows.map(({ asked_by, ...r }) => ({ ...r, how: HOW[r.how] ?? r.how, mine: asked_by === o.user.id })) };
}

export async function saveContacts(o: Operator, agencyId: string, list: Array<{ name: string; title?: string | null; phone: string; email: string }>): Promise<void> {
  const a = await loadAgency(agencyId); if ((await query(`select 1 from pc_admin_recovery where agency_id = $1 and state = 'asked'`, [agencyId])).length) throw conflict('A recovery of the administrator is waiting for approval. Decide on it before you change the contacts.');
  const before = await contactsOf(agencyId); const at = now();
  await transaction(async (q) => {
    await q(`delete from pc_notice_contact where agency_id = $1`, [agencyId]);
    // Somebody who stays keeps the day they were put on file: that day says whether the number was there before the call.
    for (const c of list) { const had = before.find((b) => b.name === c.name && b.phone === c.phone && b.email === c.email); await q(`insert into pc_notice_contact (agency_id, name, title, phone, email, added_at, added_by) values ($1,$2,$3,$4,$5,$6,$7)`, [agencyId, c.name, c.title || null, c.phone, c.email.toLowerCase(), had?.added_at ?? at, o.user.name]); }
  });
  await consoleAudit(o, { action: 'tenant.contacts', area: 'tenants', agencyId, summary: `Changed the notice contacts of ${a.name}: ${list.map((c) => c.name).join(', ') || 'none'}.` });
}

export async function askRecovery(o: Operator, agencyId: string, i: { contact_id: string; how: keyof typeof HOW; reason: string }): Promise<{ id: string }> {
  const a = await loadAgency(agencyId); const admin = await onlyAdmin(agencyId); if (!admin) throw badRequest('This agency has another administrator, who can do this in the staff record.');
  const contact = (await contactsOf(agencyId)).find((c) => c.id === i.contact_id); if (!contact) throw badRequest('Contact: choose one of the notice contacts.');
  if (new Date(contact.added_at).getTime() > now().getTime() - 24 * 3_600_000) throw badRequest('This contact was put on file less than a day ago. Use one who was there before, or wait until tomorrow.');
  if (contact.email === admin.email.toLowerCase()) throw badRequest('The contact is the administrator who asks. Choose another contact.');
  const [r] = await query<{ id: string }>(`insert into pc_admin_recovery (agency_id, user_id, user_name, contact_name, contact_phone, how, reason, asked_at, asked_by, asked_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing returning id`, [agencyId, admin.user_id, admin.name, contact.name, contact.phone, i.how, i.reason.trim(), now(), o.user.id, o.user.name]);
  if (!r) throw conflict('A recovery for this administrator is waiting for approval already.');
  await consoleAudit(o, { action: 'admin_recovery.ask', area: 'tenants', agencyId, target: r.id, summary: `Asked to let ${admin.name} of ${a.name} back in. ${contact.name} confirmed who they are.`, reason: i.reason }); return r;
}

export async function decideRecovery(o: Operator, agencyId: string, id: string, i: { approve: boolean; reason?: string | null }): Promise<{ code?: string; url?: string; email?: string }> {
  const a = await loadAgency(agencyId); const [r] = await query<{ state: string; asked_by: string; asked_by_name: string; user_id: string; user_name: string; contact_name: string }>(`select state, asked_by, asked_by_name, user_id, user_name, contact_name from pc_admin_recovery where id = $1 and agency_id = $2`, [id, agencyId]);
  if (!r) throw notFound('Request'); if (r.state !== 'asked') throw conflict('This request was decided already.'); if (i.approve && r.asked_by === o.user.id) throw forbidden('Another Operator must approve the recovery you requested.'); if (!i.approve && !i.reason?.trim()) throw badRequest('Reason is required.');
  if (i.approve && (await onlyAdmin(agencyId))?.user_id !== r.user_id) throw badRequest('This person is no longer the only administrator. Another administrator can let them in.');
  const [done] = await query(`update pc_admin_recovery set state = $2, decided_at = $3, decided_by_name = $4, declined_reason = $5 where id = $1 and state = 'asked' returning id`, [id, i.approve ? 'approved' : 'declined', now(), o.user.name, i.approve ? null : i.reason!.trim()]); if (!done) throw conflict('This request was decided already.');
  if (!i.approve) { await consoleAudit(o, { action: 'admin_recovery.decline', area: 'tenants', agencyId, target: id, summary: `Did not let ${r.user_name} of ${a.name} back in.`, reason: i.reason }); return {}; }
  const [u] = await query<{ email: string }>(`select email from "user" where id = $1`, [r.user_id]); const code = await newCode(r.user_id, agencyId, 'admin', o.user.name, 'operators'); await resetTwoStep(r.user_id); await endAllSessions(r.user_id);
  const outside = await reachesOutside(agencyId, 'email'); const url = outside ? undefined : await handOverLink(r.user_id); if (outside) await auth.api.requestPasswordReset({ body: { email: u!.email, redirectTo: `${publicBaseUrl()}/reset-password` } });
  await inAgency(agencyId, async () => {
    await audit({ agencyId, userId: null, userName: 'SupportSync', action: 'setup', object: 'user', recordId: r.user_id, recordLabel: r.user_name, summary: `SupportSync let the only administrator back in. ${r.contact_name} confirmed who they are. Passkeys, authenticator app and sign-ins ended.` });
    for (const to of new Set([u!.email.toLowerCase(), ...(await contactsOf(agencyId)).map((c) => c.email)])) await queueOutbox({ agencyId, channel: 'email', to, kind: 'admin_recovery', meta: { staff: true, product: true }, at: now(), subject: 'An administrator’s sign-in was reset',
      body: [`SupportSync reset the sign-in of ${r.user_name}, administrator of ${a.name}.`, '', `${r.contact_name} confirmed the request. If you did not expect this, contact SupportSync at once.`].join('\n') });
  });
  await consoleAudit(o, { action: 'admin_recovery.approve', area: 'tenants', agencyId, target: id, summary: `Let ${r.user_name} of ${a.name} back in, as ${r.asked_by_name} requested.` }); return { code, email: u!.email, ...(url ? { url } : {}) };
}
