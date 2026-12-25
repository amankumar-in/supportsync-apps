// Tables behind workflows, automation rules and approvals, and the small helpers every part of the
// module shares: the system actor, an agency's business calendar and settings, people lookups.
// Like platform/ddl.ts this only ever adds tables, columns and indexes.
import { hold } from '../../lib/job-notices.js';
import { forget, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { registerTables } from '../../platform/ddl.js';
import { makeCalendar, type BusinessCalendar } from './calendar.js';
import { sealValue, tagKeyReady } from '../../db/tags.js';

/** The actor recorded when the software acts by itself (a rule fired, a deadline passed). It cannot sign in. */
export const SYSTEM_USER_ID = 'system-automation';
export const SYSTEM_USER_NAME = 'SupportSync automation';

// Made at start-up with all other tables (platform/ddl.ts). The running application may not make tables, so there is nothing left to do later.
registerTables(createTables);
export const ensureWorkflowTables = (): Promise<void> => Promise.resolve();

async function createTables(): Promise<void> {
  const statements = [
    `create table if not exists wf_agency_settings (
       agency_id uuid primary key references agency(id) on delete cascade,
       holidays jsonb not null default '[]', workweek int[] not null default '{1,2,3,4,5}', settings jsonb not null default '{}',
       updated_at timestamptz not null default now(), updated_by text)`,
    `create table if not exists wf_definition (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade,
       key text not null, name text not null, description text, subject_object text not null default 'episode',
       program_id uuid, payer_id uuid, template_key text, template_version text, status text not null default 'active',
       auto_start boolean not null default true, published_version int,
       created_at timestamptz not null default now(), created_by text, updated_at timestamptz not null default now(), updated_by text,
       unique (agency_id, key))`,
    `create table if not exists wf_definition_version (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade,
       definition_id uuid not null references wf_definition(id) on delete cascade, version int not null, status text not null default 'draft',
       body jsonb not null, notes text, created_at timestamptz not null default now(), created_by text, updated_at timestamptz not null default now(), updated_by text,
       published_at timestamptz, published_by text, unique (definition_id, version))`,
    `create table if not exists wf_instance (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade,
       definition_id uuid not null references wf_definition(id) on delete cascade, version_id uuid not null references wf_definition_version(id), version int not null,
       subject_object text not null, subject_id uuid not null, member_id uuid, status text not null default 'active', data jsonb not null default '{}',
       started_at timestamptz not null default now(), started_by text, completed_at timestamptz, cancelled_reason text, updated_at timestamptz not null default now())`,
    `create unique index if not exists wf_instance_one_active_idx on wf_instance (definition_id, subject_id) where status = 'active'`,
    `create index if not exists wf_instance_subject_idx on wf_instance (agency_id, subject_object, subject_id)`,
    `create index if not exists wf_instance_member_idx on wf_instance (agency_id, member_id) where status = 'active'`,
    `create table if not exists wf_step (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade,
       instance_id uuid not null references wf_instance(id) on delete cascade, step_key text not null, phase_key text not null,
       title text not null default '', kind text not null default 'action', role_key text, wait_mode text not null default 'manual', routine boolean not null default false,
       status text not null default 'not_started', iteration int not null default 0, outcome text, owner_id text, owner_note text,
       due_date date, due_at timestamptz, deadline jsonb, task_id uuid, available_at timestamptz, started_at timestamptz, completed_at timestamptz, completed_by text,
       completed_via text, skip_reason text, blocked_reason text, evidence jsonb, note text, reminders_sent jsonb not null default '[]', escalated_at timestamptz,
       updated_at timestamptz not null default now(), unique (instance_id, step_key))`,
    // What the step asks for, when a rule of the product may ask for the same (tasks/same-work.ts).
    `alter table wf_step add column if not exists work text`,
    // What a person is asked to do, when it reads differently from the title on the chart (workflow/task-names.ts).
    `alter table wf_step add column if not exists task_name text`,
    `create index if not exists wf_step_open_idx on wf_step (agency_id, status, due_date) where status in ('available', 'in_progress', 'blocked')`,
    `create index if not exists wf_step_owner_idx on wf_step (agency_id, owner_id) where status in ('available', 'in_progress', 'blocked')`,
    `create index if not exists wf_step_task_idx on wf_step (task_id) where task_id is not null`,
    `create table if not exists wf_event (
       id bigserial primary key, agency_id uuid not null references agency(id) on delete cascade, instance_id uuid not null references wf_instance(id) on delete cascade,
       step_key text, type text not null, actor_id text, actor_name text, at timestamptz not null default now(), detail jsonb not null default '{}')`,
    `create index if not exists wf_event_instance_idx on wf_event (instance_id, at)`,
    `create table if not exists auto_rule (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade,
       name text not null, description text, object text not null, category text not null default 'automation', enabled boolean not null default false,
       version int not null default 1, body jsonb not null, seed_key text, run_count int not null default 0, last_run_at timestamptz, last_status text,
       created_at timestamptz not null default now(), created_by text, updated_at timestamptz not null default now(), updated_by text, deleted_at timestamptz)`,
    `create unique index if not exists auto_rule_seed_idx on auto_rule (agency_id, seed_key) where seed_key is not null`,
    `create index if not exists auto_rule_object_idx on auto_rule (agency_id, object) where enabled and deleted_at is null`,
    `create table if not exists auto_rule_version (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, rule_id uuid not null references auto_rule(id) on delete cascade,
       version int not null, name text not null, body jsonb not null, created_at timestamptz not null default now(), created_by text, unique (rule_id, version))`,
    `create table if not exists auto_run (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, rule_id uuid not null references auto_rule(id) on delete cascade,
       rule_version int not null, object text not null, record_id uuid, trigger_type text not null, status text not null, dry_run boolean not null default false,
       started_at timestamptz not null default now(), finished_at timestamptz, steps jsonb not null default '[]', error text, resume_at timestamptz, next_index int not null default 0,
       chain jsonb not null default '[]', dedupe_key text, triggered_by text)`,
    `create unique index if not exists auto_run_dedupe_idx on auto_run (rule_id, dedupe_key) where dedupe_key is not null`,
    `create index if not exists auto_run_rule_idx on auto_run (agency_id, rule_id, started_at desc)`,
    `create index if not exists auto_run_waiting_idx on auto_run (resume_at) where status = 'waiting'`,
    `create table if not exists auto_rotation (agency_id uuid not null references agency(id) on delete cascade, key text not null, last_user_id text, updated_at timestamptz not null default now(), primary key (agency_id, key))`,
    `alter table auto_rule add column if not exists position int not null default 0`,
    // The next version of a rule waits here until its time comes or somebody who may turn it on does so. The key of an incoming call is kept as a fingerprint only.
    `alter table auto_rule add column if not exists next_version int, add column if not exists activate_at timestamptz, add column if not exists call_key_hash text, add column if not exists alerted_at timestamptz`,
    `alter table auto_rule_version add column if not exists note text`,
    `alter table auto_run add column if not exists attempt int not null default 1, add column if not exists rerun_of uuid, add column if not exists skip_done int[] not null default '{}', add column if not exists branch text`,
    `create unique index if not exists auto_run_rerun_idx on auto_run (rerun_of) where rerun_of is not null`,
    `create index if not exists auto_run_record_idx on auto_run (rule_id, record_id)`,
    `create table if not exists auto_destination (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, name text not null, url text not null, organization_id uuid,
       active boolean not null default true, created_at timestamptz not null default now(), created_by text, updated_at timestamptz not null default now(), updated_by text, deleted_at timestamptz)`,
    `create unique index if not exists auto_destination_url_idx on auto_destination (agency_id, lower(url)) where deleted_at is null`,
    `create table if not exists wf_document_request (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, template_key text not null, title text,
       object text, record_id uuid, status text not null default 'requested', source jsonb not null default '{}', created_at timestamptz not null default now())`,
    `create table if not exists approval_process (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, key text not null, name text not null, description text,
       object text not null, enabled boolean not null default true, body jsonb not null, created_at timestamptz not null default now(), created_by text,
       updated_at timestamptz not null default now(), updated_by text, unique (agency_id, key))`,
    `create table if not exists approval_request (
       id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, process_id uuid not null references approval_process(id) on delete cascade,
       object text not null, record_id uuid not null, record_label text, status text not null default 'pending', current_step int not null default 0, steps jsonb not null default '[]',
       lock_fields text[] not null default '{}', submitted_by text, submitted_by_name text, submitted_at timestamptz not null default now(), comment text, completed_at timestamptz)`,
    `create unique index if not exists approval_request_pending_idx on approval_request (process_id, record_id) where status = 'pending'`,
    `create index if not exists approval_request_record_idx on approval_request (agency_id, object, record_id)`,
  ];
  for (const statement of statements) await query(statement);
  // The system actor needs a row in the people table because timeline entries point at it. It has no password and no agency membership.
  await query(`insert into "user" (id, name, email, email_verified, created_at, updated_at) values ($1, $2, $3, false, $4, $4) on conflict do nothing`, [SYSTEM_USER_ID, SYSTEM_USER_NAME, 'automation@system.supportsync.invalid', now()]);
}

// ---------- Acting as the system ----------

const agencyCache = new Map<string, { row: AgencyRow; at: number }>();

/** After a change that has to count at once, such as turning AI off. */
export const forgetAgency = (agencyId: string): void => { agencyCache.delete(agencyId); };
export async function loadAgency(agencyId: string): Promise<AgencyRow | null> {
  const hit = agencyCache.get(agencyId);
  if (hit && Date.now() - hit.at < 60_000) return hit.row;
  const [row] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
  if (row) agencyCache.set(agencyId, { row, at: Date.now() });
  return row ?? null;
}

export function systemCtxFor(agency: AgencyRow): Ctx {
  return {
    user: { id: SYSTEM_USER_ID, name: SYSTEM_USER_NAME, email: 'automation@system.supportsync.invalid' }, agency,
    membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} },
    role: { id: '', key: 'system', name: 'System', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'system', userAgent: 'automation',
  };
}

/** For what SupportSync ships into an agency: the history names us, not whoever happened to open the page first. */
export function asShipped(ctx: Ctx): Ctx { const system = systemCtxFor(ctx.agency); return { ...system, user: { ...system.user, name: 'SupportSync, shipped' } }; }

export async function systemCtx(agencyId: string): Promise<Ctx> {
  const agency = await loadAgency(agencyId);
  if (!agency) throw new Error(`Agency ${agencyId} not found`);
  return systemCtxFor(agency);
}

export const isSystem = (ctx: Ctx) => ctx.user.id === SYSTEM_USER_ID;

// ---------- Agency settings and calendar ----------

export interface WorkflowSettings {
  /** Role keys allowed to override workflow steps (skip, reopen, reassign, change a due date). */
  overrideRoles: string[];
  /** Days before a confirmed due date to remind the owner when the step sets none. */
  defaultReminderDays: number[];
  /** Days past due before the supervisor is told, when the step sets none. */
  escalateAfterDays: number;
  /** Record types whose signed records count as a signed form, and the fields that say which form and whether it is signed. */
  formObjects: Array<{ object: string; formField: string; statusField: string; signedValues: string[]; link?: string }>;
  webhookSecret?: string;
  /** Named accesses that an automation rule can run with (rule-access.ts). */
  ruleAccess?: Array<{ id: string; name: string; types: Array<{ object: string; create: boolean; change: boolean; delete: boolean; /** Empty means every field. */ fields: string[] }> }>;
}

export const defaultSettings = (): WorkflowSettings => ({
  overrideRoles: ['agency_admin', 'supervisor'], defaultReminderDays: [3, 1], escalateAfterDays: 1,
  formObjects: [
    { object: 'form_response', formField: 'form_key', statusField: 'status', signedValues: ['signed', 'amended'] },
    { object: 'consent', formField: 'type', statusField: 'status', signedValues: ['active', 'expiring'], link: 'member' },
  ],
});

export interface AgencySetup { calendar: BusinessCalendar; holidays: Array<{ date: string; name: string }>; ownHolidays: Array<{ date: string; name: string }>; workweek: number[]; settings: WorkflowSettings; hasHolidayList: boolean }

const setupCache = new Map<string, { value: AgencySetup; at: number }>();
export const clearSetupCache = () => setupCache.clear();
export const invalidateWorkflowSetup = (agencyId: string) => forget(() => setupCache.delete(agencyId));

export async function agencySetup(agencyId: string): Promise<AgencySetup> {
  const hit = setupCache.get(agencyId);
  if (hit && Date.now() - hit.at < 30_000) return hit.value;
  const [row] = await query<{ holidays: Array<{ date: string; name: string }>; workweek: number[]; settings: Partial<WorkflowSettings> }>(`select holidays, workweek, settings from wf_agency_settings where agency_id = $1`, [agencyId]);
  const holidays = [...(row?.holidays ?? []), ...(await sharedHolidays(agencyId))];
  const workweek = row?.workweek?.length ? row.workweek : [1, 2, 3, 4, 5];
  const value: AgencySetup = { calendar: makeCalendar({ workweek, holidays }), holidays, ownHolidays: row?.holidays ?? [], workweek, settings: { ...defaultSettings(), ...(row?.settings ?? {}) }, hasHolidayList: holidays.length > 0 };
  setupCache.set(agencyId, { value, at: Date.now() });
  return value;
}

/**
 * Holidays kept in the scheduling module's Holidays list (record type agency_holiday), when that module is installed.
 * Only days the whole agency is closed count. A holiday that repeats yearly is applied to last year through five years ahead.
 */
async function sharedHolidays(agencyId: string): Promise<Array<{ date: string; name: string }>> {
  const { getObject } = await import('../../platform/registry.js');
  if (!getObject('agency_holiday')) return [];
  try {
    const rows = await query<{ name: string; date: string; repeats_yearly: boolean | null }>(`select name, date, repeats_yearly from o_agency_holiday where agency_id = $1 and deleted_at is null and closed is not false and site_id is null and date is not null`, [agencyId]);
    const year = now().getUTCFullYear();
    return rows.flatMap((r) => (r.repeats_yearly ? Array.from({ length: 7 }, (_x, i) => ({ date: `${year - 1 + i}${r.date.slice(4)}`, name: r.name })) : [{ date: r.date, name: r.name }]));
  } catch {
    return [];
  }
}

export async function saveAgencySetup(agencyId: string, userId: string, patch: { holidays?: Array<{ date: string; name: string }>; workweek?: number[]; settings?: Partial<WorkflowSettings> }): Promise<AgencySetup> {
  const current = await agencySetup(agencyId);
  const settings = { ...current.settings, ...(patch.settings ?? {}) };
  // The database's answer is open; what is stored is not.
  if (settings.webhookSecret && tagKeyReady()) settings.webhookSecret = sealValue(agencyId, settings.webhookSecret);
  await query(
    `insert into wf_agency_settings (agency_id, holidays, workweek, settings, updated_at, updated_by) values ($1,$2,$3,$4,$5,$6)
     on conflict (agency_id) do update set holidays = excluded.holidays, workweek = excluded.workweek, settings = excluded.settings, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    [agencyId, JSON.stringify(patch.holidays ?? current.ownHolidays), patch.workweek ?? current.workweek, JSON.stringify(settings), now(), userId],
  );
  invalidateWorkflowSetup(agencyId);
  return agencySetup(agencyId);
}

// ---------- People ----------

export interface Person { user_id: string; name: string; role_key: string; /** Every role they hold, with the standard role a copy was made from. */ role_keys: string[]; team_id: string | null; supervisor_user_id: string | null; languages: string[]; preferences: Record<string, unknown> }

export async function agencyPeople(agencyId: string): Promise<Person[]> {
  return query<Person>(
    `select m.user_id, u.name, r.key as role_key, held_role_keys(m.agency_id, m.user_id) as role_keys, m.team_id, m.supervisor_user_id, m.languages, m.preferences
       from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
      where m.agency_id = $1 and m.status = 'active' order by m.user_id`,
    [agencyId],
  );
}

/** Open tasks per person, the measure of load used by "least loaded" assignment. */
export async function openTaskLoad(agencyId: string, userIds: string[]): Promise<Record<string, number>> {
  if (!userIds.length) return {};
  const rows = await query<{ assignee_id: string; count: number }>(
    `select assignee_id, count(*)::int as count from o_task where agency_id = $1 and deleted_at is null and status in ('open', 'in_progress', 'waiting') and assignee_id = any($2::text[]) group by 1`,
    [agencyId, userIds],
  );
  return Object.fromEntries(rows.map((r) => [r.assignee_id, r.count]));
}

/** Reads and advances a rotation in one statement so two saves at the same moment never pick the same person twice in a row. */
export async function rotate(agencyId: string, key: string, pick: (last: string | null) => string | null): Promise<string | null> {
  const { transaction } = await import('../../db/client.js');
  return transaction(async (q) => {
    await q(`insert into auto_rotation (agency_id, key, last_user_id, updated_at) values ($1, $2, null, $3) on conflict do nothing`, [agencyId, key, now()]);
    const [row] = await q<{ last_user_id: string | null }>(`select last_user_id from auto_rotation where agency_id = $1 and key = $2 for update`, [agencyId, key]);
    const chosen = pick(row?.last_user_id ?? null);
    if (chosen) await q(`update auto_rotation set last_user_id = $3, updated_at = $4 where agency_id = $1 and key = $2`, [agencyId, key, chosen, now()]);
    return chosen;
  });
}

export async function notify(agencyId: string, userId: string | null | undefined, input: { title: string; body?: string | null; link?: string | null; kind?: string }): Promise<boolean> {
  if (!userId || userId === SYSTEM_USER_ID) return false;
  const member = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [agencyId, userId]);
  if (!member.length) return false;
  const name = input.link?.startsWith('/billing/follow-up') ? 'follow-up' : 'case';
  if (hold({ agencyId, userId, kind: name, title: input.title, body: input.body, link: input.link, words: (n) => (name === 'case' ? `${n} case steps need your attention` : `${n} payer follow-ups need your attention`), send: () => notify(agencyId, userId, input), sum: (title, body, link) => notify(agencyId, userId, { kind: input.kind, title, body, link }) })) return true;
  await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,$3,$4,$5,$6,$7)`, [agencyId, userId, input.kind ?? 'info', input.title.slice(0, 300), input.body ?? null, input.link ?? null, now()]);
  return true;
}
