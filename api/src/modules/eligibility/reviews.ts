// Coverage changes: one open item per member and payer, worked by a person. Precedents: athenahealth and Availity coverage
// discovery (differences side by side, accepted one at a time) and the research rules for a change of plan: the payer on the case is
// never switched by the product, nothing is authorized, and charges after the change wait.
import { usDays } from '../../lib/words.js';
import { holdersOf } from '../../platform/by-role.js';
import { isEcmSql } from '../casework/program-rules.js';
import { supervisorFor } from '../workforce/supervisor.js';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, HttpError, ifMissing } from '../../lib/errors.js';
import { area, bool, date, num, pick, ref, text } from '../../objects/helpers.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, onRecordEvent, updateRecord, visibleIds } from '../../platform/engine.js';
import { settle } from '../../platform/facts.js';
import type { RecordRow } from '../../platform/types.js';
import { VERIFIED } from './latest.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { listSteps, takeStep, type Ask, type Step } from '../compliance/flow.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { systemCtx } from '../workflow/store.js';

export const CHANGE = 'coverage_change';
export const changePath = (id: string) => `/eligibility/changes/${id}`;
/** Changes that put the coverage itself in doubt: unbilled charges from that date wait for the decision. */
export const DOUBT = ['lost_coverage', 'not_active', 'not_found', 'unclear', 'conflict', 'plan_changed', 'managed_care_plan_changed', 'medicare_advantage'];
const URGENT = ['lost_coverage', 'not_active', 'not_found', 'conflict', 'plan_changed', 'managed_care_plan_changed', 'medicare_advantage'];
/** Kinds an agency may not switch off (ELIG-121). */
export const ALWAYS = ['lost_coverage', 'not_active', 'not_found', 'plan_changed', 'managed_care_plan_changed', 'conflict'];

export interface Proposal { key: string; on: 'coverage' | 'member'; field: string; label: string; from: string | null; to: string; state: 'open' | 'accepted' | 'declined'; by?: string; at?: string }
/** What a plan's file says about coverage nobody recorded yet. It covers nothing until a person adds it. */
export interface NewCoverage { plan_name: string | null; member_number: string | null; from: string | null; from_why: string; medicare: boolean | null; file_id: string; file: string; row: number }
export interface Found { memberId: string; coverageId: string | null; payerId: string; checkId?: string | null; source: 'payer' | 'portal' | 'plan_file' | 'member' | 'intake'; kinds: string[]; summary: string[]; serviceDate?: string | null; endedOn?: string | null; newPlan?: string | null; proposals?: Proposal[]; /** Coverage a file lists that is not on record. */ newCoverage?: NewCoverage; /** The caller asks for the decision itself, once for all members of a file. */ noTask?: boolean; subject?: string; fallbackAssigneeId?: string | null; quiet?: string[] }

const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const uniq = <T,>(list: T[]) => [...new Set(list)];
// Each person chooses in Settings, Notifications whether this also comes by email or on the phone. The words name no member.
registerNotificationEvent({ key: 'eligibility.change', group: 'Eligibility', label: 'Coverage of a member I work with changes', defaults: { push: true } });
const key = (id: string) => `coverage_change:${id}:decide`;

/** The people a coverage problem concerns: the care manager, their supervisor and the billing staff. */
async function team(ctx: Ctx, memberId: string, fallback: string | null | undefined) {
  const [m] = await query<{ cm: string | null; backup: string | null; episode: string | null; lead: string | null; supervisor: string | null }>(
    `select m.care_manager_id as cm, m.backup_care_manager_id as backup, e.id as episode, e.care_manager_id as lead, e.supervisor_id as supervisor from o_member m
       left join lateral (select id, care_manager_id, supervisor_id from o_episode where agency_id = m.agency_id and member_id = m.id and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1) e on true where m.agency_id = $1 and m.id = $2`, [ctx.agency.id, memberId]);
  const [referral] = await query<{ owner_id: string | null }>(`select owner_id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null and owner_id is not null order by received_at desc limit 1`, [ctx.agency.id, memberId]);
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])).map((r) => r.user_id));
  const first = (...ids: Array<string | null | undefined>) => ids.find((id): id is string => Boolean(id && active.has(id))) ?? null;
  const owner = first(m?.cm, m?.lead, m?.backup, referral?.owner_id, fallback, ctx.user.id);
  const billing = (await holdersOf(ctx.agency.id, ['billing_specialist', 'billing_manager'])).map((r) => r.user_id);
  return { owner, backup: first(m?.backup) === owner ? null : first(m?.backup), supervisor: await supervisorFor(ctx.agency.id, owner, m?.episode), billing, episode: m?.episode ?? null };
}

/** Opens the change, or adds to the one already open for this member and payer. Returns it with the task that asks for the decision. */
export async function openChange(ctx: Ctx, f: Found): Promise<{ id: string; taskId: string | null } | null> {
  const off = (((ctx.agency.settings ?? {}) as { eligibility?: { quietKinds?: string[] } }).eligibility?.quietKinds ?? []).filter((k) => !ALWAYS.includes(k));
  const kinds = uniq(f.kinds).filter((k) => !off.includes(k)); if (!kinds.length) return null;
  const today = agencyToday(ctx);
  const [had] = await query<{ id: string }>(`select id from o_coverage_change where agency_id = $1 and member_id = $2 and payer_id is not distinct from $3 and status = 'open' and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, f.memberId, f.payerId]);
  const people = await team(ctx, f.memberId, f.fallbackAssigneeId);
  let record: RecordRow; let news = true;
  if (had) {
    const open = await getRecord(ctx, CHANGE, had.id, { system: true, audit: false }); const before = (open.kinds as string[] | null) ?? []; const old = (open.proposals as Proposal[] | null) ?? [];
    news = kinds.some((k) => !before.includes(k));
    record = await sysUpdate(ctx, CHANGE, had.id, {
      kinds: uniq([...before.filter((k) => k !== 'not_verified'), ...kinds]), summary: uniq([...String(open.summary ?? '').split('\n').filter(Boolean), ...f.summary]).join('\n').slice(0, 8000), eligibility_check_id: f.checkId ?? open.eligibility_check_id ?? null, coverage_id: open.coverage_id ?? f.coverageId, ended_on: f.endedOn ?? day(open.ended_on), new_plan_name: f.newPlan ?? open.new_plan_name ?? null,
      ...(f.newCoverage ? { new_coverage: f.newCoverage } : {}), proposals: [...old.filter((p) => !(f.proposals ?? []).some((n) => n.key === p.key)), ...(f.proposals ?? [])],
    }, 'More was found');
  } else record = await sysCreate(ctx, CHANGE, { member_id: f.memberId, coverage_id: f.coverageId, payer_id: f.payerId, episode_id: people.episode, eligibility_check_id: f.checkId ?? null, kinds, source: f.source, found_on: today, service_date: f.serviceDate ?? today, ended_on: f.endedOn ?? null, new_plan_name: f.newPlan ?? null, summary: f.summary.join('\n').slice(0, 8000), proposals: f.proposals ?? [], new_coverage: f.newCoverage ?? null, owner_user_id: people.owner, backup_user_id: people.backup, steps: [] });
  if (kinds.includes('lost_coverage') || kinds.includes('not_active')) await markAuthorizations(ctx, f.memberId, f.payerId, f.endedOn ?? f.serviceDate ?? today);
  if (!news || f.noTask) return { id: record.id, taskId: null };
  const urgent = kinds.some((k) => URGENT.includes(k)); const [payer] = await query<{ name: string }>(`select coalesce(short_name, name) as name from o_payer where id = $1 and agency_id = $2`, [f.payerId, ctx.agency.id]);
  const subject = f.subject ?? `Decide the coverage change with ${payer?.name ?? 'the payer'}`;
  const task = await createTask(ctx, { subject, lines: [...f.summary, urgent ? 'Services on or after this date may not be paid until coverage is confirmed.' : null, { open: 'Open coverage change', to: `/eligibility/changes/${record.id}` }], due_date: today, priority: urgent ? 'high' : 'normal', assignee_id: String(record.owner_user_id ?? people.owner ?? ctx.user.id), member_id: f.memberId, episode_id: people.episode, type: 'eligibility_check', source: 'eligibility', source_key: key(record.id) });
  const told = urgent ? uniq([record.owner_user_id as string | null, people.supervisor, ...people.billing]) : [record.owner_user_id as string | null];
  const also = ((ctx.agency.settings ?? {}) as { eligibility?: { notifyIds?: string[] } }).eligibility?.notifyIds ?? [];
  await notifyMany(ctx.agency.id, uniq([...told, ...(urgent ? also : [])]).filter((x): x is string => Boolean(x)), { kind: 'eligibility', event: 'eligibility.change', title: subject, body: urgent ? 'A member’s coverage changed. Open it to decide what happens next.' : 'Open it to see what the payer shows.', link: changePath(record.id) });
  // Billing looks at what it has not sent yet, and intake asks the member, beside the care manager's decision.
  if (urgent && people.billing[0]) await createTask(ctx, { subject: 'Review the charges after a coverage change', due_date: today, priority: 'high', assignee_id: people.billing[0], member_id: f.memberId, episode_id: people.episode, type: 'follow_up', source: 'eligibility', source_key: `coverage_change:${record.id}:billing` });
  const held = await recheckCharges(ctx, f.memberId, f.payerId, f.endedOn ?? f.serviceDate ?? today, kinds); const [intake] = held ? await holdersOf(ctx.agency.id, 'intake_coordinator') : [];
  if (intake) await createTask(ctx, { subject: 'Ask the member about their coverage: charges are on hold', due_date: today, priority: 'high', assignee_id: intake.user_id, member_id: f.memberId, episode_id: people.episode, type: 'follow_up', source: 'eligibility', source_key: `coverage_change:${record.id}:intake` });
  return { id: record.id, taskId: task.id };
}

/** Authorizations under coverage that ended are marked for review. Nothing is closed (ELIG-124). */
async function markAuthorizations(ctx: Ctx, memberId: string, payerId: string, on: string | null): Promise<void> {
  const list = await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and status in ('approved', 'partial', 'submitted', 'pended') and ${on ? `(end_date is null or end_date >= $4::date) and coverage_ended_on is distinct from $4::date` : 'coverage_ended_on is not null and $4::date is null'}`, [ctx.agency.id, memberId, payerId, on]);
  for (const a of list) await sysUpdate(ctx, 'authorization', a.id, { coverage_ended_on: on }, on ? 'Its coverage was reported as ended' : 'Coverage confirmed');
}
/** Unbilled charges from the date are checked again, so they are held or released by what is known now. */
async function recheckCharges(ctx: Ctx, memberId: string, payerId: string, from: string, kinds: string[]): Promise<number> {
  // Other coverage found: the unbilled charges are checked again, so that they carry its warning or hold (ELIG-148, 149).
  if (!kinds.some((k) => DOUBT.includes(k) || ['new_other_coverage', 'dsnp'].includes(k))) return 0; const { recheckWhere } = await import('../billing/lines.js');
  try { return (await recheckWhere(ctx, 't.member_id = $2 and t.payer_id = $3 and t.service_date >= $4::date', [memberId, payerId, from])).held; } catch (e) { console.error('Charges could not be checked again', e); return 0; }
}
/** The open change that makes a date of service uncertain, for the charge checks. */
export async function doubtOn(ctx: Ctx, memberId: string, payerId: string, on: string): Promise<{ number: string; summary: string } | null> {
  const [r] = await query<{ number: string; summary: string }>(`select number, split_part(summary, E'\\n', 1) as summary from o_coverage_change where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and status = 'open' and kinds && $4 and coalesce(ended_on, service_date, found_on) <= $5::date order by found_on limit 1`, [ctx.agency.id, memberId, payerId, DOUBT, on]);
  return r ?? null;
}

/**
 * A check entered by mistake was corrected: what it alone started is taken back, with its tasks, its marks on authorizations and the hold on charges. A change that was open before that check, or that rests
 * on a later one, stays for a person. What the right check says is looked at afterwards, as for every answer.
 */
export async function takeBack(ctx: Ctx, wrong: RecordRow, reason: string): Promise<void> {
  await settle(ctx, VERIFIED, (await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null`, [ctx.agency.id, wrong.member_id, wrong.payer_id])).map((c) => c.id));
  for (const r of await query<{ id: string; kinds: string[]; since: string }>(`select id, kinds, to_char(coalesce(ended_on, service_date, found_on), 'YYYY-MM-DD') as since from o_coverage_change where agency_id = $1 and eligibility_check_id = $2 and deleted_at is null and status = 'open' and created_at >= $3`, [ctx.agency.id, wrong.id, wrong.created_at])) {
    await sysUpdate(ctx, CHANGE, r.id, { status: 'resolved', outcome: 'no_change', outcome_note: `The check it came from was corrected: ${reason}`, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id.startsWith('system') ? null : ctx.user.id }, 'The check was corrected'); await closeTasks(ctx, r.id);
    await markAuthorizations(ctx, String(wrong.member_id), String(wrong.payer_id), null); await recheckCharges(ctx, String(wrong.member_id), String(wrong.payer_id), r.since, r.kinds);
  }
}

/** An active answer settles an item that only waited for a check. */
export async function settleUnverified(ctx: Ctx, memberId: string, payerId: string, said: string): Promise<void> {
  for (const r of await query<{ id: string; kinds: string[] }>(`select id, kinds from o_coverage_change where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and status = 'open'`, [ctx.agency.id, memberId, payerId])) {
    if (r.kinds.some((k) => !['not_verified', 'unclear', 'member_reported'].includes(k))) continue;
    await sysUpdate(ctx, CHANGE, r.id, { status: 'resolved', outcome: 'verified', outcome_note: said, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id.startsWith('system') ? null : ctx.user.id }, 'Coverage verified'); await closeTasks(ctx, r.id);
  }
  await markAuthorizations(ctx, memberId, payerId, null);
}

// ----- Deciding -----
type S = null;
const isOpen = (r: RecordRow) => r.status === 'open';
const edits = (ctx: Ctx) => ctx.can('coverage.edit');
/** Ending coverage and confirming a new plan belong to a supervisor or an administrator (ELIG-118). */
const confirms = (ctx: Ctx) => edits(ctx) && ctx.can('coverage.confirm_change');
const kindsOf = (r: RecordRow) => (r.kinds as string[] | null) ?? [];
const openProposals = (r: RecordRow) => ((r.proposals as Proposal[] | null) ?? []).filter((p) => p.state === 'open');
async function closeTasks(ctx: Ctx, id: string): Promise<void> { for (const k of [key(id), `coverage_change:${id}:billing`, `coverage_change:${id}:intake`]) await closeTask(ctx, k); }
async function resolve(ctx: Ctx, r: RecordRow, outcome: string, note: string | null, more: Record<string, unknown> = {}) {
  await closeTasks(ctx, r.id); await closeFileTask(ctx, r);
  return { patch: { status: 'resolved', outcome, outcome_note: note, resolved_on: agencyToday(ctx), resolved_by: ctx.user.id, proposals: ((r.proposals as Proposal[] | null) ?? []).map((p) => (p.state === 'open' ? { ...p, state: 'declined', by: ctx.user.name, at: now().toISOString() } : p)), ...more }, note };
}
export const coverageTask = (fileId: string) => `exchange_file:${fileId}:coverage`;
/** Open changes for coverage that a file lists, of one file or of all. What the file says is encrypted, so the file is compared here. */
export const listed = async (ctx: Ctx, fileId?: string): Promise<string[]> => (await query<{ id: string; coverage_id: string | null; new_coverage: NewCoverage }>(`select id, coverage_id, new_coverage from o_coverage_change where agency_id = $1 and status = 'open' and deleted_at is null and new_coverage is not null order by found_on, number`, [ctx.agency.id])).filter((r) => (fileId ? r.new_coverage.file_id === fileId : true) && !r.coverage_id).map((r) => r.id);
/** The one task for all coverage of a file closes with its last item. */
async function closeFileTask(ctx: Ctx, r: RecordRow): Promise<void> {
  const file = (r.new_coverage as NewCoverage | null)?.file_id; if (!file) return;
  if (!(await listed(ctx, file)).some((x) => x !== r.id)) await closeTask(ctx, coverageTask(file));
}
/** Adds the coverage a file lists, in the name of the person who confirms it. */
async function addListed(ctx: Ctx, r: RecordRow, v: { plan_name: string | null; member_number: string | null; from: string; medicare: boolean | null }): Promise<RecordRow> {
  const n = r.new_coverage as NewCoverage; const [has] = await query<{ id: string }>(`select id from o_coverage where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and (end_date is null or end_date >= $4::date) limit 1`, [ctx.agency.id, r.member_id, r.payer_id, v.from]);
  if (has) throw badRequest('This member already has coverage with this plan from that day. Resolve the item without a change.');
  const payer = await getRecord(ctx, 'payer', String(r.payer_id), { audit: false });
  return createRecord(ctx, 'coverage', { member_id: r.member_id, payer_id: r.payer_id, plan_name: v.plan_name || payer.name, member_number_text: v.member_number, effective_date: v.from, rank: 1, status: 'active', ...(v.medicare === null ? {} : { medicare_dual: v.medicare }), notes: `Listed in plan file ${n.file}, row ${n.row}, and confirmed by ${ctx.user.name}. ${n.from_why} Not verified until an eligibility check confirms it.` }, { decided: true, reason: `Confirmed from plan file ${n.file}, row ${n.row}` });
}
async function endCoverage(ctx: Ctx, r: RecordRow, on: string): Promise<void> {
  if (!r.coverage_id) throw badRequest('No coverage record is linked to this change.');
  const c = await getRecord(ctx, 'coverage', String(r.coverage_id)); if (day(c.effective_date) && on < day(c.effective_date)!) throw badRequest('End date: enter a day on or after the coverage began.');
  await updateRecord(ctx, 'coverage', c.id, { end_date: on, end_reason: c.end_reason ?? `Confirmed from coverage change ${String(r.number)}`, ...(on < agencyToday(ctx) ? { status: 'inactive' } : {}) }, { decided: true, reason: `Coverage change ${String(r.number)}` });
  await markAuthorizations(ctx, String(r.member_id), String(r.payer_id), on);
}

export const changeSteps: Step<S>[] = [
  { key: 'add', label: 'Add this coverage', primary: (r) => kindsOf(r).includes('plan_file_new'), open: (r, ctx) => isOpen(r) && edits(ctx) && ctx.can('coverage.create') && !r.coverage_id && Boolean(r.new_coverage),
    asks: (r) => { const n = r.new_coverage as NewCoverage; return [{ ...text('plan_name', 'Plan name', { maxLength: 200 }), initial: n.plan_name }, { ...text('member_number', 'Member ID with the plan', { required: true, maxLength: 80 }), initial: n.member_number }, { ...date('from', 'Effective date', { required: true, help: n.from_why }), initial: n.from }, { ...bool('medicare', 'Also has Medicare'), initial: n.medicare === true }]; },
    run: async (ctx, r, v) => { const made = await addListed(ctx, r, { plan_name: (v.plan_name as string | null) ?? null, member_number: String(v.member_number), from: String(v.from), medicare: v.medicare === true ? true : (r.new_coverage as NewCoverage).medicare === null ? null : false }); return resolve(ctx, r, 'confirmed', `Coverage added from plan file ${(r.new_coverage as NewCoverage).file}`, { new_coverage_id: made.id }); } },
  { key: 'use', label: 'Use the payer’s details', primary: (r) => openProposals(r).length > 0 && !kindsOf(r).some((k) => DOUBT.includes(k)), open: (r, ctx) => isOpen(r) && edits(ctx) && openProposals(r).length > 0 && (Boolean(r.coverage_id) || openProposals(r).every((p) => p.on === 'member')),
    asks: (r) => openProposals(r).map((p) => ({ ...bool(p.key, `${p.label}: ${p.to}`, { help: `Now ${p.from ?? 'empty'}` }), initial: true })),
    run: async (ctx, r, v) => {
      const list = (r.proposals as Proposal[]).map((p): Proposal => (p.state !== 'open' ? p : { ...p, state: v[p.key] === true ? 'accepted' : 'declined', by: ctx.user.name, at: now().toISOString() })); const taken = list.filter((p) => v[p.key] === true);
      if (!taken.length) throw badRequest('Select at least one detail, or resolve without changes.');
      for (const on of ['coverage', 'member'] as const) { const patch = Object.fromEntries(taken.filter((p) => p.on === on).map((p) => [p.field, p.field === 'share_of_cost' ? Number(p.to) : p.field === 'medicare_dual' ? p.to === 'Yes' : p.to])); if (Object.keys(patch).length) await updateRecord(ctx, on, String(on === 'member' ? r.member_id : r.coverage_id), patch, { reason: `Accepted from ${r.source === 'plan_file' ? 'the plan’s file' : 'the payer’s answer'}, ${String(r.number)}` }); }
      const note = `Accepted: ${taken.map((p) => p.label).join(', ')}`; const only = kindsOf(r).every((k) => ['details', 'aid_code_changed', 'pcp_changed', 'share_of_cost'].includes(k));
      if (only) { const out = await resolve(ctx, { ...r, proposals: list }, 'confirmed', note); return out; }
      return { patch: { proposals: list }, note };
    } },
  { key: 'new_plan', label: 'Confirm new plan', primary: (r) => kindsOf(r).some((k) => ['plan_changed', 'managed_care_plan_changed', 'medicare_advantage'].includes(k)), open: (r, ctx) => isOpen(r) && confirms(ctx) && Boolean(r.coverage_id), warning: 'The current coverage ends the day before, and the open case and its unbilled charges move to the new plan. No authorization is created and nothing is sent to a plan.',
    asks: async (r, ctx) => { const c = await getRecord(ctx, 'coverage', String(r.coverage_id), { audit: false }); return [ref('payer_id', 'New plan', 'payer', { required: true, help: r.new_plan_name ? `The payer names ${String(r.new_plan_name)}.` : undefined }), { ...date('from', 'First day with the new plan', { required: true }), initial: day(r.ended_on) ? addDays(day(r.ended_on)!, 1) : day(r.service_date) }, { ...text('member_number', 'Member ID with the new plan', { required: true, maxLength: 80 }), initial: c.member_number_text }, { ...bool('move_case', 'Move the open case to the new plan'), initial: true }, { ...area('note', 'Note'), rows: 3 }]; },
    run: async (ctx, r, v) => {
      const payer = await getRecord(ctx, 'payer', String(v.payer_id), { audit: false }); if (v.payer_id === r.payer_id) throw badRequest('New plan: choose a plan other than the current one.'); const from = String(v.from);
      const old = await getRecord(ctx, 'coverage', String(r.coverage_id)); await endCoverage(ctx, r, addDays(from, -1));
      const made = await createRecord(ctx, 'coverage', { member_id: r.member_id, payer_id: payer.id, plan_name: payer.name, member_number_text: v.member_number, effective_date: from, rank: old.rank ?? 1, aid_code: old.aid_code ?? null, county: old.county ?? null, status: 'active', notes: `From coverage change ${String(r.number)}. Not verified until an eligibility check confirms it.` }, { decided: true });
      const [episode] = r.episode_id ? [await getRecord(ctx, 'episode', String(r.episode_id), { system: true, audit: false })] : [];
      if (episode && v.move_case === true) await updateRecord(ctx, 'episode', episode.id, { payer_id: payer.id }, { reason: `Coverage change ${String(r.number)}` });
      await sysCreate(ctx, 'transition_event', { member_id: r.member_id, episode_id: episode?.id ?? null, type: 'plan_change', admit_date: from <= agencyToday(ctx) ? from : agencyToday(ctx), source: 'plan', source_detail: `Coverage change ${String(r.number)}`.slice(0, 200), owner_user_id: r.owner_user_id ?? null });
      const [recent] = await query<{ on: string }>(`select to_char(max(n.service_date), 'YYYY-MM-DD') as "on" from o_note n join o_program p on p.id = n.program_id where n.agency_id = $1 and n.member_id = $2 and n.deleted_at is null and ${isEcmSql('p')} and n.signed_at is not null and n.status not in ('superseded', 'entered_in_error', 'closed_unsigned') and n.service_date >= $3::date - 90`, [ctx.agency.id, r.member_id, from]);
      await createTask(ctx, { subject: `Ask ${String(payer.short_name ?? payer.name)} for the ECM authorization`, assignee_id: (r.owner_user_id as string | null) ?? ctx.user.id, member_id: String(r.member_id), episode_id: episode?.id ?? null, due_date: agencyToday(ctx), priority: 'high', type: 'follow_up', source: 'eligibility', source_key: `coverage_change:${r.id}:authorization`,
        description: `${recent?.on ? `The member received ECM on ${recent.on}. ` : ''}State guidance: a new plan must automatically authorize ECM for a member who received ECM in the last 90 days with the previous plan, under the conditions in the ECM Policy Guide. Record the plan’s own authorization when it arrives.` });
      const { recaptureForPlan } = await import('../billing/lines.js'); await recaptureForPlan(ctx, String(r.member_id), String(r.payer_id), payer.id, made.id, from);
      return resolve(ctx, r, 'confirmed', (v.note as string | null) ?? usDays(`Moved to ${String(payer.name)} from ${from}`), { new_coverage_id: made.id });
    } },
  { key: 'end', label: 'End this coverage', primary: (r) => kindsOf(r).some((k) => ['lost_coverage', 'coverage_end_date', 'plan_file_ended', 'not_active'].includes(k)), danger: true, open: (r, ctx) => isOpen(r) && confirms(ctx) && Boolean(r.coverage_id), warning: 'Unbilled charges after this date are held. Sent claims are not changed.',
    asks: (r) => [{ ...date('on', 'End date', { required: true }), initial: day(r.ended_on) }, { ...area('note', 'Note'), rows: 3 }],
    run: async (ctx, r, v) => { await endCoverage(ctx, r, String(v.on)); return resolve(ctx, r, 'confirmed', (v.note as string | null) ?? usDays(`Coverage ended ${String(v.on)}`)); } },
  { key: 'other', label: 'Add the other coverage', primary: (r) => kindsOf(r).some((k) => ['new_other_coverage', 'medicare_started'].includes(k)), open: (r, ctx) => isOpen(r) && edits(ctx) && ctx.can('coverage.create') && kindsOf(r).some((k) => ['new_other_coverage', 'medicare_started', 'medicare_advantage', 'dsnp'].includes(k)),
    asks: (r) => [ref('payer_id', 'Payer', 'payer', { required: true, help: r.new_plan_name ? `The payer names ${String(r.new_plan_name)}.` : undefined }), text('member_number', 'Member ID', { required: true, maxLength: 80 }), date('from', 'Effective date'), { ...num('rank', 'Payer order', { required: true, min: 1 }), initial: 1 }, { ...area('note', 'Note'), rows: 3 }],
    run: async (ctx, r, v) => {
      const payer = await getRecord(ctx, 'payer', String(v.payer_id), { audit: false });
      // The coverage on file moves down first, so that the two never stand in one place of the order.
      if (r.coverage_id) { const c = await getRecord(ctx, 'coverage', String(r.coverage_id), { audit: false }); await updateRecord(ctx, 'coverage', c.id, { other_health_coverage: true, ...(Number(c.rank ?? 1) <= Number(v.rank) ? { rank: Math.min(5, Number(v.rank) + 1) } : {}) }, { decided: true, reason: `Coverage change ${String(r.number)}` }); }
      const made = await createRecord(ctx, 'coverage', { member_id: r.member_id, payer_id: payer.id, plan_name: payer.name, member_number_text: v.member_number, effective_date: v.from ?? null, rank: v.rank, status: 'active' }, { decided: true });
      return resolve(ctx, r, 'confirmed', (v.note as string | null) ?? `Added ${String(payer.name)}`, { new_coverage_id: made.id });
    } },
  { key: 'recheck', label: 'Check again', open: (r, ctx) => isOpen(r) && ctx.can('eligibility.run'), asks: (_r, ctx) => [{ ...date('on', 'Date of service', { required: true }), initial: agencyToday(ctx) }],
    run: async (ctx, r, v) => { const { runCheck } = await import('./service.js'); const out = await runCheck(ctx, { memberId: String(r.member_id), coverageId: r.coverage_id as string | null, payerId: String(r.payer_id), serviceDate: String(v.on), force: true, reason: 'recheck' }); return { patch: { eligibility_check_id: out.check.id }, note: String(out.check.headline ?? '') }; } },
  { key: 'resolve', label: 'Resolve without a change', open: (r, ctx) => isOpen(r) && edits(ctx), asks: () => [{ ...pick('outcome', 'Outcome', 'coverage_change_outcome', { required: true }), choices: ['payer_error', 'no_change'] }, { ...area('note', 'Note', { required: true }), rows: 3 }] as Ask[],
    run: async (ctx, r, v) => { await markAuthorizations(ctx, String(r.member_id), String(r.payer_id), null); return resolve(ctx, r, String(v.outcome), String(v.note)); } },
];

export async function runChangeStep(ctx: Ctx, id: string, step: string, raw: Record<string, unknown>) {
  assertCan(ctx, 'coverage.view'); const before = await getRecord(ctx, CHANGE, id); 
  // One decision is kept as a whole: a new plan that is refused does not leave the old coverage ended. The check itself asks the payer and is not held open.
  const work = () => takeStep(ctx, CHANGE, changeSteps, id, step, raw, null); const { record, go } = await (step === 'recheck' ? work() : atOnce(work));
  if (record.status === 'resolved') await recheckCharges(ctx, String(record.member_id), String(record.payer_id), day(before.ended_on) ?? day(before.service_date) ?? String(day(before.found_on)), kindsOf(before));
  return { go: go ?? null, detail: await changeDetail(ctx, id) };
}

export async function changeDetail(ctx: Ctx, id: string) {
  assertCan(ctx, 'coverage.view'); const r = await getRecord(ctx, CHANGE, id); const from = day(r.ended_on) ?? day(r.service_date) ?? day(r.found_on)!; const A = [ctx.agency.id, r.member_id, r.payer_id, from]; const seesBilling = ctx.can('service_line.view');
  const [coverage, claims, charges, visits, auths, check] = await Promise.all([
    r.coverage_id ? getRecord(ctx, 'coverage', String(r.coverage_id), { audit: false }).catch(ifMissing(null)) : null,
    seesBilling ? query<{ id: string; number: string; from: string; status: string; payer_decision: string | null; total: number | null }>(`select c.id, c.number, to_char(min(l.service_date), 'YYYY-MM-DD') as "from", c.status, c.payer_decision, c.total_charge::float as total from o_claim c join o_service_line l on l.claim_id = c.id and l.deleted_at is null where c.agency_id = $1 and c.member_id = $2 and c.payer_id = $3 and c.deleted_at is null and l.service_date >= $4::date group by c.id order by 3 limit 50`, A) : [],
    seesBilling ? query<{ id: string; number: string; on: string; status: string }>(`select id, number, to_char(service_date, 'YYYY-MM-DD') as "on", status from o_service_line where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and claim_id is null and service_date >= $4::date order by service_date limit 50`, A) : [],
    openTags('billing', () => query<{ n: number }>(`select count(*)::int as n from o_calendar_event where agency_id = $1 and member_id = $2 and deleted_at is null and start_at >= $3 and coalesce(status, '') not in ('cancelled', 'canceled')`, [ctx.agency.id, r.member_id, now()])),
    ctx.can('authorization.view') ? query<{ id: string; number: string; status: string; end: string | null }>(`select id, number, status, to_char(end_date, 'YYYY-MM-DD') as "end" from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and status in ('approved', 'partial', 'submitted', 'pended') and (end_date is null or end_date >= $4::date) order by end_date nulls last`, A) : [],
    r.eligibility_check_id && ctx.can('eligibility_check.view') ? query<{ id: string; number: string; headline: string }>(`select id, number, headline from o_eligibility_check where agency_id = $1 and id = $2`, [ctx.agency.id, r.eligibility_check_id]) : [],
  ]);
  return { record: r, steps: await listSteps(ctx, changeSteps, r, null), can_edit: edits(ctx) && isOpen(r), coverage, claims, charges, visits: visits[0]?.n ?? 0, authorizations: auths, check: check[0] ?? null, from, needs_supervisor: isOpen(r) && edits(ctx) && !confirms(ctx) };
}

export async function changeWorklist(ctx: Ctx, options: { status?: string; memberId?: string }) {
  assertCan(ctx, 'coverage.view'); const { listRecords } = await import('../../platform/engine.js');
  const { records } = await listRecords(ctx, CHANGE, { filters: [{ field: 'status', op: 'eq', value: options.status === 'resolved' ? 'resolved' : 'open' }, ...(options.memberId ? [{ field: 'member_id', op: 'eq' as const, value: options.memberId }] : [])], sort: [{ field: 'found_on', dir: options.status === 'resolved' ? 'desc' : 'asc' }], pageSize: 500 });
  return { rows: records.map(({ proposals: _p, steps: _s, ...r }) => ({ ...r, urgent: kindsOf(r as RecordRow).some((k) => URGENT.includes(k)) })), today: agencyToday(ctx) };
}

/** Coverage that plans' files list and nobody recorded yet: the ones this person may open, to tick and add together. */
export async function listedCoverage(ctx: Ctx, fileId?: string) {
  assertCan(ctx, 'coverage.view'); const all = (await listed(ctx, fileId)).slice(0, 1000).map((id) => ({ id }));
  const seen = await visibleIds(ctx, CHANGE, all.map((r) => r.id)); const rows = [];
  for (const { id } of all) if (seen.has(id)) { const r = await getRecord(ctx, CHANGE, id, { audit: false }); const l = (r._labels ?? {}) as Record<string, string>; rows.push({ id, number: String(r.number), member_id: r.member_id, member: l.member_id ?? '', payer: l.payer_id ?? '', ...(r.new_coverage as NewCoverage) }); }
  return { rows, hidden: all.length - rows.length, may_add: edits(ctx) && ctx.can('coverage.create') };
}
defineAction({ name: 'list_plan_file_coverage', title: 'List coverage from plan files', effect: 'read', permission: ['coverage.view'], description: 'Coverage that a health plan’s file lists for members who have none on record with that plan. It covers nothing until a person adds it.', input: z.object({ file_id: z.uuid().nullish().describe('Only this plan file.') }), run: (ctx, i) => listedCoverage(ctx, i.file_id ?? undefined) });
defineAction({
  name: 'add_plan_file_coverage', title: 'Add coverage from plan files', effect: 'change', permission: ['coverage.edit', 'coverage.create'], description: 'Adds the coverage a health plan’s file lists for the chosen members, as the file gives it, in the name of the person. An eligibility check still has to verify it.',
  input: z.object({ change_ids: z.array(z.uuid()).min(1, 'Choose at least one member.').max(500).describe('The items from list_plan_file_coverage.') }),
  run: async (ctx, i) => {
    let added = 0; const failed: Array<{ id: string; why: string }> = [];
    for (const id of i.change_ids) try {
      const r = await getRecord(ctx, CHANGE, id); const n = r.new_coverage as NewCoverage | null; if (!isOpen(r) || !n || r.coverage_id) throw badRequest('Someone already settled this item. Reload the list.');
      if (!n.from) throw badRequest('The file gives no date to start from. Open the item and enter the effective date.');
      const made = await addListed(ctx, r, { plan_name: n.plan_name, member_number: n.member_number, from: n.from, medicare: n.medicare }); const { patch } = await resolve(ctx, r, 'confirmed', `Coverage added from plan file ${n.file}`, { new_coverage_id: made.id }); await sysUpdate(ctx, CHANGE, id, patch, 'Coverage added'); added += 1;
    } catch (e) { if (!(e instanceof HttpError)) throw e; failed.push({ id, why: e.message }); }
    return { added, failed };
  },
});

/** The member says their coverage changed. Their word asks for a check and changes nothing (ELIG-117). */
defineAction({
  name: 'report_coverage_change', title: 'Record a coverage change the member reported', effect: 'change', permission: ['coverage.view'], description: 'Records that a member says their health plan or coverage changed. It asks for an eligibility check; the coverage on file stays as it is.',
  input: z.object({ coverage_id: z.uuid().describe('The coverage they talked about.'), said: z.string().trim().min(3, 'Enter what the member said.').max(1000).describe('What the member said, in plain words.'), new_plan: z.string().trim().max(200).optional().describe('The plan the member named, if any.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'coverage', i.coverage_id, { audit: false }); if (!c.payer_id) throw fieldError('coverage_id', 'This coverage has no payer.');
    const made = await openChange(ctx, { memberId: String(c.member_id), coverageId: c.id, payerId: String(c.payer_id), source: 'member', kinds: ['member_reported'], summary: [`The member said: ${i.said}`, ...(i.new_plan ? [`They named the plan ${i.new_plan}.`] : [])], newPlan: i.new_plan ?? null, subject: 'Check the member’s coverage: they reported a change' });
    return { change_id: made?.id ?? null };
  },
});

/** Every open item older than the agency's limit goes to the backup and a supervisor, once (ELIG-091). */
export async function escalateChanges(): Promise<number> {
  let n = 0;
  for (const a of await query<{ id: string; timezone: string | null; days: string | null }>(`select id, timezone, settings #>> '{eligibility,agingDays}' as days from agency`)) await inAgency(a.id, async () => {
    const limit = Number(a.days) >= 1 ? Number(a.days) : 3; const today = dayIn(a.timezone, now());
    const late = await query<{ id: string; number: string; member_id: string; owner_user_id: string | null; backup_user_id: string | null }>(`select id, number, member_id, owner_user_id, backup_user_id from o_coverage_change where agency_id = $1 and deleted_at is null and status = 'open' and escalated_at is null and found_on <= $2::date - $3::int`, [a.id, today, limit]);
    if (!late.length) return; const ctx = await systemCtx(a.id);
    for (const l of late) {
      const people = await team(ctx, l.member_id, null); const supervisors = people.supervisor ? [people.supervisor] : (await holdersOf(a.id, 'supervisor')).map((x) => x.user_id);
      await sysUpdate(ctx, CHANGE, l.id, { escalated_at: now().toISOString() }, 'Open too long: sent to the backup and the supervisor');
      for (const id of uniq([l.backup_user_id, ...supervisors].filter((x): x is string => Boolean(x) && x !== l.owner_user_id))) await notify(ctx, id, `Coverage change ${l.number} is still open`, `It has waited more than ${limit} days. Open it to decide or to help the owner.`, changePath(l.id));
      n += 1;
    }
  });
  return n;
}

/** Somebody recorded the coverage another way: the question from the file is answered. */
onRecordEvent(async (e) => {
  if (e.object !== 'coverage' || e.type !== 'created') return; const c = e.record;
  for (const r of await query<{ id: string }>(`select id from o_coverage_change where agency_id = $1 and member_id = $2 and payer_id = $3 and status = 'open' and deleted_at is null and kinds = array['plan_file_new']::text[]`, [e.ctx.agency.id, c.member_id, c.payer_id])) {
    const change = await getRecord(e.ctx, CHANGE, r.id, { system: true, audit: false }); const { patch } = await resolve(e.ctx, change, 'confirmed', 'The coverage was recorded', { new_coverage_id: c.id }); await sysUpdate(e.ctx, CHANGE, r.id, patch, 'The coverage was recorded');
  }
});
