// What medications and orders do by themselves: follow what changes elsewhere in the chart, start and end holds on time, and
// ask for the work that comes due, once per item.
import { installMedicationSafety } from './safety.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { registerDdl } from '../../platform/ddl.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { listRecords, onRecordEvent } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, sysUpdate, said, type Said } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { ORDER, repeatOrder } from './clinical-orders.js';
import { DOSE } from './doses.js';
import { day, iso, MED_ORDER, ownChange, planOf } from './med-orders.js';
import { dosesADay, dueTimes, monitoringDue, type Hold } from './rules.js';
import { medManager, medSettings } from './settings.js';
import type { MedSettings } from './rules.js';
import { COUNT, SUPPLY } from './supply.js';

registerDdl(`create table if not exists meds_run (agency_id uuid primary key references agency(id) on delete cascade, ran_on date not null)`);

let installed = false;
export function installMeds(): void {
  if (installed) return; installed = true;
  installMedicationSafety();
  onRecordEvent(async ({ type, object, record, ctx, changes }) => {
    // The injection was recorded, moved or the medication stopped: the reminder for the old date is done.
    if (object === 'medication' && type === 'updated' && (changes.injection_next_on || (changes.status && record.status !== 'active'))) await closeTask(ctx, `injection:${record.id}`);
    // The medication list was changed somewhere else, such as a medication review, while an order still says the old thing.
    if (object === 'medication' && type === 'updated' && !ownChange.has(record.id) && ['dose', 'frequency', 'route', 'name', 'status'].some((k) => changes[k])) {
      for (const o of await query<{ id: string; number: string; member_id: string; episode_id: string | null }>(`select id, number, member_id, episode_id from o_med_order where agency_id = $1 and medication_id = $2 and deleted_at is null and status in ('active','held')`, [ctx.agency.id, record.id]))
        await createTask(ctx, { subject: 'Compare the medication order with the changed medication list', short: 'Compare order and list', lines: [['Medication order', String(o.number)]], member_id: o.member_id, episode_id: o.episode_id, assignee_id: await medManager(ctx.agency.id), due_date: agencyToday(ctx), priority: 'high', source: 'Medications', source_key: `${MED_ORDER}:${o.id}:changed` });
    }
    // The care of a member ends: nobody keeps giving medications to a closed case without a decision.
    if (object === 'episode' && type === 'updated' && changes.stage && record.stage === 'closed') {
      for (const o of await query<{ id: string; number: string; member_id: string }>(`select id, number, member_id from o_med_order where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('unsigned','unchecked','active','held')`, [ctx.agency.id, record.id]))
        await createTask(ctx, { subject: 'Stop the medication order, or record who continues it', short: 'Stop or continue the order', lines: [['Medication order', String(o.number)]], member_id: o.member_id, assignee_id: await medManager(ctx.agency.id), due_date: agencyToday(ctx), priority: 'urgent', source: 'Medications', source_key: `${MED_ORDER}:${o.id}:closing` });
    }
  });
}

const all = async (ctx: Ctx, object: string, filters: Array<{ field: string; op: 'eq' | 'in'; value: unknown }>): Promise<RecordRow[]> => { const rows: RecordRow[] = []; for (let page = 1; ; page++) { const got = await listRecords(ctx, object, { filters, page, pageSize: 200 }); rows.push(...got.records); if (got.records.length < 200) return rows; } };

/** Holds that begin or end, orders that reach their end, and as-needed doses whose effect is due. Runs every few minutes. */
export async function runMedsNow(agencyId: string): Promise<void> {
  const s = await medSettings(agencyId); if (!s.on) return; const ctx = await systemCtx(agencyId); const at = now();
  for (const o of await all(ctx, MED_ORDER, [{ field: 'status', op: 'in', value: ['active', 'held'] }])) {
    const holds = (o.holds as Hold[] | null) ?? []; const held = holds.some((h) => new Date(h.from) <= at && (!h.until || new Date(h.until) > at));
    if (o.end_at && new Date(iso(o.end_at)) <= at) {
      await sysUpdate(ctx, MED_ORDER, o.id, { status: 'completed' }, 'The order ended');
      if (o.medication_id) { ownChange.add(String(o.medication_id)); try { await sysUpdate(ctx, 'medication', String(o.medication_id), { status: 'stopped', stop_date: dayIn(ctx.agency.timezone, new Date(iso(o.end_at))), stop_reason: 'Course completed' }, `Medication order ${o.number}`); } finally { ownChange.delete(String(o.medication_id)); } }
    } else if (held !== (o.status === 'held')) await sysUpdate(ctx, MED_ORDER, o.id, { status: held ? 'held' : 'active' }, held ? 'Hold began' : 'Hold ended');
  }
  for (const d of await query<{ id: string; given_by: string; member_id: string; number: string }>(`select d.id, d.given_by, d.member_id, o.number from o_med_dose d join o_med_order o on o.id = d.order_id where d.agency_id = $1 and d.deleted_at is null and d.corrected is not true and d.follow_up_at <= $2 and d.effect is null`, [agencyId, at]))
    await createTask(ctx, { subject: 'Record whether the as-needed dose helped', short: 'Record whether the dose helped', lines: [['Medication order', String(d.number)]], member_id: d.member_id, assignee_id: d.given_by, due_date: agencyToday(ctx), priority: 'high', source: 'Medications', source_key: `${DOSE}:${d.id}:effect` });
}

/** Once a day. Safe to run again. */
export async function runMedsDay(agencyId: string): Promise<void> {
  const s = await medSettings(agencyId); const ctx = await systemCtx(agencyId); const today = agencyToday(ctx); const yesterday = addDays(today, -1); const boss = await medManager(agencyId);
  const give = (key: string, words: Said, who: unknown, due: string, r: Record<string, unknown> | null = null, priority = 'normal') => (who ? createTask(ctx, { ...said(words), lines: r?.number ? [[key.startsWith(`${ORDER}:`) ? 'Order' : key.startsWith(`${SUPPLY}:`) ? 'Stored medication' : key.startsWith(`${COUNT}:`) ? 'Count' : 'Medication order', String(r.number)]] : undefined, assignee_id: String(who), due_date: due, member_id: (r?.member_id as string | null) ?? null, episode_id: (r?.episode_id as string | null) ?? null, priority, source: key.startsWith(`${ORDER}:`) ? 'Orders' : 'Medications', source_key: key }) : null);
  if (s.on) {
    const orders = await all(ctx, MED_ORDER, [{ field: 'status', op: 'in', value: ['active', 'held', 'completed', 'stopped', 'replaced'] }]); const open = orders.filter((o) => ['active', 'held'].includes(String(o.status)));
    // Doses of the day before that nobody recorded.
    for (const o of orders.filter((x) => x.method !== 'family' && x.schedule !== 'prn')) {
      const due = dueTimes(planOf(o), yesterday, yesterday, ctx.agency.timezone).filter((d) => !d.held); if (!due.length) continue;
      const [done] = await query<{ n: number }>(`select count(*)::int as n from o_med_dose where agency_id = $1 and order_id = $2 and due_at = any($3::timestamptz[]) and corrected is not true and deleted_at is null`, [agencyId, o.id, due.map((d) => d.at)]);
      if (done!.n < due.length) await give(`${MED_ORDER}:${o.id}:unrecorded:${yesterday}`, [`Record the doses of ${yesterday.slice(5, 7)}/${yesterday.slice(8)} that nobody recorded`, 'Record the missing doses'], boss, yesterday, o, 'high');
    }
    for (const o of open) {
      const ends = day(o.authorization_expires); if (ends && ends <= addDays(today, 30)) await give(`${MED_ORDER}:${o.id}:authorization_ends`, ['Renew the authorization for the medication', 'Renew the authorization'], o.entered_by ?? boss, ends, o, ends < today ? 'urgent' : 'high');
      // The supply runs out, counting every container of this medication.
      const use = dosesADay(planOf(o)) * Number(o.units_per_dose ?? o.dose_amount); if (!use || o.method === 'family') continue;
      const [left] = await query<{ on_hand: string | null; refills: string | null; n: number }>(`select sum(on_hand) as on_hand, max(refills) as refills, count(*)::int as n from o_med_supply where agency_id = $1 and deleted_at is null and status = 'stored' and member_id = $2 and (order_id = $3 or lower(name) = lower($4)) and (expires_on is null or expires_on >= $5::date)`, [agencyId, o.member_id, o.id, o.name, today]);
      const days = Math.floor(Number(left?.on_hand ?? 0) / use);
      if (left?.n && days <= s.refill_days) await give(`${MED_ORDER}:${o.id}:refill`, Number(left.refills ?? 0) > 0 ? ['Order the refill', 'Order the refill'] : ['Ask the prescriber to renew the medication', 'Ask for a renewal'], boss, addDays(today, Math.max(0, days - 1)), o, days <= 2 ? 'urgent' : 'high'); else if (left?.n) await closeTask(ctx, `${MED_ORDER}:${o.id}:refill`);
    }
    for (const x of await query<{ id: string; number: string; member_id: string | null; expires_on: string }>(`select id, number, member_id, expires_on::text as expires_on from o_med_supply where agency_id = $1 and deleted_at is null and status = 'stored' and on_hand > 0 and expires_on < $2::date`, [agencyId, today])) await give(`${SUPPLY}:${x.id}:expired`, ['Remove the expired medication', 'Remove the expired medication'], boss, x.expires_on, x, 'high');
    for (const c of await query<{ id: string; number: string }>(`select id, number from o_med_count where agency_id = $1 and deleted_at is null and status = 'difference'`, [agencyId])) await give(`${COUNT}:${c.id}:resolve`, ['Resolve the difference in the medication count', 'Resolve the count difference'], boss, today, { number: c.number }, 'urgent');
  }
  const given = s.on ? await all(ctx, MED_ORDER, [{ field: 'status', op: 'in', value: ['active', 'held'] }]) : [];
  await injections(ctx, s, given, today, give);
  await monitoring(ctx, [...given, ...(await listedOnly(agencyId, given))], today, give);
  for (const r of await all(ctx, ORDER, [{ field: 'status', op: 'in', value: ['ordered', 'collected', 'in_process', 'partial'] }])) if (r.due_on && day(r.due_on)! < today) await give(`${ORDER}:${r.id}:overdue`, ['Find the result of the order', 'Find the result'], r.responsible_id, day(r.due_on)!, r, 'high');
  for (const r of (await query<{ id: string }>(`select id from o_clinical_order where agency_id = $1 and deleted_at is null and next_on <= $2::date and status not in ('unsigned','cancelled')`, [agencyId, today]))) { const [full] = await all(ctx, ORDER, [{ field: 'id', op: 'eq', value: r.id }]); if (full) await repeatOrder(ctx, full); }
  await query(`insert into meds_run (agency_id, ran_on) values ($1, $2::date) on conflict (agency_id) do update set ran_on = excluded.ran_on`, [agencyId, today]);
}

/** The medication list lines that no open order covers: they are watched too, counted from their start date (CLIN-239). */
async function listedOnly(agencyId: string, orders: RecordRow[]): Promise<RecordRow[]> {
  return query<RecordRow>(`select m.id, m.member_id, m.name, m.start_date::text as listed_since, e.id as episode_id from o_medication m
    left join lateral (select id from o_episode where agency_id = $1 and member_id = m.member_id and deleted_at is null and closed_on is null and stage <> 'closed' order by created_at desc limit 1) e on true
    where m.agency_id = $1 and m.deleted_at is null and m.status = 'active' and m.start_date is not null and m.id <> all($2::uuid[])`, [agencyId, orders.map((o) => o.medication_id).filter(Boolean)]);
}

type Give = (key: string, words: Said, who: unknown, due: string, r?: Record<string, unknown> | null, priority?: string) => unknown;
/** When each long-acting injection is next due, kept on the medication list, and the reminder ahead of it (CLIN-239). */
async function injections(ctx: Ctx, s: MedSettings, orders: RecordRow[], today: string, give: Give): Promise<void> {
  const A = ctx.agency.id;
  for (const o of orders.filter((x) => x.med_class === 'injectable_long' && x.schedule === 'scheduled' && x.medication_id)) {
    const due = dueTimes(planOf(o), addDays(today, -60), addDays(today, 400), ctx.agency.timezone).filter((d) => !d.held); if (!due.length) continue;
    const done = new Set((await query<{ due_at: Date }>(`select due_at from o_med_dose where agency_id = $1 and order_id = $2 and corrected is not true and deleted_at is null and due_at is not null and outcome in ('given','assisted','caregiver','away_taken')`, [A, o.id])).map((d) => new Date(d.due_at).getTime()));
    const next = due.find((d) => !done.has(d.at.getTime())); if (!next) continue; const on = dayIn(ctx.agency.timezone, next.at);
    const [line] = await query<{ on: string | null }>(`select injection_next_on::text as on from o_medication where agency_id = $1 and id = $2`, [A, o.medication_id]);
    if (line && line.on !== on) await sysUpdate(ctx, 'medication', String(o.medication_id), { long_acting: true, injection_next_on: on }, `Medication order ${o.number}`);
  }
  for (const m of await query<{ id: string; member_id: string; on: string }>(`select id, member_id, injection_next_on::text as on from o_medication where agency_id = $1 and deleted_at is null and status = 'active' and long_acting and injection_next_on <= $2::date`, [A, addDays(today, s.injection_reminder_days)])) {
    const [e] = await query<{ id: string; care_manager_id: string | null }>(`select id, care_manager_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null and stage <> 'closed' order by created_at desc limit 1`, [A, m.member_id]);
    const [who] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where agency_id = $1 and id = $2`, [A, m.member_id]);
    await give(`injection:${m.id}`, [`Arrange the long-acting injection due ${m.on.slice(5, 7)}/${m.on.slice(8)}/${m.on.slice(0, 4)}`, 'Arrange the injection'], e?.care_manager_id ?? who?.care_manager_id ?? (await medManager(A)), m.on, { member_id: m.member_id, episode_id: e?.id ?? null }, m.on < today ? 'urgent' : 'high');
  }
}

/** Checks the agency's own monitoring rules ask for while a member takes a medication. The task goes to the case's care manager. */
async function monitoring(ctx: Ctx, orders: RecordRow[], today: string, give: (key: string, words: Said, who: unknown, due: string, r?: Record<string, unknown> | null, priority?: string) => unknown): Promise<void> {
  const rules = await query<{ id: string; medications: string; kind: string; what: string; first_days: string; repeat_days: string | null }>(`select id, medications, kind, what, first_days, repeat_days from o_med_monitoring where agency_id = $1 and deleted_at is null and active is not false`, [ctx.agency.id]);
  for (const rule of rules) for (const o of orders) {
    const names = rule.medications.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean); if (!names.some((n) => String(o.name).toLowerCase().includes(n))) continue;
    // Counted from the first order of this medication for the member, so a changed dose does not start the clock again.
    const [first] = o.listed_since ? [{ on: String(o.listed_since) }] : await query<{ on: string }>(`select min(agency_day($1, start_at))::text as on from o_med_order where agency_id = $1 and member_id = $2 and lower(name) = lower($3) and deleted_at is null and status not in ('cancelled','unsigned','unchecked')`, [ctx.agency.id, o.member_id, o.name]); if (!first?.on) continue;
    const like = `%${rule.what.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const [done] = rule.kind === 'lab' ? await query<{ on: string | null }>(`select max(coalesce(collected_on, resulted_on))::text as on from o_lab_result where agency_id = $1 and member_id = $2 and test_name ilike $3 and deleted_at is null`, [ctx.agency.id, o.member_id, like])
      : rule.kind === 'vital' ? await query<{ on: string | null }>(`select max(agency_day($1, taken_at))::text as on from o_vital_sign where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, o.member_id])
      : rule.kind === 'assessment' ? await query<{ on: string | null }>(`select max(administered_on)::text as on from o_form_response where agency_id = $1 and member_id = $2 and form_name ilike $3 and status <> 'draft' and deleted_at is null`, [ctx.agency.id, o.member_id, like])
      : await query<{ on: string | null }>(`select max(agency_day($1, completed_at))::text as on from o_task where agency_id = $1 and starts_with(source_key, $2) and status = 'done' and deleted_at is null`, [ctx.agency.id, `med_monitoring:${rule.id}:${o.member_id}`]);
    const due = monitoringDue({ first_days: Number(rule.first_days), repeat_days: rule.repeat_days ? Number(rule.repeat_days) : null }, first.on, done?.on ?? null); const key = `med_monitoring:${rule.id}:${o.member_id}`;
    if (due && due <= addDays(today, 14)) {
      const [e] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where id = $1`, [o.episode_id]); const task: Said = [`Arrange ${rule.what} for a medication`, `Arrange ${rule.what}`.length <= 30 ? `Arrange ${rule.what}` : 'Arrange the monitoring'];
      await give(key, task, e?.care_manager_id ?? (await medManager(ctx.agency.id)), due, o, due < today ? 'high' : 'normal');
    } else if (rule.kind !== 'visit') await closeTask(ctx, key);
  }
}

export async function runMedsJobs(): Promise<void> {
  for (const a of await query<{ id: string; timezone: string; ran_on: string | null }>(`select a.id, a.timezone, r.ran_on::text as ran_on from agency a left join meds_run r on r.agency_id = a.id where ${moduleOpen('a.id', 'clinical')}`)) await inAgency(a.id, async () => {
    await runMedsNow(a.id).catch((e: Error) => console.error('Medication checks failed', a.id, e));
    if (a.ran_on !== dayIn(a.timezone, now())) await runMedsDay(a.id).catch((e: Error) => console.error('Daily medication checks failed', a.id, e));
  });
}
