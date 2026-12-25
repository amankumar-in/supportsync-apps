// What a prescriber reads about their own controlled substance prescribing: every event between two days, the incidents of one
// day, and the list of prescriptions (CLIN-236; 21 CFR 1311.120 and 1311.150). Someone who sets up access sees every prescriber.
import { moduleOpen } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createTask } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { EVENT_LABELS } from './log.js';

registerDdl(`create table if not exists rx_run (agency_id uuid primary key references agency(id) on delete cascade, ran_on date not null)`);

function scope(ctx: Ctx, prescriberId: string | null): string | null {
  if (ctx.can('rx.manage')) return prescriberId;
  if (!ctx.can('rx.prescribe') || (prescriberId && prescriberId !== ctx.user.id)) throw forbidden('You can read only your own prescribing reports.');
  return ctx.user.id;
}
export async function controlledReport(ctx: Ctx, input: { from: string; to: string; prescriber_id?: string | null; incidents_only?: boolean }) {
  const who = scope(ctx, input.prescriber_id ?? null); const A = ctx.agency.id; const hidden = ctx.can('phi.sensitive') ? '' : 'and p.sensitive is not true';
  const events = await query<{ id: string; at: Date; kind: string; detail: string; incident: boolean; user_name: string; prescriber: string | null; prescription_id: string | null; member: string | null }>(
    `select e.id, e.at, e.kind, e.detail, e.incident, e.user_name, u.name as prescriber, e.prescription_id, concat_ws(', ', m.last_name, m.first_name) as member
       from rx_event e left join "user" u on u.id = e.prescriber_id left join o_member m on m.id = e.member_id left join o_prescription p on p.id = e.prescription_id
      where e.agency_id = $1 and e.controlled and agency_day($1, e.at) between $2::date and $3::date and ($4::text is null or e.prescriber_id = $4) and ($5::boolean is false or e.incident) ${hidden} order by e.at desc limit 2000`, [A, input.from, input.to, who, input.incidents_only === true]);
  const prescriptions = input.incidents_only ? [] : await query<{ id: string; number: string; member: string; name: string; schedule: string; written_on: string; status: string; prescriber: string; dea_number: string | null; quantity: string }>(
    `select p.id, p.number, concat_ws(', ', m.last_name, m.first_name) as member, concat_ws(' ', p.name, p.strength) as name, p.controlled_schedule as schedule, p.written_on::text as written_on, p.status, u.name as prescriber, p.dea_number, p.quantity
       from o_prescription p join o_member m on m.id = p.member_id left join "user" u on u.id = p.prescriber_id
      where p.agency_id = $1 and p.deleted_at is null and p.controlled_schedule is not null and p.approved_at is not null and p.written_on between $2::date and $3::date and ($4::text is null or p.prescriber_id = $4) ${hidden} order by p.written_on desc, p.number desc limit 2000`, [A, input.from, input.to, who]);
  await audit({ agencyId: A, userId: ctx.user.id, userName: ctx.user.name, action: 'report', object: 'prescription', summary: `Opened the controlled substance ${input.incidents_only ? 'incident' : 'audit'} report from ${input.from} to ${input.to}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { events: events.map((e) => ({ ...e, label: EVENT_LABELS[e.kind] ?? e.kind })), prescriptions };
}

/** Each day the prescriber whose prescribing had an incident the day before is asked to read the report. */
export async function runRxDay(agencyId: string): Promise<void> {
  const ctx = await systemCtx(agencyId); const today = agencyToday(ctx); const yesterday = addDays(today, -1);
  const rows = await query<{ prescriber_id: string }>(`select distinct prescriber_id from rx_event where agency_id = $1 and incident and prescriber_id is not null and agency_day($1, at) = $2::date`, [agencyId, yesterday]);
  for (const r of rows) await createTask(ctx, { subject: `Read the prescribing incident report of ${yesterday.slice(5, 7)}/${yesterday.slice(8)}/${yesterday.slice(0, 4)}`, short: 'Read the incident report', assignee_id: r.prescriber_id, due_date: today, priority: 'high', source: 'Prescribing', source_key: `rx_incident:${yesterday}:${r.prescriber_id}` });
  await query(`insert into rx_run (agency_id, ran_on) values ($1, $2::date) on conflict (agency_id) do update set ran_on = excluded.ran_on`, [agencyId, today]);
}
export async function runRxJobs(): Promise<void> {
  for (const a of await query<{ id: string; timezone: string; ran_on: string | null }>(`select a.id, a.timezone, r.ran_on::text as ran_on from agency a left join rx_run r on r.agency_id = a.id where ${moduleOpen('a.id', 'clinical')} and coalesce((a.settings->'prescribing'->>'on')::boolean, false)`))
    if (a.ran_on !== dayIn(a.timezone, now())) await runRxDay(a.id).catch((e: Error) => console.error('Daily prescribing checks failed', a.id, e));
}
