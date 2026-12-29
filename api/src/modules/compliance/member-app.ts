// The member's side of compliance, in the member app: ask to see or copy records, ask for a second review of what was
// left out, file a grievance and appeal its result. Each one opens the same item staff work on the Compliance screens.
// Precedent: MyChart's "Request a copy of your record", and the grievance form on the health plan's own member site.
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, notFound, ifMissing, fits } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { assertAllowed, logEvent, portalCtx, type View } from '../portal/service.js';
import { sendAlong, takeStatement } from './amendments.js';
import { giveTask, tell } from './flow.js';
import { carried } from './grievances.js';
import type { LetterSent } from './letters.js';
import { settingsFor } from './settings.js';

/** What the member reads instead of the staff status. The words for each are in the member app, in both languages. */
const STAGE: Record<string, string> = { received: 'received', gathering: 'working', review: 'working', ready: 'working', completed: 'done', denied: 'denied', withdrawn: 'withdrawn' };
const GRIEVANCE_STAGE: Record<string, string> = { received: 'received', acknowledged: 'working', under_review: 'working' };
/** The topics a member can choose, a short form of the staff category list. */
export const TOPICS = ['quality_of_care', 'access_to_services', 'staff_conduct', 'privacy', 'discrimination', 'language_or_interpreter', 'disability_access', 'service_denied_reduced_or_ended', 'other'] as const;
const DENIED_SERVICE = 'service_denied_reduced_or_ended';

/** Changes from the member app belong to nobody on staff, so a care manager never counts as the author of a grievance. */
const appCtx = (view: View): Ctx => portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (helper, member website)`, view.ip);
const kindOf = (view: View): 'member' | 'helper' => (view.self ? 'member' : 'helper');
const write = (view: View) => { if (view.preview) throw badRequest('The preview is read-only.'); };
const ownOnly = (view: View) => { if (!view.self) throw notFound('Grievance'); };

// ---------- Records ----------
export async function listRecordsRequests(view: View) {
  // A helper needs the documents scope, sees only what they asked for, and gets nothing for a member who consents alone.
  await assertAllowed(view, { scope: 'documents' }, 'records_requests');
  const s = await settingsFor(view.agency.id);
  const rows = await query<{ id: string; number: string; kind: string; format: string | null; status: string; received_on: string; due_on: string | null; completed_on: string | null; some_withheld: boolean | null; second_review_on: string | null; second_decision: string | null; delivery: string | null; requester: string; request_note: string | null; limit_decision: string | null; limit_ended_on: string | null; decision: string | null; answered: boolean; sent: string[] | null }>(
    `select id, number, kind, format, status, received_on::text as received_on, due_on::text as due_on, completed_on::text as completed_on, some_withheld, second_review_on::text as second_review_on, second_decision, delivery, requester, request_note, limit_decision, limit_ended_on::text as limit_ended_on, amendment_decision as decision, (disagreement is not null or amend_attach is true) as answered, (select array_agg(l ->> 'delivery') from jsonb_array_elements(case when jsonb_typeof(letters) = 'array' then letters else '[]'::jsonb end) l) as sent
       from o_records_request where agency_id = $1 and member_id = $2 and deleted_at is null and ${view.self ? `requester = 'member'` : `portal_account_id = $3`} order by received_on desc, created_at desc`,
    view.self ? [view.agency.id, view.member.id] : [view.agency.id, view.member.id, view.account?.id ?? null]);
  return {
    inspect_days: s.inspect_business_days, copies_days: s.copies_days,
    requests: rows.map((r) => {
      const stage = STAGE[r.status] ?? 'working'; const open = !['done', 'denied', 'withdrawn'].includes(stage);
      return {
        id: r.id, number: r.number, kind: r.kind, stage, requested_on: r.received_on, due_on: open ? r.due_on : null, done_on: r.completed_on,
        in_documents: (stage === 'done' && r.delivery === 'member_app') || (r.sent ?? []).includes('member_app'),
        // A denied correction: the member may write why they disagree, or have the request and the answer sent along (45 CFR 164.526(d)).
        correction: r.decision === 'denied' ? (r.answered ? 'answered' : 'can_disagree') : r.decision === 'accepted' ? 'accepted' : null,
        asked: r.kind === 'limit' ? r.request_note : null,
        limit: r.kind !== 'limit' || !r.limit_decision ? null : r.limit_ended_on ? 'ended' : r.limit_decision === 'agreed' ? 'agreed' : 'declined',
        some_withheld: view.self && ['done', 'denied'].includes(stage) && r.some_withheld === true,
        second_review: r.second_decision ? 'decided' : r.second_review_on ? 'asked' : ['done', 'denied'].includes(stage) && r.some_withheld === true && view.self ? 'can_ask' : null,
      };
    }),
  };
}

export async function askForRecords(view: View, input: { want: 'inspect' | 'copies' | 'amendment' | 'limit'; format?: string | null; for_benefits_claim?: boolean; note?: string | null }) {
  write(view);
  await assertAllowed(view, { scope: 'documents' }, 'records_requests');
  const contact = view.viewer.kind === 'helper' ? view.viewer.contact?.id ?? null : null;
  // A correction has to say what is wrong, or there is nothing to decide (45 CFR 164.526).
  if (input.want === 'amendment' && !input.note?.trim()) throw badRequest(view.lang === 'es' ? 'Escriba qué está mal y qué debe decir.' : 'Write what is wrong and what it should say.');
  // Whom not to tell, and what: the privacy officer reads it and puts it on the request (45 CFR 164.522(a)).
  if (input.want === 'limit' && !input.note?.trim()) throw badRequest(view.lang === 'es' ? 'Escriba con quién no debemos compartir y qué.' : 'Write who we should not share with, and what.');
  const row = await sysCreate(appCtx(view), 'records_request', {
    member_id: view.member.id, kind: input.want, requester: view.self ? 'member' : 'representative', ...(view.self ? {} : { requester_name: view.actorName, contact_id: contact }),
    received_on: agencyToday(appCtx(view)), method: view.self ? 'member_app' : 'through_a_helper', format: input.want === 'copies' ? (input.format === 'paper' ? 'paper' : 'electronic') : null,
    for_benefits: input.for_benefits_claim === true, request_note: fits(input.note?.trim() ?? '', 1000, 'note') || null, source: 'Member website', portal_account_id: view.account?.id ?? null,
  });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: kindOf(view), actorName: view.actorName, action: 'records_requested', detail: { id: row.id, want: input.want } });
  return { ok: true, id: row.id };
}

/** 45 CFR 164.524(d)(4): the member may have a denial reviewed by a licensed professional who did not take part in it. */
export async function askSecondReview(view: View, id: string) {
  write(view); ownOnly(view);
  const ctx = appCtx(view);
  const r = await own(ctx, 'records_request', id, view);
  if (r.requester !== 'member' || !['completed', 'denied'].includes(String(r.status)) || r.some_withheld !== true) throw badRequest('This request has nothing to review.');
  if (r.second_review_on) throw badRequest('You already asked for a review.');
  await sysUpdate(ctx, 'records_request', id, { second_review_on: agencyToday(ctx) }, 'Asked for in the member website');
  await giveTask(ctx, 'records_request', r, 'second_ask', 'Assign second review of', r.assigned_to as string | null, agencyToday(ctx), 'high');
  await tell(ctx, r.assigned_to as string | null, 'records_request', id);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'second_review_requested', detail: { id } });
  return { ok: true };
}

/** The answer to a denied correction: a statement in the person's own words, or only the wish that the request and the denial go along. */
export async function disagree(view: View, id: string, words: string | null) {
  write(view); await assertAllowed(view, { scope: 'documents' }, 'records_requests');
  // The correction is filed on the member's chart, for which the website may read back the file it made.
  const ctx = portalCtx(view.agency, appCtx(view).user.name, view.ip, null, ['document.view', 'member.view', 'phi.sensitive']); const r = await own(ctx, 'records_request', id, view);
  if (r.kind !== 'amendment' || r.amendment_decision !== 'denied' || (view.self ? r.requester !== 'member' : r.portal_account_id !== view.account?.id)) throw notFound('Request');
  if (r.disagreement) throw badRequest(view.lang === 'es' ? 'Ya tenemos su declaración.' : 'We already have your statement.');
  await sysUpdate(ctx, 'records_request', id, words ? await takeStatement(ctx, r, words, agencyToday(ctx)) : await sendAlong(ctx, r), 'Sent in the member website');
  await tell(ctx, r.assigned_to as string | null, 'records_request', id);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: kindOf(view), actorName: view.actorName, action: 'correction_answered', detail: { id, statement: Boolean(words) } });
  return { ok: true };
}

// ---------- Grievances ----------
async function own(ctx: Ctx, object: string, id: string, view: View): Promise<RecordRow> {
  const r = await getRecord(ctx, object, id, { system: true, audit: false }).catch(ifMissing(null));
  if (!r || r.member_id !== view.member.id || r.agency_id !== view.agency.id) throw notFound('Request');
  return r;
}

/** The member sees every grievance of their own. A helper sees only what they filed themselves: the member may have filed one about that helper. */
export async function listGrievances(view: View) {
  if (!view.self && !view.account) return { available: false, topics: TOPICS, grievances: [] };
  const rows = await query<{ id: string; number: string; kind: string; status: string; handled_by: string | null; received_on: string; own_words: string; resolution: string | null; outcome: string | null; notified_on: string | null; resolved_on: string | null; hearing_by: string | null; appealed: boolean; plan: string | null; plan_phone: string | null; plan_filed_on: string | null; confirmed: boolean; letters: LetterSent[] | null }>(
    `select g.id, g.number, g.kind, g.status, g.handled_by, g.received_on::text as received_on, g.own_words, g.resolution, g.outcome, g.notified_on::text as notified_on, g.resolved_on::text as resolved_on, g.hearing_by::text as hearing_by, g.plan_filed_on::text as plan_filed_on, g.letters,
            y.name as plan, q.grievance_phone as plan_phone, coalesce(q.contract_reference, '') <> '' as confirmed,
            exists (select 1 from o_grievance a where a.agency_id = g.agency_id and a.original_id = g.id and a.deleted_at is null) as appealed
       from o_grievance g left join o_payer y on y.id = g.payer_id left join o_plan_requirement q on q.payer_id = g.payer_id and q.agency_id = g.agency_id and q.deleted_at is null
      where g.agency_id = $1 and g.member_id = $2 and g.deleted_at is null and ${view.self ? 'true' : 'g.portal_account_id = $3'} order by g.received_on desc, g.created_at desc`, view.self ? [view.agency.id, view.member.id] : [view.agency.id, view.member.id, view.account!.id]);
  const full = view.self || view.scopes.includes('documents');
  return {
    available: true, topics: TOPICS,
    grievances: rows.map((g) => {
      const withdrawn = g.outcome === 'withdrawn'; const plan = g.handled_by === 'plan';
      // Our own result shows once staff have sent it, not while it is still being written. The plan's decision shows once it is on file.
      const told = plan ? ['resolved', 'closed'].includes(g.status) : Boolean(g.notified_on);
      const stage = withdrawn ? 'withdrawn' : told ? (plan ? 'plan_answered' : 'answered') : plan ? (g.status === 'with_plan' ? 'with_plan' : g.status === 'next_level' ? 'next_level' : 'received') : GRIEVANCE_STAGE[g.status] ?? 'working';
      return {
        id: g.id, number: g.number, appeal: g.kind === 'appeal', filed_on: g.received_on, words: g.own_words, stage, answered_on: told ? (plan ? g.resolved_on : g.notified_on) : null, answer: told && !withdrawn && full ? g.resolution : null, can_appeal: told && !plan && !withdrawn && !g.appealed,
        plan: plan ? { name: g.plan, phone: g.plan_phone, sent_on: g.plan_filed_on } : null,
        // A date the agency has not confirmed with the plan is not given to the member.
        hearing_by: plan && told && g.confirmed ? g.hearing_by : null,
        letters: full ? (g.letters ?? []).filter((l) => l.delivery === 'member_app' && l.body).map((l) => ({ title: l.title, on: l.sent_on, body: l.body! })) : [],
      };
    }),
  };
}

/** Who files, for the register: the member, or a helper whose access is active (a view exists only then, and never while a safety hold is on). */
async function filer(view: View): Promise<Record<string, unknown>> {
  if (view.self) return { method: 'member_app', portal_account_id: view.account?.id ?? null };
  const contact = view.viewer.kind === 'helper' ? view.viewer.contact?.id : null;
  const [c] = contact ? await query<{ relationship: string | null }>(`select relationship from o_member_contact where id = $1 and agency_id = $2`, [contact, view.agency.id]) : [];
  const label = c?.relationship ? (await picklistOptions(view.agency.id, 'relationship')).find((o) => o.value === c.relationship)?.label ?? c.relationship : null;
  return { method: 'through_a_helper', portal_account_id: view.account?.id ?? null, filed_by_name: view.actorName, filed_by_relationship: label };
}

export async function fileGrievance(view: View, input: { topic: string; words: string; wanted?: string | null; urgent?: boolean }) {
  write(view); if (!view.self && !view.account) throw notFound('Grievance');
  const ctx = appCtx(view); const about = input.topic === DENIED_SERVICE;
  // What happened is told by the grievance itself, which only the people who run compliance can open.
  const concern = input.topic === 'privacy' ? await sysCreate(ctx, 'privacy_incident', { category: 'other', what_happened: 'A privacy concern came in on the member website. The grievance linked to it has the details.', discovered_at: now().toISOString(), reported_from: view.self ? 'member' : 'family', reporter_member_id: view.self ? view.member.id : null, reporter_name: view.self ? null : view.actorName, report_method: view.self ? 'member_app' : 'through_a_helper', phi_involved: 'undecided', source: 'Member website' }) : null;
  const row = await sysCreate(ctx, 'grievance', {
    ...(await filer(view)), member_id: view.member.id, kind: about ? 'appeal' : 'grievance', priority: input.urgent ? 'expedited' : 'standard', received_on: agencyToday(ctx), language: view.member.written_language ?? null,
    category: input.topic, own_words: input.words, wanted_outcome: input.wanted?.trim() || null, privacy_incident_id: concern?.id ?? null, source: 'Member website',
  });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: kindOf(view), actorName: view.actorName, action: 'grievance_filed', detail: { id: row.id } });
  return { ok: true, number: row.number };
}

export async function appealGrievance(view: View, id: string, input: { words: string; wanted?: string | null }) {
  write(view); const ctx = appCtx(view); const g = await own(ctx, 'grievance', id, view);
  if (!(await listGrievances(view)).grievances.find((x) => x.id === id)?.can_appeal) throw badRequest('This grievance cannot be appealed here. Please call us.');
  const row = await sysCreate(ctx, 'grievance', { ...carried(g), ...(await filer(view)), received_on: agencyToday(ctx), own_words: input.words, wanted_outcome: input.wanted?.trim() || null, source: 'Member website' });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: kindOf(view), actorName: view.actorName, action: 'grievance_appealed', detail: { id: row.id } });
  return { ok: true, number: row.number };
}

/** Requests made in the member app before the Compliance screens existed become records requests, once each. */
export async function adoptPortalRequests(): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; member_id: string; account_id: string | null; entered_as: string; entered_name: string; want: string; format: string | null; for_benefits_claim: boolean; note: string | null; requested_at: Date }>(
    `select p.* from portal_records_request p join o_member m on m.id = p.member_id and m.deleted_at is null where p.records_request_id is null and p.status = 'received' order by p.requested_at`);
  let made = 0;
  for (const p of rows) await inAgency(p.agency_id, async () => {
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [p.agency_id]);
    if (!agency) return;
    // Claimed first, so two servers starting together do not both make the request.
    const [mine] = await query(`update portal_records_request set status = 'moved', updated_at = $2 where id = $1 and status = 'received' returning id`, [p.id, now()]);
    if (!mine) return;
    const self = p.entered_as === 'member';
    const row = await sysCreate(portalCtx(agency, 'Member website'), 'records_request', {
      member_id: p.member_id, kind: p.want === 'inspect' ? 'inspect' : 'copies', requester: self ? 'member' : 'representative', ...(self ? {} : { requester_name: p.entered_name }),
      received_on: dayIn(agency.timezone, p.requested_at), method: self ? 'member_app' : 'through_a_helper', format: p.want === 'copies' ? p.format ?? 'electronic' : null, for_benefits: p.for_benefits_claim, request_note: p.note, source: 'Member website', portal_account_id: p.account_id,
    });
    await query(`update portal_records_request set records_request_id = $2 where id = $1`, [p.id, row.id]);
    made += 1;
  });
  return made;
}
