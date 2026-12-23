// The member's side of compliance, in the member app: ask to see or copy records, ask for a second review of what was
// left out, file a grievance and appeal its result. Each one opens the same item staff work on the Compliance screens.
// Precedent: MyChart's "Request a copy of your record", and the grievance form on the health plan's own member site.
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, notFound, ifMissing } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { assertAllowed, logEvent, portalCtx, type View } from '../portal/service.js';
import { sendAlong, takeStatement } from './amendments.js';
import { giveTask, tell } from './flow.js';
import { settingsFor } from './settings.js';

/** What the member reads instead of the staff status. The words for each are in the member app, in both languages. */
const STAGE: Record<string, string> = { received: 'received', gathering: 'working', review: 'working', ready: 'working', completed: 'done', denied: 'denied', withdrawn: 'withdrawn' };
const GRIEVANCE_STAGE: Record<string, string> = { received: 'received', acknowledged: 'working', under_review: 'working' };
/** The topics a member can choose, a short form of the staff category list. */
export const TOPICS = ['quality_of_care', 'access_to_services', 'staff_conduct', 'privacy', 'discrimination', 'language_or_interpreter', 'disability_access', 'other'] as const;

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
  const rows = await query<{ id: string; number: string; kind: string; format: string | null; status: string; received_on: string; due_on: string | null; completed_on: string | null; some_withheld: boolean | null; second_review_on: string | null; second_decision: string | null; delivery: string | null; requester: string; decision: string | null; answered: boolean; sent: string[] | null }>(
    `select id, number, kind, format, status, received_on::text as received_on, due_on::text as due_on, completed_on::text as completed_on, some_withheld, second_review_on::text as second_review_on, second_decision, delivery, requester, amendment_decision as decision, (disagreement is not null or amend_attach is true) as answered, (select array_agg(l ->> 'delivery') from jsonb_array_elements(case when jsonb_typeof(letters) = 'array' then letters else '[]'::jsonb end) l) as sent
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
        some_withheld: view.self && ['done', 'denied'].includes(stage) && r.some_withheld === true,
        second_review: r.second_decision ? 'decided' : r.second_review_on ? 'asked' : ['done', 'denied'].includes(stage) && r.some_withheld === true && view.self ? 'can_ask' : null,
      };
    }),
  };
}

export async function askForRecords(view: View, input: { want: 'inspect' | 'copies' | 'amendment'; format?: string | null; for_benefits_claim?: boolean; note?: string | null }) {
  write(view);
  await assertAllowed(view, { scope: 'documents' }, 'records_requests');
  const contact = view.viewer.kind === 'helper' ? view.viewer.contact?.id ?? null : null;
  // A correction has to say what is wrong, or there is nothing to decide (45 CFR 164.526).
  if (input.want === 'amendment' && !input.note?.trim()) throw badRequest(view.lang === 'es' ? 'Escriba qué está mal y qué debe decir.' : 'Write what is wrong and what it should say.');
  const row = await sysCreate(appCtx(view), 'records_request', {
    member_id: view.member.id, kind: input.want, requester: view.self ? 'member' : 'representative', ...(view.self ? {} : { requester_name: view.actorName, contact_id: contact }),
    received_on: agencyToday(appCtx(view)), method: view.self ? 'member_app' : 'through_a_helper', format: input.want === 'copies' ? (input.format === 'paper' ? 'paper' : 'electronic') : null,
    for_benefits: input.for_benefits_claim === true, request_note: input.note?.trim().slice(0, 1000) || null, source: 'Member website', portal_account_id: view.account?.id ?? null,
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

/** Only the member sees grievances. A helper may be the person it is about. */
export async function listGrievances(view: View) {
  if (!view.self) return { available: false, grievances: [] };
  const rows = await query<{ id: string; number: string; kind: string; status: string; received_on: string; own_words: string; resolution: string | null; outcome: string | null; notified_on: string | null; appealed: boolean }>(
    `select g.id, g.number, g.kind, g.status, g.received_on::text as received_on, g.own_words, g.resolution, g.outcome, g.notified_on::text as notified_on,
            exists (select 1 from o_grievance a where a.agency_id = g.agency_id and a.original_id = g.id and a.deleted_at is null) as appealed
       from o_grievance g where g.agency_id = $1 and g.member_id = $2 and g.deleted_at is null order by g.received_on desc, g.created_at desc`, [view.agency.id, view.member.id]);
  return {
    available: true, topics: TOPICS,
    grievances: rows.map((g) => {
      // The result shows here once staff have sent the resolution letter, not while it is still being written.
      const told = Boolean(g.notified_on); const withdrawn = g.outcome === 'withdrawn';
      return { id: g.id, number: g.number, appeal: g.kind === 'appeal', filed_on: g.received_on, words: g.own_words, stage: withdrawn ? 'withdrawn' : told ? 'answered' : GRIEVANCE_STAGE[g.status] ?? 'working', answered_on: told ? g.notified_on : null, answer: told && !withdrawn ? g.resolution : null, can_appeal: told && !withdrawn && !g.appealed };
    }),
  };
}

export async function fileGrievance(view: View, input: { topic: string; words: string; wanted?: string | null; urgent?: boolean }) {
  write(view); ownOnly(view);
  const ctx = appCtx(view);
  const row = await sysCreate(ctx, 'grievance', {
    member_id: view.member.id, kind: 'grievance', priority: input.urgent ? 'expedited' : 'standard', received_on: agencyToday(ctx), method: 'member_app', language: view.member.written_language ?? null,
    category: input.topic, own_words: input.words, wanted_outcome: input.wanted?.trim() || null, source: 'Member website',
  });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'grievance_filed', detail: { id: row.id } });
  return { ok: true, number: row.number };
}

export async function appealGrievance(view: View, id: string, input: { words: string; wanted?: string | null }) {
  write(view); ownOnly(view);
  const ctx = appCtx(view); const g = await own(ctx, 'grievance', id, view);
  if (!(await listGrievances(view)).grievances.find((x) => x.id === id)?.can_appeal) throw badRequest('This grievance cannot be appealed here. Please call us.');
  const row = await sysCreate(ctx, 'grievance', {
    member_id: g.member_id, kind: 'appeal', priority: g.priority, received_on: agencyToday(ctx), method: 'member_app', language: g.language, category: g.category, program_id: g.program_id, site_id: g.site_id,
    subject_user_id: g.subject_user_id, original_id: g.id, appeal_level: Number(g.appeal_level ?? 0) + 1, own_words: input.words, wanted_outcome: input.wanted?.trim() || null, source: 'Member website',
  });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'grievance_appealed', detail: { id: row.id } });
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
