// Tables and saved items of the reporting module: reports, their versions, folders, dashboards,
// favorites, recently opened items, schedules, run history and settings. Every query is limited to
// one agency. Reports and dashboards are private to their owner unless shared.
import { WITHIN_SQL } from '../../platform/within.js';
import { type Mail, mailText } from '../messaging/mail.js';
import { assertOurs } from '../../platform/ours.js';
import { withOwnWords } from '../../lib/nouns.js';
import { agencyWords, inOwnWords } from '../../platform/engine.js';
import { hasRole, heldKeys } from '../../platform/by-role.js';
import { roleOfRow, rolesOfRow } from '../../lib/context.js';
import { MORE_ROLES, OWN_MEMBERS } from '../../platform/staff-roles.js';
import { heldPermissions, isCompanyAgency } from '../platform-console/holdings.js';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import type { Audience } from './audience.js';
import { checkFolder, FOLDER_DDL, folderLevelOf, folderOpenSql, listFolders, type FolderLevel } from './folders.js';
import { agingDays } from '../billing/figure-rules.js';
import { fiscalStartMonth } from './period.js';
import { NAMED_WIDER } from './library-views.js';
import { forLeadership } from './audience.js';
import { mayRead } from './sources.js';
import { suppressionThreshold } from './suppress.js';
import { usualFor, usualRoles } from './usual.js';
import type { DashboardDefinition, DashboardFilters, ReportDefinition } from './types.js';

const base = `id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade`;

export const REPORT_DDL = [
  `create table if not exists report_folder (${base}, name text not null, parent_id uuid, position int not null default 0, created_by text, created_at timestamptz not null default now())`,
  ...FOLDER_DDL,
  `create table if not exists report (${base}, kind text not null default 'report', name text not null, description text, folder_id uuid, definition jsonb not null default '{}',
     visibility text not null default 'private', shared_roles text[] not null default '{}', outside_sharing boolean not null default false, library_key text, version int not null default 1,
     owner_id text, created_by text, created_at timestamptz not null default now(), updated_by text, updated_at timestamptz not null default now(), deleted_at timestamptz)`,
  `alter table report add column if not exists audience text not null default 'internal'`,
  `alter table report add column if not exists hide_zeros boolean not null default false`,
  `alter table report add column if not exists official_at timestamptz`, `alter table report add column if not exists official_by text`, `alter table report add column if not exists archived_at timestamptz`,
  `update report set audience = 'outside' where outside_sharing and audience <> 'outside'`,
  `create unique index if not exists report_library_idx on report (agency_id, library_key) where library_key is not null and deleted_at is null`,
  `create index if not exists report_agency_idx on report (agency_id, updated_at desc)`,
  `alter table report add column if not exists usual_roles text[]`,
  // A view is a report of its own that is listed under another one (view_of). A view that somebody saved holds only the choices of the filter bar (preset) and counts like the report they were chosen on (preset_of).
  `alter table report add column if not exists view_of uuid`, `alter table report add column if not exists view_name text`, `alter table report add column if not exists view_pos int not null default 0`,
  `alter table report add column if not exists preset jsonb`, `alter table report add column if not exists preset_of uuid`,
  `create index if not exists report_view_idx on report (agency_id, view_of) where view_of is not null`,
  // Where a ready-made pack went that is now part of another one: its old address opens that one.
  `alter table report add column if not exists moved_to uuid`,
  `create table if not exists report_version (${base}, report_id uuid not null, version int not null, name text not null, description text, definition jsonb not null, note text, saved_by text, saved_by_name text, saved_at timestamptz not null default now())`,
  `create index if not exists report_version_idx on report_version (agency_id, report_id, version desc)`,
  `create table if not exists dashboard (${base}, name text not null, description text, definition jsonb not null default '{}', visibility text not null default 'private', shared_roles text[] not null default '{}',
     default_roles text[] not null default '{}', library_key text, owner_id text, created_by text, created_at timestamptz not null default now(), updated_by text, updated_at timestamptz not null default now(), deleted_at timestamptz)`,
  `alter table dashboard add column if not exists official_at timestamptz`, `alter table dashboard add column if not exists official_by text`, `alter table dashboard add column if not exists archived_at timestamptz`,
  `alter table dashboard add column if not exists folder_id uuid`, `alter table dashboard add column if not exists version int not null default 1`, `alter table dashboard add column if not exists run_as text`,
  `create table if not exists dashboard_version (${base}, dashboard_id uuid not null, version int not null, name text not null, description text, definition jsonb not null, note text, saved_by text, saved_by_name text, saved_at timestamptz not null default now(), unique (dashboard_id, version))`,
  `create unique index if not exists dashboard_library_idx on dashboard (agency_id, library_key) where library_key is not null and deleted_at is null`,
  `create table if not exists report_favorite (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, kind text not null, item_id uuid not null, created_at timestamptz not null default now(), primary key (agency_id, user_id, kind, item_id))`,
  `create table if not exists report_recent (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, kind text not null, item_id uuid not null, at timestamptz not null default now(), primary key (agency_id, user_id, kind, item_id))`,
  `create table if not exists report_home (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, dashboard_id uuid not null, primary key (agency_id, user_id))`,
  `create table if not exists report_schedule (${base}, name text not null, target_kind text not null, target_id uuid not null, spec jsonb not null, timezone text not null, format text not null default 'pdf',
     recipients jsonb not null default '{}', deliver_in_app boolean not null default true, deliver_email boolean not null default false, only_if_rows boolean not null default false,
     alert jsonb, alert_state jsonb, filters jsonb, paused boolean not null default false, next_run_at timestamptz, last_run_at timestamptz, last_status text, owner_id text not null,
     created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz)`,
  `create index if not exists report_schedule_due_idx on report_schedule (next_run_at) where deleted_at is null and paused = false`,
  `create table if not exists report_run (${base}, schedule_id uuid, target_kind text not null, target_id uuid, target_name text, status text not null default 'running', started_at timestamptz not null default now(), finished_at timestamptz,
     row_count int, file_name text, file_path text, file_format text, message text, delivered jsonb not null default '[]', triggered_by text, triggered_by_name text)`,
  `create index if not exists report_run_idx on report_run (agency_id, started_at desc)`,
  // Every recipient has a copy of their own, made with their access. The file on a run itself is from before that and belongs to the owner only.
  `create table if not exists report_run_copy (${base}, run_id uuid not null references report_run(id) on delete cascade, user_id text not null, user_name text, status text not null, message text, via text[] not null default '{}', row_count int, file_name text, file_path text, file_format text, created_at timestamptz not null default now(), unique (run_id, user_id))`,
  `create index if not exists report_run_copy_idx on report_run_copy (agency_id, user_id, created_at desc)`,
  `alter table report_schedule add column if not exists dropped jsonb not null default '[]'`,
  `create table if not exists report_settings (agency_id uuid primary key references agency(id) on delete cascade, config jsonb not null default '{}', updated_at timestamptz not null default now())`,
  // Email leaves through the shared outbox. Another module may have created this table first with its own columns; both shapes are handled when a row is queued.
  `create table if not exists outbox_message (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, channel text not null, to_address text, subject text, body text not null,
     status text not null default 'queued', error text, provider_id text, related_object text, related_id uuid, scheduled_at timestamptz, sent_at timestamptz, created_by text, created_at timestamptz not null default now(), meta jsonb not null default '{}')`,
];
registerDdl(...REPORT_DDL);

// ---------- Settings ----------

/** The agency's own written approval for sharing totals outside (release.ts). */
export interface OutsideApproval { approved_by: string; approved_on: string; method: 'small_numbers' | 'expert' | 'safe_harbor'; note: string | null; recorded_by: string; recorded_at: string }
export interface ReportSettings { fiscalStart: number; suppressThreshold: number; /** Where the ranges of an aging end, in days. */ agingDays: number[]; libraryVersion: number; outside: OutsideApproval | null }

export async function getSettings(agencyId: string): Promise<ReportSettings> {
  const rows = await query<{ config: Record<string, unknown> }>(`select config from report_settings where agency_id = $1`, [agencyId]);
  const config = rows[0]?.config ?? {};
  return { fiscalStart: fiscalStartMonth(config.fiscalStart), suppressThreshold: suppressionThreshold(config.suppressThreshold), agingDays: agingDays(config.agingDays), libraryVersion: Number(config.libraryVersion ?? 0), outside: (config.outside as OutsideApproval | undefined) ?? null };
}

export async function saveSettings(agencyId: string, patch: Partial<ReportSettings>): Promise<ReportSettings> {
  const current = await getSettings(agencyId);
  const next = { ...current, ...patch };
  next.fiscalStart = fiscalStartMonth(next.fiscalStart);
  next.suppressThreshold = suppressionThreshold(next.suppressThreshold);
  next.agingDays = agingDays(next.agingDays);
  await query(`insert into report_settings (agency_id, config, updated_at) values ($1, $2, $3) on conflict (agency_id) do update set config = excluded.config, updated_at = excluded.updated_at`, [agencyId, JSON.stringify(next), now()]);
  return next;
}

// ---------- Who may see and change a saved item ----------

export interface SavedRow {
  id: string; agency_id: string; name: string; description: string | null; visibility: 'private' | 'shared'; shared_roles: string[]; library_key: string | null;
  owner_id: string | null; created_at: string; updated_at: string; updated_by: string | null; folder_id: string | null;
  /** What this person may do in the folder it stands in. Null: the folder is closed to them. */ folder_level?: FolderLevel | null;
}
export interface ReportRow extends SavedRow { kind: 'report' | 'pack'; definition: ReportDefinition & { items?: string[]; yearItems?: string[]; period?: string }; outside_sharing: boolean; audience: Audience; hide_zeros: boolean; official_at: string | null; official_by: string | null; archived_at: string | null; version: number; view_of: string | null; view_name: string | null; preset: DashboardFilters | null; preset_of: string | null; moved_to: string | null; parent_name?: string | null }
export interface DashboardRow extends SavedRow { definition: DashboardDefinition; version: number; /** Everybody sees the numbers of this person (widgets.ts). */ run_as: string | null; default_roles: string[]; official_at: string | null; archived_at: string | null }

export const canSee = (ctx: Ctx, row: SavedRow) => row.owner_id === ctx.user.id || (row.visibility === 'shared' && row.folder_level !== null && (!row.shared_roles.length || heldKeys(ctx).some((k) => row.shared_roles.includes(k)) || ctx.can('setup.roles')));
/** A view that holds only filters is for everybody who reads reports; everything else is built. */
export const canChange = (ctx: Ctx, row: SavedRow & { preset?: unknown }) => (ctx.can('reports.build') || Boolean(row.preset && row.owner_id === ctx.user.id)) && (row.owner_id === ctx.user.id || (row.visibility === 'shared' && row.folder_level !== null && row.folder_level !== 'view'));

export const visibleSql = (ctx: Ctx, params: unknown[], alias = 'r') => {
  params.push(ctx.user.id, heldKeys(ctx), ctx.can('setup.roles'));
  const n = params.length; const filed = folderOpenSql(ctx, params, alias);
  return `(${alias}.owner_id = $${n - 2} or (${alias}.visibility = 'shared' and (cardinality(${alias}.shared_roles) = 0 or $${n - 1}::text[] && ${alias}.shared_roles or $${n}::boolean) and ${filed}))`;
};

function checkSharing(visibility: unknown, roles: unknown): { visibility: 'private' | 'shared'; roles: string[] } {
  return { visibility: visibility === 'shared' ? 'shared' : 'private', roles: Array.isArray(roles) ? roles.map(String).filter((r) => /^[a-z0-9_]{1,60}$/.test(r)).slice(0, 50) : [] };
}

/** What the product ships (a report or dashboard with a library key) reads in the agency's own words for member, care manager, episode and site (CUST-064). A name that somebody gave stays as it is. */
async function said<T extends object>(ctx: Ctx, rows: T[]): Promise<T[]> {
  const words = await agencyWords(ctx.agency.id); if (!words) return rows; const own = (v: unknown) => (typeof v === 'string' ? withOwnWords(words, v) : v);
  return rows.map((row) => {
    const r = row as Record<string, unknown>; if (!r.library_key) return row; const out: Record<string, unknown> = { ...r }; for (const k of ['name', 'description', 'view_name', 'parent_name']) if (k in out) out[k] = own(out[k]);
    const board = r.definition as { widgets?: Array<Record<string, unknown>> } | undefined; if (Array.isArray(board?.widgets)) out.definition = { ...board, widgets: board.widgets.map((w) => ({ ...w, ...('title' in w ? { title: own(w.title) } : {}), ...(typeof w.text === 'string' ? { text: own(w.text) } : {}) })) };
    return out as T;
  });
}

// ---------- Reports ----------

export async function listReports(ctx: Ctx) {
  const params: unknown[] = [ctx.agency.id];
  const visible = visibleSql(ctx, params);
  const rows = await query<Record<string, unknown> & { id: string; kind: string; name: string; library_key: string | null; audience: string; object: string | null; folder_id: string | null; usual_roles: string[] | null; view_of: string | null; view_name: string | null; filters_only: boolean }>(
    `select r.id, r.usual_roles, r.kind, r.name, r.description, r.folder_id, r.visibility, r.shared_roles, r.outside_sharing, r.audience, r.library_key, r.version, r.owner_id, u.name as owner_name, r.updated_at,
            (select max(at) from report_recent x where x.agency_id = r.agency_id and x.kind = 'report' and x.item_id = r.id) as last_used_at,
            (select count(*)::int from report_schedule s where s.agency_id = r.agency_id and s.target_id = r.id and s.deleted_at is null and not s.paused) as schedules,
            r.archived_at, r.official_at,
            r.view_of, r.view_name, r.view_pos, r.preset is not null as filters_only,
            r.definition->>'object' as object, r.definition->'chart'->>'type' as chart_type,
            exists (select 1 from report_favorite f where f.agency_id = r.agency_id and f.user_id = $2 and f.kind = 'report' and f.item_id = r.id) as favorite,
            (select at from report_recent x where x.agency_id = r.agency_id and x.user_id = $2 and x.kind = 'report' and x.item_id = r.id) as opened_at
       from report r left join "user" u on u.id = r.owner_id
      where r.agency_id = $1 and r.deleted_at is null and ${visible} order by lower(r.name)`,
    params,
  );
  // A report about records that the role may not open is no use to the person: it would only refuse. One that shows totals to everybody stays.
  const open = rows.filter((r) => r.kind === 'pack' || r.audience !== 'internal' || !r.object || mayRead(ctx, r.object) || forLeadership(ctx, r, r.object)); const usual = await usualFor(ctx, open); const levels = new Map((await listFolders(ctx)).map((f) => [f.id, f.level]));
  // A view whose report this person cannot open stands in the list by itself.
  const read = await said(ctx, open); const names = new Map(read.map((r) => [r.id, r.name]));
  return read.map((r) => ({ ...r, folder_level: r.folder_id ? levels.get(r.folder_id) ?? null : 'manage', view_of: r.view_of && names.has(r.view_of) ? r.view_of : null, full_name: r.filters_only && r.view_of && names.has(r.view_of) ? `${names.get(r.view_of)}: ${r.name}` : cutName(r), usual: usual.get(r.id) ?? null, usual_roles: usualRoles(r) }));
}

export async function getReport(ctx: Ctx, id: string, options: { system?: boolean } = {}): Promise<ReportRow> {
  if (!isUuid(id)) throw notFound('Report');
  const [found] = await query<ReportRow & { counts_like: ReportDefinition | null }>(
    `select r.*, p.name as parent_name, like_it.definition as counts_like from report r left join report p on p.id = r.view_of and p.deleted_at is null left join report like_it on like_it.id = r.preset_of
      where r.agency_id = $2 and r.deleted_at is null and r.id = coalesce((select moved_to from report where id = $1 and agency_id = $2 and deleted_at is not null), $1)`, [id, ctx.agency.id]);
  let row: ReportRow | undefined; if (found) { const { counts_like: own, ...rest } = found; row = own ? { ...rest, definition: own } : rest; }
  if (row) row.folder_level = await folderLevelOf(ctx, row.folder_id);
  if (!row || (!options.system && !canSee(ctx, row))) throw notFound('Report');
  return (await said(ctx, [row]))[0]!;
}

/** What a file or a message is called: a view that somebody saved also says of which report it is. */
export const fullName = (row: Pick<ReportRow, 'name' | 'preset' | 'parent_name' | 'view_name' | 'library_key'>) => (row.preset && row.parent_name ? `${row.parent_name}: ${row.name}` : cutName(row));
/** “Members by demographics” says too little on paper: the cut is named with it. */
const cutName = (row: Pick<ReportRow, 'name' | 'view_name' | 'library_key'>) => (row.view_name && NAMED_WIDER.has(row.library_key ?? '') ? `${row.name}: ${row.view_name.toLowerCase()}` : row.name);

export interface ReportInput { name: string; description?: string | null; folderId?: string | null; definition: unknown; visibility?: string; sharedRoles?: string[]; outsideSharing?: boolean; audience?: Audience; kind?: 'report' | 'pack'; note?: string | null }

/** Older callers say only whether a report is for sharing outside. */
export const audienceOf = (input: { audience?: Audience; outsideSharing?: boolean }): Audience | undefined => input.audience ?? (input.outsideSharing === undefined ? undefined : input.outsideSharing ? 'outside' : 'internal');

export async function createReport(ctx: Ctx, input: ReportInput & { libraryKey?: string | null; ownerId?: string | null }): Promise<ReportRow> {
  const sharing = checkSharing(input.visibility, input.sharedRoles);
  const folderId = await checkFolder(ctx, input.folderId, sharing.visibility === 'shared');
  const at = now();
  const ownerId = input.ownerId === undefined ? ctx.user.id : input.ownerId; const audience = audienceOf(input) ?? 'internal';
  return transaction(async (q) => {
    const rows = await q<ReportRow>(
      `insert into report (agency_id, kind, name, description, folder_id, definition, visibility, shared_roles, outside_sharing, library_key, owner_id, created_by, created_at, updated_by, updated_at, audience)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$12,$13,$14) returning *`,
      [ctx.agency.id, input.kind ?? 'report', input.name.trim(), input.description?.trim() || null, folderId, JSON.stringify(input.definition), sharing.visibility, sharing.roles, audience === 'outside', input.libraryKey ?? null, ownerId, ctx.user.id, at, audience],
    );
    const row = rows[0]!;
    await q(`insert into report_version (agency_id, report_id, version, name, description, definition, note, saved_by, saved_by_name, saved_at) values ($1,$2,1,$3,$4,$5,$6,$7,$8,$9)`,
      [ctx.agency.id, row.id, row.name, row.description, JSON.stringify(input.definition), input.note ?? 'First version', ctx.user.id, ctx.user.name, at]);
    return row;
  });
}

export async function updateReport(ctx: Ctx, id: string, patch: Partial<ReportInput>): Promise<ReportRow> {
  const existing = await getReport(ctx, id);
  if (!canChange(ctx, existing)) throw forbidden('You can open this report but not change it. Save a copy to make your own version.');
  const sharing = checkSharing(patch.visibility ?? existing.visibility, patch.sharedRoles ?? existing.shared_roles);
  // Only the owner (or someone who manages roles) may change who a private report is shared with.
  if ((patch.visibility !== undefined || patch.sharedRoles !== undefined) && existing.owner_id && existing.owner_id !== ctx.user.id && !ctx.can('setup.roles')) throw forbidden('Only the owner can change who this report is shared with.');
  const folderId = patch.folderId === undefined && sharing.visibility === existing.visibility ? existing.folder_id : await checkFolder(ctx, patch.folderId === undefined ? existing.folder_id : patch.folderId, sharing.visibility === 'shared');
  if (existing.preset && patch.definition !== undefined) throw badRequest('This view counts the same as its report. Edit the report or copy it.');
  const definitionChanged = patch.definition !== undefined && JSON.stringify(patch.definition) !== JSON.stringify(existing.definition);
  const audience = audienceOf(patch) ?? existing.audience;
  const nameChanged = patch.name !== undefined && patch.name.trim() !== existing.name;
  const version = definitionChanged || nameChanged ? existing.version + 1 : existing.version;
  const at = now();
  return transaction(async (q) => {
    const rows = await q<ReportRow>(
      `update report set name = $3, description = $4, folder_id = $5, definition = $6, visibility = $7, shared_roles = $8, outside_sharing = $9, version = $10, updated_by = $11, updated_at = $12, audience = $13, official_at = case when $14 then null else official_at end, view_name = case when name = $3 then view_name end where id = $1 and agency_id = $2 returning *`,
      [id, ctx.agency.id, patch.name?.trim() || existing.name, patch.description === undefined ? existing.description : patch.description?.trim() || null, folderId,
        JSON.stringify(patch.definition ?? existing.definition), sharing.visibility, sharing.roles, audience === 'outside', version, ctx.user.id, at, audience, definitionChanged],
    );
    const row = rows[0]!;
    if (version !== existing.version) {
      await q(`insert into report_version (agency_id, report_id, version, name, description, definition, note, saved_by, saved_by_name, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [ctx.agency.id, id, version, row.name, row.description, JSON.stringify(row.definition), patch.note?.trim() || null, ctx.user.id, ctx.user.name, at]);
    }
    return row;
  });
}

export async function deleteReport(ctx: Ctx, id: string): Promise<void> {
  const existing = await getReport(ctx, id);
  if (!canChange(ctx, existing)) throw forbidden();
  await query(`update report set deleted_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.id]);
  // Its views go with it: they are cuts of the report that is gone.
  const views = (await query<{ id: string }>(`update report set deleted_at = $3, updated_by = $4 where (view_of = $1 or preset_of = $1) and agency_id = $2 and deleted_at is null returning id`, [id, ctx.agency.id, now(), ctx.user.id])).map((r) => r.id);
  await query(`update report_schedule set deleted_at = $3 where agency_id = $2 and target_id = any($1::uuid[]) and deleted_at is null`, [[id, ...views], ctx.agency.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'report', recordId: id, recordLabel: existing.name, ip: ctx.ip, userAgent: ctx.userAgent });
}

export async function reportVersions(ctx: Ctx, id: string) {
  await getReport(ctx, id);
  return query(`select id, version, name, description, note, saved_by, saved_by_name, saved_at from report_version where agency_id = $1 and report_id = $2 order by version desc limit 200`, [ctx.agency.id, id]);
}

export async function reportVersion(ctx: Ctx, id: string, version: number) {
  await getReport(ctx, id);
  const rows = await query<{ name: string; description: string | null; definition: ReportDefinition; version: number }>(`select name, description, definition, version from report_version where agency_id = $1 and report_id = $2 and version = $3`, [ctx.agency.id, id, version]);
  if (!rows[0]) throw notFound('Version');
  return rows[0];
}

// ---------- Dashboards ----------

export async function listDashboards(ctx: Ctx) {
  const params: unknown[] = [ctx.agency.id];
  const visible = visibleSql(ctx, params, 'd');
  const levels = new Map((await listFolders(ctx)).map((f) => [f.id, f.level]));
  return (await said(ctx, await query<Record<string, unknown> & { folder_id: string | null }>(
    `select d.id, d.folder_id, d.name, d.description, d.visibility, d.shared_roles, d.default_roles, d.library_key, d.owner_id, u.name as owner_name, d.updated_at, jsonb_array_length(coalesce(d.definition->'widgets', '[]'::jsonb)) as widget_count,
            (select max(at) from report_recent x where x.agency_id = d.agency_id and x.kind = 'dashboard' and x.item_id = d.id) as last_used_at,
            (select count(*)::int from report_schedule s where s.agency_id = d.agency_id and s.target_id = d.id and s.deleted_at is null and not s.paused) as schedules,
            d.archived_at, d.official_at,
            exists (select 1 from report_favorite f where f.agency_id = d.agency_id and f.user_id = $2 and f.kind = 'dashboard' and f.item_id = d.id) as favorite,
            (select at from report_recent x where x.agency_id = d.agency_id and x.user_id = $2 and x.kind = 'dashboard' and x.item_id = d.id) as opened_at,
            exists (select 1 from report_home h where h.agency_id = d.agency_id and h.user_id = $2 and h.dashboard_id = d.id) as is_home,
            (select array_agg(distinct coalesce(w->'definition'->>'object', r.definition->>'object')) from jsonb_array_elements(coalesce(d.definition->'widgets', '[]'::jsonb)) w left join report r on r.id::text = w->>'reportId' and r.agency_id = d.agency_id) as objects
       from dashboard d left join "user" u on u.id = d.owner_id
      where d.agency_id = $1 and d.deleted_at is null and ${visible} order by lower(d.name)`,
    params,
  // A board over records of which this person may read none (billing, for a role without it) is not offered. One with texts only names no records and stays.
  ))).filter(({ objects, owner_id }) => { const read = (objects as Array<string | null> | null ?? []).filter((o): o is string => Boolean(o)); return owner_id === ctx.user.id || !read.length || read.some((o) => mayRead(ctx, o)); })
    .map(({ objects: _objects, ...rest }) => rest as typeof rest & Record<string, unknown>).map((d) => ({ ...d, folder_level: d.folder_id ? levels.get(d.folder_id) ?? null : 'manage' }));
}

export async function getDashboard(ctx: Ctx, id: string): Promise<DashboardRow> {
  if (!isUuid(id)) throw notFound('Dashboard');
  const rows = await query<DashboardRow>(`select * from dashboard where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agency.id]);
  if (rows[0]) rows[0].folder_level = await folderLevelOf(ctx, rows[0].folder_id);
  if (!rows[0] || !canSee(ctx, rows[0])) throw notFound('Dashboard');
  return (await said(ctx, [rows[0]]))[0]!;
}

export interface DashboardInput { name: string; description?: string | null; definition: unknown; visibility?: string; sharedRoles?: string[]; defaultRoles?: string[]; folderId?: string | null; note?: string | null }

/** What is new on a board: the reports and pictures it shows are this agency's. What stood there before is left alone, also when it was deleted since. */
async function boardOurs(ctx: Ctx, definition: unknown, before?: unknown): Promise<void> {
  const of = (d: unknown, key: 'reportId' | 'image') => ((d as { widgets?: Array<Record<string, unknown>> } | null)?.widgets ?? []).map((w) => w[key]).filter(Boolean);
  for (const [key, kind] of [['reportId', 'report'], ['image', 'dashboard_image']] as const) { const had = new Set(of(before, key)); await assertOurs(ctx.agency.id, 'definition', kind, of(definition, key).filter((x) => !had.has(x))); }
}
export async function createDashboard(ctx: Ctx, input: DashboardInput & { libraryKey?: string | null; ownerId?: string | null }): Promise<DashboardRow> {
  const sharing = checkSharing(input.visibility, input.sharedRoles); await boardOurs(ctx, input.definition);
  const defaults = checkSharing('shared', input.defaultRoles).roles;
  if (defaults.length && input.ownerId !== null && !ctx.can('setup.customize')) throw forbidden('Only people who can customize the product may set a role’s home dashboard.');
  const rows = await query<DashboardRow>(
    `insert into dashboard (agency_id, name, description, definition, visibility, shared_roles, default_roles, library_key, owner_id, created_by, created_at, updated_by, updated_at, folder_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$10,$11,$12) returning *`,
    [ctx.agency.id, input.name.trim(), input.description?.trim() || null, JSON.stringify(input.definition), sharing.visibility, sharing.roles, defaults, input.libraryKey ?? null, input.ownerId === undefined ? ctx.user.id : input.ownerId, ctx.user.id, now(), await checkFolder(ctx, input.folderId, sharing.visibility === 'shared')],
  );
  return rows[0]!;
}

export async function updateDashboard(ctx: Ctx, id: string, patch: Partial<DashboardInput>): Promise<DashboardRow> {
  const existing = await getDashboard(ctx, id);
  if (!canChange(ctx, existing)) throw forbidden('You can open this dashboard but not change it. Save a copy to make your own.'); if (patch.definition !== undefined) await boardOurs(ctx, patch.definition, existing.definition);
  const sharing = checkSharing(patch.visibility ?? existing.visibility, patch.sharedRoles ?? existing.shared_roles);
  let defaults = existing.default_roles;
  if (patch.defaultRoles !== undefined && JSON.stringify(patch.defaultRoles) !== JSON.stringify(existing.default_roles)) {
    if (!ctx.can('setup.customize')) throw forbidden('Only people who can customize the product may set a role’s home dashboard.');
    defaults = checkSharing('shared', patch.defaultRoles).roles;
    if (defaults.length && sharing.visibility !== 'shared') throw badRequest('Share the dashboard before making it a role’s home dashboard.');
  }
  const folderId = patch.folderId === undefined && sharing.visibility === existing.visibility ? existing.folder_id : await checkFolder(ctx, patch.folderId === undefined ? existing.folder_id : patch.folderId, sharing.visibility === 'shared');
  if (existing.run_as && patch.definition !== undefined) { const { oneReaderProblem } = await import('./widgets.js'); const problem = await oneReaderProblem(ctx, patch.definition as DashboardDefinition); if (problem) throw badRequest(`This dashboard shows everybody the numbers of one person. ${problem}`); }
  const name = patch.name?.trim() || existing.name; const changed = patch.definition !== undefined && JSON.stringify(patch.definition) !== JSON.stringify(existing.definition); const version = changed || name !== existing.name ? existing.version + 1 : existing.version; const at = now();
  const rows = await transaction(async (q) => {
    // A role has one home dashboard: taking a role here removes it from the others.
    if (defaults.length) await q(`update dashboard set default_roles = array(select unnest(default_roles) except select unnest($3::text[])) where agency_id = $1 and id <> $2 and default_roles && $3::text[]`, [ctx.agency.id, id, defaults]);
    return q<DashboardRow>(
      `update dashboard set name = $3, description = $4, definition = $5, visibility = $6, shared_roles = $7, default_roles = $8, updated_by = $9, updated_at = $10, official_at = case when $11 then null else official_at end, folder_id = $12, version = $13 where id = $1 and agency_id = $2 returning *`,
      [id, ctx.agency.id, name, patch.description === undefined ? existing.description : patch.description?.trim() || null, JSON.stringify(patch.definition ?? existing.definition), sharing.visibility, sharing.roles, defaults, ctx.user.id, at, changed, folderId, version],
    );
  });
  if (version !== existing.version) {
    const keep = (v: number, row: Pick<DashboardRow, 'name' | 'description' | 'definition'>, note: string | null, by: string | null, byName: string, when: Date | string) => query(`insert into dashboard_version (agency_id, dashboard_id, version, name, description, definition, note, saved_by, saved_by_name, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`, [ctx.agency.id, id, v, row.name, row.description, JSON.stringify(row.definition), note, by, byName, when]);
    // The version before this one, where it was never kept: a new dashboard, or one from before versions were.
    const [before] = await query<{ name: string | null }>(`select (select name from "user" where id = $1) as name`, [existing.updated_by]); await keep(existing.version, existing, null, existing.updated_by, existing.library_key && existing.version === 1 ? 'SupportSync' : before?.name ?? 'SupportSync', existing.updated_at);
    await keep(version, rows[0]!, patch.note?.trim() || null, ctx.user.id, ctx.user.name, at);
  }
  return rows[0]!;
}

export async function deleteDashboard(ctx: Ctx, id: string): Promise<void> {
  const existing = await getDashboard(ctx, id);
  if (!canChange(ctx, existing)) throw forbidden();
  await query(`update dashboard set deleted_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.id]);
  await query(`delete from report_home where agency_id = $1 and dashboard_id = $2`, [ctx.agency.id, id]);
  await query(`update report_schedule set deleted_at = $3 where agency_id = $2 and target_id = $1 and deleted_at is null`, [id, ctx.agency.id, now()]);
}

/** The dashboard a person lands on: the one they pinned, else their role's. */
export async function homeDashboard(ctx: Ctx): Promise<DashboardRow | null> {
  const params: unknown[] = [ctx.agency.id];
  const visible = visibleSql(ctx, params, 'd'); params.push([ctx.role.key, ctx.role.based_on].filter(Boolean));
  const rows = await query<DashboardRow & { rank: number }>(
    `select d.*, case when h.dashboard_id is not null then 0 when d.default_roles && $${params.length}::text[] then 1 when d.library_key = 'home_general' then 2 else 3 end as rank
       from dashboard d left join report_home h on h.agency_id = d.agency_id and h.dashboard_id = d.id and h.user_id = $2
      where d.agency_id = $1 and d.deleted_at is null and d.archived_at is null and ${visible} order by rank, d.created_at limit 1`,
    params,
  );
  // The general overview is nobody's home: roles without a dashboard of their own work from what waits for them (home/waiting.ts), and so does the privacy officer.
  const board = rows[0]; if (!board || board.rank > 1 || (board.rank === 1 && board.library_key === 'home_executive' && hasRole(ctx, 'privacy_officer'))) return null;
  return (await said(ctx, [board]))[0]!;
}

export async function pinHome(ctx: Ctx, dashboardId: string | null): Promise<void> {
  if (!dashboardId) { await query(`delete from report_home where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]); return; }
  await getDashboard(ctx, dashboardId);
  await query(`insert into report_home (agency_id, user_id, dashboard_id) values ($1,$2,$3) on conflict (agency_id, user_id) do update set dashboard_id = excluded.dashboard_id`, [ctx.agency.id, ctx.user.id, dashboardId]);
}

// ---------- Favorites and recently opened ----------

export async function setFavorite(ctx: Ctx, kind: 'report' | 'dashboard', id: string, on: boolean): Promise<void> {
  if (on) await query(`insert into report_favorite (agency_id, user_id, kind, item_id, created_at) values ($1,$2,$3,$4,$5) on conflict do nothing`, [ctx.agency.id, ctx.user.id, kind, id, now()]);
  else await query(`delete from report_favorite where agency_id = $1 and user_id = $2 and kind = $3 and item_id = $4`, [ctx.agency.id, ctx.user.id, kind, id]);
}

export async function touchRecent(ctx: Ctx, kind: 'report' | 'dashboard', id: string): Promise<void> {
  await query(`insert into report_recent (agency_id, user_id, kind, item_id, at) values ($1,$2,$3,$4,$5) on conflict (agency_id, user_id, kind, item_id) do update set at = excluded.at`, [ctx.agency.id, ctx.user.id, kind, id, now()]);
}

// ---------- Acting as a person (scheduled runs) ----------

/** The access a person has in an agency, built the same way as for a signed-in request. Null when they are no longer active there. */
export async function ctxForUser(agencyId: string, userId: string): Promise<Ctx | null> {
  const rows = await query<Record<string, unknown>>(
    `select u.id as u_id, u.name as u_name, u.email as u_email, m.id as m_id, m.role_id, m.team_id, m.title, m.credentials, m.preferences, r.key as r_key, r.name as r_name, r.record_access, r.permissions, r.based_on, ${MORE_ROLES}, ${OWN_MEMBERS}, ${WITHIN_SQL}, row_to_json(a) as agency
       from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id join agency a on a.id = m.agency_id
      where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and (m.access_ends_on is null or m.access_ends_on >= agency_day(m.agency_id, now())) limit 1`,
    [agencyId, userId],
  );
  const row = rows[0];
  if (!row) return null;
  const agency = row.agency as AgencyRow;
  if (agency.status !== 'active') return null; const all = rolesOfRow(row, agency.timezone);
  // Nothing runs in our own sales for somebody who no longer works in it.
  if (isCompanyAgency(agency) && !(await (await import('../platform-console/sales/door.js')).onlySales([{ id: userId }])).length) return null;
  const held = heldPermissions(agency, all.permissions); const withheld = held.withheld;
  const { permissions } = await (await import('../workforce/clearance.js')).accessAfterClearance(agency, userId, held.permissions);
  return {
    user: { id: row.u_id as string, name: row.u_name as string, email: row.u_email as string },
    agency,
    membership: { id: row.m_id as string, role_id: row.role_id as string, team_id: row.team_id as string | null, title: row.title as string | null, credentials: row.credentials as string | null, preferences: (row.preferences ?? {}) as Record<string, unknown> },
    role: roleOfRow(row, all), ownMembers: (row.own_members ?? []) as string[], within: (row.within ?? null) as Ctx['within'],
    permissions, withheld,
    can: (permission) => permissions.has(permission),
    ip: 'scheduled',
    userAgent: 'SupportSync scheduled reports',
  };
}

// ---------- Email outbox and in-app notices ----------

let outboxColumns: Set<string> | null = null;
/** Queues an email. Sending is the messaging module's job; this only adds a row with status "queued". */
export async function queueEmail(input: { agencyId: string; to: string; subject: string; body: Mail; relatedId?: string | null; createdBy?: string | null; meta?: Record<string, unknown> }): Promise<void> {
  if (!outboxColumns) {
    const rows = await query<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'outbox_message'`);
    outboxColumns = new Set(rows.map((r) => r.column_name));
  }
  const has = (name: string) => outboxColumns!.has(name);
  const values: Record<string, unknown> = { agency_id: input.agencyId, channel: 'email', subject: input.subject, body: mailText(input.body), status: 'queued', created_at: now() };
  values[has('to_address') ? 'to_address' : '"to"'] = input.to;
  if (has('to_address') && has('to')) values['"to"'] = input.to;
  if (has('related_object')) values.related_object = 'report_run';
  if (has('related_id')) values.related_id = input.relatedId ?? null;
  if (has('created_by')) values.created_by = input.createdBy ?? null;
  if (has('kind')) values.kind = 'report_delivery';
  if (has('meta')) values.meta = JSON.stringify({ ...input.meta, mail: input.body });
  const names = Object.keys(values);
  await query(`insert into outbox_message (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(values));
}

export async function notify(agencyId: string, userId: string, title: string, body: string | null, link: string | null, kind = 'report'): Promise<void> {
  await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,$3,$4,$5,$6,$7)`, [agencyId, userId, kind, await inOwnWords(agencyId, title), body && (await inOwnWords(agencyId, body)), link, now()]);
}
