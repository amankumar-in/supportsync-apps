// Referrals a partner organization sends to the agency from its partner page (EXCH-200). They go through the one intake for referrals from outside (intake/web-referral.ts) into the referral inbox, with the organization
// and the person who sent them. The sender then sees one of five words for each, and never the member's record. Precedent: Unite Us and findhelp (a sender follows a referral by its status, not by the chart).
import { button, mailIn, small } from '../messaging/mail.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { env } from '../../env.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { fieldError, HttpError } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { onRecordEvent } from '../../platform/engine.js';
import { writeDisclosure } from '../compliance/disclosures.js';
import { takeInboundReferral } from '../intake/web-referral.js';
import { queueOutbox } from '../scheduling/tables.js';
import { systemCtxFor } from '../workflow/store.js';
import type { Session } from './access.js';
import { referralSettings } from './settings.js';
import { anyLimit, limitsAbout } from '../compliance/limits.js';

registerDdl(
  `create table if not exists partner_sent (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_id uuid not null, organization_id uuid not null, partner_user_id uuid not null,
     by_name text not null, sent_at timestamptz not null, told text not null default 'received')`,
  `create unique index if not exists partner_sent_referral_idx on partner_sent (agency_id, referral_id)`,
  `create index if not exists partner_sent_organization_idx on partner_sent (agency_id, organization_id, sent_at)`,
);

const HOURLY = 30;
/** Where a referral from this kind of organization counts as coming from. */
const ORIGIN: Record<string, string> = { hospital: 'hospital', clinic_or_medical_group: 'provider', behavioral_health_provider: 'provider', skilled_nursing_facility: 'provider', county_agency: 'county' };
export type SentState = 'received' | 'in_review' | 'accepted' | 'declined' | 'closed';
interface Kept { status: string; loop: string | null; gone: boolean; tagged: boolean }
/** The one word a sender sees. A duplicate only reads as closed: that the person is already here is not theirs to learn. A restricted referral stays at "received", because more would say that somebody takes part. */
const wordFor = (r: Kept): SentState => (r.tagged ? 'received' : r.gone || r.status === 'duplicate' ? 'closed' : r.status === 'declined' ? 'declined' : r.status === 'converted' ? (r.loop === 'loop_closed' ? 'closed' : 'accepted') : r.status === 'new' ? 'received' : 'in_review');

/** The programs partners may refer to, as the agency chose them. None chosen: the partner page takes no referrals. */
export async function programsForPartners(agency: AgencyRow): Promise<Array<{ id: string; name: string }>> {
  const ids = referralSettings(agency.settings).programs; if (!ids.length) return [];
  return query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null and coalesce(status, 'active') <> 'closed' order by array_position($2::uuid[], id)`, [agency.id, ids]);
}

const said = (label: string, max: number) => z.string({ error: `${label} is required.` }).trim().min(1, `${label} is required.`).max(max); const maybe = (max: number) => z.string().trim().max(max).nullish();
export const sendInput = z.object({
  person_first_name: said('First name', 100), person_last_name: said('Last name', 100), person_dob: z.string({ error: 'Date of birth is required.' }).regex(/^\d{4}-\d\d-\d\d$/, 'Date of birth is required.'),
  person_cin: maybe(20), person_phone: maybe(40), person_language: maybe(60), member_aware: z.enum(['yes', 'no', 'unsure'], { error: 'This answer is required.' }), program_id: z.uuid('Program is required.'), reason: said('Reason', 4000), referrer_phone: said('Your phone', 40),
  consent: z.literal(true, { error: 'Confirm that you have permission to share.' }),
});
export const sendingWords = (agency: Pick<AgencyRow, 'name'>) => `I confirm that my organization has permission to share this information with ${agency.name}.`;

export async function sendReferral(agency: AgencyRow, s: Session, input: z.infer<typeof sendInput>, from: { ip: string; userAgent?: string }): Promise<{ reference: string | null }> {
  // A link opens one referral. Only somebody the agency made a partner user sends new ones.
  if (!s.partner_user_id) throw new HttpError(403, 'forbidden', 'Sign in on the partner page to send a referral.');
  const program = (await programsForPartners(agency)).find((p) => p.id === input.program_id); if (!program) throw fieldError('program_id', 'Program is required.');
  const base = systemCtxFor(agency); if (input.person_dob > agencyToday(base)) throw fieldError('person_dob', 'Date of birth cannot be in the future.');
  const [recent] = await query<{ n: number }>(`select count(*)::int as n from partner_sent where agency_id = $1 and organization_id = $2 and sent_at > $3`, [agency.id, s.organization_id, new Date(now().getTime() - 3_600_000)]);
  if (recent!.n >= HOURLY) throw new HttpError(429, 'too_many', 'Too many referrals were sent in the last hour. Try again later, or call the agency.');
  const [org] = await query<{ name: string; type: string | null }>(`select name, type from o_organization where agency_id = $1 and id = $2`, [agency.id, s.organization_id]);
  const [person] = await query<{ contact_id: string | null; job_title: string | null }>(`select contact_id, job_title from o_partner_user where agency_id = $1 and id = $2`, [agency.id, s.partner_user_id]);
  const ctx = { ...base, user: { ...base.user, name: `${s.name}, ${org!.name}` }, ip: from.ip, userAgent: from.userAgent ?? '' };
  return openTags('partner', async () => {
    const taken = await takeInboundReferral(ctx, {
      person: { first_name: input.person_first_name, last_name: input.person_last_name, dob: input.person_dob, cin: input.person_cin || undefined, phone: input.person_phone || undefined, language: input.person_language || undefined, aware: input.member_aware },
      programId: program.id, reason: input.reason, origin: ORIGIN[org!.type ?? ''] ?? 'community_partner', arrivedBy: 'web_form',
      referrer: { name: s.name, relationship: [person?.job_title, org!.name].filter(Boolean).join(', '), phone: input.referrer_phone, email: s.email, organizationId: s.organization_id, contactId: person?.contact_id ?? undefined },
      consent: sendingWords(agency), ownerId: null,
    });
    if (taken.reference) await query(`insert into partner_sent (agency_id, referral_id, organization_id, partner_user_id, by_name, sent_at) select $1, r.id, $3, $4, $5, $6 from o_referral r where r.agency_id = $1 and r.number = $2 and r.source_organization_id = $3 on conflict do nothing`, [agency.id, taken.reference, s.organization_id, s.partner_user_id, s.name, now()]);
    return { reference: taken.reference };
  });
}

/** What the organization sent, newest first: the name as it stands on their referral, the day and the one word. A restricted one gives its number only. */
export async function sentBy(agency: AgencyRow, s: Session) {
  if (!s.partner_user_id) return [];
  const rows = await openTags('partner', () => query<Kept & { member_id: string | null; organization: string; told: string; id: string; number: string | null; first: string | null; last: string | null; by_name: string; sent_at: Date }>(
    `select x.id, x.told, r.member_id, (select o.name from o_organization o where o.id = x.organization_id) as organization, r.number, r.person_first_name as first, r.person_last_name as last, x.by_name, x.sent_at, r.status, r.loop_status as loop, (r.id is null or r.deleted_at is not null) as gone, coalesce(cardinality(r.sensitive_tags), 0) > 0 as tagged
       from partner_sent x left join o_referral r on r.id = x.referral_id and r.agency_id = x.agency_id where x.agency_id = $1 and x.organization_id = $2 order by x.sent_at desc limit 200`, [agency.id, s.organization_id]));
  // A member who asked us not to share with them stays at the last word they were told.
  const quiet = new Set((await limitsAbout(agency.id, { name: rows[0]?.organization, organizationId: s.organization_id })).filter((l) => !l.kinds.length || l.kinds.includes('general_medical')).map((l) => l.member_id));
  const still = (r: { member_id: string | null }) => Boolean(r.member_id && quiet.has(r.member_id));
  return rows.map((r) => ({ id: r.id, number: r.number, person: r.tagged || r.gone ? null : [r.first, r.last].filter(Boolean).join(' '), sent_on: dayIn(agency.timezone, r.sent_at), by: r.by_name, state: still(r) ? r.told as SentState : wordFor(r), call: r.tagged || still(r) }));
}

// The sender hears that a status changed, once per word, and reads which one after signing in. The email names nobody.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'referral' || type !== 'updated' || !['status', 'loop_status'].some((k) => k in changes)) return;
  const [x] = await query<{ id: string; told: string; email: string; organization_id: string; organization: string }>(`select x.id, x.told, u.email, o.id as organization_id, o.name as organization from partner_sent x join o_partner_user u on u.id = x.partner_user_id join o_organization o on o.id = x.organization_id
     where x.agency_id = $1 and x.referral_id = $2 and u.deleted_at is null and u.status = 'active' and o.deleted_at is null and coalesce(o.status, 'active') <> 'inactive'`, [ctx.agency.id, record.id]); if (!x) return;
  const word = wordFor({ status: String(record.status), loop: (record.loop_status as string | null) ?? null, gone: false, tagged: ((record.sensitive_tags ?? []) as string[]).length > 0 }); if (word === x.told || word === 'received') return;
  // The member asked us not to share with them: nothing is mailed, and their page keeps the last word they were told.
  if (record.member_id && await anyLimit(ctx.agency.id, String(record.member_id), { name: x.organization, organizationId: x.organization_id })) return;
  // Told first and mailed after: two saves at the same moment send one email.
  if (!(await query(`update partner_sent set told = $2 where id = $1 and told <> $2 returning id`, [x.id, word])).length) return;
  // Their page shows where a member’s referral stands: that is a fact given to somebody outside, like the status link staff send by hand (intake/referrer-status.ts).
  if (record.member_id) await writeDisclosure(ctx, { memberId: String(record.member_id), recipientName: x.organization, recipientOrganizationId: x.organization_id, purpose: 'care_coordination', categories: ['general_medical'], description: `Status of referral ${String(record.number)} on the partner page, to the organization that referred`, legalBasis: 'treatment_payment_operations' });
  const agency = ctx.agency;
  await queueOutbox({ agencyId: agency.id, channel: 'email', to: x.email, kind: 'partner_status', at: now(), subject: `Referral update from ${agency.name}`, body: mailIn('en', 'Referral update', `There is an update on referral ${String(record.number)}.`, button('View referral', `${env.WEB_ORIGINS[0] ?? ''}/partner/${agency.slug}`), small('We’ll email you a code to sign in.')) });
});
