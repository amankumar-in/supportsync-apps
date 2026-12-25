// The closed-loop referral to the agency: what the health plan is told about each referral it tracks. Every status is its own
// dated entry by a named person; the plan hears of it only through the monthly return file (DHCS Closed-Loop Referral
// Implementation Guidance, pp. 10-11 and 31-33). Precedent for the screen: the referral status history of findhelp and Unite Us.
import { isEcmSql, isEcmType } from '../casework/program-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, onRecordEvent, updateRecord, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, settingsOf, todayOf } from '../clinical/common.js';
import { planCalendar, planDuties, planLines, remindDuties, type PlanLine } from '../clinical/plan-contact.js';
import { attemptCountsSql } from '../programs/outreach.js';
import { loopClosureReasons, loopEntryProblems, loopStatuses, referralAging, type LoopEntry, type LoopStatus } from '../clinical/rules.js';

registerDdl(
  `create table if not exists referral_status_entry (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_id uuid not null,
     status text not null, on_date date not null, closure_reason text, note text, source text not null default 'agency', denial_code text, authorization_id uuid,
     by_id text, by_name text not null, recorded_at timestamptz not null, corrects_id uuid references referral_status_entry(id), correction_reason text,
     reported_file_id uuid, reported_at timestamptz)`,
  // A plan that takes no return file is told by staff: how, when, by whom, and the proof.
  `alter table referral_status_entry add column if not exists reported_via text, add column if not exists reported_ref text, add column if not exists reported_doc uuid, add column if not exists reported_by text`,
  // A suggestion somebody turned down with a reason does not come back until the work says something else (EXCH-181).
  `create table if not exists referral_suggestion_no (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, referral_id uuid not null, key text not null, reason text not null, by_id text, by_name text not null, at timestamptz not null, unique (referral_id, key))`,
  `create index if not exists referral_status_entry_idx on referral_status_entry (agency_id, referral_id, on_date)`,
  `create unique index if not exists referral_status_entry_corrects on referral_status_entry (corrects_id) where corrects_id is not null`,
);

export interface StatusEntry {
  id: string; referral_id: string; status: LoopStatus; on_date: string; closure_reason: string | null; note: string | null; source: 'agency' | 'plan'; denial_code: string | null;
  by_name: string; recorded_at: string; corrects_id: string | null; correction_reason: string | null; reported_file_id: string | null; reported_on: string | null; reported_file: string | null; reported_via: string | null; reported_ref: string | null; reported_doc: string | null; reported_by: string | null; replaced: boolean;
}
const ENTRY = `select e.id, e.referral_id, e.status, e.on_date::text, e.closure_reason, e.note, e.source, e.denial_code, e.by_name, e.recorded_at, e.corrects_id, e.correction_reason, e.reported_file_id,
    e.reported_via, e.reported_ref, e.reported_doc, e.reported_by, e.reported_at::text as reported_on, f.number as reported_file, exists (select 1 from referral_status_entry x where x.corrects_id = e.id) as replaced
  from referral_status_entry e left join o_exchange_file f on f.id = e.reported_file_id`;
const UNTOLD = `e.source = 'agency' and e.reported_file_id is null and e.reported_via is null and not exists (select 1 from referral_status_entry x where x.corrects_id = e.id)`;
const ORDER = `order by e.on_date, e.recorded_at, e.id`;
const live = (l: StatusEntry[]) => l.filter((e) => !e.replaced);
const day = (v: unknown): string | null => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' && v ? v.slice(0, 10) : null);
const later = (...d: Array<string | null | undefined>): string => d.filter((x): x is string => Boolean(x)).sort().at(-1) ?? '';

export const entriesOf = (agencyId: string, referralId: string) => query<StatusEntry>(`${ENTRY} where e.agency_id = $1 and e.referral_id = $2 ${ORDER}`, [agencyId, referralId]);

/** Tracked by the plan: an ECM or Community Supports referral to this agency for a plan's member. */
async function tracked(ctx: Ctx, r: RecordRow): Promise<boolean> {
  if (r.direction === 'out' || !r.payer_id || !r.program_id || r.status === 'duplicate') return false;
  if (r.service_key === 'sobering') return false;
  const [p] = await query<{ type: string; sobering: boolean }>(
    `select type, (exists (select 1 from o_episode e where e.agency_id = $1 and e.deleted_at is null and (e.referral_id = $3 or e.id = $4) and e.service_key = 'sobering')
        or (cardinality(services_offered) > 0 and not exists (select 1 from unnest(services_offered) x where x !~* 'sobering'))) as sobering from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, r.program_id, r.id, r.episode_id ?? null]);
  // The state leaves Sobering Centers out of closed-loop tracking (EXCH-143).
  return isEcmType(p?.type) || (p?.type === 'cs' && !p.sobering);
}

export interface Decision { needed: boolean; on: string | null; denied: boolean; number: string | null }
/** A status may be recorded only from the day the plan decided, when the plan must authorize the service (guidance p. 11). */
async function decisionOn(ctx: Ctx, r: RecordRow): Promise<Decision> {
  if (r.needs_authorization === false) return { needed: false, on: null, denied: false, number: null };
  if (!r.member_id) return { needed: true, on: null, denied: false, number: null };
  // The first decision the plan made on or after the referral. An outreach authorization is a decision too: it lets the agency start.
  const rows = await query<{ number: string; status: string; on: string | null }>(
    `select a.number, a.status, coalesce(a.decision_on, case when a.status in ('approved','partial') then a.start_date end)::text as on from o_authorization a
      where a.agency_id = $1 and a.member_id = $2 and a.payer_id = $3 and a.deleted_at is null and a.status in ('approved','partial','denied') and (a.program_id is null or a.program_id = $4) and ($6::text is null or a.episode_id is null or not exists (select 1 from o_episode x where x.id = a.episode_id and x.service_key is not null and x.service_key <> $6))
        and coalesce(a.decision_on, a.start_date) >= $5::date - 31 order by coalesce(a.decision_on, a.start_date), a.created_at`,
    [ctx.agency.id, r.member_id, r.payer_id, r.program_id, day(r.referral_date) ?? day(r.received_at) ?? todayOf(ctx), r.service_key ?? null]);
  const yes = rows.find((a) => a.status !== 'denied'); if (yes) return { needed: true, on: yes.on, denied: false, number: yes.number };
  // An answer that staff wrote down before there is an authorization record: the last decision counts.
  const said = (await planLines(ctx.agency.id, 'referral', r.id)).filter((l) => l.kind === 'authorization' && ['approved', 'denied'].includes(String(l.status))).at(-1);
  if (said) return { needed: true, on: said.on_date, denied: said.status === 'denied', number: null };
  return { needed: true, on: rows[0]?.on ?? null, denied: rows.length > 0, number: rows[0]?.number ?? null };
}
const startOf = (ctx: Ctx, r: RecordRow): string | null => day(r.referral_date) ?? (r.received_at ? dayIn(ctx.agency.timezone, new Date(String(r.received_at))) : null);

function check(ctx: Ctx, r: RecordRow, before: StatusEntry[], entry: { status: string; on: string; closure_reason?: string | null }, decision: Decision, plan = false): { problems: string[]; warnings: string[] } {
  const history = before.map((e) => ({ status: e.status, on: e.on_date, by: '', by_name: e.by_name, recorded_at: e.recorded_at }) as LoopEntry);
  const out = loopEntryProblems(history, entry, { today: todayOf(ctx), plan_authorized: decision.needed, authorization_decision_on: decision.on, plan_denied: plan });
  const start = startOf(ctx, r);
  if (start && entry.on < start) out.problems.push('The status date can’t be before the referral date.');
  if (decision.needed && decision.on && entry.on < decision.on) out.problems.push('The status date can’t be before the plan’s authorization decision.');
  if (entry.closure_reason && !['declined', 'loop_closed'].includes(entry.status)) out.problems.push('Closure reason applies only to Declined or Referral Loop Closed.');
  return out;
}

/** The referral shows the last entry that counts. */
async function summarize(ctx: Ctx, referralId: string): Promise<void> {
  const last = live(await entriesOf(ctx.agency.id, referralId)).at(-1);
  await updateRecord(ctx, 'referral', referralId, { loop_status: last?.status ?? null, loop_status_date: last?.on_date ?? null, loop_closure_reason: last?.closure_reason ?? null, stale_since: null }, { system: true, reason: 'Referral status recorded' });
}
interface NewEntry { status: string; on: string; closure_reason?: string | null; note?: string | null; source?: 'agency' | 'plan'; denial_code?: string | null; authorization_id?: string | null; corrects?: { id: string; reason: string } }
async function write(ctx: Ctx, referralId: string, e: NewEntry): Promise<void> {
  await query(`insert into referral_status_entry (agency_id, referral_id, status, on_date, closure_reason, note, source, denial_code, authorization_id, by_id, by_name, recorded_at, corrects_id, correction_reason) values ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [ctx.agency.id, referralId, e.status, e.on, e.closure_reason ?? null, e.note?.trim() || null, e.source ?? 'agency', e.denial_code ?? null, e.authorization_id ?? null, ctx.user.id, ctx.user.name, now(), e.corrects?.id ?? null, e.corrects?.reason ?? null]);
  await summarize(ctx, referralId); if (e.status === 'loop_closed') await closeTask(ctx, `referral:${referralId}:loop`);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: e.corrects ? 'referral_status_corrected' : 'referral_status', object: 'referral', recordId: referralId, summary: `${e.corrects ? 'Corrected a referral status' : 'Recorded a referral status'}: ${e.status} on ${e.on}`, reason: e.corrects?.reason, ip: ctx.ip, userAgent: ctx.userAgent });
}
async function load(ctx: Ctx, id: string): Promise<RecordRow> {
  const r = await getRecord(ctx, 'referral', id); if (!(await tracked(ctx, r))) throw badRequest('Health plans track only ECM and Community Supports referrals of their members.'); return r;
}

export async function addStatus(ctx: Ctx, id: string, input: { status: string; on?: string | null; closure_reason?: string | null; note?: string | null }): Promise<{ warnings: string[] }> {
  assertCan(ctx, 'referral.edit'); const r = await load(ctx, id); const on = input.on ?? todayOf(ctx);
  const { problems, warnings } = check(ctx, r, live(await entriesOf(ctx.agency.id, id)), { status: input.status, on, closure_reason: input.closure_reason }, await decisionOn(ctx, r));
  if (problems.length) throw badRequest(problems.join(' '));
  await write(ctx, id, { ...input, on }); return { warnings };
}

/** The plan denied the service: its denial closes the loop, and the agency never reports that reason (guidance p. 33). */
export async function closeForDenial(ctx: Ctx, a: RecordRow): Promise<number> {
  const rows = await query<{ id: string }>(
    `select r.id from o_referral r where r.agency_id = $1 and r.member_id = $2 and r.payer_id = $3 and r.program_id = $4 and r.deleted_at is null and coalesce(r.direction, 'in') = 'in' and r.needs_authorization is not false and coalesce(r.loop_status, '') <> 'loop_closed' and r.status <> 'duplicate'
        and (r.service_key is null or $5::uuid is null or not exists (select 1 from o_episode x where x.id = $5 and x.service_key is not null and x.service_key <> r.service_key))`,
    [ctx.agency.id, a.member_id, a.payer_id, a.program_id, a.episode_id ?? null]);
  let n = 0;
  for (const { id } of rows) {
    const r = await getRecord(ctx, 'referral', id, { system: true }); const d = await decisionOn(ctx, r); if (!d.denied) continue;
    const before = live(await entriesOf(ctx.agency.id, id)); const on = later(day(a.decision_on) ?? todayOf(ctx), before.at(-1)?.on_date, startOf(ctx, r));
    if (check(ctx, r, before, { status: 'loop_closed', on, closure_reason: '7' }, { ...d, on: d.on ?? on }, true).problems.length) continue;
    await write(ctx, id, { status: 'loop_closed', on, closure_reason: '7', source: 'plan', denial_code: (a.denial_reason as string | null)?.slice(0, 200) ?? null, authorization_id: a.id, note: `The plan denied ${String(a.number)}` }); n += 1;
  }
  return n;
}
/** The plan's denial, written down from its letter, portal or a call, closes the loop of this one referral. */
export async function closeDenied(ctx: Ctx, id: string, decidedOn: string, how: { denialCode: string | null; note: string }): Promise<void> {
  const r = await getRecord(ctx, 'referral', id); if (!(await tracked(ctx, r))) return; const before = live(await entriesOf(ctx.agency.id, id)); if (before.at(-1)?.status === 'loop_closed') return;
  const on = later(decidedOn, before.at(-1)?.on_date, startOf(ctx, r)); const { problems } = check(ctx, r, before, { status: 'loop_closed', on, closure_reason: '7' }, { needed: true, on: decidedOn, denied: true, number: null }, true);
  if (problems.length) throw badRequest(problems.join(' ')); await write(ctx, id, { status: 'loop_closed', on, closure_reason: '7', source: 'plan', denial_code: how.denialCode?.slice(0, 200) ?? null, note: how.note });
}
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'authorization' || type === 'deleted' || record.status !== 'denied' || (type === 'updated' && !changes.status)) return;
  const { systemCtx } = await import('../workflow/store.js'); await closeForDenial(await systemCtx(ctx.agency.id), record);
});

export interface Suggestion { status: LoopStatus; on: string; closure_reason: string | null; why: string; choose?: string[]; /** More than one status fits: the person picks one. */ statuses?: LoopStatus[]; key?: string }
/** What the work already on file says the next status is. It stays a suggestion until a named person records it. */
export async function suggestion(ctx: Ctx, r: RecordRow, before: StatusEntry[], decision: Decision): Promise<Suggestion | null> {
  const s = await suggested(ctx, r, before, decision); if (!s) return null; const key = [s.status, s.closure_reason ?? '', s.why].join('|');
  return (await query(`select 1 from referral_suggestion_no where agency_id = $1 and referral_id = $2 and key = $3`, [ctx.agency.id, r.id, key])).length ? null : { ...s, key };
}
async function suggested(ctx: Ctx, r: RecordRow, before: StatusEntry[], decision: Decision): Promise<Suggestion | null> {
  const last = before.at(-1); if (last?.status === 'loop_closed' || (decision.needed && !decision.on) || decision.denied) return null;
  const at = (d: string | null) => { const on = later(d, last?.on_date, decision.on, startOf(ctx, r)); return on > todayOf(ctx) ? todayOf(ctx) : on; }; const early = !last || ['pending', 'accepted'].includes(last.status);
  if (r.status === 'declined') return last?.status === 'declined' ? null : { status: 'declined', on: at(r.decided_at ? dayIn(ctx.agency.timezone, new Date(String(r.decided_at))) : null), closure_reason: '2', why: 'The referral was declined.' };
  const [e] = r.member_id ? await query<{ id: string; stage: string; engagement_status: string | null; engaged_on: string | null; closed_on: string | null }>(
    `select id, stage, engagement_status, engagement_status_date::text as engaged_on, closed_on::text from o_episode where agency_id = $1 and deleted_at is null and (referral_id = $2 or id = $3) order by created_at desc limit 1`, [ctx.agency.id, r.id, r.episode_id ?? null]) : [];
  if (e) {
    const first = await firstService(ctx.agency.id, [e.id]); const served = first.get(e.id);
    if (served) return { status: 'loop_closed', on: at(served), closure_reason: '1', why: 'The first billable service is signed.' };
    if (e.engagement_status === 'excluded') return { status: 'loop_closed', on: at(e.engaged_on), closure_reason: null, why: 'The member is excluded.', choose: ['4', '6'] };
    if (e.engagement_status === 'declined') return { status: 'loop_closed', on: at(e.engaged_on), closure_reason: '5', why: 'The member declined services.' };
    if (e.stage === 'closed') return { status: 'loop_closed', on: at(e.closed_on), closure_reason: null, why: 'The episode closed before the first service.', choose: ['3', '4', '6'] };
    const [o] = await query<{ on: string | null }>(`select min((attempted_at at time zone $3)::date)::text as on from o_outreach_attempt o where agency_id = $1 and episode_id = $2 and ${attemptCountsSql('o')}`, [ctx.agency.id, e.id, ctx.agency.timezone]);
    if (o?.on && early) return { status: 'outreach_initiated', on: at(o.on), closure_reason: null, why: 'The first outreach attempt is recorded.' };
  }
  if (e?.engagement_status === 'pending' && !last) return { status: 'accepted', on: at(e.engaged_on), closure_reason: null, why: 'The case is awaiting outreach. “Accepted” means the agency will reach out.', statuses: ['accepted', 'pending'] };
  if (r.status === 'converted' && (!last || last.status === 'pending')) return { status: 'accepted', on: at(r.decided_at ? dayIn(ctx.agency.timezone, new Date(String(r.decided_at))) : null), closure_reason: null, why: 'The referral was accepted.' };
  if (!last && ['new', 'in_review', 'waiting'].includes(String(r.status))) return { status: 'pending', on: at(startOf(ctx, r)), closure_reason: null, why: 'The referral is pending a decision.' };
  return null;
}

/** Date of the first signed, billable service of each episode, leaving out outreach (guidance p. 31). */
export async function firstService(agencyId: string, episodeIds: string[]): Promise<Map<string, string>> {
  const rows = episodeIds.length ? await query<{ episode_id: string; on: string }>(
    `select l.episode_id, min(l.service_date)::text as on from o_service_line l join o_note n on n.id = l.note_id and n.deleted_at is null and n.status in ('signed','amended')
      where l.agency_id = $1 and l.episode_id = any($2::uuid[]) and l.deleted_at is null and coalesce(l.is_outreach, false) = false and l.voided_at is null and l.status <> 'non_billable' group by 1`, [agencyId, episodeIds]) : [];
  return new Map(rows.map((x) => [x.episode_id, x.on]));
}

const byHand = (route: string | null | undefined): boolean => Boolean(route) && route !== 'return_file';
/** Staff told the plan themselves. An entry goes to the plan once: told by hand it stays out of the return file, and one in a file is not told again. */
export async function recordTold(ctx: Ctx, i: { entry_ids: string[]; via: string; on?: string | null; reference?: string | null; document_id?: string | null }): Promise<{ recorded: number }> {
  if (!i.reference?.trim() && !i.document_id) throw fieldError('reference', 'Proof is required: a confirmation number, or a file such as the fax report.'); const on = i.on ?? todayOf(ctx); if (on > todayOf(ctx)) throw fieldError('on', 'The date cannot be in the future.');
  const ids = [...new Set(i.entry_ids)]; const found = await query<{ id: string; referral_id: string; source: string; on_date: string; told: boolean; replaced: boolean; route: string | null }>(`select e.id, e.referral_id, e.source, e.on_date::text, (e.reported_file_id is not null or e.reported_via is not null) as told, exists (select 1 from referral_status_entry x where x.corrects_id = e.id) as replaced, p.status_route as route from referral_status_entry e join o_referral r on r.id = e.referral_id and r.deleted_at is null left join o_payer p on p.id = r.payer_id where e.agency_id = $1 and e.id = any($2::uuid[])`, [ctx.agency.id, ids]);
  if (found.length !== ids.length) throw notFound('Status entry');
  for (const e of found) {
    await load(ctx, e.referral_id); if (e.source === 'plan') throw conflict('The plan set this status itself.'); if (e.replaced) throw conflict('This entry was corrected. Tell the plan the corrected status.'); if (e.told) throw conflict('The plan was already told this status.');
    if (e.route === 'return_file') throw conflict('This plan gets status updates in the monthly return file.'); if (on < e.on_date) throw fieldError('on', 'The plan can’t be notified before the status date.');
  }
  if (i.document_id) { const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, i.document_id, { viaRecord: true }); const [linked] = await query(`select 1 from doc_link where document_id = $1 and object = 'referral' and record_id = any($2::uuid[])`, [i.document_id, found.map((e) => e.referral_id)]); if (!linked) throw badRequest('Upload the file on this referral.'); }
  const done = await query<{ id: string }>(`update referral_status_entry set reported_via = $3, reported_ref = $4, reported_doc = $5, reported_by = $6, reported_at = $7 where agency_id = $1 and id = any($2::uuid[]) and reported_via is null and reported_file_id is null returning id`, [ctx.agency.id, ids, i.via, i.reference?.trim() || null, i.document_id ?? null, ctx.user.name, on === todayOf(ctx) ? now() : `${on}T20:00:00Z`]);
  if (done.length !== ids.length) throw conflict('The plan was already told this status.');
  for (const e of found) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'referral_status_told', object: 'referral', recordId: e.referral_id, summary: `Recorded plan notification of a referral status by ${i.via} on ${on}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { recorded: done.length };
}

export async function loopView(ctx: Ctx, id: string) {
  const r = await getRecord(ctx, 'referral', id); if (!(await tracked(ctx, r))) return { tracked: false as const };
  const entries = await entriesOf(ctx.agency.id, id); const before = live(entries); const decision = await decisionOn(ctx, r);
  const [payer] = await query<{ status_route: string | null }>(`select status_route from o_payer where id = $1 and agency_id = $2`, [r.payer_id, ctx.agency.id]);
  const { lines, duties, confirmed } = await dutiesOf(ctx, r, before, decision);
  const authorizations = r.member_id && ctx.can('authorization.view') ? await query<{ id: string; number: string; type: string; status: string; decision_on: string | null; start_date: string | null; end_date: string | null }>(`select id, number, coalesce(type, 'initial') as type, status, decision_on::text, start_date::text, end_date::text from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and (program_id is null or program_id = $4) order by coalesce(decision_on, start_date) nulls last, created_at limit 20`, [ctx.agency.id, r.member_id, r.payer_id, r.program_id]) : [];
  const episodes = (await query<{ id: string }>(`select id from o_episode where agency_id = $1 and deleted_at is null and (referral_id = $2 or id = $3)`, [ctx.agency.id, id, r.episode_id ?? null])).map((e) => e.id); const first = [...(await firstService(ctx.agency.id, episodes)).values()].sort()[0] ?? null;
  const next = await query<{ id: string; number: string }>(`select id, number from o_referral where agency_id = $1 and re_referral_of_id = $2 and deleted_at is null order by created_at`, [ctx.agency.id, id]);
  return { tracked: true as const, first_service: first, authorizations, next, may_create: ctx.can('referral.create'), entries, lines, duties, calendar_confirmed: confirmed, stale_since: r.stale_since ?? null, tell: { by_hand: byHand(payer?.status_route), route: payer?.status_route ?? null }, decision, suggestion: await suggestion(ctx, r, before, decision), closed: before.at(-1)?.status === 'loop_closed', may_edit: ctx.can('referral.edit') };
}

/** Since when the plan has something to decide: the referral itself where the plan found the member and waits for no request, else the day the agency sent its referral form or its request. Null while nothing is with the plan. */
async function atPlanSince(ctx: Ctx, r: RecordRow): Promise<string | null> {
  // The plan named the member, and still decides only once it has the request: while the case is asked to send it, nobody asks the plan.
  if (r.referral_type === 'plan') return r.episode_id && (await query(`select 1 from o_task t where t.agency_id = $1 and t.episode_id = $2 and t.deleted_at is null and t.status not in ('done', 'cancelled') and (t.source_key like 'authorization:%:request' or exists (select 1 from wf_step s where s.agency_id = t.agency_id and s.task_id = t.id and s.work = 'authorization_request')) limit 1`, [ctx.agency.id, r.episode_id])).length ? null : startOf(ctx, r);
  if (!r.member_id) return null; const start = startOf(ctx, r) ?? todayOf(ctx);
  const [sent] = await query<{ on: string | null }>(
    `select least((select min(a.requested_on) from o_authorization a where a.agency_id = $1 and a.member_id = $2 and a.payer_id = $3 and a.deleted_at is null and a.status in ('submitted', 'pended', 'approved', 'partial', 'denied') and a.requested_on >= $5::date - 31 and (a.program_id is null or a.program_id = $4)),
        (select min(agency_day(f.agency_id, f.sent_at)) from o_plan_form f where f.agency_id = $1 and f.member_id = $2 and f.form_kind = 'referral' and f.deleted_at is null and f.sent_at >= $5::date - 31))::text as on`, [ctx.agency.id, r.member_id, r.payer_id, r.program_id, start]);
  return sent?.on ?? null;
}

async function dutiesOf(ctx: Ctx, r: RecordRow, before: StatusEntry[], decision: Decision) {
  const lines: PlanLine[] = await planLines(ctx.agency.id, 'referral', r.id); const cal = await planCalendar(ctx.agency.id, r.payer_id as string | null); const last = before.at(-1); const since = (await atPlanSince(ctx, r)) ?? decision.on; const sent = since ?? startOf(ctx, r);
  return { lines, confirmed: cal.confirmed, duties: sent ? planDuties({ sent, decided: decision.on, needsDecision: decision.needed && Boolean(since), closedOn: last?.status === 'loop_closed' ? last.on_date : null, closedByPlan: last?.source === 'plan', referralType: r.referral_type as string | null, referrerKind: r.referrer_kind as string | null, outgoing: false }, lines, cal.calendar, todayOf(ctx)) : [] };
}
/** Daily: referrals nobody recorded a status for in too long are marked, and the plan's late answers are asked about. */
export async function loopUpkeep(ctx: Ctx): Promise<{ marked: number; reminders: number }> {
  const today = todayOf(ctx); const days = settingsOf(ctx).referralStaleDays; let marked = 0; let reminders = 0; const { markStale } = await import('../clinical/referrals.js');
  const rows = await query<{ id: string }>(`select r.id from o_referral r join o_program p on p.id = r.program_id where r.agency_id = $1 and r.deleted_at is null and coalesce(r.direction, 'in') = 'in' and r.payer_id is not null and (${isEcmSql('p')} or p.type = 'cs') and coalesce(r.status, '') <> 'duplicate' and coalesce(r.loop_status, '') <> 'loop_closed' limit 5000`, [ctx.agency.id]);
  for (const { id } of rows) {
    const r = await getRecord(ctx, 'referral', id, { system: true }); const sent = startOf(ctx, r); if (!sent || !(await tracked(ctx, r))) continue; const before = live(await entriesOf(ctx.agency.id, id)); const decision = await decisionOn(ctx, r);
    const aging = referralAging(sent, before.at(-1)?.on_date ?? null, today, days); if (aging.stale && !r.stale_since) { await markStale(ctx, 'referral', { id, number: String(r.number) }, aging.daysSinceUpdate); marked += 1; }
    const { duties } = await dutiesOf(ctx, r, before, decision); reminders += await remindDuties(ctx, 'referral', { id, number: String(r.number), owner: (r.owner_id as string | null) ?? null, member_id: (r.member_id as string | null) ?? null, episode_id: (r.episode_id as string | null) ?? null }, duties);
  }
  return { marked, reminders };
}

/** Entries the plan has not been told of yet, up to the end of a period, for the return file (guidance p. 32, Table 13). */
export async function entriesToReport(agencyId: string, referralIds: string[], periodEnd: string, file: { kind: string; payerId: string; periodStart: string }): Promise<Map<string, StatusEntry[]>> {
  const rows = referralIds.length ? await query<StatusEntry>(
    `${ENTRY} where e.agency_id = $1 and e.referral_id = any($2::uuid[]) and e.on_date <= $3::date and e.source = 'agency' and e.reported_via is null and coalesce(e.closure_reason, '') <> '7' and not exists (select 1 from referral_status_entry x where x.corrects_id = e.id)
       and (e.reported_file_id is null or (f.kind = $4 and f.payer_id = $5 and f.period_start = $6::date and f.period_end = $3::date)) ${ORDER}`, [agencyId, referralIds, periodEnd, file.kind, file.payerId, file.periodStart]) : [];
  const out = new Map<string, StatusEntry[]>(); for (const e of rows) out.set(e.referral_id, [...(out.get(e.referral_id) ?? []), e]); return out;
}
export const markReported = (agencyId: string, entryIds: string[], fileId: string) => (entryIds.length ? query(`update referral_status_entry set reported_file_id = $3, reported_at = $4 where agency_id = $1 and id = any($2::uuid[])`, [agencyId, entryIds, fileId, now()]) : Promise.resolve([]));

/** Open referrals the plan tracks, with what is missing or suggested, so that a supervisor can bring them up to date before the monthly file. */
export async function loopWork(ctx: Ctx) {
  const month = `${todayOf(ctx).slice(0, 7)}-01`;
  const rows = await query<{ id: string }>(
    `select r.id from o_referral r join o_program p on p.id = r.program_id where r.agency_id = $1 and r.deleted_at is null and coalesce(r.direction, 'in') = 'in' and r.payer_id is not null and (${isEcmSql('p')} or p.type = 'cs') and coalesce(r.status, '') <> 'duplicate' and (coalesce(r.loop_status, '') <> 'loop_closed' or exists (select 1 from referral_status_entry e join o_payer y on y.id = r.payer_id where e.referral_id = r.id and y.status_route <> 'return_file' and ${UNTOLD})) order by r.received_at limit 1000`, [ctx.agency.id]);
  const seen = await visibleIds(ctx, 'referral', rows.map((x) => x.id)); const out = []; const routes = new Map((await query<{ id: string; status_route: string | null }>(`select id, status_route from o_payer where agency_id = $1`, [ctx.agency.id])).map((p) => [p.id, p.status_route]));
  for (const { id } of rows) {
    if (!seen.has(id)) continue; const r = await getRecord(ctx, 'referral', id); if (!(await tracked(ctx, r))) continue; const before = live(await entriesOf(ctx.agency.id, id)); const decision = await decisionOn(ctx, r); const last = before.at(-1);
    const tell = byHand(routes.get(String(r.payer_id))) ? before.filter((e) => e.source === 'agency' && !e.reported_file_id && !e.reported_via).length : 0; const s = await suggestion(ctx, r, before, decision); const waiting = decision.needed && !decision.on;
    out.push({ id, number: String(r.number), person: [r.person_last_name, r.person_first_name].filter(Boolean).join(', '), member_id: r.member_id, program_id: r.program_id, payer_id: r.payer_id, owner_id: r.owner_id, status: last?.status ?? null, on: last?.on_date ?? null, waiting, tell, suggestion: s, this_month: Boolean(last && last.on_date >= month) });
  }
  return { rows: out, may_edit: ctx.can('referral.edit') };
}

const status = z.enum(loopStatuses, { error: 'Status is required.' }).describe('pending: received, not reviewed. accepted: will reach out, not started. outreach_initiated: outreach has started. declined: the agency can’t take the referral. loop_closed: finished, with a reason.');
const reason = z.enum(['1', '2', '3', '4', '5', '6'], { error: 'Choose a closure reason.' }).nullish().describe(`Needed for loop_closed, asked for with declined: ${Object.entries(loopClosureReasons).filter(([k]) => k !== '7').map(([k, v]) => `${k} ${v}`).join(', ')}.`);
const on = z.iso.date('Enter a date.').nullish().describe('Date of the status. Today when left out.'); const uuid = z.uuid('Referral is required.').describe('The referral.');
defineAction({ name: 'get_referral_loop', title: 'Open the referral status history', effect: 'read', permission: ['referral.view'], description: 'The statuses recorded for a health plan’s referral to the agency, what was reported in which file, and the suggested next status.', input: z.object({ referral_id: uuid }), run: (ctx, i) => loopView(ctx, i.referral_id) });
defineAction({ name: 'list_referral_loop_work', title: 'List referral statuses to record', effect: 'read', permission: ['referral.view'], description: 'Open referrals that health plans track, with the last status and the suggested next one.', input: z.object({}), run: (ctx) => loopWork(ctx) });
defineAction({ name: 'record_referral_status', title: 'Record a referral status', effect: 'final', permission: ['referral.edit'], description: 'Adds a dated status to a health plan’s referral to the agency. The plan hears of it in the next return file.', input: z.object({ referral_id: uuid, status, on, closure_reason: reason, note: z.string().max(1000).nullish().describe('A note for staff. Not sent to the plan.') }), run: (ctx, i) => addStatus(ctx, i.referral_id, i) });
defineAction({
  name: 'record_referral_status_told', title: 'Record plan notification of a referral status', effect: 'change', permission: ['referral.edit'], description: 'For a health plan that takes no return file: records how and when staff told it a status, with proof. SupportSync sends nothing.',
  input: z.object({ entry_ids: z.array(z.uuid()).min(1, 'Choose a status.').max(50).describe('The status entries the plan was told.'), via: z.enum(['portal', 'secure_email', 'fax', 'phone', 'mail', 'in_person'], { error: 'Sent by is required.' }).describe('How the plan was told.'), on: z.iso.date('Enter a date.').nullish().describe('The day the plan was told. Today when left out.'), reference: z.string().max(200).nullish().describe('Confirmation number, or who took the call.'), document_id: z.uuid().nullish().describe('A file uploaded on the referral, such as the fax report.') }),
  run: (ctx, i) => recordTold(ctx, i),
});
defineAction({
  name: 'accept_suggested_referral_statuses', title: 'Record suggested referral statuses', effect: 'final', permission: ['referral.edit'], description: 'Records the suggested next status on each chosen referral, in the name of the person. A referral whose reason a person must choose is skipped.',
  input: z.object({ referral_ids: z.array(uuid).min(1, 'Choose at least one referral.').max(500).describe('The referrals.') }),
  run: async (ctx, i) => {
    let recorded = 0; const skipped: Array<{ id: string; why: string }> = [];
    for (const id of i.referral_ids) {
      const v = await loopView(ctx, id); const s = v.tracked ? v.suggestion : null; if (!s || s.choose || s.statuses) { skipped.push({ id, why: s ? (s.statuses ? 'Choose the status on the referral.' : 'Choose the closure reason on the referral.') : 'No status is suggested.' }); continue; }
      try { await addStatus(ctx, id, { status: s.status, on: s.on, closure_reason: s.closure_reason, note: s.why }); recorded += 1; } catch (e) { skipped.push({ id, why: (e as Error).message }); }
    }
    return { recorded, skipped };
  },
});
defineAction({
  name: 'dismiss_referral_suggestion', title: 'Dismiss a suggested referral status', effect: 'change', permission: ['referral.edit'], description: 'Turns down the suggested status of a referral with a reason. Nothing is recorded for the plan. It is suggested again only when the work on file says something new.',
  input: z.object({ referral_id: uuid, key: z.string().min(3).max(400).describe('The suggestion, as the referral shows it.'), reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it does not fit.') }),
  run: async (ctx, i) => {
    await load(ctx, i.referral_id); await query(`insert into referral_suggestion_no (agency_id, referral_id, key, reason, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (referral_id, key) do nothing`, [ctx.agency.id, i.referral_id, i.key, i.reason, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'referral_suggestion_dismissed', object: 'referral', recordId: i.referral_id, summary: 'Dismissed a suggested referral status', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent }); return { dismissed: true };
  },
});
defineAction({
  name: 'create_linked_referral', title: 'Create a new linked referral', effect: 'change', permission: ['referral.create'], description: 'After a referral loop closed: starts a new referral of the same person for a later need, linked to the closed one.',
  input: z.object({ referral_id: uuid, reason: z.string().trim().min(3, 'Referral reason is required.').max(4000).describe('Why the person is referred again.') }),
  run: async (ctx, i) => {
    const r = await load(ctx, i.referral_id); if (live(await entriesOf(ctx.agency.id, i.referral_id)).at(-1)?.status !== 'loop_closed') throw conflict('This referral is still open. Record its next status instead.');
    const keep = ['program_id', 'payer_id', 'member_id', 'person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_phone_unknown', 'person_address', 'person_county', 'person_language', 'origin', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_title', 'referrer_npi', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'referrer_kind', 'referral_type', 'needs_authorization'];
    const { createRecord } = await import('../../platform/engine.js'); const made = await createRecord(ctx, 'referral', { ...Object.fromEntries(keep.filter((k) => r[k] !== null && r[k] !== undefined).map((k) => [k, r[k]])), direction: 'in', status: 'new', reason: i.reason, received_at: now().toISOString(), referral_date: todayOf(ctx), re_referral_of_id: r.id });
    return { referral_id: made.id, number: made.number };
  },
});
defineAction({
  name: 'correct_referral_status', title: 'Correct a referral status', effect: 'final', permission: ['referral.edit'], description: 'Replaces a wrong status entry. The first entry stays in the history. An entry that a sent return file already reported can’t be corrected: record a new status.',
  input: z.object({ entry_id: z.uuid('Entry is required.').describe('The entry to correct.'), status, on: z.iso.date('Date is required.').describe('The right date.'), closure_reason: reason, reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why the entry was wrong.') }),
  run: async (ctx, i) => {
    const [e] = await query<{ id: string; referral_id: string; source: string; reported_file_id: string | null }>(`select id, referral_id, source, reported_file_id from referral_status_entry where id = $1 and agency_id = $2`, [i.entry_id, ctx.agency.id]); if (!e) throw notFound('Status entry');
    const r = await load(ctx, e.referral_id); const all = live(await entriesOf(ctx.agency.id, e.referral_id)); if (!all.some((x) => x.id === e.id)) throw conflict('This entry was already corrected.');
    if (e.source === 'plan') throw conflict('The plan set this status. Correct the authorization instead.');
    if (all.find((x) => x.id === e.id)!.reported_via) throw conflict('The plan was already told this status. Record a new status instead.');
    if (e.reported_file_id) throw conflict('A return file already reported this status to the plan. Record a new status instead.');
    if (all.at(-1)!.id !== e.id) throw conflict('Correct the latest entry first.');
    const { problems, warnings } = check(ctx, r, all.slice(0, -1), i, await decisionOn(ctx, r)); if (problems.length) throw badRequest(problems.join(' '));
    await write(ctx, e.referral_id, { status: i.status, on: i.on, closure_reason: i.closure_reason, corrects: { id: e.id, reason: i.reason } }); return { warnings };
  },
});

/** Closing a case closes the loop of the referral it began with, with the reason chosen on the closing. */
export async function closeWithCase(ctx: Ctx, referralId: string, endDate: string, closure: string | null): Promise<void> {
  const r = await getRecord(ctx, 'referral', referralId, { system: true }); if (!closure || !(await tracked(ctx, r))) return;
  const before = live(await entriesOf(ctx.agency.id, referralId)); const decision = await decisionOn(ctx, r); const at = later(endDate, before.at(-1)?.on_date, decision.on, startOf(ctx, r));
  if (closure === '7' || before.at(-1)?.status === 'loop_closed') return; const { problems } = check(ctx, r, before, { status: 'loop_closed', on: at, closure_reason: closure }, decision);
  // Without the plan's decision no status may be reported yet. The case still closes, and someone is asked to finish the referral.
  if (problems.length) { await createTask(ctx, { subject: `Close the loop on the referral: ${problems[0]}`, lines: [['Referral', String(r.number)]], assignee_id: (r.owner_id as string | null) ?? ctx.user.id, due_date: todayOf(ctx), member_id: r.member_id as string, source: 'Referrals', source_key: `referral:${referralId}:loop` }); return; }
  await write(ctx, referralId, { status: 'loop_closed', on: at, closure_reason: closure, note: 'The case closed' });
}
