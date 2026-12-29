// Referrals out: what was sent, by which confirmed route and on what basis; where the referral stands; its outcome and follow-ups.
// Two paths. A referral that a health plan tracks takes the state's five statuses, after the plan's decision where one is needed. Any other takes the agency's own list, from draft to closed
// (EXCH-158). `closed_on` says for both that nothing is open any more. Precedents: findhelp and Unite Us (status history, one next step), Salesforce Health Cloud (referral with its route and owner).
import { assertMaySend, sendKey } from '../workforce/trainee-grants.js';
import { z } from 'zod';
import { isTrainee } from '../../platform/staff-roles.js';
import { defineAction } from '../../platform/actions.js';
import { keepRefusal, needPart2Notice } from '../compliance/disclosures.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, fieldError, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, onRecordEvent, openSql, picklistOptions, updateRecord } from '../../platform/engine.js';
import type { PicklistOption, RecordRow } from '../../platform/types.js';
import { ELECTRONIC, electronicProblem, ROUTE_OF, routesOf } from '../partners/agreements.js';
import { issueLink, linkBasis } from '../partners/links.js';
import { referralSettings } from '../partners/settings.js';
import { systemCtx } from '../workflow/store.js';
import { closeTask, createTask, settingsOf, supervisorOf, sys, sysUpdate, todayOf } from './common.js';
import { canDiscloseMany, logDisclosure } from './consents.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { planCalendar, planDuties, planLines, remindDuties, type PlanDuty, type PlanLine } from './plan-contact.js';
import { addDays, loopClosureReasons, loopEntryProblems, referralAging, toDay, type DisclosureCategory, type LoopEntry } from './rules.js';
import { anyLimit, limitWords } from '../compliance/limits.js';

type Row = Record<string, unknown>;
const open = (row: Row) => !row.closed_on;
export interface OwnEntry { status: string; on: string; by: string; by_name: string; source?: 'staff' | 'receiver' | 'plan'; closure_reason?: string | null; outcome?: string | null; note?: string | null; recorded_at: string }

const statuses = (agencyId: string) => picklistOptions(agencyId, 'referral_out_status');
/** The agency's own word for a step that the software takes itself: the usual one when it is still in use, else the first that means the same. */
const stepFor = (list: PicklistOption[], usual: string, like: (o: PicklistOption) => boolean): string => (list.find((o) => o.value === usual && o.active !== false) ?? list.find((o) => o.active !== false && like(o)))?.value ?? usual;

async function followUpTask(ctx: Ctx, referral: Row, due: string) {
  return createTask(ctx, {
    subject: 'Follow up on the referral: has the member been connected?', lines: [['Referral', String(referral.number)]], due_date: due, assignee_id: (referral.follow_up_owner_id as string | null) ?? ctx.user.id,
    member_id: String(referral.member_id), episode_id: referral.episode_id as string | null, type: 'follow_up', source: 'Referral out', source_key: `referral_out:${referral.id}:follow_up`,
  });
}

/** The need a service belongs to, with the fields the agency asks for on such a referral (EXCH-165). */
async function needOf(ctx: Ctx, fields: Row): Promise<{ id: string; name: string; required: string[] } | null> {
  const [n] = await query<{ id: string; name: string; required: unknown }>(`select id, name, required_fields as required from o_need_category where agency_id = $1 and deleted_at is null and status = 'active' and (id = $2 or ($2::uuid is null and $3::text = any(services))) order by position nulls last limit 1`, [ctx.agency.id, fields.need_id ?? null, String(fields.service ?? '')]);
  return n ? { id: n.id, name: n.name, required: Array.isArray(n.required) ? n.required as string[] : [] } : null;
}

export interface Sending { shared_categories?: DisclosureCategory[]; part2_notice?: boolean }
/** Everything that must be right before a referral counts as sent. It returns what goes on the record: the route, the basis of sharing and the need. */
async function readyToSend(ctx: Ctx, r: Row, how: Sending): Promise<{ patch: Row; decisions: unknown[]; link: 'agreement' | 'consent' | null }> {
  const patch: Row = {}; const value = (k: string) => patch[k] ?? r[k]; const route = r.route as string | null | undefined; const tracked = r.plan_tracked === true; const categories = how.shared_categories ?? [];
  if (!String(r.reason ?? '').trim()) throw fieldError('reason', 'Referral reason is required.');
  if (r.external_network && !String(r.external_reference ?? '').trim()) throw fieldError('external_reference', 'Network reference number is required.');
  const need = await needOf(ctx, r); if (need) {
    patch.need_id = need.id; const { getObject } = await import('../../platform/registry.js'); const def = getObject('referral_out')!;
    for (const key of need.required) { const v = key.startsWith('custom.') ? (r.custom as Row | undefined)?.[key.slice(7)] : value(key); if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) throw fieldError(key, `${def.fields.find((f) => f.key === key)?.label ?? key} is required for ${need.name.toLowerCase()} referrals.`); }
  }
  const byLink = route === 'secure_link' && !r.external_network;
  if (byLink && tracked) throw fieldError('route', 'A referral the health plan tracks goes the plan’s own way. Choose another submission method.');
  if (byLink && !categories.length) throw fieldError('shared', 'Choose the information to share: the link shows only what may be shared.');
  if (byLink && r.sent_on && toDay(r.sent_on) !== todayOf(ctx)) throw fieldError('sent_on', 'A secure link goes out today.');
  // A referral to the plan goes the plan's own way. Any other goes only by a route that somebody confirmed with the organization, and by wire only while an agreement covers it.
  if (route && !tracked && !r.external_network) {
    if (ELECTRONIC.has(route) && !(byLink && referralSettings(ctx.agency.settings).without_agreement.answer === 'allowed')) { const problem = await electronicProblem(ctx, r.organization_id as string | null, todayOf(ctx)); if (problem) throw fieldError('route', problem); }
    const kinds = ROUTE_OF[route]; if (kinds) {
      const routes = r.organization_id ? (await routesOf(ctx.agency.id, String(r.organization_id))).filter((x) => kinds.includes(x.kind)) : [];
      const one = r.route_id ? routes.find((x) => x.id === r.route_id) : routes.length === 1 ? routes[0] : null;
      if (!one) throw fieldError(routes.length ? 'route_id' : 'route', routes.length ? 'Choose the confirmed address or number it was sent to.' : 'No confirmed route of this kind is on file for this organization. Confirm it with them and add it under Referral routes first.'); patch.route_id = one.id;
    }
  }
  // The referral itself says that the member gets help here, whatever goes along with it.
  const kept = r.member_id ? await anyLimit(ctx.agency.id, String(r.member_id), { name: (r.organization_name as string | null) ?? null, organizationId: (r.organization_id as string | null) ?? null }) : null; if (kept) throw badRequest(`This referral cannot be sent. ${limitWords(kept, r.organization_name as string | null)}`);
  if (!categories.length) return { patch, decisions: [], link: null };
  const memberId = String(r.member_id); const check = await canDiscloseMany(ctx, { memberId, categories, recipientName: (r.organization_name as string | null) ?? null, recipientOrganizationId: (r.organization_id as string | null) ?? null, purpose: 'care_coordination' });
  if (!check.allowed) {
    const no = check.decisions.filter((d) => !d.allowed); const reason = no.map((d) => d.reason).join(' ');
    await keepRefusal(ctx, { memberId, recipientName: r.organization_name as string | null, categories: no.map((d) => d.category), purpose: 'care_coordination', reason, place: 'Outgoing referral' });
    throw badRequest(`This referral cannot include that information. ${reason} Send the referral without it, or get the member’s consent first.`);
  }
  needPart2Notice(categories, check.decisions.find((d) => d.category === 'sud_part2')?.consent_id, how.part2_notice === true);
  if (!r.consent_basis || r.consent_basis === 'none') {
    const basis = check.decisions.map((d) => d.basis); patch.consent_basis = basis.includes('ascmi_permission') || basis.includes('ab133') ? 'ascmi' : basis.includes('release_of_information') ? 'release' : 'treatment';
    patch.consent_id = check.decisions.find((d) => d.consent_id)?.consent_id ?? null;
  }
  const link = byLink ? await linkBasis(ctx, r.organization_id as string | null, check.decisions) : null; if (link && 'problem' in link) throw fieldError('route', link.problem);
  return { patch, decisions: check.decisions, link: link && 'basis' in link ? link.basis : null };
}
/** What follows from sending: the disclosure in the log, the first status, the follow-up task. */
async function afterSending(ctx: Ctx, referral: RecordRow, how: Sending, link: 'agreement' | 'consent' | null): Promise<RecordRow> {
  await closeTask(ctx, sendKey('referral_out', String(referral.id)));
  const categories = how.shared_categories ?? []; const patch: Row = { shared_kinds: categories, ...(await caseManagementTeam(ctx, referral)) }; const on = toDay(referral.sent_on) ?? todayOf(ctx);
  if (categories.length && ctx.can('disclosure.create')) {
    const logged = await logDisclosure(ctx, { memberId: String(referral.member_id), episodeId: referral.episode_id as string | null, recipientName: String(referral.organization_name ?? 'Receiving organization'), recipientOrganizationId: referral.organization_id as string | null, purpose: 'care_coordination', purposeDetail: `Referral ${referral.number}`, categories, description: String(referral.what_was_sent ?? `Referral for ${referral.service}`), route: referral.route as string | null, referralOutId: referral.id, part2Notice: how.part2_notice === true, place: 'Outgoing referral' });
    patch.disclosure_id = logged.disclosure.id;
  }
  const history = (referral.status_history ?? []) as OwnEntry[]; const at = now().toISOString();
  // For a service the plan must authorize, the state's statuses start only after the plan's decision: no entry yet.
  if (referral.plan_tracked !== true) { const status = stepFor(await statuses(ctx.agency.id), 'sent', (o) => !o.closed && o.value !== 'draft'); Object.assign(patch, { status, status_history: [...history, { status, on, by: ctx.user.id, by_name: ctx.user.name, source: 'staff', recorded_at: at }], last_status_on: on }); }
  else if (referral.authorization_decision_on) Object.assign(patch, { status_history: [{ status: 'pending', on, by: ctx.user.id, by_name: ctx.user.name, recorded_at: at, note: 'Referral sent' }], last_status_on: on, loop_status: 'pending' });
  else patch.status_history = [];
  if (referral.follow_up_date) patch.follow_up_task_id = (await followUpTask(ctx, referral, String(toDay(referral.follow_up_date)))).id;
  const saved = await sysUpdate(ctx, 'referral_out', referral.id, patch); if (link) await issueLink(ctx, saved, link); return saved;
}

/** A transfer, warm handoff or crisis escalation: who took over and when, and never a second open one for the same service. The case here stays as it is (PROG-233). */
async function handoverReady(ctx: Ctx, r: Row, id?: string): Promise<void> {
  const kind = String(r.handover ?? 'referral'); if (kind === 'referral') return;
  if (kind !== 'transfer') { if (!String(r.taken_over_by ?? '').trim()) throw fieldError('taken_over_by', 'Taken over by is required.'); if (!r.taken_over_at) throw fieldError('taken_over_at', 'Taken over is required.'); if (new Date(String(r.taken_over_at)).getTime() > now().getTime() + 300_000) throw fieldError('taken_over_at', 'Taken over cannot be in the future.'); }
  if (kind === 'crisis_escalation') r.priority = 'urgent';
  const [same] = await query<{ number: string }>(`select number from o_referral_out where agency_id = $1 and member_id = $2 and service = $3 and deleted_at is null and sent_on is not null and closed_on is null and coalesce(handover, 'referral') = $4 and ($5::uuid is null or id <> $5::uuid) limit 1`, [ctx.agency.id, r.member_id, r.service, kind, id ?? null]);
  if (same) throw conflict(`${same.number} already records this for the same service and is still open. Add what is new there.`);
}
/** CenCal Health sends adults and children to different case management teams, so the referral waits until the age on its date is known (PROG-204). */
async function caseManagementTeam(ctx: Ctx, r: Row): Promise<Row> {
  if (r.service !== 'case_management') return {}; const { planOfPayer } = await import('../platform-console/send-gate.js');
  const [m] = await query<{ dob: string | null; payer_id: string | null }>(`select to_char(m.date_of_birth, 'YYYY-MM-DD') as dob, (select c.payer_id from o_coverage c where c.member_id = m.id and c.agency_id = m.agency_id and c.deleted_at is null and c.status = 'active' order by c.rank nulls last limit 1) as payer_id from o_member m where m.id = $1 and m.agency_id = $2`, [r.member_id, ctx.agency.id]);
  const payer = (r.payer_id as string | null) ?? m?.payer_id ?? null; if (!payer || (await planOfPayer(ctx.agency, payer)) !== 'P06') return {};
  if (!m?.dob) throw conflict('This referral waits: the member’s date of birth is missing, and the plan has one team for adults and another for children. Record the date of birth on the member first.');
  const on = toDay(r.sent_on) ?? todayOf(ctx); const age = Number(on.slice(0, 4)) - Number(m.dob.slice(0, 4)) - (on.slice(5) < m.dob.slice(5) ? 1 : 0);
  return { case_management_team: age >= 21 ? 'Adults, 21 and over' : 'Children and youth, 0 to 20' };
}
/** Creates a referral out, sent today or on the day given, or as a draft (`sent_on: null`). A referral that may not be sent as described is refused before anything is saved. */
export async function createReferralOut(ctx: Ctx, input: Row & Sending) {
  assertCan(ctx, 'referral_out.create');
  const { shared_categories, part2_notice, screening_response_id, ...fields } = input; const how = { shared_categories, part2_notice };
  const screened = async (r: RecordRow) => (typeof screening_response_id === 'string' ? (await import('./forms.js')).attachToReferral(ctx, screening_response_id, r.id) : r);
  if (fields.sent_on === null) return { referral: await screened(await sysUpdate(ctx, 'referral_out', (await createRecord(ctx, 'referral_out', { ...fields, need_id: (await needOf(ctx, fields))?.id ?? null, sent_by: null })).id, { shared_kinds: shared_categories ?? [] })), sharingCheck: [] };
  if (isTrainee(ctx)) throw badRequest('Save this referral as a draft. Your supervisor sends it.');
  await handoverReady(ctx, fields); await caseManagementTeam(ctx, fields); const { patch, decisions, link } = await readyToSend(ctx, fields, how);
  return { referral: await screened(await afterSending(ctx, await createRecord(ctx, 'referral_out', sys({ ...fields, sent_on: fields.sent_on ?? todayOf(ctx), sent_by: ctx.user.id, ...patch })), how, link)), sharingCheck: decisions };
}
/** Changes a draft, with what is meant to be shared. Nothing is checked for sending yet. */
defineAction({
  name: 'save_referral_draft', title: 'Save an outgoing referral draft', effect: 'draft', permission: ['referral_out.edit'], description: 'Changes an outgoing referral that was not sent yet.',
  input: z.object({ referral_id: z.uuid().describe('The draft referral.'), fields: z.record(z.string().max(60), z.unknown()).describe('Fields to change, by key.'), shared_categories: z.array(z.string().max(60)).max(30).describe('Kinds of information meant to be shared.') }),
  run: async (ctx, i) => {
    const draft = await getRecord(ctx, 'referral_out', i.referral_id); if (draft.sent_on || !open(draft)) throw badRequest('This referral was sent already.'); const { sent_on: _, ...fields } = i.fields;
    const saved = await updateRecord(ctx, 'referral_out', i.referral_id, fields); return { referral: await sysUpdate(ctx, 'referral_out', i.referral_id, { shared_kinds: i.shared_categories, need_id: (await needOf(ctx, { service: saved.service }))?.id ?? null }) };
  },
});
/** Sends a draft: the same checks, the same traces. */
export async function sendDraft(ctx: Ctx, id: string, input: Row & Sending) {
  assertCan(ctx, 'referral_out.edit'); const draft = await getRecord(ctx, 'referral_out', id); if (draft.sent_on) throw badRequest('This referral was sent already.'); if (!open(draft)) throw badRequest('This referral is closed.'); await assertMaySend(ctx, 'referral_out', id);
  const { shared_categories, part2_notice, ...fields } = input; const how = { shared_categories, part2_notice }; const next = { ...draft, ...fields, sent_on: fields.sent_on ?? todayOf(ctx) } as Row;
  await handoverReady(ctx, next, id); const { patch, decisions, link } = await readyToSend(ctx, next, how); Object.assign(patch, await caseManagementTeam(ctx, next)); const follow = next.follow_up_date ?? addDays(String(next.sent_on), settingsOf(ctx).referralFollowUpDays);
  return { referral: await afterSending(ctx, await updateRecord(ctx, 'referral_out', id, sys({ ...fields, ...patch, sent_on: next.sent_on, sent_by: ctx.user.id, follow_up_date: follow })), how, link), sharingCheck: decisions };
}

/** Adds a dated status entry by a named person. Earlier entries are never changed. */
export async function addReferralStatus(ctx: Ctx, id: string, input: { status: string; on?: string; closureReason?: string | null; reason?: string | null; outcome?: string | null; note?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id); if (referral.plan_tracked !== true) return ownStatus(ctx, referral, { ...input, source: 'staff', byName: ctx.user.name });
  const history = ((referral.status_history ?? []) as LoopEntry[]); const on = input.on ?? todayOf(ctx);
  const { problems, warnings } = loopEntryProblems(history, { status: input.status, on, closure_reason: input.closureReason }, { today: todayOf(ctx), plan_authorized: true, authorization_decision_on: toDay(referral.authorization_decision_on) });
  if (input.closureReason && !['declined', 'loop_closed'].includes(input.status)) problems.push('Closure reason applies only to Declined or Referral Loop Closed.');
  if (problems.length) throw badRequest(problems.join(' '));
  return { referral: await loopEntry(ctx, referral, { status: input.status, on, reason: input.closureReason ?? null, note: input.note ?? null }), warnings, closureReasonLabel: input.status === 'loop_closed' ? loopClosureReasons[String(input.closureReason)]! : null };
}
/** The day on which the receiver took the referral on: the first entry that says so, or the first one that cannot come without it. Reports measure the time to acceptance with it. */
const TAKEN_ON = new Set(['accepted', 'outreach_initiated', 'service_scheduled', 'service_provided']);
const acceptance = (r: RecordRow, status: string, on: string, received = false) => (!r.accepted_on && (TAKEN_ON.has(status) || received) ? { accepted_on: on } : {});
/** Referrals from before the field: the day is read from their status history. */
export async function fillAcceptanceDates(): Promise<void> {
  await query(`update o_referral_out r set accepted_on = h.on_day from (select o.id, min((e->>'on')::date) as on_day from o_referral_out o cross join lateral jsonb_array_elements(case when jsonb_typeof(o.status_history) = 'array' then o.status_history else '[]'::jsonb end) e
    where o.accepted_on is null and (e->>'status' = any($1::text[]) or (e->>'status' = 'loop_closed' and e->>'closure_reason' = '1') or e->>'outcome' = 'connected') group by o.id) h where h.id = r.id`, [[...TAKEN_ON]]);
}
async function loopEntry(ctx: Ctx, referral: RecordRow, e: { status: string; on: string; reason: string | null; note: string | null; byPlan?: boolean }): Promise<RecordRow> {
  const entry: OwnEntry = { status: e.status, on: e.on, by: ctx.user.id, by_name: ctx.user.name, closure_reason: e.reason, note: e.note, recorded_at: now().toISOString(), ...(e.byPlan ? { source: 'plan' as const } : {}) }; const closed = e.status === 'loop_closed';
  const saved = await sysUpdate(ctx, 'referral_out', referral.id, { status_history: [...((referral.status_history ?? []) as OwnEntry[]), entry], loop_status: e.status, last_status_on: e.on, stale_since: null, ...acceptance(referral, e.status, e.on, closed && e.reason === '1'),
    ...(closed ? { closure_reason: e.reason, closed_on: e.on, follow_up_date: null, ...(e.reason === '1' && !referral.first_service_on ? { first_service_on: e.on } : {}) } : {}) });
  if (closed) await closeTask(ctx, `referral_out:${referral.id}:follow_up`); return saved;
}

/** The plan's answer about the authorization reaches the referral. Its denial is the only thing that closes a referral as Authorization Denied (EXCH-138). */
export async function planDecided(ctx: Ctx, id: string, d: { status: string; on: string | null; reason: string | null }): Promise<void> {
  let r = await getRecord(ctx, 'referral_out', id, { system: true }); if (r.loop_status === 'loop_closed') return;
  r = await sysUpdate(ctx, 'referral_out', id, { authorization_status: d.status, authorization_decision_on: d.on, plan_denied: d.status === 'denied', stale_since: null }); if (!d.on) return;
  const last = ((r.status_history ?? []) as OwnEntry[]).at(-1); const on = last && last.on > d.on ? last.on : d.on;
  if (d.status === 'denied') await loopEntry(ctx, r, { status: 'loop_closed', on, reason: '7', note: d.reason, byPlan: true });
  else if (!last) await loopEntry(ctx, r, { status: 'pending', on, reason: null, note: 'The plan approved the authorization' });
}

/** The agency's own path. `source` says whether staff or the receiving organization answered, and `byName` who. */
export async function ownStatus(ctx: Ctx, referral: RecordRow, input: { status: string; on?: string; reason?: string | null; outcome?: string | null; note?: string | null; source: 'staff' | 'receiver'; byName: string }) {
  const list = await statuses(ctx.agency.id); const option = list.find((o) => o.value === input.status && o.active !== false); const on = input.on ?? todayOf(ctx); const history = (referral.status_history ?? []) as OwnEntry[]; const last = history.at(-1);
  if (!option) throw fieldError('status', 'Status is required.'); if (!open(referral)) throw badRequest('This referral is closed. Create a new linked referral for a new need.');
  if (!referral.sent_on) throw badRequest('This referral is a draft. Send it first.'); if (option.value === 'draft') throw fieldError('status', 'A sent referral can’t go back to draft.');
  if (on > todayOf(ctx)) throw fieldError('on', 'The status date cannot be in the future.'); if (last && on < last.on) throw fieldError('on', 'The status date cannot be earlier than the previous entry.');
  if (option.required?.includes('decline_reason') && !input.reason?.trim()) throw fieldError('reason', 'Reason is required.');
  const outcome = input.outcome ?? (option.closed && option.outcome === 'won' ? 'connected' : null); if (option.required?.includes('outcome') && !outcome) throw fieldError('outcome', 'Reason is required.');
  const entry: OwnEntry = { status: option.value, on, by: input.source === 'staff' ? ctx.user.id : 'receiver', by_name: input.byName, source: input.source, outcome, note: [input.reason, input.note].filter((x) => x?.trim()).join('. ') || null, recorded_at: now().toISOString() };
  const saved = await sysUpdate(ctx, 'referral_out', referral.id, {
    status: option.value, status_history: [...history, entry], last_status_on: on, stale_since: null, ...acceptance(referral, option.value, on, outcome === 'connected'), ...(input.reason?.trim() ? { decline_reason: input.reason.trim() } : {}),
    ...(option.closed ? { closed_on: on, follow_up_date: null, outcome, outcome_date: on, outcome_source: input.source, outcome_by: input.byName, outcome_notes: [referral.outcome_notes, input.note].filter(Boolean).join('\n') || null, ...(outcome === 'connected' && !referral.first_service_on ? { first_service_on: on } : {}) } : {}),
  });
  if (option.closed) for (const step of ['follow_up', 'answer', 'closed_to_partner']) await closeTask(ctx, `referral_out:${referral.id}:${step}`);
  return { referral: saved, warnings: [] as string[], closureReasonLabel: null };
}

/** The outcome of a referral no plan tracks: it closes with it, resolved when the member was connected. */
export async function recordReferralOutcome(ctx: Ctx, id: string, input: { outcome: string; date?: string; notes?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id);
  if (referral.plan_tracked === true) throw badRequest('This referral follows the state’s referral statuses. Record a status instead of an outcome.');
  if (!open(referral)) throw badRequest('The outcome is already recorded. Create a new linked referral for a new need.');
  const list = await statuses(ctx.agency.id); const good = input.outcome === 'connected';
  return ownStatus(ctx, referral, { status: stepFor(list, good ? 'closed_resolved' : 'closed_unresolved', (o) => Boolean(o.closed) && (o.outcome === (good ? 'won' : 'lost') || !o.outcome)), on: input.date, outcome: input.outcome, note: input.notes, source: 'staff', byName: ctx.user.name });
}

/** Records that someone checked on the referral and sets the next follow-up. */
export async function recordReferralFollowUp(ctx: Ctx, id: string, input: { note: string; nextDate?: string | null }) {
  assertCan(ctx, 'referral_out.edit');
  const referral = await getRecord(ctx, 'referral_out', id);
  if (!open(referral)) throw badRequest('This referral is closed.');
  if (!input.note.trim()) throw fieldError('note', 'Comments are required.');
  const today = todayOf(ctx); const next = input.nextDate ?? addDays(today, settingsOf(ctx).referralFollowUpDays);
  if (next < today) throw fieldError('nextDate', 'The next follow-up date is in the past.');
  await closeTask(ctx, `referral_out:${id}:follow_up`);
  const task = await followUpTask(ctx, referral, next);
  const notes = [referral.outcome_notes, `${today} ${ctx.user.name}: ${input.note.trim()}`].filter(Boolean).join('\n');
  await updateRecord(ctx, 'referral_out', id, { outcome_notes: notes, follow_up_date: next });
  return { referral: await sysUpdate(ctx, 'referral_out', id, { follow_up_count: Number(referral.follow_up_count ?? 0) + 1, follow_up_task_id: task.id }) };
}

/** A later need after a closed referral is a new one, linked to it. It starts as a draft: what may be shared and by which route is decided today, not copied from then. */
export async function reReferral(ctx: Ctx, id: string, to?: { organization_id?: string | null; organization_name?: string | null; note?: string | null }) {
  const earlier = await getRecord(ctx, 'referral_out', id); if (open(earlier) && !to) throw badRequest('The earlier referral is still open.');
  if (to) await closeTask(ctx, `referral_out:${id}:answer`);
  const same = !to; const keep = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, earlier[k] ?? null]));
  return createReferralOut(ctx, { ...keep(['member_id', 'episode_id', 'service', 'service_detail', 'need_id', 'priority', 'plan_tracked', 'payer_id', 'referral_type', 'referrer_kind', 'goal_id']), ...(same ? keep(['organization_id', 'organization_name', 'contact_id', 'contact_name', 'contact_phone', 'resource_id', 'route']) : { organization_id: to.organization_id ?? null, organization_name: to.organization_name ?? null }),
    reason: earlier.reason || `Referred again. Earlier referral: ${String(earlier.number)}.`, prior_referral_id: id, sent_on: null });
}

export async function referralWorklist(ctx: Ctx, options: { mine?: boolean; memberId?: string } = {}) {
  assertCan(ctx, 'referral_out.view');
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const params: unknown[] = [ctx.agency.id];
  const mine = options.mine ? `and (r.follow_up_owner_id = $${params.push(ctx.user.id)} or r.sent_by = $${params.length} or (r.sent_on is null and r.created_by = $${params.length}))` : '';
  const member = options.memberId ? `and r.member_id = $${params.push(options.memberId)}` : '';
  const mayOpen = `(r.follow_up_owner_id = $${params.push(ctx.user.id)} or ${openSql(ctx, 'referral_out', 'r.id', (v) => `$${params.push(v)}`)})`;
  const rows = await query<Row>(
    `select r.id, r.number, r.service, r.service_detail, r.organization_name, r.sent_on, r.status, r.loop_status, r.last_status_on, r.plan_tracked, r.authorization_status, r.authorization_decision_on, r.follow_up_date, r.follow_up_owner_id, u.name as follow_up_owner_name,
            r.follow_up_count, r.priority, r.member_id, m.first_name, m.last_name, r.episode_id, r.created_at
       from o_referral_out r join o_member m on m.id = r.member_id left join "user" u on u.id = r.follow_up_owner_id
      where r.agency_id = $1 and r.deleted_at is null and r.closed_on is null ${mine} ${member} and ${mayOpen}
      order by r.follow_up_date asc nulls last, r.sent_on asc limit 1000`, params);
  const referrals = rows.map((r): Row & { aging: ReturnType<typeof referralAging> | null; follow_up_overdue: boolean; waiting_for_plan_decision: boolean; draft: boolean } => {
    const aging = r.sent_on ? referralAging(String(toDay(r.sent_on)), toDay(r.last_status_on), today, settings.referralStaleDays) : null;
    return { ...r, aging, draft: !r.sent_on, follow_up_overdue: Boolean(r.follow_up_date && String(toDay(r.follow_up_date)) < today), waiting_for_plan_decision: r.plan_tracked === true && Boolean(r.sent_on) && !r.authorization_decision_on };
  });
  const sent = referrals.filter((r) => !r.draft); const bucket = (b: string) => sent.filter((r) => r.aging?.bucket === b).length;
  return { staleDays: settings.referralStaleDays, referrals, counts: { open: sent.length, drafts: referrals.length - sent.length, stale: sent.filter((r) => r.aging?.stale).length, followUpOverdue: sent.filter((r) => r.follow_up_overdue).length, under30: bucket('under_30'), from30: bucket('30_to_59'), from60: bucket('60_to_89'), from90: bucket('90_plus') } };
}

/** What a daily check marks once: the record says since when nobody has heard anything, and the history keeps that it was found (EXCH-166). */
export async function markStale(ctx: Ctx, object: 'referral' | 'referral_out', r: { id: string; number: string }, days: number): Promise<void> {
  await updateRecord(ctx, object, r.id, { stale_since: now().toISOString() }, { system: true });
  await audit({ agencyId: ctx.agency.id, userId: null, userName: 'SupportSync', action: 'referral_stale', object, recordId: r.id, recordLabel: r.number, summary: `Needs follow-up: no status for ${days} days` });
}

/** Daily: an open referral with nothing back gets a task when its follow-up date arrives or nothing was heard for too long, and the plan's late steps are asked about. */
export async function referralUpkeep(ctx: Ctx): Promise<{ reminders: number }> {
  const today = todayOf(ctx);
  const settings = settingsOf(ctx);
  const rows = await query<Row & { id: string; number: string }>(`select id, number, member_id, episode_id, follow_up_owner_id, follow_up_date, sent_on, last_status_on, stale_since, plan_tracked from o_referral_out where agency_id = $1 and deleted_at is null and closed_on is null and sent_on is not null`, [ctx.agency.id]);
  let reminders = 0;
  for (const row of rows) {
    const aging = referralAging(String(toDay(row.sent_on) ?? today), toDay(row.last_status_on), today, settings.referralStaleDays);
    if (aging.stale && !row.stale_since) await markStale(ctx, 'referral_out', row, aging.daysSinceUpdate);
    const due = row.follow_up_date && String(toDay(row.follow_up_date)) <= today;
    if (!due && !aging.stale) continue;
    const before = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `referral_out:${row.id}:follow_up`]);
    if (before.length) continue;
    await followUpTask(ctx, row, due ? String(toDay(row.follow_up_date)) : today);
    reminders++;
  }
  // Closed ones too: the plan's notice of a closure is expected after it.
  for (const { id } of await query<{ id: string }>(`select id from o_referral_out where agency_id = $1 and deleted_at is null and plan_tracked and sent_on is not null and (closed_on is null or closed_on >= $2::date)`, [ctx.agency.id, addDays(today, -60)])) {
    const r = await getRecord(ctx, 'referral_out', id, { system: true }); const { duties } = await dutiesOf(ctx, r, today);
    reminders += await remindDuties(ctx, 'referral_out', { id, number: String(r.number), owner: (r.follow_up_owner_id as string | null) ?? null, member_id: String(r.member_id), episode_id: (r.episode_id as string | null) ?? null }, duties);
  }
  return { reminders };
}

/** The care manager of a case changed: the open referrals they followed go to the new one. Without a new one, the supervisor is asked who takes them (EXCH-163). */
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'episode' || type !== 'updated' || !changes.care_manager_id?.from) return; const from = String(changes.care_manager_id.from); const to = (record.care_manager_id as string | null) ?? null; const sys = await systemCtx(ctx.agency.id);
  const rows = await query<{ id: string }>(`select id from o_referral_out where agency_id = $1 and deleted_at is null and closed_on is null and member_id = $2 and (episode_id = $3 or episode_id is null) and follow_up_owner_id = $4`, [ctx.agency.id, record.member_id, record.id, from]); if (!rows.length) return;
  if (!to) { await createTask(sys, { subject: `Reassign ${rows.length === 1 ? 'an open referral' : `${rows.length} open referrals`}: the case has no care manager`, assignee_id: await supervisorOf(sys, from, record.id), due_date: todayOf(sys), member_id: String(record.member_id), episode_id: record.id, source: 'Referral out', source_key: `referral_out_owner:${record.id}` }).catch(logFailure('Task to reassign referrals')); return; }
  await closeTask(sys, `referral_out_owner:${record.id}`);
  for (const { id } of rows) {
    await updateRecord(sys, 'referral_out', id, { follow_up_owner_id: to }, { system: true, reason: 'The care manager changed' });
    for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key like $2 and assignee_id = $3 and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `referral_out:${id}:%`, from])) await updateRecord(sys, 'task', t.id, { assignee_id: to }, { system: true });
  }
});

// ----- What to expect, what is suggested and what is still unknown -----

export interface ReferralGuide {
  /** What is expected from the plan, so the agency knows when to ask. Never the agency's own deadline. */
  planDuties: PlanDuty[]; planLines: PlanLine[]; planCalendar: { confirmed: boolean; source: string | null };
  closureNotice: { how: string | null; confirmed: boolean } | null;
  /** A status the recorded work points to. It stays a suggestion until a named person records it. */
  suggestion: { status: string; closureReason?: string | null; why: string } | null;
  /** What nobody has recorded yet, for an open referral. */
  unknown: string[];
}
async function dutiesOf(ctx: Ctx, r: RecordRow, today: string) {
  const lines = await planLines(ctx.agency.id, 'referral_out', r.id); const cal = await planCalendar(ctx.agency.id, r.payer_id as string | null); const last = ((r.status_history ?? []) as OwnEntry[]).at(-1);
  const duties = r.plan_tracked === true && r.sent_on ? planDuties({ sent: toDay(r.sent_on)!, decided: toDay(r.authorization_decision_on), needsDecision: true, closedOn: toDay(r.closed_on), closedByPlan: last?.source === 'plan', referralType: r.referral_type as string | null, referrerKind: r.referrer_kind as string | null, outgoing: true }, lines, cal.calendar, today) : [];
  return { lines, duties, cal };
}

/** Reads a referral against the state's closed-loop referral guidance and the work already recorded. It records nothing. */
export async function referralGuide(ctx: Ctx, id: string): Promise<ReferralGuide> {
  assertCan(ctx, 'referral_out.view');
  const r = await getRecord(ctx, 'referral_out', id); const today = todayOf(ctx); const sent = toDay(r.sent_on); const history = (r.status_history ?? []) as LoopEntry[]; const decided = toDay(r.authorization_decision_on); const tracked = r.plan_tracked === true;
  const { lines, duties, cal } = await dutiesOf(ctx, r, today);
  const [payer] = tracked && r.payer_id ? await query<{ how: string | null; source: string | null }>(`select closure_notice_how as how, closure_notice_ref as source from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, r.payer_id]) : [];
  let suggestion: ReferralGuide['suggestion'] = null;
  const unknown: string[] = [];
  if (open(r) && sent) {
    if (tracked && !decided) unknown.push('The plan’s authorization decision and its date');
    if (tracked && decided && r.first_service_on) suggestion = { status: 'loop_closed', closureReason: '1', why: 'A first service is recorded.' };
    else if (tracked && decided) {
      // A contact with the member after the referral was sent points to "Outreach Initiated".
      const [contact] = history.some((h) => h.status !== 'pending') ? [] : await query<{ on: string }>(
        `select to_char(agency_day(agency_id, attempted_at), 'YYYY-MM-DD') as on from o_outreach_attempt o where agency_id = $1 and member_id = $2 and ${attemptCountsSql('o')} and agency_day(agency_id, attempted_at) >= $3::date order by attempted_at limit 1`, [ctx.agency.id, r.member_id, sent]);
      if (contact) suggestion = { status: 'outreach_initiated', why: 'A contact with the member after the referral is in the contact log.' };
    }
    if (!history.some((h) => ['accepted', 'declined'].includes(h.status))) unknown.push('Whether the receiving organization accepted the referral');
    if (!r.first_service_on) unknown.push('Service received');
    if (!r.follow_up_date) unknown.push('The date of the next follow-up');
  }
  return { planDuties: duties, planLines: lines, planCalendar: { confirmed: cal.confirmed, source: cal.source }, closureNotice: tracked ? { how: payer?.how ?? null, confirmed: Boolean(payer?.source?.trim()) } : null, suggestion, unknown };
}

/** Sharing is blocked for want of the member's permission: a task to ask the member, so the referral can go on without that
 *  information meanwhile. Missing consent limits sharing only; it never stops the referral or the member's care. */
export async function consentTaskForReferral(ctx: Ctx, input: { memberId: string; episodeId?: string | null; categories: string[]; recipientName?: string | null }) {
  assertCan(ctx, 'referral_out.create');
  await getRecord(ctx, 'member', input.memberId);
  const kinds = input.categories.map((c) => c.replace(/_/g, ' ')).join(', ');
  const task = await createTask(ctx, {
    subject: `Ask the member for permission to share: ${kinds}`.slice(0, 200),
    description: `A referral${input.recipientName ? ` to ${input.recipientName}` : ''} could not include this information because the member’s sharing choices do not cover it.\nOffer the member the sharing form (ASCMI) from the member’s plan forms. The member may decline; the referral goes on with what may be shared.`,
    assignee_id: ctx.user.id, member_id: input.memberId, episode_id: input.episodeId ?? null, type: 'follow_up', source: 'Referral out', source_key: `referral_consent:${input.memberId}:${[...input.categories].sort().join('+')}`,
  });
  return { taskId: task.id };
}

/** Once: referrals from before the agency's own path get their place on it, and the ones that ended get the day they did. */
export async function moveReferralPaths(): Promise<void> {
  await query(`update o_referral_out set closed_on = coalesce(outcome_date, last_status_on, sent_on, agency_day(agency_id, created_at)) where closed_on is null and (outcome is not null or loop_status = 'loop_closed')`);
  await query(`update o_referral_out set outcome = coalesce(outcome, case closure_reason when '1' then 'connected' when '2' then 'declined_by_provider' when '3' then 'unable_to_reach' when '5' then 'no_longer_needed' else 'other' end) where plan_tracked is not true and closed_on is not null and outcome is null`);
  await query(`update o_referral_out set status = case when closed_on is not null then case when outcome = 'connected' then 'closed_resolved' else 'closed_unresolved' end when sent_on is null then 'draft' when loop_status in ('accepted', 'declined') then loop_status when loop_status = 'outreach_initiated' then 'in_review' else 'sent' end, loop_status = null where plan_tracked is not true and status is null`);
  // The published case workflow finished a step from a value these referrals no longer have.
  await query(`update wf_definition_version set body = replace(body::text, $1, $2)::jsonb where body::text like '%' || $1 || '%'`, ['{"op": "eq", "field": "loop_status", "value": "loop_closed"}', '{"op": "is_not_empty", "field": "closed_on"}']);
}
