// A resource family home from application to the end of its approval, after Binti's licensing file: the requirements of the
// home and of each person in it, approval by a second person, capacity, inactive status, the 24-month update, and
// corrective action plans.
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, needs } from '../../lib/errors.js';
import { count, phoneText, usDay } from '../../lib/words.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { area, bool, date, num, pick, text } from '../../objects/helpers.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { takeStep, type Ask, type Step } from '../compliance/flow.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { textToPdf } from '../documents/pdf.js';
import { addBusinessDays, addMonths } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { appliesTo, capacityProblem, dueDate, extraRule, LAW, RULES, updateWindow, type ExtraRule, type FosterSettings, type Rule } from './rules.js';
import { fosterSettings, supervisorFor } from './settings.js';
import { letterheadOf } from '../setup/brand.js';
import { openTags } from '../../db/scope.js';

export const HOME = 'foster_home';
export type FosterStep = Step<FosterSettings>;
export const manages = (ctx: Ctx) => ctx.can('foster.manage');
export const day = (v: unknown): string | null => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
export const homePath = (id: string) => `/foster-care/homes/${id}`;
const ENDED = ['denied', 'withdrawn', 'surrendered', 'forfeited', 'rescinded'];
export const homeEnded = (r: Record<string, unknown>) => ENDED.includes(String(r.status));
const past = { max: 0 } as const;

export interface Person { id: string; name: string; role: string; date_of_birth: string; drives: boolean | null; lived_elsewhere: boolean | null; left_on: string | null }
export const peopleOf = (agencyId: string, homeId: string) => query<Person>(`select id, concat_ws(' ', first_name, last_name) as name, role, date_of_birth::text as date_of_birth, drives, lived_elsewhere, left_on::text as left_on from o_foster_person where agency_id = $1 and home_id = $2 and deleted_at is null order by (role = 'applicant') desc, date_of_birth`, [agencyId, homeId]);
export interface Requirement { id: string; name: string; rule: string; scope: string; basis: string | null; status: string; due_on: string | null; done_on: string | null; expires_on: string | null; reference: string | null; note: string | null; blocks: boolean | null; person_id: string | null; person: string | null; placement_id: string | null; verified_by_name: string | null; source_key: string; /** A check that somebody else decides is complete only with its number. */ needs_reference: boolean }
const WITH_REFERENCE = RULES.filter((r) => r.reference).map((r) => r.key);
export const requirementsOf = async (agencyId: string, where: 'home_id' | 'placement_id', id: string) => (await query<Requirement>(
  `select r.id, r.name, r.rule, r.scope, r.basis, r.status, r.due_on::text as due_on, r.done_on::text as done_on, r.expires_on::text as expires_on, r.reference, r.note, r.blocks, r.person_id, concat_ws(' ', p.first_name, p.last_name) as person, r.placement_id, u.name as verified_by_name, r.source_key
     from o_foster_requirement r left join o_foster_person p on p.id = r.person_id left join "user" u on u.id = r.verified_by where r.agency_id = $1 and r."${where}" = $2 and r.deleted_at is null order by (r.status in ('needed','failed')) desc, r.due_on nulls last, r.created_at, r.name`, [agencyId, id])).map((r) => ({ ...r, needs_reference: WITH_REFERENCE.includes(r.rule) }));

export async function rulesFor(agencyId: string): Promise<Rule[]> {
  const extra = await query<ExtraRule>(`select id, name, scope, due_days::int as due_days, repeat_months::int as repeat_months, coalesce(blocks, false) as blocks, basis from o_foster_rule where agency_id = $1 and deleted_at is null and active is not false order by created_at`, [agencyId]);
  return [...RULES, ...extra.map(extraRule)];
}

interface Wanted { rule: Rule; person: Person | null; due: string | null }
/** Brings the list of what a home needs up to date. Safe to run again: each requirement has one key per round. */
export async function syncHome(ctx: Ctx, homeId: string): Promise<void> {
  const home = await getRecord(ctx, HOME, homeId, { system: true }); const s = await fosterSettings(ctx.agency.id); if (!s.on) return;
  const today = agencyToday(ctx); const people = await peopleOf(ctx.agency.id, homeId); const rows = await requirementsOf(ctx.agency.id, 'home_id', homeId);
  const wanted: Wanted[] = [];
  if (!homeEnded(home)) for (const rule of await rulesFor(ctx.agency.id)) {
    if (rule.from === 'approval' && !home.approved_on) continue;
    const due = dueDate(rule, s, day(home.applied_on), day(home.approved_on));
    if (rule.scope === 'home') wanted.push({ rule, person: null, due });
    // A person who joined after the approval is dated from the day they joined.
    else if (rule.scope !== 'placement') for (const person of people) if (appliesTo(rule, person, today)) wanted.push({ rule, person, due });
  }
  const group = (rule: string, person: string | null | undefined) => `${rule}|${person ?? ''}`;
  const want = new Set(wanted.map((w) => group(w.rule.key, w.person?.id)));
  for (const r of rows) if (!r.placement_id && !want.has(group(r.rule, r.person_id)) && !r.rule.startsWith('update:') && r.status === 'needed') { await sysUpdate(ctx, 'foster_requirement', r.id, { status: 'not_applicable' }, 'No longer needed'); await closeTask(ctx, taskKey(r.id)); }
  if (homeEnded(home)) for (const r of rows) if (r.rule.startsWith('update:') && r.status === 'needed') { await sysUpdate(ctx, 'foster_requirement', r.id, { status: 'not_applicable' }, 'No longer needed'); await closeTask(ctx, taskKey(r.id)); }
  for (const w of wanted) {
    const mine = rows.filter((r) => group(r.rule, r.person_id) === group(w.rule.key, w.person?.id));
    const dropped = mine.find((r) => r.status === 'not_applicable' && !r.verified_by_name);
    if (dropped && !mine.some((r) => r !== dropped && r.status !== 'not_applicable')) await sysUpdate(ctx, 'foster_requirement', dropped.id, { status: 'needed', due_on: w.due }, 'Needed again');
    else if (!mine.length) await addRequirement(ctx, w.rule, { home_id: homeId, person_id: w.person?.id ?? null, due_on: w.due, key: `${homeId}:${w.person?.id ?? 'home'}:${w.rule.key}:1` });
  }
  await countTraining(ctx, homeId);
}
export const taskKey = (requirementId: string) => `foster_requirement:${requirementId}:complete`;
export async function addRequirement(ctx: Ctx, rule: Pick<Rule, 'key' | 'name' | 'scope' | 'basis' | 'blocks'>, at: { home_id?: string | null; person_id?: string | null; placement_id?: string | null; member_id?: string | null; due_on: string | null; key: string }): Promise<void> {
  const { key, ...links } = at;
  if ((await query(`select 1 from o_foster_requirement where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, key])).length) return;
  await sysCreate(ctx, 'foster_requirement', { ...links, name: rule.name, rule: rule.key, scope: rule.scope, basis: rule.basis, blocks: rule.blocks === true, status: 'needed', source_key: key });
}

const HOURS: Record<string, string> = { preapproval_training: 'Pre-approval', annual_training: 'annual' };
/** Training requirements finish from the hours on file, never from a tick. */
export async function countTraining(ctx: Ctx, homeId: string): Promise<void> {
  const s = await fosterSettings(ctx.agency.id); const rows = (await requirementsOf(ctx.agency.id, 'home_id', homeId)).filter((r) => r.status === 'needed' && r.person_id);
  if (!rows.some((r) => ['preapproval_training', 'annual_training', 'first_aid'].includes(r.rule))) return;
  const training = await query<{ person_id: string; kind: string; hours: number; completed_on: string; expires_on: string | null }>(`select person_id, kind, hours::float8 as hours, completed_on::text as completed_on, expires_on::text as expires_on from o_foster_training where agency_id = $1 and home_id = $2 and deleted_at is null order by completed_on`, [ctx.agency.id, homeId]);
  for (const r of rows) {
    const mine = training.filter((t) => t.person_id === r.person_id);
    if (r.rule === 'first_aid') { const best = mine.filter((t) => t.kind === 'first_aid' && t.expires_on && t.expires_on > agencyToday(ctx)).sort((a, b) => (a.expires_on! < b.expires_on! ? 1 : -1))[0]; if (best) await finish(ctx, r, { done_on: best.completed_on, expires_on: best.expires_on, note: null }); continue; }
    const need = r.rule === 'preapproval_training' ? s.preapproval_hours : r.rule === 'annual_training' ? s.annual_hours : 0; if (!need) continue;
    // Hours of the year that ends on the due date count toward it; hours used for approval do not.
    const from = r.rule === 'annual_training' && r.due_on ? addMonths(r.due_on, -12) : null;
    const list = mine.filter((t) => (r.rule === 'preapproval_training' ? t.kind === 'preapproval' : t.kind !== 'preapproval' && (!from || t.completed_on >= from)));
    let hours = 0; const last = list.find((t) => { hours += t.hours; return hours >= need; });
    if (last) await finish(ctx, r, { done_on: last.completed_on, expires_on: null, note: `${hours} hours` });
  }
}

async function finish(ctx: Ctx, r: Pick<Requirement, 'id' | 'rule' | 'name' | 'scope' | 'basis' | 'blocks' | 'source_key' | 'due_on'> & { person_id?: string | null; placement_id?: string | null; home_id?: string | null; member_id?: string | null }, v: { done_on: string; expires_on: string | null; reference?: string | null; note: string | null; by?: string }): Promise<void> {
  const [full] = await query<{ home_id: string | null; person_id: string | null; placement_id: string | null; member_id: string | null }>(`select home_id, person_id, placement_id, member_id from o_foster_requirement where id = $1 and agency_id = $2`, [r.id, ctx.agency.id]);
  await sysUpdate(ctx, 'foster_requirement', r.id, { status: 'complete', done_on: v.done_on, expires_on: v.expires_on, reference: v.reference ?? null, note: v.note, verified_by: v.by ?? null }, 'Requirement completed');
  await closeTask(ctx, taskKey(r.id));
  // The next round: from the expiration date of a certificate, else from the rule's own period.
  const s = await fosterSettings(ctx.agency.id); const rule = (await rulesFor(ctx.agency.id)).find((x) => x.key === r.rule); const months = rule?.repeat?.(s);
  const next = v.expires_on ?? (months ? addMonths(rule!.key === 'annual_training' && r.due_on ? r.due_on : v.done_on, months) : null);
  if (!rule || !next) return;
  const parts = r.source_key.split(':'); const round = Number(parts.pop()) + 1;
  await addRequirement(ctx, { ...rule, blocks: false }, { ...full!, due_on: next, key: [...parts, round].join(':') });
}

/** A person says a requirement is met, was not cleared, or does not apply. */
export async function decideRequirement(ctx: Ctx, id: string, v: { result: 'complete' | 'failed' | 'not_applicable' | 'needed'; done_on: string | null; expires_on: string | null; reference: string | null; note: string | null }): Promise<void> {
  const r = await getRecord(ctx, 'foster_requirement', id) as RecordRow & Requirement;
  if (!ctx.can('foster_requirement.edit')) throw forbidden();
  if (r.home_id && homeEnded(await getRecord(ctx, HOME, String(r.home_id), { system: true }))) throw badRequest('The approval of this home has ended.');
  if (v.result === 'needed') {
    if (!manages(ctx)) throw forbidden('Only a supervisor can reopen a requirement.'); if (!v.note) throw badRequest('Note is required.');
    await sysUpdate(ctx, 'foster_requirement', id, { status: 'needed', done_on: null, expires_on: null, verified_by: null, note: v.note }, 'Reopened'); return;
  }
  if (r.status === 'complete') throw conflict('This requirement is already complete.');
  if (v.result === 'complete') {
    if (HOURS[r.rule]) throw badRequest(`This requirement completes when ${HOURS[r.rule]!.toLowerCase()} training hours are recorded.`);
    if (!v.done_on) throw badRequest('Completed date is required.'); if (v.done_on > agencyToday(ctx)) throw badRequest('Completed date cannot be in the future.');
    const rule = (await rulesFor(ctx.agency.id)).find((x) => x.key === r.rule);
    if (rule?.reference && !v.reference?.trim()) throw badRequest('Reference number is required. Enter the number or the date on the clearance letter.');
    if (rule?.expires && !v.expires_on) throw badRequest('Expiration date is required.'); if (v.expires_on && v.expires_on <= v.done_on) throw badRequest('Expiration date must be after the completed date.');
    await finish(ctx, { ...r, due_on: day(r.due_on) }, { done_on: v.done_on, expires_on: v.expires_on, reference: v.reference, note: v.note, by: ctx.user.id }); return;
  }
  if (!v.note) throw badRequest('Note is required.');
  // Waiving something the approval depends on is a supervisor's decision.
  if (v.result === 'not_applicable' && r.blocks && !manages(ctx)) throw forbidden('Only a supervisor can waive an approval requirement.');
  await sysUpdate(ctx, 'foster_requirement', id, { status: v.result, note: v.note, verified_by: ctx.user.id }, v.result === 'failed' ? 'Not cleared' : 'Not applicable');
  await closeTask(ctx, taskKey(id));
  if (v.result === 'failed' && r.home_id) { const h = await getRecord(ctx, HOME, String(r.home_id), { system: true }); const boss = await supervisorFor(ctx.agency.id, ctx.user.id); if (boss) { await createTask(ctx, { subject: `Decide on a check that was not cleared for ${h.number}`, assignee_id: boss, due_date: agencyToday(ctx), source: 'Foster care', source_key: `foster_home:${h.id}:cleared:${id}`, priority: 'urgent' }); await notify(ctx, boss, 'A foster care item needs your attention', 'Open it to see what is needed.', homePath(h.id)); } }
}

/** What still stands between a home and its approval or its next child, in words. */
export const openBlocks = (rows: Requirement[]) => rows.filter((r) => r.blocks && !r.placement_id && !r.rule.startsWith('update:') && ['needed', 'failed'].includes(r.status)).map((r) => `${r.name}${r.person ? ` (${r.person})` : ''}`);
export const placedIn = async (agencyId: string, homeId: string) => (await openTags('capacity', () => query<{ n: number }>(`select count(*)::int as n from o_foster_placement where agency_id = $1 and home_id = $2 and deleted_at is null and status in ('planned','placed')`, [agencyId, homeId])))[0]!.n;
const ownChildren = (people: Person[], today: string) => people.filter((p) => p.role === 'child' && (!p.left_on || p.left_on > today)).length;

const moved = (ctx: Ctx, r: RecordRow, to: string, on: string) => ({ status: to, status_log: [...((r.status_log as unknown[] | null) ?? []), { at: now().toISOString(), on, from: r.status, to, by: ctx.user.name }] });
const homeTask = (ctx: Ctx, r: RecordRow, step: string, subject: string, who: unknown, due: string | null, priority = 'normal') => who ? createTask(ctx, { subject: `${subject} ${r.number}`, assignee_id: String(who), due_date: due, source: 'Foster care', source_key: `foster_home:${r.id}:${step}`, priority }) : null;
const nextBusinessDay = async (ctx: Ctx) => addBusinessDays(agencyToday(ctx), 1, (await agencySetup(ctx.agency.id)).calendar);

/** The certificate the standards describe: agency, family, address, dates, capacity and conditions, and never a child's name (88331.8). */
async function certificate(ctx: Ctx, r: Record<string, unknown> & { id: string }, s: FosterSettings, why: string): Promise<void> {
  const people = (await peopleOf(ctx.agency.id, r.id)).filter((p) => p.role === 'applicant' && !p.left_on);
  const us = (d: unknown) => { const x = day(d); return x ? usDay(x) : ''; };
  const body = ['# Certificate of approval', '', `Foster family agency: ${s.license_name ?? ctx.agency.name}`, `License number: ${s.license_number ?? ''}`, '', `Resource family: ${people.map((p) => p.name).join(' and ') || r.name}`, `Address: ${[r.street, r.unit, r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}`,
    `Approval date: ${us(r.approved_on)}`, ...(why === 'Approval' ? [] : [`${why} date: ${us(agencyToday(ctx))}`]), `Capacity: ${r.capacity}`, `Conditions: ${r.conditions || 'None'}`, `Approved for a specific child: ${r.specific_child ? 'Yes' : 'No'}`, '', 'This approval cannot be transferred to another person or address.', '', 'Agency representative: ______________________________   Date: ______________'].join('\n');
  const title = 'Certificate of approval';
  const pdf = await textToPdf({ title, body, agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), footer: `${r.number}` });
  await createDocumentFromBuffer(ctx, pdf, { name: `${title} ${r.number} ${agencyToday(ctx)}.pdf`, mime: 'application/pdf', kind: 'generated', source: 'template', documentDate: agencyToday(ctx), links: [{ object: HOME, recordId: r.id }], text: body });
}

const capacityAsks = (r: RecordRow): Ask[] => [
  { ...num('capacity', 'Approved capacity', { required: true, min: 1 }), initial: r.capacity ?? r.requested_capacity }, { ...text('capacity_reason', 'Reason for a different capacity', { help: r.requested_capacity ? `Required when it differs from the ${r.requested_capacity} the family asked for.` : undefined }), initial: r.capacity_reason },
  { ...text('dap_reference', 'Documented Alternative Plan', { help: 'The state’s approval, when the home would have more than six children.' }), initial: r.dap_reference }, { ...area('conditions', 'Conditions'), initial: r.conditions },
];
async function checkCapacity(ctx: Ctx, r: RecordRow, v: Record<string, unknown>): Promise<void> {
  const problem = capacityProblem({ capacity: Number(v.capacity), own_children: ownChildren(await peopleOf(ctx.agency.id, r.id), agencyToday(ctx)), dap: v.dap_reference as string | null, home_type: r.home_type as string });
  if (problem) throw badRequest(problem);
  if (r.requested_capacity && Number(v.capacity) !== Number(r.requested_capacity) && !v.capacity_reason) throw badRequest(`The family asked for a capacity of ${r.requested_capacity}. Correct the approved capacity, or enter the reason for a different capacity.`);
  const placed = await placedIn(ctx.agency.id, r.id); if (Number(v.capacity) < placed) throw badRequest(`${count(placed, 'child is', 'children are')} placed here. Capacity cannot be lower.`);
}

/** An application is open until it is decided, also while it waits for its approval. */
const applying = (r: Record<string, unknown>) => ['applicant', 'submitted'].includes(String(r.status));
/** What an approval needs, told already to the person who sends the home for it. */
async function assertReady(ctx: Ctx, r: RecordRow): Promise<void> {
  // Everything that is missing is said in one answer, the people first: each resource parent brings requirements of their own.
  const parents = (await peopleOf(ctx.agency.id, r.id)).some((p) => p.role === 'applicant' && !p.left_on); const missing = openBlocks(await requirementsOf(ctx.agency.id, 'home_id', r.id));
  const all = [...(parents ? [] : ['the resource parents (on People)']), ...(r.street && r.city ? [] : ['the home’s address (More, then Edit)']), ...missing.slice(0, 6), ...(missing.length > 6 ? [`and ${missing.length - 6} more`] : [])];
  if (!all.length) return;
  if (!parents) throw needs(`Still needed: ${all.join('; ')}.`, { to: `/foster-care/homes/${r.id}?tab=people`, label: 'Open People' });
  throw badRequest(`Still needed: ${all.join('; ')}.`);
}

export const homeSteps: FosterStep[] = [
  {
    key: 'approve', label: 'Approve', primary: true, open: (r, ctx) => applying(r) && manages(ctx) && r.worker_id !== ctx.user.id,
    asks: (r, ctx) => [{ ...date('approved_on', 'Approval date', { required: true, ...past }), initial: agencyToday(ctx) }, ...capacityAsks(r), bool('specific_child', 'Approved for a specific child')],
    run: async (ctx, r, v, s) => {
      await assertReady(ctx, r);
      if (String(v.approved_on) < day(r.applied_on)!) throw badRequest('Approval date cannot be before the application date.');
      await checkCapacity(ctx, r, v);
      const patch = { ...v, ...moved(ctx, r, 'approved', String(v.approved_on)), approved_by: ctx.user.id, update_due: addMonths(String(v.approved_on), LAW.approval_months) };
      await certificate(ctx, { ...r, ...patch }, s, 'Approval'); await closeTask(ctx, `foster_home:${r.id}:review`);
      await notify(ctx, r.worker_id as string, 'A home was approved', 'Open it to see the certificate.', homePath(r.id));
      return { patch, note: `Capacity ${v.capacity}` };
    },
  },
  {
    key: 'submit', label: 'Send for approval', primary: true, open: (r, ctx) => r.status === 'applicant' && (r.worker_id === ctx.user.id || !manages(ctx)),
    run: async (ctx, r) => {
      await assertReady(ctx, r);
      const boss = await supervisorFor(ctx.agency.id, r.worker_id); if (!boss) throw badRequest('No other person can approve homes. Give a supervisor the foster care permission in Admin.');
      await homeTask(ctx, r, 'review', 'Review and approve home', boss, agencyToday(ctx), 'high'); await notify(ctx, boss, 'A foster care item needs your attention', 'Open it to see what is needed.', homePath(r.id));
      return { patch: moved(ctx, r, 'submitted', agencyToday(ctx)) };
    },
  },
  {
    key: 'send_back', label: 'Send back', open: (r, ctx) => r.status === 'submitted' && manages(ctx), asks: () => [area('why', 'What is still needed', { required: true })],
    run: async (ctx, r, v) => { await closeTask(ctx, `foster_home:${r.id}:review`); await notify(ctx, r.worker_id as string, 'A home was sent back', 'Open it to see what is needed.', homePath(r.id)); return { patch: moved(ctx, r, 'applicant', agencyToday(ctx)), note: v.why as string }; },
  },
  {
    key: 'capacity', label: 'Change capacity', open: (r, ctx) => r.status === 'approved' && manages(ctx), asks: capacityAsks,
    run: async (ctx, r, v, s) => { await checkCapacity(ctx, r, v); await certificate(ctx, { ...r, ...v }, s, 'Update'); await homeTask(ctx, r, `state:${agencyToday(ctx)}`, 'Enter the capacity change in the state system for', r.worker_id, await nextBusinessDay(ctx)); return { patch: v, note: `${r.capacity} to ${v.capacity}` }; },
  },
  {
    key: 'update_start', label: 'Start approval update', primary: (r) => Boolean(r.update_due) && updateWindow(day(r.update_due)!).opens <= dayIn(null, now()), open: (r) => ['approved', 'inactive'].includes(String(r.status)) && Boolean(r.update_due),
    asks: () => [{ ...pick('why', 'Reason', 'foster_update_reason', { required: true }), initial: 'due' }, { ...date('changed_on', 'Date of the change or move', { max: 0, required: true, visibleWhen: { field: 'why', in: ['change', 'moved'] } }) }],
    run: async (ctx, r, v) => {
      const rows = await requirementsOf(ctx.agency.id, 'home_id', r.id); if (rows.some((x) => x.rule.startsWith('update:') && x.status === 'needed')) throw badRequest('An approval update is already in progress.');
      const today = agencyToday(ctx); const { opens } = updateWindow(day(r.update_due)!);
      if (v.why === 'due' && today < opens) throw badRequest(`The update can start 60 days before the due date, on ${usDay(opens)}.`);
      const due = v.why === 'due' ? day(r.update_due)! : addDays(String(v.changed_on), 30); const basis = 'Interim Licensing Standards 88371'; const round = rows.filter((x) => x.rule === 'update:report').length + 1;
      for (const [key, name] of [['assessment', 'Health and safety assessment (LIC 03) for the update'], ['interviews', 'Interviews for the update'], ['checks', 'Subsequent arrest notices confirmed for every adult'], ['report', 'Approval update report (RFA 06), signed']] as const) await addRequirement(ctx, { key: `update:${key}`, name, scope: 'home', basis, blocks: false }, { home_id: r.id, due_on: due, key: `${r.id}:home:update:${key}:${round}` });
      return { note: v.why === 'due' ? '24-month update' : v.why === 'moved' ? `Family moved ${usDay(String(v.changed_on))}` : `Significant change ${usDay(String(v.changed_on))}` };
    },
  },
  {
    key: 'update_finish', label: 'Complete approval update', open: (r, ctx) => ['approved', 'inactive'].includes(String(r.status)) && manages(ctx) && r.worker_id !== ctx.user.id,
    asks: (r, ctx) => [{ ...date('updated_on', 'Update date', { required: true, ...past }), initial: agencyToday(ctx) }],
    run: async (ctx, r, v, s) => {
      const rows = (await requirementsOf(ctx.agency.id, 'home_id', r.id)); const update = rows.filter((x) => x.rule.startsWith('update:'));
      if (!update.length || !update.some((x) => !r.updated_on || (x.done_on ?? '9999') > day(r.updated_on)!)) throw badRequest('Start the approval update first.');
      const open = [...update.filter((x) => ['needed', 'failed'].includes(x.status)).map((x) => x.name), ...openBlocks(rows)]; if (open.length) throw badRequest(`Still needed: ${open.slice(0, 6).join('; ')}.`);
      const patch = { updated_on: v.updated_on, update_due: addMonths(day(r.update_due)! > String(v.updated_on) && addDays(day(r.update_due)!, -LAW.update_early_days) <= String(v.updated_on) ? day(r.update_due)! : String(v.updated_on), LAW.approval_months) };
      await certificate(ctx, { ...r, ...patch }, s, 'Update'); await closeTask(ctx, `foster_home:${r.id}:update:${day(r.update_due)}`); return { patch };
    },
  },
  {
    key: 'inactive', label: 'Make inactive', open: (r, ctx) => r.status === 'approved' && manages(ctx), asks: (_r, ctx) => [{ ...date('inactive_from', 'From', { required: true }), initial: agencyToday(ctx) }, date('inactive_until', 'Expected end', { required: true }), text('inactive_reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => {
      if (await placedIn(ctx.agency.id, r.id)) throw badRequest('A home with a current or planned placement can’t be made inactive.');
      if (String(v.inactive_until) <= String(v.inactive_from)) throw badRequest('Expected end must be after the start.'); if (String(v.inactive_until) > addMonths(String(v.inactive_from), LAW.inactive_months)) throw badRequest('Inactive status can last up to two years.');
      return { patch: { ...v, ...moved(ctx, r, 'inactive', String(v.inactive_from)) }, note: String(v.inactive_reason) };
    },
  },
  {
    key: 'reactivate', label: 'End inactive status', primary: true, open: (r, ctx) => r.status === 'inactive' && manages(ctx), asks: (_r, ctx) => [{ ...date('active_on', 'Active from', { required: true, ...past }), initial: agencyToday(ctx) }],
    run: async (ctx, r, v) => {
      if (r.update_due && updateWindow(day(r.update_due)!).closes < String(v.active_on)) throw badRequest('Complete the approval update first.');
      return { patch: { ...moved(ctx, r, 'approved', String(v.active_on)), inactive_from: null, inactive_until: null, inactive_reason: null } };
    },
  },
  { key: 'withdraw', label: 'Withdraw application', open: applying, danger: true, asks: (_r, ctx) => endAsks(ctx), run: async (ctx, r, v) => { await closeTask(ctx, `foster_home:${r.id}:review`); return { patch: { ...v, ...moved(ctx, r, 'withdrawn', String(v.ended_on)) }, note: v.ended_reason as string }; } },
  { key: 'deny', label: 'Deny application', open: (r, ctx) => applying(r) && manages(ctx), danger: true, warning: 'A denied application cannot be reopened. The family must be told in writing of the decision and its right to appeal.', asks: (_r, ctx) => endAsks(ctx), run: async (ctx, r, v) => { await closeTask(ctx, `foster_home:${r.id}:review`); await homeTask(ctx, r, 'denied', 'Send the written notice of denial for', r.worker_id, await nextBusinessDay(ctx), 'high'); return { patch: { ...v, ...moved(ctx, r, 'denied', String(v.ended_on)) }, note: v.ended_reason as string }; } },
  {
    key: 'end', label: 'End approval', danger: true, open: (r, ctx) => ['approved', 'inactive'].includes(String(r.status)) && manages(ctx), warning: 'The approval cannot be restored. The family would have to apply again.',
    asks: (_r, ctx) => [pick('how', 'Reason type', 'foster_end_type', { required: true }), ...endAsks(ctx)],
    run: async (ctx, r, v) => {
      if (await placedIn(ctx.agency.id, r.id)) throw badRequest('Move or end every placement in this home first.');
      if (v.how === 'rescinded') await homeTask(ctx, r, 'rescinded', 'Report the rescission to the Department for', r.worker_id, await nextBusinessDay(ctx), 'urgent');
      return { patch: { ended_on: v.ended_on, ended_reason: v.ended_reason, ...moved(ctx, r, String(v.how), String(v.ended_on)) }, note: v.ended_reason as string };
    },
  },
];
const endAsks = (ctx: Ctx): Ask[] => [{ ...date('ended_on', 'Date', { required: true, ...past }), initial: agencyToday(ctx) }, area('ended_reason', 'Reason', { required: true })];

// ---------- Corrective action plans of a home ----------
export const planSteps: FosterStep[] = [
  { key: 'corrected', label: 'Mark corrected', primary: true, open: (r) => r.status === 'open' || r.status === 'review', asks: (_r, ctx) => [{ ...date('corrected_on', 'Corrected date', { required: true, ...past }), initial: agencyToday(ctx) }, area('how', 'Verification method', { required: true })], run: async (ctx, r, v) => { await closeTask(ctx, `foster_plan:${r.id}:correct`); await closeTask(ctx, `foster_plan:${r.id}:review`); return { patch: { status: 'corrected', corrected_on: v.corrected_on }, note: v.how as string }; } },
  {
    key: 'review', label: 'Record review request', open: (r) => r.status === 'open' && !r.review_asked_on, asks: (_r, ctx) => [{ ...date('review_asked_on', 'Date requested', { required: true, ...past }), initial: agencyToday(ctx) }, area('why', 'Family’s response', { required: true })],
    run: async (ctx, r, v) => {
      if (String(v.review_asked_on) > addDays(day(r.served_on)!, 10)) throw badRequest('A family can ask for a review within 10 days of getting the plan.');
      const boss = await supervisorFor(ctx.agency.id, r.created_by); if (boss) await createTask(ctx, { subject: `Review corrective action plan ${r.number}`, assignee_id: boss, due_date: agencyToday(ctx), source: 'Foster care', source_key: `foster_plan:${r.id}:review`, priority: 'high' });
      return { patch: { status: 'review', review_asked_on: v.review_asked_on }, note: v.why as string };
    },
  },
  {
    key: 'decide', label: 'Decide review', primary: true, open: (r, ctx) => r.status === 'review' && manages(ctx) && r.created_by !== ctx.user.id, asks: (r) => [pick('decision', 'Decision', 'foster_plan_decision', { required: true }), { ...date('correct_by', 'Correct by', { visibleWhen: { field: 'decision', in: ['keep'] }, required: true }), initial: day(r.correct_by) }, area('review_decision', 'Reason', { required: true })],
    run: async (ctx, r, v) => { await closeTask(ctx, `foster_plan:${r.id}:review`); if (v.decision === 'dismiss') await closeTask(ctx, `foster_plan:${r.id}:correct`); return { patch: { status: v.decision === 'dismiss' ? 'dismissed' : 'open', review_decision: v.review_decision, reviewed_by: ctx.user.id, ...(v.correct_by ? { correct_by: v.correct_by } : {}) }, note: v.review_decision as string }; },
  },
];
export async function onPlan(ctx: Ctx, r: RecordRow): Promise<void> {
  const home = await getRecord(ctx, HOME, String(r.home_id), { system: true });
  await createTask(ctx, { subject: `Follow up on corrective action plan ${r.number}`, assignee_id: String(home.worker_id), due_date: day(r.correct_by), source: 'Foster care', source_key: `foster_plan:${r.id}:correct`, priority: r.immediate ? 'urgent' : 'normal' });
}
export const runFosterStep = async (ctx: Ctx, object: string, steps: FosterStep[], id: string, key: string, raw: Record<string, unknown>) => takeStep(ctx, object, steps, id, key, raw, await fosterSettings(ctx.agency.id));
export const contactLine = (r: Record<string, unknown>) => [r.phone ? phoneText(String(r.phone)) : null, r.email].filter(Boolean).join(', ');
