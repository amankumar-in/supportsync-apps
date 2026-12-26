// Mileage and expenses. A person enters them, with the appointment they drove to when there is one, and sends them for approval; an
// approver decides and exports the approved ones. An expense paid by a grant can be posted to that grant's budget when approved.
// Precedent: BambooHR and Expensify expense entry. The mileage rate is the agency's own; none is assumed.
import { Readable } from 'node:stream';
import { isTrainee } from '../../platform/staff-roles.js';
import { rowOpened } from '../../platform/sensitive.js';
import { openTags } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, picklistOptions } from '../../platform/engine.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { acceptedType, cleanName, keepBlob, readBlob, receive } from '../documents/storage.js';
import { expandRows, INACTIVE_STATUSES, instanceId, loadRows, parseInstanceId } from '../scheduling/events.js';
import { programs, sourceFor, sources } from './funding.js';
import { checkCostCode, costCodes, costDefaults } from './cost-codes.js';
import { rateOn } from './rules.js';
import { approverFor, mayApprove, teamOf, timeSettings } from './settings.js';

export interface ExpenseInput { type: string; date: string; description: string; from_place?: string | null; to_place?: string | null; miles?: number | null; amount?: number | null; funding_source_id: string; program_id?: string | null; cost_code?: string | null; calendar_event_id?: string | null }
type Row = Record<string, unknown> & { id: string; user_id: string; status: string; type: string };
const SELECT = `select e.id, e.number, e.user_id, u.name as person, e.type, e.date::text as date, e.description, e.from_place, e.to_place, e.miles::float as miles, e.rate::float as rate, e.amount::float as amount, e.funding_source_id, f.name as funding_source, f.type as funding_type, f.grant_id, e.program_id, p.name as program, e.cost_code, e.calendar_event_id,
  e.receipt_name, e.status, e.submitted_at, e.decided_at, d.name as decided_by, e.decision_note, e.exported_at, e.grant_expense_id,
  (select string_agg(x.number, ', ' order by x.number) from o_staff_expense x where x.agency_id = e.agency_id and x.user_id = e.user_id and x.id <> e.id and x.deleted_at is null and ((x.receipt_sha256 is not null and x.receipt_sha256 = e.receipt_sha256) or (x.type = e.type and x.date = e.date and x.amount = e.amount))) as same_as from o_staff_expense e join "user" u on u.id = e.user_id left join "user" d on d.id = e.decided_by left join o_funding_source f on f.id = e.funding_source_id left join o_program p on p.id = e.program_id where e.agency_id = $1 and e.deleted_at is null`;
async function find(ctx: Ctx, id: string): Promise<Row> {
  const [r] = await query<Row>(`${SELECT} and e.id = $2`, [ctx.agency.id, id]);
  if (!r || (r.user_id !== ctx.user.id && !(await mayApprove(ctx, r.user_id)))) throw notFound('Expense'); return r;
}
export async function expenses(ctx: Ctx) {
  const s = await timeSettings(ctx.agency.id); const team = (await teamOf(ctx)).map((t) => t.user_id).filter((x) => x !== ctx.user.id); const today = agencyToday(ctx);
  const [mine, others, funding, programList, lines] = await Promise.all([
    query<Row>(`${SELECT} and e.user_id = $2 order by e.date desc, e.created_at desc limit 500`, [ctx.agency.id, ctx.user.id]),
    team.length ? query<Row>(`${SELECT} and e.user_id = any($2::text[]) and e.status <> 'draft' and (e.status = 'submitted' or e.date >= $3::date) order by e.date desc limit 2000`, [ctx.agency.id, team, addDays(today, -400)]) : [], sources(ctx), programs(ctx),
    ctx.can('grant_budget_line.view') ? query<Record<string, unknown>>(`select id, grant_id, code, name from o_grant_budget_line where agency_id = $1 and deleted_at is null order by position nulls last, name`, [ctx.agency.id]) : [],
  ]);
  return { on: s.expenses, today, mine, team: others, is_approver: team.length > 0, can_export: ctx.can('time.manage'), sources: funding, programs: programList, cost_codes: await costCodes(ctx.agency.id), cost_defaults: await costDefaults(ctx.agency.id), rates: s.mileage, budget_lines: isTrainee(ctx) ? [] : lines };
}
/** The person's own past in-person appointments, to fill a mileage entry from. An approver reads the entry, so it says "Member's home", never the address or the name. */
export async function trips(ctx: Ctx) {
  const to = now(); const from = new Date(to.getTime() - 60 * 86_400_000); const zone = ctx.agency.timezone;
  // A visit changed on its own keeps its own row, so a series is expanded with all of its rows and only then narrowed to this person's trips.
  const all = await loadRows(ctx.agency.id, from, to, { tagged: true }); const mine = new Set(all.filter((r) => r.staff_id === ctx.user.id && r.kind === 'appointment').map((r) => r.series_id ?? r.id));
  const visits = (await expandRows(ctx.agency.id, all.filter((r) => mine.has(r.series_id ?? r.id)), from, to, zone)).instances.filter(({ row, start }) => row.staff_id === ctx.user.id && row.kind === 'appointment' && start.getTime() <= to.getTime() && ['site', 'member_home', 'community', 'address'].includes(String(row.location_type)) && row.status !== 'requested' && !INACTIVE_STATUSES.includes(row.status));
  const [used, sites, episodes, plan] = await Promise.all([
    query<{ id: string; date: string }>(`select calendar_event_id as id, date::text as date from o_staff_expense where agency_id = $1 and user_id = $2 and type = 'mileage' and calendar_event_id is not null and deleted_at is null`, [ctx.agency.id, ctx.user.id]),
    query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and deleted_at is null`, [ctx.agency.id]),
    query<{ id: string; program_id: string | null; payer_id: string | null }>(`select id, program_id, payer_id from o_episode where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, visits.map((i) => i.row.episode_id).filter(Boolean)]),
    sources(ctx).then((list) => list.filter((s) => s.type === 'medi_cal_plan' && s.active)),
  ]);
  const claimed = new Set(used.map((u) => `${u.id}:${u.date}`));
  return visits.map((i) => ({ i, date: dayIn(zone, i.start.getTime()) })).filter(({ i, date }) => !claimed.has(`${i.row.id}:${date}`)).sort((a, b) => b.i.start.getTime() - a.i.start.getTime()).slice(0, 100).map(({ i, date }) => {
    const ep = episodes.find((e) => e.id === i.row.episode_id); const kind = String(i.row.location_type);
    return { id: instanceId(i), date, start_at: i.start.toISOString(), location_type: kind, place: kind === 'member_home' || !rowOpened(i.row) ? null : sites.find((x) => x.id === i.row.site_id)?.name ?? ((i.row.address as string | null) || null), program_id: ep?.program_id ?? null, funding_source_id: plan.find((s) => s.payer_id === ep?.payer_id)?.id ?? null };
  });
}
export async function saveExpense(ctx: Ctx, id: string | null, v: ExpenseInput): Promise<Row> {
  const s = await timeSettings(ctx.agency.id); if (!s.expenses) throw badRequest('Expenses are off for this agency.');
  const old = id ? await find(ctx, id) : null; if (old && old.user_id !== ctx.user.id) throw forbidden('Only the person who entered an expense can change it.');
  if (old && !['draft', 'returned'].includes(old.status)) throw conflict('This expense has been submitted. Withdraw it to change it.');
  if (!(await picklistOptions(ctx.agency.id, 'staff_expense_type')).some((o) => o.value === v.type)) throw badRequest('Type is required.');
  if (v.date > agencyToday(ctx)) throw badRequest('Date cannot be in the future.');
  const source = await sourceFor(ctx, v.funding_source_id); if (!source.active) throw badRequest(`${source.name} is no longer active. Choose another funding source.`);
  let rate: number | null = null; let amount = v.amount ?? null;
  if (v.type === 'mileage') {
    if (!v.miles || v.miles <= 0) throw badRequest('Miles is required.'); if (!v.from_place?.trim() || !v.to_place?.trim()) throw badRequest('From and To are required.');
    rate = rateOn(s.mileage, v.date); if (rate === null) throw badRequest('No mileage rate is set for this date. A time card manager adds it in Time card settings.');
    amount = Math.round(v.miles * rate * 100) / 100;
  } else if (!amount || amount <= 0) throw badRequest('Amount is required.');
  const event = v.calendar_event_id ? parseInstanceId(v.calendar_event_id).id : null;
  if (event && !(await openTags('calendar', () => query(`select 1 from o_calendar_event where agency_id = $1 and id::text = $2 and staff_id = $3 and deleted_at is null`, [ctx.agency.id, event, ctx.user.id]))).length) throw badRequest('Choose one of your own appointments.');
  const mileage = v.type === 'mileage';
  // One drive is paid once: the list of trips leaves out what was entered, and the save refuses it too.
  if (mileage && event) { const [twice] = await query<{ number: string }>(`select number from o_staff_expense where agency_id = $1 and user_id = $2 and type = 'mileage' and calendar_event_id::text = $3 and date = $4::date and deleted_at is null and id is distinct from $5::uuid`, [ctx.agency.id, ctx.user.id, event, v.date, old?.id ?? null]); if (twice) throw badRequest(`Mileage for this appointment is already entered as ${twice.number}.`); }
  const values = { type: v.type, date: v.date, description: v.description.trim(), from_place: mileage ? v.from_place : null, to_place: mileage ? v.to_place : null, miles: mileage ? v.miles : null, rate, amount, funding_source_id: v.funding_source_id, program_id: v.program_id ?? null, cost_code: checkCostCode(await costCodes(ctx.agency.id), v.cost_code, old?.cost_code as string | null) || (v.cost_code === undefined ? source.cost_code : null) || null, calendar_event_id: event };
  const saved = old ? await sysUpdate(ctx, 'staff_expense', old.id, values) : await sysCreate(ctx, 'staff_expense', { ...values, user_id: ctx.user.id, status: 'draft' });
  return find(ctx, saved.id);
}
export async function removeExpense(ctx: Ctx, id: string): Promise<void> {
  const e = await find(ctx, id); if (e.user_id !== ctx.user.id || !['draft', 'returned'].includes(e.status)) throw forbidden('Only a draft or returned expense of your own can be deleted.');
  await query(`update o_staff_expense set deleted_at = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'staff_expense', recordId: id, recordLabel: String(e.number), summary: 'Deleted an expense' });
}
export async function saveReceipt(ctx: Ctx, id: string, file: { name: string; data: Buffer }): Promise<void> {
  const e = await find(ctx, id); if (e.user_id !== ctx.user.id || !['draft', 'returned'].includes(e.status)) throw forbidden('Add receipts before you submit the expense.');
  const { mime } = await acceptedType(ctx.agency.id, file.name, file.data.subarray(0, 8192)); if (mime !== 'application/pdf' && !mime.startsWith('image/')) throw badRequest('A receipt is a PDF or a picture.');
  const kept = await keepBlob(ctx.agency.id, await receive(Readable.from([file.data])), mime, file.name); await sysUpdate(ctx, 'staff_expense', id, { receipt_name: cleanName(file.name), receipt_sha256: kept.sha256, receipt_mime: mime });
}
export async function receiptOf(ctx: Ctx, id: string) {
  const e = await find(ctx, id); const [r] = await query<{ receipt_sha256: string | null; receipt_mime: string }>(`select receipt_sha256, receipt_mime from o_staff_expense where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  if (!r?.receipt_sha256) throw notFound('Receipt'); return { data: await readBlob(ctx.agency.id, r.receipt_sha256), mime: r.receipt_mime, name: String(e.receipt_name) };
}
const key = (id: string) => `staff_expense:${id}:approve`;
export async function submitExpenses(ctx: Ctx, ids: string[]): Promise<void> {
  const rows = await Promise.all(ids.map((id) => find(ctx, id))); if (rows.some((r) => r.user_id !== ctx.user.id)) throw forbidden(); if (rows.some((r) => !['draft', 'returned'].includes(r.status))) throw conflict('One of these expenses has already been submitted.');
  const bare = rows.find((r) => r.type !== 'mileage' && !r.receipt_name); if (bare) throw badRequest(`Add a receipt to ${String(bare.number)} before you submit it.`);
  const who = await approverFor(ctx.agency.id, ctx.user.id);
  for (const r of rows) { await sysUpdate(ctx, 'staff_expense', r.id, { status: 'submitted', submitted_at: now().toISOString(), decided_by: null, decided_at: null, decision_note: null }); if (who) await createTask(ctx, { subject: `Approve expense ${String(r.number)}`, assignee_id: who, due_date: addDays(agencyToday(ctx), 7), source: 'Expenses', source_key: key(r.id) }); }
}
export async function withdrawExpense(ctx: Ctx, id: string): Promise<void> { const e = await find(ctx, id); if (e.user_id !== ctx.user.id) throw forbidden(); if (e.status !== 'submitted') throw conflict('This expense is not waiting for approval.'); await sysUpdate(ctx, 'staff_expense', id, { status: 'draft', submitted_at: null }); await closeTask(ctx, key(id)); }
export async function decideExpense(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null; budget_line_id?: string | null }): Promise<void> {
  const e = await find(ctx, id); if (!(await mayApprove(ctx, e.user_id))) throw forbidden('You can’t approve your own expenses.'); if (e.status !== 'submitted') throw conflict('This expense is not waiting for approval.');
  if (!input.approve && !input.note?.trim()) throw badRequest('Comments is required.');
  let posted: string | null = null;
  if (input.approve && input.budget_line_id) {
    const [line] = await query<{ grant_id: string }>(`select grant_id from o_grant_budget_line where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.budget_line_id]);
    if (!line || line.grant_id !== e.grant_id) throw badRequest('Choose a budget line of the grant that pays for this expense.');
    posted = (await createRecord(ctx, 'grant_expense', { grant_id: line.grant_id, budget_line_id: input.budget_line_id, spent_on: e.date, amount: e.amount, description: `${String(e.number)} ${String(e.description)}`.slice(0, 250), reference: e.number })).id;
  }
  await sysUpdate(ctx, 'staff_expense', id, { status: input.approve ? 'approved' : 'returned', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: input.note?.trim() || null, grant_expense_id: posted });
  await closeTask(ctx, key(id)); await notify(ctx, e.user_id, input.approve ? 'Your expense was approved' : 'Your expense was returned', String(e.number), '/workforce/time?tab=expenses');
}
