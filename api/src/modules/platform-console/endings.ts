// What happens to work in progress when a module ends. Records stay and can be read and exported; background work of the module stops;
// what was still open is counted, shown before the change is confirmed, and given to the agency's administrators as a task on the day
// it ends. Nothing stops in silence. Research: CONS-134, CONS-202 to CONS-207.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { tableOf } from '../../platform/ddl.js';
import { audit } from '../../platform/audit.js';
import { allObjects } from '../../platform/registry.js';
import { catalogEntry, MODULE_CATALOG, type Entitlements } from './entitlements.js';
import { holding, moduleOfObject } from './holdings.js';

registerDdl(
  // The answer of checkEntitlement in SQL, for jobs that go through all agencies in one query. A test compares the two.
  `create or replace function module_on(p_agency uuid, p_module text, p_at timestamptz) returns boolean language sql stable as $f$
     select coalesce((select a.status = 'active' and (e.ent is null or jsonb_typeof(e.ent->'modules') is distinct from 'object' or (coalesce((e.ent->'modules'->p_module->>'on')::boolean, false)
         and coalesce(e.ent->'modules'->p_module->>'from', '') <= d.today and coalesce(nullif(e.ent->'modules'->p_module->>'to', ''), '9999') >= d.today))
       from agency a cross join lateral (select to_char(agency_day(a.id, p_at), 'YYYY-MM-DD') as today) d
       cross join lateral (select case when a.settings->'entitlements'->'next'->>'from' <= d.today then a.settings->'entitlements'->'next' else a.settings->'entitlements' end as ent) e where a.id = p_agency), false) $f$`,
  `create table if not exists pc_ending (agency_id uuid not null references agency(id) on delete cascade, module text not null, ended_on date not null, open jsonb not null, told_at timestamptz not null, primary key (agency_id, module))`,
  `create table if not exists pc_package_request (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, text text not null, asked_by_name text not null, asked_at timestamptz not null, done_at timestamptz, done_by_name text, answer text)`,
);

interface Open { label: string; path: string; sql: string }
const OUTCOME: Record<string, { stays: string; stops: string; open: Open[] }> = {
  crm: { stays: 'Leads, opportunities and campaigns stay readable. Organizations and contacts keep working.', stops: 'Lead forms close.', open: [{ label: 'open leads', path: '/o/lead', sql: `select count(*) from o_lead where agency_id = $1 and deleted_at is null and coalesce(status, '') not in ('converted', 'unqualified', 'lost')` }, { label: 'open opportunities', path: '/o/opportunity', sql: `select count(*) from o_opportunity where agency_id = $1 and deleted_at is null and coalesce(stage, '') not in ('won', 'lost')` }] },
  scheduling: { stays: 'Booked appointments stay, and their reminders go out.', stops: 'No new appointments. Booking pages close.', open: [{ label: 'appointments still to come', path: '/calendar', sql: `select count(*) from o_calendar_event where agency_id = $1 and deleted_at is null and start_at > $2 and status in ('requested', 'scheduled', 'confirmed')` }] },
  clinical: { stays: 'Notes, assessments, care plans and medications stay readable. State deadlines after a hospital stay keep alerting.', stops: 'No new notes or plans. Medication pass checks stop.', open: [{ label: 'notes not signed', path: '/clinical/notes', sql: `select count(*) from o_note where agency_id = $1 and deleted_at is null and status in ('draft', 'pending_cosign')` }] },
  documents: { stays: 'Documents stay readable and can be downloaded.', stops: 'No new documents, forms or signature requests. Expiration reminders stop.', open: [{ label: 'signature requests waiting', path: '/o/signature_request', sql: `select count(*) from o_signature_request where agency_id = $1 and deleted_at is null and status in ('sent', 'viewed', 'partly_signed')` }] },
  messaging: { stays: 'Conversations stay readable. Reminders of booked appointments go out.', stops: 'No new messages. Scheduled broadcasts are canceled.', open: [{ label: 'broadcasts scheduled', path: '/messages', sql: `select count(*) from o_broadcast where agency_id = $1 and deleted_at is null and status in ('scheduled', 'sending')` }] },
  eligibility: { stays: 'Coverage and authorizations stay readable.', stops: 'No eligibility checks. Reminders before an authorization ends stop.', open: [{ label: 'authorizations in effect', path: '/authorizations', sql: `select count(*) from o_authorization where agency_id = $1 and deleted_at is null and status = 'approved' and end_date >= $2::date` }] },
  billing: { stays: 'Charges, claims and remittances stay readable. Deadlines of open claims keep alerting.', stops: 'No new charges, claims, statements or postings. Automatic payments stop.', open: [{ label: 'claims not finished', path: '/billing/claims', sql: `select count(*) from o_claim where agency_id = $1 and deleted_at is null and coalesce(status, '') not in ('closed', 'voided', 'superseded')` }, { label: 'charges not billed', path: '/billing/charges', sql: `select count(*) from o_service_line where agency_id = $1 and deleted_at is null and claim_id is null and status in ('ready', 'held')` }, { label: 'payment plans running', path: '/billing/member-accounts', sql: `select count(*) from o_payment_plan where agency_id = $1 and deleted_at is null and status = 'active'` }] },
  exchange: { stays: 'Files received and sent stay readable.', stops: 'No files are made, sent or collected, and no reminders before a file is due.', open: [{ label: 'files not sent', path: '/exchange', sql: `select count(*) from o_exchange_file where agency_id = $1 and deleted_at is null and direction = 'outbound' and status in ('draft', 'awaiting_approval', 'approved', 'generated', 'rejected')` }] },
  workflow: { stays: 'Workflows already running finish, with their deadlines.', stops: 'No new workflow starts. Automation rules stop.', open: [{ label: 'workflows running', path: '/setup/workflows', sql: `select count(*) from wf_instance where agency_id = $1 and status = 'active'` }, { label: 'automation rules on', path: '/setup/automation', sql: `select count(*) from auto_rule where agency_id = $1 and enabled and deleted_at is null` }] },
  reports: { stays: 'Saved reports stay. Required reports to a plan or the state keep working.', stops: 'Scheduled reports stop.', open: [{ label: 'scheduled reports', path: '/reports/schedules', sql: `select count(*) from report_schedule where agency_id = $1 and deleted_at is null and paused = false` }] },
  portal: { stays: 'Members’ records stay with the agency.', stops: 'The member app closes for this agency’s members.', open: [{ label: 'members with an account', path: '/o/member', sql: `select count(distinct member_id) from portal_account where agency_id = $1 and closed_at is null` }] },
  compliance: { stays: 'Policies and their signatures stay readable. Incidents, grievances and records requests keep working.', stops: 'No new policies or duties.', open: [] },
  workforce: { stays: 'Time cards, credentials, training and grants stay readable.', stops: 'The time clock closes. Credential, training and grant reminders stop.', open: [{ label: 'time cards not approved', path: '/time', sql: `select count(*) from o_time_card where agency_id = $1 and deleted_at is null and coalesce(status, '') <> 'approved'` }] },
  foster: { stays: 'Homes, placements and statements stay readable.', stops: 'No new placements. Daily checks and reminders stop.', open: [{ label: 'placements now', path: '/foster', sql: `select count(*) from o_foster_placement where agency_id = $1 and deleted_at is null and status = 'placed' and end_on is null` }] },
  'forms.statewide_prefill': { stays: 'Forms already filled stay readable.', stops: 'Statewide forms open empty.', open: [] },
  assistant: { stays: 'Earlier conversations stay with the person who had them.', stops: 'The assistant, writing help and prepared drafts stop.', open: [] }, telehealth: { stays: 'Recordings and transcripts stay readable.', stops: 'No new video visits or recordings.', open: [] },
};
export interface Ending { module: string; name: string; stays: string; stops: string; open: Array<{ label: string; path: string; n: number }> }
/** What a module leaves behind in one agency. A count that cannot be read is said, not hidden. */
export async function endingOf(agencyId: string, module: string): Promise<Ending> {
  const o = OUTCOME[module]; const open: Ending['open'] = []; for (const x of o?.open ?? []) { const values = x.sql.includes('$2') ? [agencyId, now()] : [agencyId]; const [r] = await query<{ count: string }>(x.sql, values); if (Number(r!.count)) open.push({ label: x.label, path: x.path, n: Number(r!.count) }); }
  return { module, name: catalogEntry(module)?.name ?? module, stays: o?.stays ?? '', stops: o?.stops ?? '', open };
}
export const OUTCOME_KEYS = Object.keys(OUTCOME);

/** Modules a change of package takes away. */
export const lostModules = (before: Entitlements | null | undefined, after: Entitlements): string[] => MODULE_CATALOG.filter((m) => m.scope === 'tenant' && !m.neverGated && (!before || before.modules[m.key]?.on) && !after.modules[m.key]?.on).map((m) => m.key);
/** Whether the agency has any record of a module, bought or not: then its records stay readable. */
export async function hasRecords(agencyId: string, module: string): Promise<boolean> { for (const o of allObjects()) if (moduleOfObject(o.key) === module && (await query(`select 1 from ${tableOf(o)} where agency_id = $1 and deleted_at is null and coalesce(created_by, '') not in ('system', 'system-automation') limit 1`, [agencyId])).length) return true; return false; }

/** Once an hour: a module that ended is closed properly, one time, and its open work goes to the administrators. */
export async function runEndings(agencyId?: string): Promise<number> {
  let n = 0; const rows = await query<{ id: string; name: string; timezone: string; status: string; settings: Record<string, unknown> }>(`select id, name, timezone, status, settings from agency where settings->'entitlements' is not null and status <> 'closed' and ($1::uuid is null or id = $1)`, [agencyId ?? null]);
  for (const a of rows) { const e = a.settings.entitlements as Entitlements; if (e.next && e.next.from <= dayIn(a.timezone)) { const { from: _f, ...rest } = e.next; a.settings.entitlements = rest; await query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb) where id = $1`, [a.id, JSON.stringify(rest)]); } }
  for (const a of rows) for (const m of MODULE_CATALOG.filter((x) => x.scope === 'tenant' && !x.neverGated)) {
    const h = holding(a, m.key); const [told] = await query(`select 1 from pc_ending where agency_id = $1 and module = $2`, [a.id, m.key]); if (h === 'held') { if (told) await query(`delete from pc_ending where agency_id = $1 and module = $2`, [a.id, m.key]); continue; } if (h !== 'read_only' || told) continue;
    const e = await endingOf(a.id, m.key); const made = await query(`insert into pc_ending (agency_id, module, ended_on, open, told_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning 1`, [a.id, m.key, dayIn(a.timezone), JSON.stringify(e.open), now()]); if (!made.length) continue; n++;
    if (m.key === 'messaging') await query(`update o_broadcast set status = 'cancelled', updated_at = $2 where agency_id = $1 and status in ('scheduled', 'sending') and deleted_at is null`, [a.id, now()]);
    await audit({ agencyId: a.id, userId: null, userName: 'SupportSync', action: 'setup', summary: `${e.name} ended. ${e.stops}` }); const { systemCtx } = await import('../workflow/store.js'); const { createTask } = await import('../clinical/common.js'); const { notifyMany } = await import('../messaging/notify.js'); const { addDays } = await import('../../lib/agency-date.js'); const ctx = await systemCtx(a.id);
    const people = await query<{ user_id: string; key: string }>(`select m.user_id, r.key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key in ('agency_admin', 'privacy_officer') order by m.created_at`, [a.id]); const admin = people.find((p) => p.key === 'agency_admin');
    const left = e.open.map((o) => `${o.n} ${o.label}`).join(', '); if (admin && e.open.length) await createTask(ctx, { subject: `Decide on open work in ${e.name}: ${left}`.slice(0, 240), assignee_id: admin.user_id, due_date: addDays(dayIn(a.timezone), 7), source: 'SupportSync', source_key: `module_end:${m.key}:${dayIn(a.timezone)}`, priority: 'high' });
    await notifyMany(a.id, [...new Set(people.map((p) => p.user_id))], { kind: 'warning', title: `${e.name} ended for your agency`, body: `${e.stays} ${e.stops}`, link: '/setup/package' });
  } return n;
}
