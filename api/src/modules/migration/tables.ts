// Moving an agency out of the system it used before, kept as one project: who approved it, what arrived, how fields were
// matched, every run, what is waiting for a person, the proof that the numbers agree, and who signed. Research: PL-220 to PL-232.
export { usDay } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import type { Profile } from '../imports/detect.js';
import type { ColumnMap } from '../imports/rows.js';

const AGENCY = 'agency_id uuid not null references agency(id) on delete cascade'; const PROJECT = 'project_id uuid not null references mig_project(id) on delete cascade';
registerDdl(
  `create table if not exists mig_project (id uuid primary key default gen_random_uuid(), ${AGENCY}, name text not null, source_system text not null, source_zone text not null, kind text not null default 'fictional', stage text not null default 'planned', cutover_on date,
     approval jsonb, export_right jsonb, approvers jsonb not null default '{}', lead_id text not null, settings jsonb not null default '{}', billing jsonb not null default '{}', created_by_name text not null, created_at timestamptz not null, updated_at timestamptz not null, signed_off_at timestamptz, cut_over_at timestamptz, closed_at timestamptz)`,
  `create table if not exists mig_wave (id uuid primary key default gen_random_uuid(), ${PROJECT}, name text not null, cutover_on date, position integer not null default 0, unique (project_id, name))`,
  `create table if not exists mig_person (${PROJECT}, user_id text not null, state text not null, asked_by_name text not null, asked_at timestamptz not null, decided_by_name text, decided_at timestamptz, primary key (project_id, user_id))`,
  `create table if not exists mig_file (id uuid primary key default gen_random_uuid(), ${AGENCY}, ${PROJECT}, wave_id uuid references mig_wave(id) on delete set null, name text not null, folder text, category text, object text, sha256 text not null, size bigint not null, mime text, kind text not null, sheet text, rows integer, pages integer,
     headers jsonb not null default '[]', profile jsonb not null default '{}', version integer not null default 1, replaced_by uuid, state text not null default 'staged', problem text, scan text, uploaded_by_name text not null, uploaded_at timestamptz not null, disposed_at timestamptz)`,
  `create index if not exists mig_file_project_idx on mig_file (project_id, uploaded_at)`,
  `create table if not exists mig_category (${PROJECT}, category text not null, state text not null, reason text, decided_by_name text, decided_at timestamptz, primary key (project_id, category))`,
  `create table if not exists mig_exception (id uuid primary key default gen_random_uuid(), ${PROJECT}, key text not null, title text not null, critical boolean not null default false, owner_id text, state text not null default 'open', decision text, decided_by_name text, decided_at timestamptz, created_at timestamptz not null, unique (project_id, key))`,
  `create table if not exists mig_mapping (id uuid primary key default gen_random_uuid(), ${PROJECT}, version integer not null, content jsonb not null, state text not null default 'draft', reason text, author_name text not null, created_at timestamptz not null, published_at timestamptz, unique (project_id, version))`,
  `create table if not exists mig_staff (${PROJECT}, source text not null, name text, user_id text, historical boolean not null default false, primary key (project_id, source))`,
  `create table if not exists mig_run (id uuid primary key default gen_random_uuid(), ${AGENCY}, ${PROJECT}, wave_id uuid references mig_wave(id) on delete set null, number integer not null, mode text not null, status text not null, mapping_version integer not null, files jsonb not null, counts jsonb not null default '{}', cursor jsonb not null default '{}', missing jsonb not null default '[]', problem text,
     started_by text not null, started_by_name text not null, started_at timestamptz not null, finished_at timestamptz, lease_until timestamptz, rolled_back_at timestamptz, rolled_back_by_name text, rollback_reason text, rollback_result jsonb, unique (project_id, number))`,
  `create table if not exists mig_result (run_id uuid not null references mig_run(id) on delete cascade, file_id uuid not null, n integer not null, object text not null, external_id text, member_key text, state text not null, reason text, detail text, record_id uuid, before jsonb, primary key (run_id, file_id, n))`,
  `create index if not exists mig_result_state_idx on mig_result (run_id, object, state)`,
  // One line for every record the project made or linked: the thread back to the file it came from.
  `create table if not exists mig_record (${AGENCY}, ${PROJECT}, object text not null, external_id text not null, record_id uuid not null, run_id uuid not null, file_id uuid not null, n integer not null, mapping_version integer not null, row_hash text not null, saved jsonb not null default '{}', source_dates jsonb not null default '{}', missing text[] not null default '{}', action text not null, imported_at timestamptz not null, primary key (agency_id, project_id, object, external_id))`,
  `create index if not exists mig_record_record_idx on mig_record (agency_id, record_id)`,
  `create table if not exists mig_item (id uuid primary key default gen_random_uuid(), ${AGENCY}, ${PROJECT}, number integer not null, object text not null, external_id text not null, reason text not null, detail text, critical boolean not null default false, restricted boolean not null default false, file_id uuid not null, n integer not null, candidates jsonb not null default '[]',
     owner_id text, state text not null default 'open', decision jsonb, decided_by_name text, decided_at timestamptz, first_seen timestamptz not null, last_run uuid, unique (project_id, object, external_id, reason))`,
  `create index if not exists mig_item_state_idx on mig_item (project_id, state, reason)`,
  `create table if not exists mig_snapshot (id uuid primary key default gen_random_uuid(), ${PROJECT}, wave_id uuid, number integer not null, data jsonb not null, hash text not null, made_by_name text not null, made_at timestamptz not null, unique (project_id, number))`,
  `create table if not exists mig_sample (id uuid primary key default gen_random_uuid(), ${PROJECT}, slot text not null, object text not null, external_id text not null, result text, comments text, by_name text, at timestamptz, unique (project_id, slot, object, external_id))`,
  `create table if not exists mig_signoff (id uuid primary key default gen_random_uuid(), ${PROJECT}, wave_id uuid, slot text not null, user_id text not null, user_name text not null, snapshot_id uuid not null, evidence jsonb not null, exception_reason text, at timestamptz not null, withdrawn_at timestamptz)`,
  `alter table mig_signoff add column if not exists record jsonb`,
  // An approval and the report it rests on are evidence: an approval can be withdrawn, once, and nothing else of it changes.
  `create or replace function mig_evidence_fixed() returns trigger language plpgsql as $$ begin
     if to_jsonb(old) ? 'withdrawn_at' and to_jsonb(old)->>'withdrawn_at' is null and to_jsonb(new)->>'withdrawn_at' is not null and to_jsonb(new) - 'withdrawn_at' = to_jsonb(old) - 'withdrawn_at' then return new; end if;
     raise exception 'A saved report or approval of a migration cannot be changed'; end $$`,
  `create or replace trigger mig_signoff_fixed before update on mig_signoff for each row execute function mig_evidence_fixed()`,
  `create or replace trigger mig_snapshot_fixed before update on mig_snapshot for each row execute function mig_evidence_fixed()`,
  `create table if not exists mig_check (id uuid primary key default gen_random_uuid(), ${PROJECT}, kind text not null, key text not null, label text not null, position integer not null default 0, owner_id text, due_on date, state text not null default 'open', comments text, by_name text, at timestamptz, unique (project_id, kind, key))`,
  `create table if not exists mig_disposal (id uuid primary key default gen_random_uuid(), ${PROJECT}, at timestamptz not null, by_name text not null, method text not null, lines jsonb not null)`,
  `create table if not exists mig_log (id bigserial primary key, ${AGENCY}, project_id uuid, at timestamptz not null, user_id text, user_name text, action text not null, file_name text, detail text, ip text)`,
  // Who may still read the prior system after the change, until what day. It is read-only there; nothing here signs in to it.
  `create table if not exists mig_fallback (id uuid primary key default gen_random_uuid(), ${PROJECT}, user_id text not null, until date not null, approved_by_name text not null, approved_at timestamptz not null, ended_at timestamptz, ended_by_name text)`,
  `create index if not exists mig_log_project_idx on mig_log (project_id, id desc)`,
  // Shared by every agency and holds words only: headings, field choices, notes. Never a value from a file.
  `create table if not exists mig_template (id uuid primary key default gen_random_uuid(), source_system text not null, name text not null, content jsonb not null, notes text, made_by_name text not null, made_at timestamptz not null)`,
);

export const STAGES = { planned: 'Planned', inventory: 'Inventory', mapping: 'Mapping', rehearsal: 'Trial run', reconciling: 'Reconciling', signed_off: 'Signed off', cut_over: 'Cut over', closed: 'Closed' } as const; export type Stage = keyof typeof STAGES;
/** A stage as an agency has it: the eight that the work itself moves through, under the agency's names, and its own ones between them. */
export interface AgencyStage { key: string; label: string; own?: true }
const FIXED = Object.keys(STAGES) as Stage[]; export const isFixed = (key: string): key is Stage => key in STAGES;
/** The saved list made whole: the fixed stages always, in their order, whatever was saved. */
export function wholeStages(saved: unknown): AgencyStage[] {
  const list = (Array.isArray(saved) ? saved : []).filter((s): s is AgencyStage => Boolean(s && typeof s.key === 'string' && typeof s.label === 'string'));
  if (FIXED.some((k, i) => list.filter((s) => isFixed(s.key))[i]?.key !== k)) return FIXED.map((key) => ({ key, label: STAGES[key] }));
  return list.map((s) => (isFixed(s.key) ? { key: s.key, label: s.label } : { key: s.key, label: s.label, own: true }));
}
export const stagesOf = async (agencyId: string): Promise<AgencyStage[]> => wholeStages((await query<{ s: unknown }>(`select settings->'migration_stages' as s from agency where id = $1`, [agencyId]))[0]?.s);
/** Where a person may put the migration by hand: the fixed stage its work has reached, and the agency's own stages before the next one. */
export function openStages(stages: AgencyStage[], at: string): AgencyStage[] {
  const i = Math.max(0, stages.findIndex((s) => s.key === at)); let from = i; while (from > 0 && stages[from]!.own) from--; let to = i + 1; while (to < stages.length && stages[to]!.own) to++;
  return stages.slice(from, to);
}
export const SLOTS = { clinical: 'Clinical', billing: 'Billing', privacy: 'Privacy', owner: 'Agency owner' } as const; export type Slot = keyof typeof SLOTS;
export const CATEGORIES = { people: 'People and cases', appointments: 'Appointments', tasks: 'Open tasks', restricted: 'Restricted note classes', signed: 'Signed notes and documents', consents: 'Consents and restrictions', billing: 'Billing', identifiers: 'Identifiers', staff: 'Staff assignments', timestamps: 'Timestamps', attachments: 'Attachments' } as const; export type Category = keyof typeof CATEGORIES;
export const REASONS = { identity: 'Uncertain identity', missing_original: 'Missing signed note', orphan: 'Attachment without owner', unreadable: 'Unreadable file', restriction: 'Uncertain restriction label', value: 'Value not matched', conflict: 'Changed in both systems', signature: 'Author and signature differ', inaccessible: 'Inaccessible record' } as const; export type Reason = keyof typeof REASONS;

export interface Settings { unmatched: 'error' | 'quarantine'; strong_key: string[]; sample_size: number | null; disposal_days: number; warn_days: number | null; parallel_days: number | null; file_pattern: string | null; sensitive_types: string[]; one_person_two_slots: string | null }
export const DEFAULTS: Settings = { unmatched: 'quarantine', strong_key: [], sample_size: null, disposal_days: 30, warn_days: null, parallel_days: null, file_pattern: null, sensitive_types: [], one_person_two_slots: null };
export interface Approval { by_name: string; reference: string; on: string; recorded_by: string; recorded_at: string }
export interface Billing { legacy_on: boolean; approved_by: string | null; approved_at: string | null; totals: Array<{ payer: string; bucket: string; count: number; balance: number }>; /** The day the prior system's totals were taken. Claims are aged as of the same day. */ as_of: string | null; explained: Record<string, string>; bills_before: Record<string, 'prior' | 'here'> }
const NO_BILLING: Billing = { legacy_on: false, approved_by: null, approved_at: null, totals: [], as_of: null, explained: {}, bills_before: {} };
export interface Project { id: string; agency_id: string; name: string; source_system: string; source_zone: string; kind: 'fictional' | 'real'; /** A fixed stage or one of the agency's own. */ stage: string; cutover_on: string | null; approval: Approval | null; export_right: { by_name: string; at: string } | null; approvers: Partial<Record<Slot, string>>; lead_id: string; settings: Settings; billing: Billing; created_by_name: string; created_at: Date; signed_off_at: Date | null; cut_over_at: Date | null; closed_at: Date | null }
export interface FileRow { id: string; project_id: string; wave_id: string | null; name: string; folder: string | null; category: Category | null; object: string | null; sha256: string; size: number; mime: string | null; kind: 'table' | 'document' | 'unreadable'; sheet: string | null; rows: number | null; pages: number | null; headers: string[]; profile: Record<string, Profile>; version: number; replaced_by: string | null; state: 'staged' | 'disposed'; problem: string | null; scan: string | null; uploaded_by_name: string; uploaded_at: Date }
/** How one file fills one record type. Files are named by their headings, so a later export of the same report finds its mapping. */
export interface SheetMap { file_name: string; object: string; columns: ColumnMap[]; special: Partial<Record<Special, string>>; decisions: Record<string, string> }
export const SPECIALS = { external_id: 'ID in prior system', created: 'Created in prior system', modified: 'Changed in prior system', author: 'Author in prior system', label: 'Restriction label', file: 'File name', documented: 'Note expected' } as const; export type Special = keyof typeof SPECIALS;
export interface Mapping { id: string; project_id: string; version: number; content: { sheets: SheetMap[] }; state: 'draft' | 'published'; reason: string | null; author_name: string; created_at: Date; published_at: Date | null }

export const log = (ctx: Ctx, projectId: string | null, action: string, detail?: string | null, fileName?: string | null) => query(`insert into mig_log (agency_id, project_id, at, user_id, user_name, action, file_name, detail, ip) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ctx.agency.id, projectId, now(), ctx.user.id, ctx.user.name, action, fileName ?? null, detail ?? null, ctx.ip]);
export const slotsOf = (p: Project, userId: string): Slot[] => (Object.keys(SLOTS) as Slot[]).filter((s) => p.approvers[s] === userId);

export async function loadProject(agencyId: string, id: string): Promise<Project> { const [p] = await query<Project>(`select * from mig_project where id = $1 and agency_id = $2`, [id, agencyId]); if (!p) throw notFound('Migration'); return { ...p, settings: { ...DEFAULTS, ...p.settings }, billing: { ...NO_BILLING, ...p.billing } }; }
/** People are let into staging by name. Anyone else gets the same answer as for a project that does not exist, and the attempt is on the log. */
export async function openProject(ctx: Ctx, id: string, need: { slot?: Slot; lead?: boolean } = {}): Promise<Project> {
  const p = await loadProject(ctx.agency.id, id); const slots = slotsOf(p, ctx.user.id); const [person] = await query<{ state: string }>(`select state from mig_person where project_id = $1 and user_id = $2`, [p.id, ctx.user.id]);
  if (!slots.length && person?.state !== 'approved') { await log(ctx, p.id, 'refused', 'Not on the list of people for this migration'); throw person?.state === 'asked' ? forbidden('Your access is pending approval by the privacy approver.') : notFound('Migration'); }
  if (need.slot && !slots.includes(need.slot)) throw forbidden(`Only the ${SLOTS[need.slot].toLowerCase()} approver can do this.`);
  if (need.lead && p.lead_id !== ctx.user.id && !slots.includes('owner')) throw forbidden('Only the migration lead or the agency owner can do this.');
  return p;
}
/** Stages only move forward by themselves; a rollback or a reopened sign-off moves them back on purpose. */
export async function reach(projectId: string, stage: Stage, back = false): Promise<void> { const [p] = await query<{ agency_id: string }>(`select agency_id from mig_project where id = $1`, [projectId]); if (!p) return; const order = (await stagesOf(p.agency_id)).map((s) => s.key); const before = order.slice(0, order.indexOf(stage)); await query(`update mig_project set stage = $2, updated_at = $3 where id = $1 and ($4 or stage = any($5))`, [projectId, stage, now(), back, before]); }
