// The compliance program: corrective actions, recurring duties, policies and their acknowledgments, legal holds, the
// retention schedule and access reviews.
import { holdersOf } from '../../platform/by-role.js';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden } from '../../lib/errors.js';
import { query, queryAs } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, getRecord } from '../../platform/engine.js';
import { aboutRow, covers } from '../../platform/holds.js';
import { allObjects } from '../../platform/registry.js';
import type { RecordRow } from '../../platform/types.js';
import { area, bool, date, num, pick, text } from '../../objects/helpers.js';
import { SENSITIVE_TAGS, type SensitiveTag } from '../../platform/sensitive.js';
import { count } from '../../lib/words.js';
import { addMonths } from '../workflow/calendar.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { manages, type Ask, type Step } from './flow.js';
import { classOf, periodText, type Term, type Unit } from './keeping.js';
import { nextDuty } from './rules.js';
import { officerFor } from './settings.js';

const must = (ok: boolean, what: string) => { if (!ok) throw forbidden(what); };
const officer = (ctx: Ctx) => must(manages(ctx), 'Your role cannot do this.');

// ---------- Corrective actions ----------
export const actionSteps: Step[] = [
  {
    key: 'done', label: 'Mark done', primary: true, open: (r, ctx) => r.status === 'open' && (r.assignee_id === ctx.user.id || manages(ctx)), asks: (_r, ctx) => [{ ...date('done_on', 'Completed date', { required: true, max: 0 }), initial: agencyToday(ctx) }, { ...area('evidence', 'Evidence of completion', { required: true }), rows: 4 }],
    run: async (ctx, r, v) => { await closeTask(ctx, `corrective_action:${r.id}:do`); const who = await officerFor(ctx.agency.id, [r.assignee_id as string]); await notify(ctx, who, 'A compliance item needs your attention', 'Open it to see what is needed.', '/compliance/program?tab=actions'); return { patch: { ...v, status: 'done' } }; },
  },
  {
    key: 'verify', label: 'Verify', primary: true, open: (r, ctx) => r.status === 'done' && manages(ctx) && r.assignee_id !== ctx.user.id, asks: () => [area('verify_note', 'Verification note', { required: true })],
    run: async (ctx, _r, v) => ({ patch: { ...v, status: 'verified', verified_by: ctx.user.id, verified_on: agencyToday(ctx) } }),
  },
  {
    key: 'reopen', label: 'Return to open', open: (r, ctx) => r.status === 'done' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => { await actionTask(ctx, r); return { patch: { status: 'open', done_on: null }, note: String(v.reason) }; },
  },
  { key: 'cancel', label: 'Cancel', open: (r, ctx) => r.status === 'open' && manages(ctx), asks: () => [area('reason', 'Reason', { required: true })], run: async (ctx, r, v) => { await closeTask(ctx, `corrective_action:${r.id}:do`); return { patch: { status: 'cancelled', verify_note: v.reason } }; } },
];
export async function actionTask(ctx: Ctx, r: RecordRow): Promise<void> {
  await createTask(ctx, { subject: 'Complete the corrective action', short: 'Complete the corrective action', lines: [['Corrective action', String(r.number)]], assignee_id: r.assignee_id as string, due_date: (r.due_on as string) ?? null, source: 'Compliance', source_key: `corrective_action:${r.id}:do`, priority: 'high' });
}

// ---------- Duties ----------
/** The recurring duties a compliance program usually has. The agency adds them with one click and changes what does not fit; none is a legal period. */
export const STANDARD_DUTIES: Array<{ key: string; name: string; area: string; frequency: string; evidence: string; remind: number }> = [
  { key: 'access_review', name: 'Review who has access', area: 'security', frequency: 'quarterly', evidence: 'Signed access review', remind: 14 },
  { key: 'restore_drill', name: 'Test restoring from a backup', area: 'security', frequency: 'quarterly', evidence: 'Result of the test', remind: 14 },
  { key: 'alert_test', name: 'Test the security alerts', area: 'security', frequency: 'quarterly', evidence: 'Result of the test', remind: 14 },
  { key: 'contact_test', name: 'Test the incident contacts', area: 'privacy', frequency: 'yearly', evidence: 'Who answered, and when', remind: 14 },
  { key: 'tabletop', name: 'Practice a privacy incident', area: 'privacy', frequency: 'yearly', evidence: 'Notes of the exercise', remind: 30 },
  { key: 'downtime_drill', name: 'Practice working while the system is down', area: 'security', frequency: 'yearly', evidence: 'Notes of the practice and the date of the printed kit', remind: 30 },
  { key: 'risk_analysis', name: 'Security risk analysis', area: 'security', frequency: 'yearly', evidence: 'Signed risk analysis', remind: 60 },
  { key: 'provider_review', name: 'Review outside service providers', area: 'privacy', frequency: 'yearly', evidence: 'List of providers with their agreements', remind: 30 },
  { key: 'disposal_review', name: 'Review records due for disposal', area: 'privacy', frequency: 'yearly', evidence: 'Signed list of what was reviewed', remind: 30 },
];
defineAction({
  name: 'add_standard_duties', title: 'Add the standard compliance duties', effect: 'change', permission: ['compliance.manage'], description: 'Adds the recurring duties most compliance programs have, such as access reviews, restore tests and the yearly risk analysis. Those on file are left as they are. The first date is one period from today.',
  input: z.object({ assignee_id: z.string().min(1).max(80).describe('Who the duties are given to.') }),
  run: async (ctx, i) => {
    if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assignee_id])).length) throw fieldError('assignee_id', 'Assigned to: choose a person who works at the agency.');
    const have = new Set((await query<{ standard_key: string }>(`select standard_key from o_compliance_duty where agency_id = $1 and deleted_at is null and standard_key is not null`, [ctx.agency.id])).map((r) => r.standard_key)); let added = 0; const today = agencyToday(ctx);
    for (const d of STANDARD_DUTIES) if (!have.has(d.key)) { await sysCreate(ctx, 'compliance_duty', { name: d.name, area: d.area, frequency: d.frequency, evidence: d.evidence, remind_days: d.remind, standard_key: d.key, next_due: nextDuty(today, d.frequency, today), assignee_id: i.assignee_id, active: true }); added += 1; }
    return { added };
  },
});
export async function completeDuty(ctx: Ctx, id: string, input: { done_on: string; note?: string | null; document_id?: string | null }): Promise<RecordRow> {
  const r = await getRecord(ctx, 'compliance_duty', id);
  must(manages(ctx) || r.assignee_id === ctx.user.id, 'This duty is assigned to another person.');
  if (input.done_on > agencyToday(ctx)) throw badRequest('Completed date cannot be in the future.');
  if (r.evidence && !input.document_id && !input.note?.trim()) throw fieldError('document_id', `This duty needs evidence: ${String(r.evidence)}. Add the file, or say where it is kept.`);
  if (input.document_id && !(await query(`select 1 from o_document where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.document_id])).length) throw fieldError('document_id', 'The file was not found. Upload it again.');
  return finishDuty(ctx, r, input);
}
async function finishDuty(ctx: Ctx, r: RecordRow, input: { done_on: string; note?: string | null; document_id?: string | null }): Promise<RecordRow> {
  const due = String(r.next_due).slice(0, 10); const next = nextDuty(due, String(r.frequency), input.done_on);
  await closeTask(ctx, `compliance_duty:${r.id}:${due}`); await closeTask(ctx, `compliance_duty:${r.id}:${due}:late`);
  const line = { due, done_on: input.done_on, by: ctx.user.name, note: input.note?.trim() || null, document_id: input.document_id ?? null, late: input.done_on > due };
  return sysUpdate(ctx, 'compliance_duty', r.id, { last_done_on: input.done_on, completions: [line, ...((r.completions as unknown[]) ?? [])], ...(next ? { next_due: next } : { active: false }) }, 'Duty completed');
}

// ---------- Calendar ----------
export interface CalendarEntry { day: string; title: string; kind: string; owner: string | null; path: string; late: boolean; planned: boolean }
defineAction({
  name: 'show_compliance_calendar', title: 'Compliance calendar', effect: 'read', permission: ['compliance.manage'], description: 'What the compliance program has to do between two dates: duties with every repeat, policy reviews, chart audits, corrective action plans and the reviews of the retention schedule.',
  input: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('First day.'), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Last day, at most two years later.') }),
  run: async (ctx, i) => {
    if (i.to < i.from || Date.parse(i.to) - Date.parse(i.from) > 750 * 86_400_000) throw badRequest('Choose at most two years.'); const today = agencyToday(ctx); const out: CalendarEntry[] = [];
    // What is late stays on the calendar in the first month until it is done.
    const add = (day: string, x: Omit<CalendarEntry, 'day' | 'late'>) => { const late = !x.planned && day < today; if (day <= i.to && (day >= i.from || (late && i.from <= today))) out.push({ day, late, ...x }); };
    for (const d of await query<{ id: string; name: string; frequency: string; next_due: string; owner: string | null }>(`select d.id, d.name, d.frequency, d.next_due::text as next_due, u.name as owner from o_compliance_duty d left join "user" u on u.id = d.assignee_id where d.agency_id = $1 and d.deleted_at is null and d.active is not false`, [ctx.agency.id])) {
      add(d.next_due, { title: d.name, kind: 'Duty', owner: d.owner, path: `/o/compliance_duty/${d.id}`, planned: false });
      for (let day = nextDuty(d.next_due, d.frequency, d.next_due); day && day <= i.to; day = nextDuty(day, d.frequency, day)) add(day, { title: d.name, kind: 'Duty', owner: d.owner, path: `/o/compliance_duty/${d.id}`, planned: true });
    }
    const rest = await query<{ day: string; title: string; kind: string; owner: string | null; path: string }>(`select x.day::text as day, x.title, x.kind, x.path, u.name as owner from (
        select review_due as day, name as title, 'Policy review' as kind, assignee_id, '/o/policy/' || id as path from o_policy where agency_id = $1 and deleted_at is null and status = 'active' and review_due is not null
        union all select due_on, name, 'Chart audit', assignee_id, '/compliance/audits/' || id from o_chart_audit where agency_id = $1 and deleted_at is null and status = 'open' and due_on is not null
        union all select next_on, name, 'Chart audit', reviewer_id, '/o/chart_checklist/' || id from o_chart_checklist where agency_id = $1 and deleted_at is null and active is not false and frequency is not null and next_on is not null
        union all select due_on, name, 'Corrective action plan', assignee_id, '/compliance/plans/' || id from o_corrective_plan where agency_id = $1 and deleted_at is null and status = 'open'
      ) x left join "user" u on u.id = x.assignee_id where x.day <= $2::date`, [ctx.agency.id, i.to]);
    for (const x of rest) add(x.day, { title: x.title, kind: x.kind, owner: x.owner, path: x.path, planned: false });
    return { today, entries: out.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title)) };
  },
});

// ---------- Policies ----------
/** The roles a policy asks to read it; none chosen means everyone (WORK-076). */
const ackRoles = (r: RecordRow): string[] | null => (Array.isArray(r.ack_roles) && r.ack_roles.length ? (r.ack_roles as string[]) : null);

export async function publishPolicy(ctx: Ctx, id: string, input: { effective_on: string; reack: boolean }): Promise<RecordRow> {
  officer(ctx);
  const r = await getRecord(ctx, 'policy', id);
  if (!r.document_id) throw badRequest('Attach the policy document first.');
  if (r.assignee_id === ctx.user.id && (await query(`select 1 from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'compliance.manage' = any(held_permissions(m.agency_id, m.user_id)) limit 1`, [ctx.agency.id, ctx.user.id])).length) throw badRequest('Another person must approve a policy you own.');
  const version = r.status === 'draft' && !r.effective_on ? 1 : input.reack ? Number(r.version ?? 1) + 1 : Number(r.version ?? 1);
  const saved = await sysUpdate(ctx, 'policy', id, { status: 'active', version, effective_on: input.effective_on, approved_by: ctx.user.id }, 'Policy approved');
  await askPolicies(ctx);
  return saved;
}
/** Asks everybody who has to read a policy in effect and has not acknowledged this version, also somebody who joined or got the role later. Whoever no longer has to is not asked any more. */
export async function askPolicies(ctx: Ctx, userId?: string): Promise<number> {
  let asked = 0; const today = agencyToday(ctx);
  for (const r of await query<{ id: string; number: string; name: string; version: string; days: number | null; effective_on: string | null; ack_roles: string[] | null }>(`select id, number, name, version::int::text as version, ack_days::int as days, effective_on::text as effective_on, ack_roles from o_policy where agency_id = $1 and deleted_at is null and status = 'active' and needs_ack`, [ctx.agency.id])) {
    const roles = ackRoles(r as unknown as RecordRow);
    const people = await query<{ user_id: string; joined: string }>(`select m.user_id, agency_day($1, m.created_at)::text as joined from membership m join role x on x.id = m.role_id where m.agency_id = $1 and m.status in ('active', 'invited') and ($2::text[] is null or held_role_keys(m.agency_id, m.user_id) && $2::text[]) and ($3::text is null or m.user_id = $3)
        and not exists (select 1 from policy_ack a where a.agency_id = $1 and a.policy_id = $4 and a.version = $5 and a.user_id = m.user_id)`, [ctx.agency.id, roles, userId ?? null, r.id, r.version]);
    for (const p of people) {
      const from = [r.effective_on, p.joined, r.days == null ? null : today].filter((d): d is string => Boolean(d)).sort().pop()!; const key = `policy:${r.id}:${r.version}:${p.user_id}`;
      if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, key])).length) continue;
      await createTask(ctx, { subject: 'Read the policy and confirm that you did', short: 'Read and confirm a policy', about: r.name, lines: [['Policy', String(r.number)]], assignee_id: p.user_id, due_date: r.days == null ? null : addDays(from, r.days), source: 'Compliance', source_key: key }); asked++;
    }
    const still = new Set(people.map((p) => p.user_id));
    for (const t of await query<{ source_key: string; who: string }>(`select source_key, split_part(source_key, ':', 4) as who from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, `policy:${r.id}:`])) if ((!userId || t.who === userId) && (!still.has(t.who) || !t.source_key.startsWith(`policy:${r.id}:${r.version}:`))) await cancelTask(ctx, t.source_key);
  }
  return asked;
}
const cancelTask = async (ctx: Ctx, key: string) => { for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, key])) await sysUpdate(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'No longer needed: the policy or the role changed' }); };
export async function acknowledgePolicy(ctx: Ctx, id: string): Promise<{ ok: true }> {
  const r = await getRecord(ctx, 'policy', id);
  if (r.status !== 'active') throw badRequest('This policy is not in effect.');
  await query(`insert into policy_ack (agency_id, policy_id, version, user_id, user_name, at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, id, String(r.version), ctx.user.id, ctx.user.name, now()]);
  await closeTask(ctx, `policy:${id}:${r.version}:${ctx.user.id}`);
  return { ok: true };
}
export async function policyAcks(ctx: Ctx, id: string) {
  const r = await getRecord(ctx, 'policy', id);
  const rows = await query<{ user_id: string; name: string; at: Date | null }>(`select m.user_id, u.name, a.at from membership m join "user" u on u.id = m.user_id left join policy_ack a on a.agency_id = m.agency_id and a.policy_id = $2 and a.version = $3 and a.user_id = m.user_id join role x on x.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ($4::text[] is null or held_role_keys(m.agency_id, m.user_id) && $4::text[] or a.at is not null) order by u.name`, [ctx.agency.id, id, String(r.version), ackRoles(r)]);
  const mine = rows.find((x) => x.user_id === ctx.user.id)?.at ?? null;
  return { version: r.version, mine, people: manages(ctx) ? rows : [] };
}
export async function retirePolicy(ctx: Ctx, id: string): Promise<RecordRow> {
  officer(ctx); const r = await getRecord(ctx, 'policy', id);
  for (const t of await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done','cancelled')`, [ctx.agency.id, `policy:${id}:`])) await closeTask(ctx, t.source_key);
  return sysUpdate(ctx, 'policy', id, { status: 'retired' }, `Policy ${r.number} retired`);
}

// ---------- Legal holds ----------
export const placeHold = async (ctx: Ctx, input: Record<string, unknown>): Promise<RecordRow> => { must(ctx.can('compliance.legal_hold'), 'Your role cannot place a legal hold.'); return createRecord(ctx, 'legal_hold', input); };
/** How many records of each type a hold covers, deleted ones included: they are still on file. */
export async function heldCounts(agencyId: string, holdId: string): Promise<Array<{ object: string; label: string; records: number }>> {
  const out: Array<{ object: string; label: string; records: number }> = [];
  for (const def of allObjects()) {
    if (!classOf(def.key) && def.key !== 'document') continue;
    const [n] = await query<{ n: number }>(`select count(*)::int as n from o_${def.key} t join o_legal_hold h on h.agency_id = t.agency_id and h.id = $2 where t.agency_id = $1 and ${covers('h', aboutRow(def.key))}`, [agencyId, holdId]);
    if (n!.n) out.push({ object: def.key, label: def.plural, records: n!.n });
  }
  return out.sort((a, b) => b.records - a.records);
}
/** The figure on the list, worked out when a hold is placed and once a day after that. */
export async function countHeld(agencyId: string, holdId: string, today: string): Promise<void> { const total = (await heldCounts(agencyId, holdId)).reduce((n, r) => n + r.records, 0); await query(`update o_legal_hold set record_count = $3, counted_on = $4 where agency_id = $1 and id = $2`, [agencyId, holdId, total, today]); }
export const holdSteps: Step[] = [{
  key: 'release', label: 'Release hold', danger: true, warning: 'The records go back to the retention schedule. None can be deleted permanently before the schedule is reviewed again.',
  open: (r, ctx) => !r.released_on && ctx.can('compliance.legal_hold'), asks: () => [area('reason', 'Reason', { required: true })],
  run: async (ctx, _r, v) => ({ patch: { status: 'released', released_on: agencyToday(ctx), released_by: ctx.user.id, release_reason: v.reason }, note: String(v.reason) }),
}];

// ---------- Retention ----------
const same = (list: Term[], name: string) => list.find((t) => t.name.toLowerCase() === name.toLowerCase());
const period = (v: Record<string, unknown>) => { if (v.keep_unit === 'permanent') return { keep_for: null, keep_unit: 'permanent' as const, period: periodText(null, 'permanent') }; if (!v.keep_for) throw fieldError('keep_for', 'Keep for is required.'); return { keep_for: Number(v.keep_for), keep_unit: v.keep_unit as Unit, period: periodText(Number(v.keep_for), v.keep_unit as Unit) }; };
const periodAsks = (r?: RecordRow): Ask[] => [{ ...pick('keep_unit', 'Period', 'keep_unit', { required: true }), initial: r?.keep_unit ?? 'years' }, { ...num('keep_for', 'Keep for', { min: 1, visibleWhen: { field: 'keep_unit', in: ['years', 'months', 'days'] } }), initial: r?.keep_for ?? undefined, required: true }];
const service = (r: RecordRow) => r.record_class === 'member_service' || r.record_class === 'billing';
/** Any change to a period, its source or a contract term needs a new approval. */
const reset = (ctx: Ctx) => ({ status: 'unconfirmed', approved_by: null, approved_on: null, approval_file_id: null, changed_by: ctx.user.id });
export const retentionSteps: Step[] = [
  {
    key: 'approve', label: 'Approve', primary: true, open: (r, ctx) => manages(ctx) && r.status !== 'approved' && r.changed_by !== ctx.user.id,
    asks: () => [{ ...text('file', 'Signed approval', { required: true, help: 'The page or minutes with the approver’s signature.' }), file: true }],
    run: async (ctx, r, v) => ({ patch: { status: 'approved', approved_by: ctx.user.id, approved_on: agencyToday(ctx), approval_file_id: v.file, reviewed_on: agencyToday(ctx), reviewed_by: ctx.user.id }, note: `${String(r.period)}, counted from: ${String(r.counted_from)}` }),
  },
  {
    key: 'change', label: 'Change period', open: (_r, ctx) => manages(ctx),
    asks: (r) => [...periodAsks(r), { ...text('counted_from', 'Counted from', { required: true }), initial: r.counted_from }, ...(service(r) ? [{ ...num('minor_age', 'For minors, at least until age', { min: 18, max: 30, help: String(r.minor_rule ?? '') }), initial: r.minor_age }] : []), { ...text('requirement_source', 'Source', { required: true }), initial: r.requirement_source }, area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => { const next = period(v); return { patch: { ...next, counted_from: v.counted_from, requirement_source: v.requirement_source, ...(service(r) ? { minor_age: v.minor_age } : {}), ...reset(ctx) }, note: `${r.period === next.period ? String(r.period) : `From ${String(r.period).toLowerCase()} to ${next.period.toLowerCase()}`}. ${String(v.reason)}` }; },
  },
  {
    key: 'term', label: 'Add contract term', open: (_r, ctx) => manages(ctx),
    asks: () => [text('name', 'County, funder or contract', { required: true }), ...periodAsks(), text('source', 'Section', { required: true, placeholder: 'Exhibit E, section 12' }), { ...text('file', 'Contract page'), file: true }],
    run: async (ctx, r, v) => { const list = (r.terms as Term[] | null) ?? []; if (same(list, String(v.name))) throw fieldError('name', 'This contract is already on the list. Remove its term first.'); const p = period(v); return { patch: { terms: [...list, { id: randomUUID(), name: String(v.name), keep_for: p.keep_for ?? 0, keep_unit: p.keep_unit, source: String(v.source), document_id: (v.file as string | null) ?? null, added_by: ctx.user.name, added_on: agencyToday(ctx) }], ...reset(ctx) }, note: `${String(v.name)}: ${p.period.toLowerCase()}, ${String(v.source)}` }; },
  },
  {
    key: 'remove_term', label: 'Remove contract term', open: (r, ctx) => manages(ctx) && ((r.terms as Term[] | null) ?? []).length > 0,
    asks: (r) => [{ ...text('term', 'Contract', { required: true }), type: 'picklist', options: ((r.terms as Term[] | null) ?? []).map((t) => ({ value: t.id, label: `${t.name}, ${periodText(t.keep_for, t.keep_unit).toLowerCase()}` })) }, area('reason', 'Reason', { required: true })],
    run: async (ctx, r, v) => { const list = r.terms as Term[]; const gone = list.find((t) => t.id === v.term)!; return { patch: { terms: list.filter((t) => t !== gone), ...reset(ctx) }, note: `${gone.name}: ${periodText(gone.keep_for, gone.keep_unit).toLowerCase()}. ${String(v.reason)}` }; },
  },
  {
    key: 'audit', label: 'Record audit', open: (r, ctx) => manages(ctx) && service(r),
    asks: (r) => [{ ...bool('audit_open', 'An audit is in progress'), initial: r.audit_open === true }, { ...date('audit_completed_on', 'Last audit completed', { max: 0 }), initial: r.audit_completed_on }, area('note', 'Audit', { required: true, placeholder: 'Auditor and scope' })],
    run: async (_ctx, r, v) => { if (r.audit_completed_on && (!v.audit_completed_on || String(v.audit_completed_on) < String(r.audit_completed_on).slice(0, 10))) throw fieldError('audit_completed_on', 'Last audit completed cannot be earlier than the audit on file.'); return { patch: { audit_open: v.audit_open === true, audit_completed_on: v.audit_completed_on }, note: String(v.note) }; },
  },
  {
    key: 'review', label: 'Record review', open: (r, ctx) => manages(ctx) && r.status === 'approved', asks: () => [area('note', 'What was reviewed', { required: true })],
    run: async (ctx, _r, v) => ({ patch: { reviewed_on: agencyToday(ctx), reviewed_by: ctx.user.id }, note: String(v.note) }),
  },
];
/** What stands beside a line of the schedule: the health plans' own periods, which are kept with their other requirements, and whether the person may approve. */
export async function retentionExtras(ctx: Ctx, r: RecordRow) {
  const plans = service(r) ? await query<{ id: string; name: string; years: number; source: string | null; confirmed: boolean }>(`select q.id, p.name, q.retention_years::int as years, concat_ws(', ', q.source, q.retention_source) as source, q.contract_reference is not null as confirmed from o_plan_requirement q join o_payer p on p.id = q.payer_id where q.agency_id = $1 and q.deleted_at is null and q.retention_years is not null order by p.name`, [ctx.agency.id]) : [];
  return { retention_plans: plans.map((p) => ({ ...p, period: periodText(p.years, 'years') })), problem: r.status !== 'approved' && r.changed_by === ctx.user.id ? 'You changed this line, so another person must approve it.' : null };
}

// ---------- Access reviews ----------
/** Access that ends by itself: a role or an approval for a sensitive tag with a last day, or an emergency opening still running. */
export interface Grant { what: string; ends_on: string; past: boolean }
/** What stands beside a person that needs a second look: `idle` (no sign-in for 60 days), `past` (a grant whose last day has passed), `unused` (approved for restricted records for 90 days and none opened). */
export type ReviewFlag = 'idle' | 'past' | 'unused';
export interface ReviewedPerson {
  user_id: string; name: string; role: string; more_roles?: string[]; programs?: string[]; tags?: string[]; special: string[]; two_step?: boolean; passkeys?: number; grants?: Grant[]; access_ends_on?: string | null; flags?: ReviewFlag[];
  last_seen: string | null; decision: 'keep' | 'change' | 'remove' | null; note: string | null;
}
const IDLE_DAYS = 60; const UNUSED_DAYS = 90;
/** Everybody who can sign in, with everything that lets them see more than their role. */
async function whoHasAccess(ctx: Ctx): Promise<ReviewedPerson[]> {
  const at = now(); const today = agencyToday(ctx); const day = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  const people = await queryAs<{ user_id: string; name: string; role_id: string; role: string; added: Date; permissions: string[]; last_seen: Date | null; two_step: boolean; passkeys: number; ends: string | null }>('sign-in',
    `select m.user_id, u.name, m.role_id, r.name as role, m.created_at as added, held_permissions(m.agency_id, m.user_id) as permissions, (select max(s.updated_at) from session s where s.user_id = m.user_id) as last_seen,
            coalesce(u.two_factor_enabled, false) as two_step, (select count(*)::int from passkey k where k.user_id = m.user_id) as passkeys, m.access_ends_on::text as ends
       from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]);
  // A session is gone after sign-out; what somebody did stays in the audit log.
  const did = new Map((await query<{ user_id: string; at: Date }>(`select user_id, max(at) as at from audit_log where agency_id = $1 and user_id is not null and at > $2 group by user_id`, [ctx.agency.id, new Date(at.getTime() - 400 * 86_400_000)])).map((r) => [r.user_id, r.at]));
  for (const p of people) { const d = did.get(p.user_id); if (d && (!p.last_seen || d > p.last_seen)) p.last_seen = d; }
  const roles = await query<{ user_id: string; role_id: string; name: string; ends_on: string | null }>(`select s.user_id, s.role_id, r.name, s.ends_on::text as ends_on from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 order by r.name`, [ctx.agency.id]);
  const programs = await query<{ user_id: string; names: string[] }>(`select p.user_id, array_agg(g.name order by g.name) as names from o_staff_profile p join o_program g on g.agency_id = p.agency_id and g.deleted_at is null and p.program_ids::jsonb ? g.id::text where p.agency_id = $1 and p.deleted_at is null group by p.user_id`, [ctx.agency.id]);
  const tags = await query<{ tag: SensitiveTag; role_id: string | null; user_id: string | null; approved: boolean; ends_on: string | null; decided_at: Date }>(`select tag, role_id, user_id, approved, ends_on::text as ends_on, decided_at from tag_approval where agency_id = $1 and ended_at is null`, [ctx.agency.id]);
  const emergency = await query<{ user_id: string; n: number; until: Date }>(`select user_id, count(*)::int as n, max(expires_at) as until from emergency_access where agency_id = $1 and ended_at is null and expires_at > $2 group by user_id`, [ctx.agency.id, at]);
  const opened = new Set((await query<{ user_id: string }>(`select distinct user_id from audit_log where agency_id = $1 and restricted and at > $2`, [ctx.agency.id, new Date(at.getTime() - UNUSED_DAYS * 86_400_000)])).map((r) => r.user_id));
  const watched = ['phi.sensitive', 'phi.break_glass', 'data.export', 'compliance.manage', 'audit.view', 'setup.users', 'setup.roles', 'privacy.grant_sensitive', 'safety.lift_hold', 'dv.roster', 'offline.use', 'compliance.review_withheld'];
  const list = people.map((p): ReviewedPerson => {
    const more = roles.filter((r) => r.user_id === p.user_id); const held = [p.role_id, ...more.map((r) => r.role_id)]; const own = tags.filter((t) => t.user_id === p.user_id);
    const approved = [...own.filter((t) => t.approved), ...tags.filter((t) => t.approved && t.role_id && held.includes(t.role_id) && !own.some((o) => o.tag === t.tag))]; const may = [...new Set(approved.map((t) => t.tag))];
    const open = emergency.find((e) => e.user_id === p.user_id); const past = (d: string) => d < today; const flags: ReviewFlag[] = [];
    if (at.getTime() - new Date(p.last_seen ?? p.added).getTime() > IDLE_DAYS * 86_400_000) flags.push('idle');
    const grants: Grant[] = [...more.filter((r) => r.ends_on).map((r) => ({ what: r.name, ends_on: r.ends_on!, past: past(r.ends_on!) })), ...approved.filter((t) => t.ends_on).map((t) => ({ what: SENSITIVE_TAGS[t.tag], ends_on: t.ends_on!, past: past(t.ends_on!) })), ...(open ? [{ what: `Emergency access to ${count(open.n, 'member')}`, ends_on: dayIn(ctx.agency.timezone, open.until), past: false }] : [])];
    if ((p.ends && past(p.ends)) || grants.some((g) => g.past)) flags.push('past');
    if (approved.some((t) => at.getTime() - new Date(t.decided_at).getTime() >= UNUSED_DAYS * 86_400_000) && !opened.has(p.user_id)) flags.push('unused');
    return { user_id: p.user_id, name: p.name, role: p.role, more_roles: more.map((r) => r.name), programs: programs.find((g) => g.user_id === p.user_id)?.names ?? [], tags: may.map((t) => SENSITIVE_TAGS[t]), special: watched.filter((w) => p.permissions.includes(w)),
      two_step: p.two_step, passkeys: p.passkeys, grants, access_ends_on: p.ends, flags, last_seen: day(p.last_seen), decision: null, note: null };
  });
  // Those with something to look at come first.
  return list.sort((a, b) => Number(Boolean(b.flags?.length)) - Number(Boolean(a.flags?.length)) || a.name.localeCompare(b.name));
}
export async function startAccessReview(ctx: Ctx): Promise<RecordRow> {
  must(ctx.can('privacy.access_review'), 'Your role cannot review staff access.'); return openAccessReview(ctx, ctx.user.id);
}
async function openAccessReview(ctx: Ctx, reviewer: string): Promise<RecordRow> {
  if ((await query(`select 1 from o_access_review where agency_id = $1 and deleted_at is null and signed_at is null`, [ctx.agency.id])).length) throw conflict('An access review is already open.');
  const people = await whoHasAccess(ctx); return sysCreate(ctx, 'access_review', { started_on: agencyToday(ctx), reviewer_id: reviewer, people, people_count: people.length, change_count: 0, remove_count: 0 });
}
/** Opens the next review when the last one was started long enough ago (Compliance settings), and asks the privacy officer for it. */
export async function accessReviewDue(ctx: Ctx, months: number): Promise<boolean> {
  const today = agencyToday(ctx); const [last] = await query<{ on: string; open: boolean }>(`select coalesce(max(started_on), min(agency_day($1, a.created_at)))::text as on, coalesce(bool_or(r.id is not null and r.signed_at is null), false) as open from agency a left join o_access_review r on r.agency_id = a.id and r.deleted_at is null where a.id = $1`, [ctx.agency.id]);
  if (!last || last.open || addMonths(last.on, months) > today) return false; const officer = await officerFor(ctx.agency.id); if (!officer) return false;
  const r = await openAccessReview(ctx, officer); await createTask(ctx, { subject: 'Review who has access', short: 'Review who has access', lines: [['Access review', String(r.number)]], assignee_id: officer, due_date: addDays(today, 14), source: 'Compliance', source_key: `access_review:${r.id}:do` }); return true;
}
export async function decideAccess(ctx: Ctx, id: string, userId: string, decision: 'keep' | 'change' | 'remove', note: string | null): Promise<RecordRow> {
  must(ctx.can('privacy.access_review'), 'Your role cannot review staff access.');
  const r = await getRecord(ctx, 'access_review', id);
  if (r.signed_at) throw conflict('This access review is signed.');
  if (userId === ctx.user.id) throw badRequest('Another person must review your own access.');
  if (decision !== 'keep' && !note?.trim()) throw badRequest(decision === 'change' ? 'Enter what must change.' : 'Enter why the access must end.');
  const people = (r.people as ReviewedPerson[]).map((p) => (p.user_id === userId ? { ...p, decision, note: note?.trim() || null } : p));
  return sysUpdate(ctx, 'access_review', id, { people, change_count: people.filter((p) => p.decision === 'change').length, remove_count: people.filter((p) => p.decision === 'remove').length }, 'Access reviewed');
}
/** What was signed, in one fixed order, so that the same review always has the same fingerprint. */
export const reviewFingerprint = (number: unknown, people: ReviewedPerson[], signer: string, at: string): string => createHash('sha256').update(JSON.stringify([String(number), signer, at, people.map((p) => [p.user_id, p.name, p.role, p.more_roles ?? [], p.programs ?? [], p.two_step ?? null, p.passkeys ?? null, p.access_ends_on ?? null, p.special, p.tags ?? [], (p.grants ?? []).map((g) => [g.what, g.ends_on]), p.flags ?? [], p.last_seen, p.decision, p.note])])).digest('hex');
export async function signAccessReview(ctx: Ctx, id: string): Promise<RecordRow> {
  must(ctx.can('privacy.access_review'), 'Your role cannot sign an access review.');
  const r = await getRecord(ctx, 'access_review', id); const people = r.people as ReviewedPerson[];
  if (r.signed_at) throw conflict('This access review is signed.');
  const left = people.filter((p) => !p.decision && p.user_id !== ctx.user.id).length; if (left) throw badRequest(`Decide on every person first (${left} left).`);
  const [admin] = await holdersOf(ctx.agency.id, 'agency_admin');
  await closeTask(ctx, `access_review:${id}:do`);
  for (const p of people.filter((x) => x.decision === 'change' || x.decision === 'remove')) await createTask(ctx, { subject: `${p.decision === 'remove' ? 'Remove' : 'Change'} access for ${p.name}`, short: p.decision === 'remove' ? 'Remove access' : 'Change access', about: p.name, ...(p.note ? { description: p.note } : {}), assignee_id: admin?.user_id ?? ctx.user.id, due_date: p.decision === 'remove' ? agencyToday(ctx) : null, source: 'Compliance', source_key: `access_review:${id}:${p.user_id}`, priority: p.decision === 'remove' ? 'urgent' : 'high' });
  const at = now().toISOString();
  const saved = await sysUpdate(ctx, 'access_review', id, { signed_at: at, signer_name: ctx.user.name, fingerprint: reviewFingerprint(r.number, people, ctx.user.name, at) }, 'Access review signed');
  // The signed review is the evidence of the recurring duty, so nobody records the same work twice.
  for (const d of await query<{ id: string }>(`select id from o_compliance_duty where agency_id = $1 and deleted_at is null and active is not false and standard_key = 'access_review'`, [ctx.agency.id])) await finishDuty(ctx, await getRecord(ctx, 'compliance_duty', d.id, { system: true }), { done_on: agencyToday(ctx), note: `Access review ${String(r.number)}` });
  return saved;
}
