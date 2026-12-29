// A referrer sees where their referral stands, through a secure link, when the agency allows it (SCRM-070), as Salesforce Health Cloud
// shows a referral's status to the provider who sent it. Only the date, the reference and the status go: never a reason, a diagnosis or a name in full.
// "Unable to reach" and "declined" are different answers. Each send and each opening is kept, and a send about a member is a logged disclosure.
import { emailArrives } from '../messaging/channel.js';
import { button, mailIn, small } from '../messaging/mail.js';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query, queryAs } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { logDisclosure } from '../clinical/consents.js';
import { referralSettings } from '../partners/settings.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { queueOutbox } from '../scheduling/tables.js';
import { crmSettings } from '../crm/settings.js';
import { anyLimit } from '../compliance/limits.js';

registerDdl(`create table if not exists referrer_status_send (
  id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_id uuid not null, sent_to text not null, token_hash text not null,
  sent_by text, sent_at timestamptz not null, expires_at timestamptz not null, opened_at timestamptz)`,
`create index if not exists referrer_status_send_idx on referrer_status_send (agency_id, referral_id, sent_at)`,
`create index if not exists referrer_status_token_idx on referrer_status_send (token_hash)`);

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function referrerStatusWords(r: Record<string, unknown>): string {
  const unreached = r.loop_closure_reason === '3' || /(unable|not able|could not|couldn['’]t) (to )?(be )?(reach|contact)/i.test(String(r.decline_reason ?? ''));
  if (unreached && (r.status === 'declined' || r.loop_closure_reason === '3')) return 'Unable to reach';
  return ({ new: 'Received', in_review: 'Being reviewed', waiting: 'Waiting for information', waitlisted: 'On the waitlist', converted: 'Accepted', declined: 'Declined', duplicate: 'Already on file' } as Record<string, string>)[String(r.status)] ?? 'Being reviewed';
}

async function addressOf(ctx: Ctx, r: RecordRow): Promise<string | null> {
  if (r.referrer_email) return String(r.referrer_email).trim().toLowerCase();
  if (!r.source_contact_id) return null;
  const [c] = await query<{ email: string | null }>(`select email from o_contact where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, r.source_contact_id]);
  return c?.email?.trim().toLowerCase() || null;
}

/** Why a status cannot be sent for this referral, in words, or nothing. */
async function problem(ctx: Ctx, r: RecordRow): Promise<string | null> {
  if (!crmSettings(ctx.agency.settings).referrer_updates) return 'Status updates to referrers are turned off in CRM settings.';
  if (r.direction === 'out') return 'This is a referral your agency sent.';
  const [program] = r.program_id ? await query<{ tagged: boolean }>(`select record_tag is not null as tagged from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, r.program_id]) : [];
  if ((r.sensitive_tags as unknown[] | null)?.length || program?.tagged) return 'This referral is restricted, so its status is not sent.';
  return null;
}

defineAction({
  name: 'get_referrer_updates', title: 'See status updates sent to a referrer', effect: 'read', permission: ['referral.view'], description: 'Whether the status of a referral can be sent to the person who referred, and when it was sent and opened.',
  input: z.object({ referral_id: z.uuid().describe('The incoming referral.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'referral', i.referral_id);
    const sends = await query<{ sent_to: string; sent_at: Date; opened_at: Date | null }>(`select sent_to, sent_at, opened_at from referrer_status_send where agency_id = $1 and referral_id = $2 order by sent_at desc limit 20`, [ctx.agency.id, r.id]);
    const why = await problem(ctx, r); const to = await addressOf(ctx, r);
    return { allowed: !why && Boolean(to), why: why ?? (to ? null : 'No email address is on file for the referrer.'), on: Boolean(crmSettings(ctx.agency.settings).referrer_updates), to, status: referrerStatusWords(r), sends };
  },
});

defineAction({
  name: 'send_referrer_status', title: 'Send a referral status to the referrer', effect: 'final', permission: ['referral.edit'],
  description: 'Emails the person who referred a secure link that shows where their referral stands. The email names nobody.',
  input: z.object({ referral_id: z.uuid().describe('The incoming referral.') }),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'referral', i.referral_id);
    const why = await problem(ctx, r); if (why) throw conflict(why);
    const to = await addressOf(ctx, r); if (!to) throw fieldError('referrer_email', 'No email address is on file for the referrer.');
    const at = now();
    const [recent] = await query<{ n: number }>(`select count(*)::int as n from referrer_status_send where agency_id = $1 and referral_id = $2 and sent_at > $3`, [ctx.agency.id, r.id, new Date(at.getTime() - 3_600_000)]);
    if (recent!.n >= 3) throw badRequest('This was sent three times in the last hour. Try again later.');
    // Sharing rules first: nothing is queued when they say no.
    if (r.member_id) await logDisclosure({ ...ctx, can: (p: string) => p === 'disclosure.create' || ctx.can(p) }, { memberId: String(r.member_id), recipientName: String(r.referrer_name || to), recipientOrganizationId: (r.source_organization_id as string | null) ?? null, purpose: 'care_coordination', categories: ['general_medical'], description: 'Status of the referral, to the person who referred', place: 'Referrer status' });
    const token = randomBytes(24).toString('base64url'); const days = referralSettings(ctx.agency.settings).link_days;
    const expires = new Date(at.getTime() + days * 86_400_000);
    await query(`insert into referrer_status_send (agency_id, referral_id, sent_to, token_hash, sent_by, sent_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7)`, [ctx.agency.id, r.id, to, hash(token), ctx.user.id, at, expires]);
    await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to, kind: 'referrer_status', at, subject: 'An update about your referral', body: mailIn('en', 'An update about your referral', `Thank you for your referral to ${ctx.agency.name}. There is an update on where it stands.`, button('View update', `${publicBaseUrl()}/referral-status/${token}`, true), small(`This link works for ${days} days.`)) });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'send', object: 'referral', recordId: r.id, summary: 'Sent the referral status to the referrer', ip: ctx.ip });
    // Where no email arrives, the link is handed over by hand.
    return await emailArrives(ctx.agency.id) ? { sent_to: to } : { sent_to: to, link: `${publicBaseUrl()}/referral-status/${token}` };
  },
});

/** What the link shows. No sign-in: the long random link is the key, and it expires. */
export async function referrerStatusPage(token: string) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw notFound('Page');
  const [send] = await queryAs<{ id: string; agency_id: string; referral_id: string; expires_at: Date; sent_to: string }>('public', `select id, agency_id, referral_id, expires_at, sent_to from referrer_status_send where token_hash = $1`, [hash(token)]);
  if (!send || send.expires_at < now()) throw notFound('Page');
  enterTagsBy('own link'); enterAgency(send.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [send.agency_id]);
  const [r] = await query<RecordRow>(`select id, number, status, loop_closure_reason, decline_reason, received_at, sensitive_tags, status_date, member_id, referrer_name, source_organization_id from o_referral where agency_id = $1 and id = $2 and deleted_at is null`, [send.agency_id, send.referral_id]);
  if (!agency || !r || !crmSettings(agency.settings).referrer_updates || (r.sensitive_tags as unknown[] | null)?.length) throw notFound('Page');
  if (r.member_id && await anyLimit(send.agency_id, String(r.member_id), { name: (r.referrer_name as string | null) || send.sent_to, organizationId: r.source_organization_id as string | null })) throw notFound('Page');
  await query(`update referrer_status_send set opened_at = coalesce(opened_at, $3) where agency_id = $1 and id = $2`, [send.agency_id, send.id, now()]);
  return { agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} }, reference: String(r.number ?? ''), received_at: r.received_at, status: referrerStatusWords(r) };
}
