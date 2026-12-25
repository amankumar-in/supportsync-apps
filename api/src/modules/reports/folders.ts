// Folders of reports and dashboards, and who gets into each. Precedent: Looker folders (view, or manage access and edit) and Salesforce report folders (view, edit, manage).
//   access is empty   Everybody who reads reports sees the folder, everybody who builds reports works in it.
//   access is set     Only the roles, teams and people named get in, each with one of three levels. People who manage roles always do.
//   owner_id is set   The private folder of one person. Nobody else gets in, whatever their role.
// A folder never shows anybody more than their role: whoever opens a report in it still sees their own records only.
import { heldKeys } from '../../platform/by-role.js';
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { inOwnWords } from '../../platform/engine.js';

export const LEVELS = ['view', 'edit', 'manage'] as const;
export type FolderLevel = (typeof LEVELS)[number];
export interface FolderAccess { everyone?: FolderLevel; roles?: Record<string, FolderLevel>; teams?: Record<string, FolderLevel>; users?: Record<string, FolderLevel> }
export interface FolderRow { id: string; name: string; parent_id: string | null; position: number; owner_id: string | null; access: FolderAccess | null; wider: FolderAccess | null; created_by: string | null; library_key?: string | null }

export const FOLDER_DDL = [
  `alter table report_folder add column if not exists owner_id text`, `alter table report_folder add column if not exists access jsonb`,
  // The name a ready-made folder came with, so that a renamed one still receives new ready-made reports.
  `alter table report_folder add column if not exists library_key text`,
  `create unique index if not exists report_folder_private_idx on report_folder (agency_id, owner_id) where owner_id is not null`,
];

const PRIVATE_NAME = 'My private folder';
const best = (levels: Array<FolderLevel | undefined>): FolderLevel | null => LEVELS.reduce<FolderLevel | null>((top, level) => (levels.includes(level) ? level : top), null);

/** What this person may do in a folder. Null: it is closed to them. A folder inside another one follows that one until it has its own access. */
export function levelIn(ctx: Ctx, folder: Pick<FolderRow, 'owner_id' | 'access' | 'wider'>): FolderLevel | null {
  if (folder.owner_id) return folder.owner_id === ctx.user.id ? 'edit' : null;
  if (ctx.can('setup.roles')) return 'manage';
  const a = folder.access ?? folder.wider; if (!a) return 'manage';
  return best([a.everyone, ...heldKeys(ctx).map((k) => a.roles?.[k]), a.users?.[ctx.user.id], ctx.membership.team_id ? a.teams?.[ctx.membership.team_id] : undefined]);
}

/** The same question for a list: the item stands in no folder, or in one this person gets into. */
export function folderOpenSql(ctx: Ctx, params: unknown[], alias: string): string {
  params.push(ctx.user.id, heldKeys(ctx), ctx.membership.team_id ?? '', ctx.can('setup.roles')); const n = params.length; const [user, role, team, all] = [`$${n - 3}::text`, `$${n - 2}::text[]`, `$${n - 1}::text`, `$${n}::boolean`];
  return `(${alias}.folder_id is null or exists (select 1 from report_folder fo left join report_folder up on up.id = fo.parent_id and up.agency_id = fo.agency_id cross join lateral (select coalesce(fo.access, up.access) as a) x
     where fo.id = ${alias}.folder_id and fo.agency_id = ${alias}.agency_id and case when fo.owner_id is not null then fo.owner_id = ${user} else ${all} or x.a is null or x.a ? 'everyone' or x.a->'roles' ?| ${role} or x.a->'users' ? ${user} or x.a->'teams' ? ${team} end))`;
}

const SELECT = `select f.id, f.name, f.parent_id, f.position, f.owner_id, f.access, p.access as wider, f.created_by, f.library_key from report_folder f left join report_folder p on p.id = f.parent_id and p.agency_id = f.agency_id where f.agency_id = $1`;
async function folderRow(ctx: Ctx, id: string): Promise<FolderRow | undefined> { return isUuid(id) ? (await query<FolderRow>(`${SELECT} and f.id = $2`, [ctx.agency.id, id]))[0] : undefined; }
/** The level on the folder an item stands in; without a folder nothing is limited. */
export async function folderLevelOf(ctx: Ctx, folderId: string | null): Promise<FolderLevel | null> { if (!folderId) return 'manage'; const row = await folderRow(ctx, folderId); return row ? levelIn(ctx, row) : 'manage'; }

export interface FolderView { id: string; name: string; parent_id: string | null; position: number; private: boolean; limited: boolean; level: FolderLevel; access?: FolderAccess | null }
/** The folders this person gets into, their private one first. Who else gets in is told only to those who manage it. */
export async function listFolders(ctx: Ctx): Promise<FolderView[]> {
  if (ctx.can('reports.build')) await query(`insert into report_folder (agency_id, name, position, owner_id, created_by, created_at) values ($1, $2, -1, $3, $3, $4) on conflict do nothing`, [ctx.agency.id, PRIVATE_NAME, ctx.user.id, now()]);
  const rows = await query<FolderRow>(`${SELECT} order by f.owner_id is null, f.position, lower(f.name)`, [ctx.agency.id]);
  const folders = rows.flatMap((f) => { const level = levelIn(ctx, f); return level ? [{ id: f.id, name: f.name, standard: f.name === f.library_key, parent_id: f.parent_id, position: f.position, private: Boolean(f.owner_id), limited: Boolean(f.access ?? f.wider), level, ...(level === 'manage' ? { access: f.access } : {}) }] : []; });
  // A folder that still has the name it came with says it in the agency's own words.
  return Promise.all(folders.map(async ({ standard, ...f }) => (standard ? { ...f, name: await inOwnWords(ctx.agency.id, f.name) } : f)));
}

/** The folder something is put into. What stands in a private folder is for its owner alone. */
export async function checkFolder(ctx: Ctx, folderId: string | null | undefined, shared: boolean): Promise<string | null> {
  if (!folderId) return null;
  const row = await folderRow(ctx, folderId); const level = row && levelIn(ctx, row); if (!row || !level) throw badRequest('That folder no longer exists.');
  if (level === 'view') throw forbidden('You can open this folder but not change what is in it.');
  if (row.owner_id && shared) throw badRequest('What is in your private folder is only for you. Choose another folder to share it.');
  return folderId;
}

async function managed(ctx: Ctx, id: string): Promise<FolderRow> {
  const row = await folderRow(ctx, id); const level = row && levelIn(ctx, row); if (!row || !level) throw notFound('Folder');
  if (row.owner_id) throw badRequest('Your private folder stays as it is.'); if (level !== 'manage') throw forbidden('Only people who manage this folder can change it.');
  return row;
}

export async function saveFolder(ctx: Ctx, id: string | null, input: { name: string; parentId?: string | null }) {
  const name = input.name.trim(); if (!name) throw badRequest('Give the folder a name.');
  const was = id ? await managed(ctx, id) : null; let parentId = was?.parent_id ?? null;
  if (input.parentId !== undefined) {
    parentId = input.parentId; if (id && parentId === id) throw badRequest('A folder cannot be inside itself.');
    if (parentId) { const over = await managed(ctx, parentId); if (over.parent_id || (id && (await query(`select 1 from report_folder where agency_id = $1 and parent_id = $2`, [ctx.agency.id, id])).length)) throw badRequest('Folders go one level deep.'); }
  }
  const back = 'returning id, name, parent_id, position';
  if (id) return (await query(`update report_folder set name = $3, parent_id = $4, library_key = coalesce(library_key, name) where id = $1 and agency_id = $2 ${back}`, [id, ctx.agency.id, name, parentId]))[0];
  return (await query(`insert into report_folder (agency_id, name, parent_id, created_by, created_at) values ($1,$2,$3,$4,$5) ${back}`, [ctx.agency.id, name, parentId, ctx.user.id, now()]))[0];
}

export async function deleteFolder(ctx: Ctx, id: string): Promise<void> {
  const row = await managed(ctx, id);
  // Without its folder a report would be open to everybody again.
  if (row.access ?? row.wider) {
    const [held] = await query(`select 1 from report where agency_id = $1 and folder_id = $2 and deleted_at is null union all select 1 from dashboard where agency_id = $1 and folder_id = $2 and deleted_at is null union all select 1 from report_folder where agency_id = $1 and parent_id = $2 limit 1`, [ctx.agency.id, id]);
    if (held) throw badRequest('This folder is only open to some people. Move what is in it to another folder first.');
  }
  await transaction(async (q) => {
    for (const table of ['report', 'dashboard']) await q(`update ${table} set folder_id = null where agency_id = $1 and folder_id = $2`, [ctx.agency.id, id]);
    await q(`update report_folder set parent_id = null where agency_id = $1 and parent_id = $2`, [ctx.agency.id, id]);
    await q(`delete from report_folder where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  });
}

const level = z.enum(LEVELS); const named = z.array(z.object({ id: z.string().min(1).max(80).describe('Role key, team ID or user ID.'), level: level.describe('view: open what is in it. edit: also change it and add to it. manage: also rename it and decide who gets in.') })).max(200);
defineAction({
  name: 'set_report_folder_access', title: 'Choose who gets into a report folder', effect: 'final', permission: ['reports.build'],
  description: 'Limits a folder of reports and dashboards to roles, teams and people, each with view, edit or manage, or opens it to everybody again. Nobody sees more records than their role allows because of it.',
  input: z.object({ id: z.string().uuid().describe('The folder.'), open: z.boolean().describe('True: everybody who reads reports gets in, as before. The lists below are then ignored.'), roles: named.default([]).describe('Roles that get in.'), teams: named.default([]).describe('Teams that get in.'), users: named.default([]).describe('Single people who get in.') }),
  run: async (ctx, i) => {
    const row = await managed(ctx, i.id); const of = (list: typeof i.roles) => Object.fromEntries(list.map((x) => [x.id, x.level]));
    const access: FolderAccess | null = i.open ? null : { roles: of(i.roles), teams: of(i.teams), users: of(i.users) };
    if (access) {
      const agency = ctx.agency.id; const all = async (sql: string, ids: string[], what: string) => { if (ids.length && (await query(sql, [agency, ids])).length !== ids.length) throw badRequest(`Choose from the agency’s ${what}.`); };
      await all(`select key from role where agency_id = $1 and key = any($2::text[])`, Object.keys(access.roles!), 'roles'); await all(`select id from team where agency_id = $1 and id::text = any($2::text[])`, Object.keys(access.teams!), 'teams');
      await all(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, Object.keys(access.users!), 'staff');
      // Whoever limits a folder does not lock themselves out of it.
      if (levelIn(ctx, { owner_id: null, access, wider: null }) !== 'manage') access.users![ctx.user.id] = 'manage';
    }
    await query(`update report_folder set access = $3 where id = $1 and agency_id = $2`, [row.id, ctx.agency.id, access ? JSON.stringify(access) : null]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'report_folder', recordId: row.id, recordLabel: row.name, summary: access ? `Limited the folder “${row.name}” to ${Object.keys(access.roles!).length} roles, ${Object.keys(access.teams!).length} teams and ${Object.keys(access.users!).length} people` : `Opened the folder “${row.name}” to everybody`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  },
});
