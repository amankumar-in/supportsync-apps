// "Send my records to someone else" (PORT-157): the member says what, to whom, why and until when. It is a records request from a
// third party in the one compliance register, so the signed release, the record by record review, the delivery, the deadline and
// the disclosure log are the ones staff already use. Staff send the release form through the consent module for the member to sign.
// Precedent: MyChart's record release requests.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { allForms, wordingProblem } from '../consents/forms.js';
import { sendConsents } from '../consents/send.js';
import { logEvent, portalCtx, todayIn, type View } from './service.js';

export const RELEASE_CATEGORIES = ['general_medical', 'health_insurance', 'mental_health', 'sud_part2', 'sud_other', 'hiv', 'genetic', 'reproductive_health', 'gender_affirming_care', 'housing', 'idd', 'criminal_legal'] as const;
const SOURCE = 'Member website';
export interface Release {
  id: string; number: string; member_id: string; recipient: string; contact: string | null; what: string | null; purpose: string | null; categories: DisclosureCategory[]; until_on: string | null;
  received_on: string; status: string; note: string | null; signed: boolean; form_sent: boolean;
}
// Whether it is signed belongs to the request itself, which staff work on, also when the release stands in a restricted case.
const list = (agencyId: string, where: string, params: unknown[]) => openTags('records request', () => query<Release>(
  `select r.id, r.number, r.member_id, r.requester_name as recipient, r.deliver_to as contact, r.request_note as what, r.release_purpose as purpose, coalesce(r.release_categories, '{}') as categories,
          r.release_until::text as until_on, r.received_on::text as received_on, r.status, r.member_note as note, r.release_request_id is not null as form_sent,
          exists (select 1 from o_consent c where c.agency_id = r.agency_id and c.id = r.consent_id and c.deleted_at is null and c.status in ('active', 'expiring')) as signed
     from o_records_request r where r.agency_id = $1 and r.requester = 'third_party' and r.source = '${SOURCE}' and r.deleted_at is null and ${where} order by r.received_on desc, r.created_at desc limit 200`, [agencyId, ...params]));
const FINISHED = ['completed', 'denied', 'withdrawn'];

const own = (view: View) => { if (!view.self) throw forbidden('Only the member can ask for this.'); };

export async function myReleases(view: View) {
  own(view);
  const rows = await list(view.agency.id, 'r.member_id = $2', [view.member.id]);
  return {
    releases: rows.map((r) => ({
      id: r.id, recipient: r.recipient, what: r.what, asked_on: r.received_on,
      stage: r.status === 'completed' ? 'sent' : FINISHED.includes(r.status) ? 'declined' : r.signed ? 'signed' : r.form_sent ? 'form_sent' : 'asked',
      reason: FINISHED.includes(r.status) ? r.note : null,
    })),
  };
}

export async function askRelease(view: View, input: { recipient: string; contact: string; what: string; purpose: string; categories: DisclosureCategory[]; until_on: string }) {
  if (view.preview) throw badRequest('This is a preview. Nothing can be sent.');
  own(view);
  const today = todayIn(view.agency.timezone);
  if (input.until_on <= today || input.until_on > `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`) throw badRequest('Choose an end date within one year.');
  const row = await sysCreate(portalCtx(view.agency, 'Member (member website)', view.ip), 'records_request', {
    member_id: view.member.id, kind: 'copies', requester: 'third_party', requester_name: input.recipient, deliver_to: input.contact, request_note: input.what, received_on: today, method: 'member_app', format: 'electronic',
    release_purpose: input.purpose, release_categories: input.categories, release_until: input.until_on, source: SOURCE, portal_account_id: view.account?.id ?? null,
  });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'release_asked', detail: { id: row.id } });
  return { ok: true };
}

/** What waits for staff: asked for, and not yet finished in the register. */
export const staffReleases = (agencyId: string, memberId: string | null) =>
  list(agencyId, `r.status not in ('completed', 'denied', 'withdrawn') and ($2::uuid is null or r.member_id = $2)`, [memberId]);

/** The agency's own release form, filled with who and what the member named, sent the way every consent is sent. */
export async function sendReleaseForm(ctx: Ctx, memberId: string, id: string) {
  const [row] = await list(ctx.agency.id, 'r.member_id = $2 and r.id = $3', [memberId, id]);
  if (!row) throw notFound('Request');
  if (FINISHED.includes(row.status)) throw conflict('This request is already finished.');
  if (row.signed) throw conflict('The release is already signed.');
  // The one whose wording is approved, when the agency has several: the starter form may still wait for its lawyer.
  const forms = (await allForms(ctx.agency.id)).filter((f) => f.active && f.consent_type === 'release_of_information'); const form = forms.find((f) => !wordingProblem(f, 'english', false)) ?? forms[0];
  if (!form) throw badRequest('Your agency has no release of information form yet. Add one in Admin > Consent forms.');
  const sent = await sendConsents(ctx, { member_id: memberId, forms: [form.key], delivery: 'send', release: { categories: row.categories, recipient_name: row.recipient, purpose: row.purpose, expires_on: row.until_on } });
  await sysUpdate(ctx, 'records_request', id, { release_request_id: sent.requests[0]!.id }, 'Release form sent to sign');
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'release_form_sent', detail: { id } });
  return { ok: true };
}

/** The signed release goes onto the request that asked for it. */
onRecordEvent(async ({ ctx, object, record }) => {
  if (object !== 'consent' || record.type !== 'release_of_information' || record.declined || !record.signature_request_id) return;
  const [request] = await query<{ id: string }>(`select id from o_records_request where agency_id = $1 and member_id = $2 and release_request_id = $3 and consent_id is null and deleted_at is null`,
    [ctx.agency.id, record.member_id, record.signature_request_id]);
  if (!request) return;
  const current = await getRecord(ctx, 'records_request', request.id, { system: true, audit: false });
  if (!FINISHED.includes(String(current.status))) await sysUpdate(ctx, 'records_request', request.id, { consent_id: record.id }, 'The member signed the release');
});
