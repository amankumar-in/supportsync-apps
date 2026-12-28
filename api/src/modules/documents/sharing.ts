import { saveTagged, tagged } from '../../lib/tagged-pdf.js';
import { button, mailIn, small } from '../messaging/mail.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
// Sharing files and folders, as Google Drive and Box do it: people, roles and teams with a level; rights that flow down
// folders and can be limited; access requests; ownership; links for outside people; and sends outside the agency, which
// for a member's document are also a disclosure.
import { keepRefusal, part2Notice, part2Page } from '../compliance/disclosures.js';
import { amendmentPdf, amendmentsOf } from '../compliance/amendment-text.js';
import { joinPdfs } from './sign-pages.js';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { taggedProblem } from '../platform-console/processors.js';
import { getObject } from '../../platform/registry.js';
import { canDiscloseMany, logDisclosure, namesItsTags } from '../clinical/consents.js';
import { disclosureCategories, type DisclosureCategory } from '../clinical/rules.js';
import { closeTask, createTask } from '../clinical/common.js';
import { notifyUsers } from '../scheduling/notify.js';
import { assertLevel, atLeast, fileLevel, withinFolder, folderAccess, FOLDER_LEVELS, LEVELS, LEVEL_WORDS, type Level, type WhoType } from './access.js';
import { allFolders, assertRecordAccess, assertTakesAway, getDocument, linkDocument, logAccess, updateDocument, type DocumentRow } from './files.js';
import { refuseHelper } from './said-alone.js';
import { internal } from './internal.js';
import { count } from '../../lib/words.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { queueOutbox } from '../scheduling/tables.js';
import { librarySettings, mayInvite } from './library-settings.js';
import { readBlob } from './storage.js';

export interface Target { type: 'file' | 'folder'; id: string }

/** The file or folder, if the person can see it, with their level on it and a name to show. */
export async function openTarget(ctx: Ctx, target: Target): Promise<{ level: Level; name: string; ownerId: string | null; memberId: string | null; limited: boolean; doc?: DocumentRow }> {
  const folders = await allFolders(ctx.agency.id);
  if (target.type === 'folder') {
    const folder = folders.find((f) => f.id === target.id);
    const access = folderAccess(ctx, folders, target.id);
    if (!folder || access.level === null) throw notFound('Folder');
    return { level: access.level, name: folder.name, ownerId: folder.created_by, memberId: null, limited: access.limited };
  }
  const doc = await getDocument(ctx, target.id);
  return { level: await fileLevel(ctx, folders, doc), name: doc.name, ownerId: doc.owner_id ?? doc.created_by, memberId: doc.member_id, limited: folderAccess(ctx, folders, doc.folder_id).limited, doc };
}

/** Sharing is for managers of the item; in an unlimited place every editor shares, as in Drive. */
async function assertMayShare(ctx: Ctx, target: Target) {
  if (!ctx.can(target.type === 'file' ? 'document.edit' : 'document_folder.edit')) throw forbidden('Your role does not allow you to share documents.');
  const item = await openTarget(ctx, target);
  assertLevel(item.level, item.limited ? 'manager' : 'editor', item.name);
  return item;
}

const WHO_SQL: Record<Exclude<WhoType, 'agency'>, string> = {
  user: `select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`,
  role: `select 1 from role where agency_id = $1 and id::text = $2`,
  team: `select 1 from team where agency_id = $1 and id::text = $2`,
};

export async function setGrant(ctx: Ctx, target: Target, who: { type: WhoType; id: string }, level: Level | null, quiet = false): Promise<void> {
  const item = await assertMayShare(ctx, target);
  if (who.type !== 'agency' && !(await query(WHO_SQL[who.type], [ctx.agency.id, who.id])).length) throw fieldError('who_id', 'Choose a person, role, or team in this agency.');
  if (level && FOLDER_LEVELS.includes(level) && target.type === 'file') throw fieldError('level', 'Uploader access is for folders. Choose another level for a document.');
  if (level === 'uploader' && !item.limited) throw fieldError('level', 'Everyone can already see this folder. Limit it to the people listed first, then add an uploader.');
  const whoId = who.type === 'agency' ? ctx.agency.id : who.id;
  if (level === null) await query(`delete from doc_grant where agency_id = $1 and target_type = $2 and target_id = $3 and who_type = $4 and who_id = $5`, [ctx.agency.id, target.type, target.id, who.type, whoId]);
  else await query(
    `insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (target_type, target_id, who_type, who_id) do update set level = excluded.level, created_by = excluded.created_by, created_at = excluded.created_at`,
    [ctx.agency.id, target.type, target.id, who.type, whoId, level, ctx.user.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_share', object: target.type === 'file' ? 'document' : 'document_folder', recordId: target.id, recordLabel: item.name, summary: level ? `Shared as ${LEVEL_WORDS[level]}` : 'Removed access', ip: ctx.ip, userAgent: ctx.userAgent });
  // The notice names no file and no member: the link opens it for the person it was shared with.
  if (level && !quiet && who.type === 'user' && who.id !== ctx.user.id) await notifyUsers(ctx.agency.id, [who.id], { kind: 'action', title: `${ctx.user.name} shared a ${target.type === 'file' ? 'document' : 'folder'} with you`, link: target.type === 'file' ? `/documents?doc=${target.id}` : `/documents?folder=${target.id}` });
}

/** The folder access one person has by name, given to another. */
export async function copyFolderAccess(ctx: Ctx, from: string, to: string, folderId: string | null): Promise<{ folders: string[] }> {
  if (!ctx.can('setup.customize')) throw forbidden('Only an administrator can copy folder access.');
  if (from === to) throw fieldError('to_user_id', 'Choose two different people.');
  if (!(await query(WHO_SQL.user, [ctx.agency.id, to])).length) throw fieldError('to_user_id', 'Choose an active staff member.');
  const folders = await allFolders(ctx.agency.id);
  const inside = folderId ? withinFolder(folders, folderId) : null;
  const done: string[] = [];
  for (const f of folders) {
    if (inside && !inside.has(f.id)) continue;
    const has = (id: string) => (f.grants ?? []).find((g) => g.who_type === 'user' && g.who_id === id)?.level ?? null;
    const give = has(from); const holds = has(to);
    if (!give || (holds && atLeast(holds, give))) continue;
    await setGrant(ctx, { type: 'folder', id: f.id }, { type: 'user', id: to }, give, true);
    done.push(f.name);
  }
  if (done.length) await notifyUsers(ctx.agency.id, [to], { kind: 'action', title: `${ctx.user.name} shared ${count(done.length, 'folder')} with you`, link: '/documents?view=folder' });
  return { folders: done };
}

export async function limitFolder(ctx: Ctx, folderId: string, restricted: boolean): Promise<void> {
  if (!ctx.can('setup.customize') && !ctx.can('document_folder.edit')) throw forbidden();
  const item = await openTarget(ctx, { type: 'folder', id: folderId });
  assertLevel(item.level, 'manager', item.name);
  await query(`update o_document_folder set restricted = $3, updated_at = $4, updated_by = $5 where id = $1 and agency_id = $2`, [folderId, ctx.agency.id, restricted, now(), ctx.user.id]);
  // Whoever limits a folder stays its manager, so a folder is never left to nobody but an administrator.
  if (restricted) await query(`insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level, created_by) values ($1,'folder',$2,'user',$3,'manager',$3) on conflict (target_type, target_id, who_type, who_id) do update set level = 'manager'`, [ctx.agency.id, folderId, ctx.user.id]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_share', object: 'document_folder', recordId: folderId, recordLabel: item.name, summary: restricted ? 'Restricted folder access to shared users' : 'Removed the limit on the folder', ip: ctx.ip, userAgent: ctx.userAgent });
}

/** Folder limits written the earlier way (allowed roles and people) become limited folders with grants. Runs at start, once per folder. */
export async function moveFolderLimits(): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; allowed_roles: unknown; allowed_users: unknown }>(
    `select id, agency_id, allowed_roles, allowed_users from o_document_folder where coalesce(jsonb_array_length(case when jsonb_typeof(allowed_roles) = 'array' then allowed_roles end), 0) + coalesce(jsonb_array_length(case when jsonb_typeof(allowed_users) = 'array' then allowed_users end), 0) > 0`);
  for (const folder of rows) await inAgency(folder.agency_id, async () => {
    const people = [...(Array.isArray(folder.allowed_roles) ? folder.allowed_roles : []).map((id) => ['role', String(id)]), ...(Array.isArray(folder.allowed_users) ? folder.allowed_users : []).map((id) => ['user', String(id)])];
    for (const [type, id] of people) await query(`insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level, created_by) values ($1,'folder',$2,$3,$4,'editor','system') on conflict do nothing`, [folder.agency_id, folder.id, type, id]);
    await query(`update o_document_folder set restricted = true, allowed_roles = null, allowed_users = null where id = $1`, [folder.id]);
  });
  return rows.length;
}

/** Everyone and every link with access: the "who has access" panel. */
export async function accessList(ctx: Ctx, target: Target) {
  const item = await openTarget(ctx, target);
  const names = `case g.who_type when 'user' then (select name from "user" u where u.id = g.who_id) when 'role' then (select name from role r where r.id::text = g.who_id) when 'team' then (select name from team t where t.id::text = g.who_id) else 'Everyone in the agency' end`;
  const direct = await query<{ who_type: WhoType; who_id: string; level: Level; name: string | null }>(`select g.who_type, g.who_id, g.level, ${names} as name from doc_grant g where g.agency_id = $1 and g.target_type = $2 and g.target_id = $3 order by g.created_at`, [ctx.agency.id, target.type, target.id]);
  const folders = await allFolders(ctx.agency.id);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: string[] = [];
  let limitedBy: string | null = null;
  for (let at = byId.get(target.type === 'folder' ? target.id : item.doc?.folder_id ?? ''), depth = 0; at && depth < 50; at = at.parent_id ? byId.get(at.parent_id) : undefined, depth++) {
    if (at.id !== target.id) chain.push(at.id);
    if (at.restricted) { limitedBy = at.id; break; }
  }
  const inherited = chain.length ? await query<{ who_type: WhoType; who_id: string; level: Level; name: string | null; folder_id: string; folder: string }>(
    `select g.who_type, g.who_id, g.level, ${names} as name, f.id as folder_id, f.name as folder from doc_grant g join o_document_folder f on f.id = g.target_id where g.agency_id = $1 and g.target_type = 'folder' and g.target_id = any($2::uuid[])`, [ctx.agency.id, chain]) : [];
  const [owner] = item.ownerId ? await query<{ name: string }>(`select name from "user" where id = $1`, [item.ownerId]) : [];
  const mayShare = ctx.can(target.type === 'file' ? 'document.edit' : 'document_folder.edit') && (item.level === 'manager' || (!item.limited && item.level === 'editor'));
  const links = mayShare ? await query(`select l.id, l.audience, (select coalesce(json_agg(json_build_object('email', g.email, 'opens', g.opens, 'last_opened_at', g.last_opened_at) order by g.email), '[]') from doc_link_guest g where g.link_id = l.id) as guests, kind, title, expires_at, no_download, watermark, password_hash is not null as has_password, opens, uploads, created_at from doc_public_link l where l.agency_id = $1 and target_type = $2 and target_id = $3 and revoked_at is null and expires_at > $4 order by created_at desc`, [ctx.agency.id, target.type, target.id, now()]) : [];
  const requests = mayShare ? await query(`select q.id, q.user_id, u.name, q.note, q.created_at from doc_access_request q join "user" u on u.id = q.user_id where q.agency_id = $1 and q.target_type = $2 and q.target_id = $3 and q.status = 'pending' order by q.created_at`, [ctx.agency.id, target.type, target.id]) : [];
  return { also: await alsoOpen(ctx, target, item, limitedBy, byId), name: item.name, level: item.level, may_share: mayShare, owner: item.ownerId ? { id: item.ownerId, name: owner?.name ?? 'Unknown' } : null, restricted: target.type === 'folder' ? Boolean(byId.get(target.id)?.restricted) : Boolean(limitedBy), about_member: Boolean(item.memberId), direct, inherited, links, requests };
}

/** Who opens it without being named above. A list of grants alone said "only its owner" of a file that every member of staff opens. */
async function alsoOpen(ctx: Ctx, target: Target, item: { doc?: DocumentRow }, limitedBy: string | null, byId: Map<string, { name: string; parent_id: string | null }>): Promise<string[]> {
  const doc = item.doc;
  let top = byId.get(target.type === 'folder' ? target.id : doc?.folder_id ?? '');
  while (top?.parent_id && byId.get(top.parent_id)) top = byId.get(top.parent_id);
  const links = doc ? await query<{ object: string }>(`select distinct object from doc_link where agency_id = $1 and document_id = $2`, [ctx.agency.id, doc.id]) : [];
  if (doc?.sensitive_tags && (doc.sensitive_tags as string[]).length) return ['It is a restricted record. Only people approved for its tag can open it, whatever is listed here.'];
  if (doc?.member_id || links.some((l) => l.object === 'member')) return ['This is in the member’s record, so staff with access to that record can also open it.'];
  if (links.length) return ['Staff who can open the record it is attached to can also open it.'];
  if (limitedBy) return [];
  const [narrowed] = doc?.category ? await query(`select 1 from doc_category_access where agency_id = $1 and category = $2 limit 1`, [ctx.agency.id, doc.category]) : [];
  if (narrowed) return ['Its category is closed to some staff. Only those allowed for the category can open it.'];
  const because = top ? `it is in ${top.name}, which is not limited` : 'it is a shared document of the agency';
  return [`Everybody at ${ctx.agency.name} who can see documents can open ${target.type === 'file' ? 'this' : 'this folder'}, because ${because}.`];
}

// ---------- Access requests ----------

/** Asked from a link to something the person cannot open. The answer is the same whether or not it exists, so a link tells nothing. */
export async function requestAccess(ctx: Ctx, target: Target, note: string | null): Promise<void> {
  const table = target.type === 'file' ? 'o_document' : 'o_document_folder';
  const [item] = await query<{ owner: string | null }>(`select coalesce(${target.type === 'file' ? 'owner_id, ' : ''}created_by) as owner from ${table} where id = $1 and agency_id = $2 and deleted_at is null`, [target.id, ctx.agency.id]);
  if (!item) return;
  const fresh = await query<{ id: string }>(`insert into doc_access_request (agency_id, target_type, target_id, user_id, note, created_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id`, [ctx.agency.id, target.type, target.id, ctx.user.id, note, now()]);
  if (!fresh.length) return;
  const managers = await query<{ who_id: string }>(`select who_id from doc_grant where agency_id = $1 and target_type = $2 and target_id = $3 and who_type = 'user' and level = 'manager'`, [ctx.agency.id, target.type, target.id]);
  const ask = [...new Set([item.owner, ...managers.map((m) => m.who_id)].filter((x): x is string => Boolean(x) && x !== ctx.user.id))];
  const link = `/documents?request=${fresh[0]!.id}`;
  await notifyUsers(ctx.agency.id, ask, { kind: 'action', title: `${ctx.user.name} asks for access to a ${target.type === 'file' ? 'document' : 'folder'}`, link });
  if (ask[0]) await createTask(ctx, { subject: `Answer ${ctx.user.name}’s request for document access`, assignee_id: ask[0], source: 'Documents', source_key: `document_access:${fresh[0]!.id}` });
}

export async function getAccessRequest(ctx: Ctx, id: string) {
  const [row] = await query<{ id: string; target_type: 'file' | 'folder'; target_id: string; user_id: string; name: string; note: string | null; status: string }>(`select q.id, q.target_type, q.target_id, q.user_id, u.name, q.note, q.status from doc_access_request q join "user" u on u.id = q.user_id where q.id = $1 and q.agency_id = $2`, [id, ctx.agency.id]);
  if (!row) throw notFound('Request');
  const item = await assertMayShare(ctx, { type: row.target_type, id: row.target_id });
  return { ...row, item_name: item.name };
}

export async function decideAccess(ctx: Ctx, id: string, level: Level | null): Promise<void> {
  const request = await getAccessRequest(ctx, id);
  if (request.status !== 'pending') throw badRequest('This request was already answered.');
  if (level) await setGrant(ctx, { type: request.target_type, id: request.target_id }, { type: 'user', id: request.user_id }, level);
  else await notifyUsers(ctx.agency.id, [request.user_id], { kind: 'action', title: `${ctx.user.name} declined your request for document access`, link: '/documents' });
  await query(`update doc_access_request set status = $3, decided_by = $4, decided_at = $5 where id = $1 and agency_id = $2`, [id, ctx.agency.id, level ? 'approved' : 'declined', ctx.user.id, now()]);
  await closeTask(ctx, `document_access:${id}`);
}

export async function transferOwnership(ctx: Ctx, documentId: string, userId: string): Promise<void> {
  const item = await openTarget(ctx, { type: 'file', id: documentId });
  if (item.ownerId !== ctx.user.id && !ctx.can('setup.customize')) throw forbidden('Only the owner or an administrator can transfer this document.');
  if (!(await query(WHO_SQL.user, [ctx.agency.id, userId])).length) throw fieldError('user_id', 'Owner is required.');
  await updateDocument(ctx, documentId, { owner_id: userId });
  // The earlier owner keeps editing it, as in Drive.
  if (item.ownerId && item.ownerId !== userId) await query(`insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level, created_by) values ($1,'file',$2,'user',$3,'editor',$4) on conflict (target_type, target_id, who_type, who_id) do nothing`, [ctx.agency.id, documentId, item.ownerId, ctx.user.id]);
  await logAccess(ctx, item.doc!, 'share', 'Ownership transferred');
  if (userId !== ctx.user.id) await notifyUsers(ctx.agency.id, [userId], { kind: 'action', title: `${ctx.user.name} made you the owner of a document`, link: `/documents?doc=${documentId}` });
}

// ---------- Links for people outside ----------

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const hashPassword = (password: string) => { const salt = randomBytes(16); return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`; };
export const passwordMatches = (password: string, stored: string) => { const [salt, hash] = stored.split(':'); return timingSafeEqual(scryptSync(password, Buffer.from(salt!, 'hex'), 32), Buffer.from(hash!, 'hex')); };

export interface LinkInput { kind: 'view' | 'request'; target: { type: 'file' | 'folder' | 'member'; id: string }; title?: string | null; days: number; password?: string | null; noDownload?: boolean; watermark?: boolean; /** The people it is for. Left out, anyone who has the link opens it. */ emails?: string[]; /** The to-do of the member that the file answers. */ todoId?: string | null }

export async function createPublicLink(ctx: Ctx, input: LinkInput): Promise<{ id: string; path: string }> {
  const settings = librarySettings(ctx.agency);
  let memberId: string | null = null;
  if (input.kind === 'view') {
    if (input.emails && !settings.guest_links) throw badRequest('Links for invited people are turned off. An administrator can turn them on in Admin > Documents.');
    if (!input.emails && settings.share_domains.length) throw badRequest('Your agency shares only with people at certain domains. Invite them by email.');
    if (!input.emails && !settings.public_links) throw badRequest('Public links are turned off. An administrator can turn them on in Admin > Documents.');
    if (input.emails && !input.emails.length) throw fieldError('emails', 'Email is required.');
    const out = input.emails?.find((e) => !mayInvite(settings, e));
    if (out) throw fieldError('emails', `${out} is not at a domain your agency shares with.`);
    if (input.target.type !== 'file') throw badRequest('A link can share only one document.');
    const item = await assertMayShare(ctx, { type: 'file', id: input.target.id });
    const linked = await query(`select 1 from doc_link where document_id = $1 and object = any($2::text[]) limit 1`, [input.target.id, ['member', 'episode', 'referral', 'authorization', 'claim']]);
    if (item.memberId || linked.length || item.doc!.sensitive || item.doc!.said_alone) throw forbidden('Member and sensitive documents can’t be shared by link. Share with staff, or send it to a named recipient with a purpose.');
  } else {
    if (!settings.upload_links) throw badRequest('Upload links are turned off. An administrator turns them on in Admin, Documents.');
    if (input.target.type === 'member') { if (!ctx.can('document.create')) throw forbidden(); await assertRecordAccess(ctx, 'member', input.target.id); memberId = input.target.id; }
    else if (input.target.type === 'folder') assertLevel((await openTarget(ctx, { type: 'folder', id: input.target.id })).level, 'editor', 'that folder');
    else throw badRequest('Select a folder or a member for the upload link.');
    if (!input.title?.trim()) throw fieldError('title', 'Requested document is required.');
  }
  const token = randomBytes(24).toString('base64url');
  const [row] = await query<{ id: string }>(
    `insert into doc_public_link (agency_id, kind, target_type, target_id, token_hash, title, member_id, password_hash, expires_at, no_download, watermark, created_by, created_at, audience, todo_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [ctx.agency.id, input.kind, input.target.type, input.target.id, tokenHash(token), input.title?.trim() || null, memberId, input.password ? hashPassword(input.password) : null, new Date(now().getTime() + input.days * 86400_000), Boolean(input.noDownload), Boolean(input.watermark), ctx.user.id, now(), input.emails ? 'invited' : 'anyone', input.todoId ?? null]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_share', object: input.target.type === 'file' ? 'document' : input.target.type === 'folder' ? 'document_folder' : 'member', recordId: input.target.id, summary: input.kind === 'view' ? (input.emails ? 'Invited people by email' : 'Created a public link') : 'Made an upload link', ip: ctx.ip, userAgent: ctx.userAgent });
  const path = `/${input.kind === 'view' ? 'shared' : 'upload'}/${token}`;
  for (const email of new Set((input.emails ?? []).map((e) => e.trim().toLowerCase()))) {
    await query(`insert into doc_link_guest (agency_id, link_id, email) values ($1,$2,$3) on conflict do nothing`, [ctx.agency.id, row!.id, email]);
    // The email says nothing about the document: a title can tell too much, and a wrong address reads it.
    await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: email, subject: `${ctx.agency.name} shared a document with you`, kind: 'document_invite', userId: ctx.user.id, at: now(),
      body: mailIn('en', 'A document for you', `${ctx.user.name} at ${ctx.agency.name} shared a document with you.`, button('Open document', `${publicBaseUrl()}${path}`, true), small(`To keep it private, we’ll email you a code when you open it. The link works for ${count(input.days, 'day')}.`)) });
  }
  // The token is shown once; only its hash is kept.
  return { id: row!.id, path };
}

export async function revokePublicLink(ctx: Ctx, id: string): Promise<void> {
  const [link] = await query<{ target_type: string; target_id: string; created_by: string }>(`select target_type, target_id, created_by from doc_public_link where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!link) throw notFound('Link');
  if (link.created_by !== ctx.user.id && !ctx.can('setup.customize')) await assertMayShare(ctx, { type: link.target_type as 'file', id: link.target_id });
  await query(`update doc_public_link set revoked_at = $3 where id = $1 and agency_id = $2 and revoked_at is null`, [id, ctx.agency.id, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_share', object: 'document', recordId: link.target_id, summary: 'Deactivated a link', ip: ctx.ip, userAgent: ctx.userAgent });
}

// ---------- Sends outside the agency ----------

export interface SendInput {
  documentId: string; recipient: string; detail?: string | null; route: string; purpose?: string | null; categories?: DisclosureCategory[]; requiredByLaw?: string | null; retryReason?: string | null; note?: string | null;
  /** Pages that went out, with the cover page. */
  pages?: number | null;
  /** When it left, if not now. */
  sentAt?: Date;
  /** The federal notice and the scope of the consent went with substance use treatment records (42 CFR 2.32). */
  part2Notice?: boolean;
  /** Proof that staff sent it: the number they were given, or the file they got (PLAT-227). */
  reference?: string | null; proofDocumentId?: string | null;
  /** Recorded by hand after it left, also when no consent allowed it. */
  happened?: boolean;
}

/** The member a document is about: the one it is filed to, or the one behind a record it is linked to. A records packet, for example, is filed to the request and not to the member. */
async function memberBehind(ctx: Ctx, doc: { id: string; member_id?: string | null }): Promise<string | null> {
  if (doc.member_id) return doc.member_id;
  const links = await query<{ object: string; record_id: string }>(`select object, record_id from doc_link where agency_id = $1 and document_id = $2`, [ctx.agency.id, doc.id]); const own = links.find((l) => l.object === 'member'); if (own) return own.record_id;
  for (const l of links) { const def = getObject(l.object); if (!def?.fields.some((f) => f.key === 'member_id')) continue; const [r] = await query<{ member_id: string | null }>(`select member_id from ${tableOf(def)} where agency_id = $1 and id = $2`, [ctx.agency.id, l.record_id]); if (r?.member_id) return r.member_id; }
  return null;
}

/** The corrections that must go along when this document leaves (45 CFR 164.526(c) and (d)(5)). A fax takes them by itself; for any other way the screen names them. */
defineAction({
  name: 'get_document_corrections', title: 'Document corrections', description: 'Lists the corrections of the record, or the member’s statement about a denied one, that have to be sent together with this document.', effect: 'read', permission: ['document_send.create'],
  input: z.object({ document_id: z.string().uuid().describe('The document that is sent') }),
  run: async (ctx, { document_id }) => { const doc = await getDocument(ctx, document_id); const about = await memberBehind(ctx, doc); return { corrections: about ? (await amendmentsOf(ctx, about, [{ object: 'document', id: doc.id }])).map((a) => ({ number: a.number, document_id: a.document_id })) : [] }; },
});

/**
 * Records that a document left the agency, in the one ledger of sends. For a document about a member the sharing check
 * runs first and the disclosure is logged; without a recipient, a purpose and authority nothing is recorded.
 */
export async function sendOutside(ctx: Ctx, input: SendInput) {
  if (!ctx.can('document_send.create')) throw forbidden('You don’t have permission to record sent documents.');
  const doc = await getDocument(ctx, input.documentId);
  await assertTakesAway(ctx, doc);
  await readBlob(ctx.agency.id, doc.sha256);
  // The proof is a file this person may open, and never the document itself.
  const proof = input.proofDocumentId ? await getDocument(ctx, input.proofDocumentId) : null; if (proof?.id === doc.id) throw fieldError('proof_document_id', 'Choose the confirmation, not the document that was sent.');
  const reference = input.reference?.trim() || null;
  let disclosureId: string | null = null;
  let notice: string | null = null; let withoutBasis: string | null = null;
  const about = await memberBehind(ctx, doc);
  // What already left is written down as it was.
  if (about && !input.happened) await refuseHelper(ctx.agency.id, about, doc.id, [input.recipient, input.detail]);
  if (about) {
    if (!input.purpose) throw fieldError('purpose', 'Purpose is required.');
    if (!input.categories?.length) throw fieldError('categories', 'Information shared is required.');
    const { disclosure } = await logDisclosure(ctx, {
      tags: doc.sensitive_tags as string[] | null, memberId: about, recipientName: input.recipient, purpose: input.purpose, categories: input.categories, requiredByLaw: input.requiredByLaw,
      description: `Document ${doc.number}, version ${doc.version}`, route: SHARE_ROUTE[input.route] ?? 'other', documentRef: doc.number, files: [{ document_id: doc.id, name: doc.name, sha256: doc.sha256 }], part2Notice: input.part2Notice, happened: input.happened, place: input.route === 'fax' ? 'Fax' : 'Document', at: input.sentAt,
    });
    disclosureId = disclosure.id; if (disclosure.legal_basis === 'none') withoutBasis = String(disclosure.number);
    if (disclosure.part2_notice === true) notice = await part2Notice(ctx.agency.id);
  }
  const send = await createRecord(ctx, 'document_send', internal({
    document_id: doc.id, disclosure_id: disclosureId, ack_reference: reference, proof_document_id: proof?.id ?? null, destination: input.recipient, destination_detail: input.detail ?? null, route: input.route, pages: input.pages ?? null, retry_reason: input.retryReason ?? null, ...(input.sentAt ? { sent_at: input.sentAt.toISOString() } : {}),
    note: [input.note?.trim(), notice ? `Sent with the notice: ${notice}` : null].filter(Boolean).join('\n') || null,
    // The disclosure field is set only here, so the save runs as the system's own; the permission was checked above.
  }), { system: true });
  await logAccess(ctx, doc, 'send', `Sent to ${input.recipient}`);
  return { send_id: send.id, number: send.number, disclosure_id: disclosureId, notice, without_basis: withoutBasis };
}

/** The way it was sent, as a value of the disclosure log's own list. */
const SHARE_ROUTE: Record<string, string> = { portal: 'plan_portal', secure_email: 'secure_email', fax: 'fax', mail: 'mail', hand: 'in_person' };

/** Faxes a document and records it. A health plan is faxed only at the number approved for it in the route register. */
export async function faxDocument(ctx: Ctx, input: Omit<SendInput, 'route' | 'detail'> & { number?: string | null; payerId?: string | null }) {
  if (!ctx.can('document_send.create')) throw forbidden('You don’t have permission to record sent documents.');
  let number = input.number?.trim() ?? '';
  if (input.payerId) {
    const { approvedRoute } = await import('../planforms/routes-register.js');
    number = String((await approvedRoute(ctx, input.payerId, 'fax'))?.destination ?? '').trim();
    if (!number) throw badRequest('This health plan has no approved fax route, so nothing can be faxed to it.');
  }
  else { const { recordedFax } = await import('../integrations/fax-numbers.js'); number = (await recordedFax(ctx, number)).number; }
  const { faxAdapter } = await import('./fax.js');
  const fax = faxAdapter();
  if (!fax.connected) throw new HttpError(409, 'fax_not_connected', 'Fax is not connected.');
  const doc = await getDocument(ctx, input.documentId);
  await assertTakesAway(ctx, doc);
  if (doc.mime !== 'application/pdf') throw badRequest('Only PDF documents can be faxed.');
  const far = await taggedProblem(ctx.agency, 'fax', fax.name, (doc.sensitive_tags as string[] | null) ?? []); if (far) throw conflict(`Nothing was faxed. ${far}`);
  // Every check of the send runs before the pages leave, so a refused disclosure faxes nothing.
  const about = await memberBehind(ctx, doc); let pages = await readBlob(ctx.agency.id, doc.sha256); let part2 = false;
  if (about) {
    if (!input.purpose) throw fieldError('purpose', 'Purpose is required.');
    if (!input.categories?.length) throw fieldError('categories', 'Information shared is required.');
    namesItsTags(input.categories, doc.sensitive_tags as string[] | null);
    const check = await canDiscloseMany(ctx, { tags: doc.sensitive_tags as string[] | null, memberId: about, categories: input.categories, recipientName: input.recipient, purpose: input.purpose });
    if (!check.allowed && !input.requiredByLaw?.trim()) await keepRefusal(ctx, { memberId: about, recipientName: input.recipient, categories: check.decisions.filter((d) => !d.allowed).map((d) => d.category), purpose: input.purpose, reason: check.decisions.filter((d) => !d.allowed).map((d) => d.reason).join(' '), place: 'Fax' });
    if (!check.allowed && !input.requiredByLaw?.trim()) throw forbidden(`This cannot be shared. ${check.decisions.filter((d) => !d.allowed).map((d) => d.reason).join(' ')}`);
    const consent = check.decisions.find((d) => d.category === 'sud_part2')?.consent_id; if (consent && !input.requiredByLaw?.trim()) { const notice = await part2Page(ctx, about, consent); pages = Buffer.from((await joinPdfs([{ bytes: notice, id: 'notice', name: 'Notice' }, { bytes: pages, id: doc.id, name: doc.name }])).bytes); part2 = true; }
  }
  if (about) for (const a of await amendmentsOf(ctx, about, [{ object: 'document', id: doc.id }])) pages = Buffer.from((await joinPdfs([{ bytes: pages, id: doc.id, name: doc.name }, { bytes: await amendmentPdf(ctx, a), id: a.number, name: `Correction ${a.number}` }])).bytes);
  // The notice goes as the first page and a correction of the record as the last, so that nobody has to remember them.
  const sheet = await joinPdfs([{ bytes: await faxCover(ctx, input.recipient, number), id: 'cover', name: 'Cover page' }, { bytes: pages, id: doc.id, name: doc.name }]); pages = Buffer.from(sheet.bytes);
  const count = (await PDFDocument.load(sheet.bytes, { updateMetadata: false })).getPageCount();
  // Logged first, in one piece with the call to the service: what cannot be logged is not faxed, and a fax that fails leaves no entry.
  return atOnce(async () => {
    const sent = await sendOutside(ctx, { ...input, part2Notice: part2, route: 'fax', detail: number, pages: count });
    const { reference } = await fax.send({ agencyId: ctx.agency.id, to: number, fileName: `${doc.number}.pdf`, data: pages });
    const row = await getRecord(ctx, 'document_send', sent.send_id); await updateRecord(ctx, 'document_send', row.id, internal({ note: [row.note, `Fax reference ${reference}`].filter(Boolean).join('\n') }), { system: true });
    return sent;
  });
}

/** Only what routes the pages, and the notice (COMM-231): no member, no diagnosis, no kind of service. */
async function faxCover(ctx: Ctx, recipient: string, number: string): Promise<Buffer> {
  const pdf = await PDFDocument.create(); tagged(pdf); const page = pdf.addPage([612, 792]); const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const plain = (text: string) => text.replace(/[^\x20-\x7e\u00a0-\u00ff]/g, '?');
  page.drawText('Fax cover page', { x: 72, y: 700, size: 20, font: bold });
  [`To: ${recipient}`, `Fax number: ${number}`, `From: ${ctx.agency.name}`, `Sent: ${new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: ctx.agency.timezone }).format(now())}`].forEach((line, i) => page.drawText(plain(line), { x: 72, y: 660 - i * 22, size: 12, font }));
  ['Confidential. The pages that follow are for the named recipient only.', 'If you received them by mistake, do not read, copy or pass them on.', 'Tell the sender and destroy every page.'].forEach((line, i) => page.drawText(line, { x: 72, y: 540 - i * 18, size: 11, font }));
  return Buffer.from(await saveTagged(pdf));
}

// ---------- A health plan asks for documents ----------

/** The plan's request (uploaded as a document) linked to the case, with a task that carries the due date and the reply checklist. */
export async function recordPlanRequest(ctx: Ctx, input: { documentId: string; dueDate?: string | null; checklist?: string | null; claimId?: string | null; authorizationId?: string | null }) {
  const doc = await getDocument(ctx, input.documentId);
  if (!doc.member_id) throw badRequest('Link the request to a member first.');
  const [episode] = await query<{ id: string; care_manager_id: string | null }>(`select id, care_manager_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null order by created_at desc limit 1`, [ctx.agency.id, doc.member_id]);
  if (episode) await linkDocument(ctx, doc.id, 'episode', episode.id);
  if (input.claimId) await linkDocument(ctx, doc.id, 'claim', input.claimId);
  if (input.authorizationId) await linkDocument(ctx, doc.id, 'authorization', input.authorizationId);
  const task = await createTask(ctx, {
    subject: 'Send the plan the documents it asks for', member_id: doc.member_id, episode_id: episode?.id ?? null, due_date: input.dueDate ?? null, assignee_id: episode?.care_manager_id ?? ctx.user.id, priority: 'high',
    description: [`Request: ${doc.number}`, input.checklist?.trim() ? `To send:\n${input.checklist.trim().split('\n').map((x) => `- ${x.trim()}`).join('\n')}` : null].filter(Boolean).join('\n'), source: 'Plan request', source_key: `plan_request:${doc.id}`,
  });
  return { task_id: task.id };
}

// ---------- Actions ----------

const targetInput = { target_type: z.enum(['file', 'folder']).describe('A file or a folder.'), target_id: z.string().uuid().describe('The document or folder.') };
const level = z.enum(LEVELS);
const toTarget = (i: { target_type: 'file' | 'folder'; target_id: string }): Target => ({ type: i.target_type, id: i.target_id });

defineAction({
  name: 'list_item_access', title: 'See who has access', effect: 'read', permission: ['document.view'], description: 'Who can open a document or folder, the links to it, and access requests.',
  input: z.object(targetInput), run: (ctx, i) => accessList(ctx, toTarget(i)),
});
defineAction({
  name: 'share_document_item', title: 'Share a document or folder', effect: 'final', permission: ['document.view'], description: 'Gives a person, role, team, or the whole agency a level on a document or folder, or removes it (no level).',
  input: z.object({ ...targetInput, who_type: z.enum(['user', 'role', 'team', 'agency']).describe('Who.'), who_id: z.string().max(80).default('').describe('User, role, or team ID. Empty for the agency.'), level: level.nullable().describe('previewer (looks, no download), viewer, commenter, editor, or manager; for a folder also uploader (adds files, sees none) and viewer_uploader. Null removes access.') }),
  run: async (ctx, i) => { await setGrant(ctx, toTarget(i), { type: i.who_type, id: i.who_id }, i.level); return accessList(ctx, toTarget(i)); },
});
defineAction({
  name: 'limit_folder_access', title: 'Limit a folder', effect: 'final', permission: ['document.view'], description: 'Limits a folder to the people it is shared with, or removes the limit.',
  input: z.object({ folder_id: z.string().uuid().describe('The folder.'), restricted: z.boolean().describe('True to limit.') }),
  run: async (ctx, i) => { await limitFolder(ctx, i.folder_id, i.restricted); return accessList(ctx, { type: 'folder', id: i.folder_id }); },
});
defineAction({
  name: 'request_document_access', title: 'Ask for access to a document', effect: 'change', permission: ['document.view'], description: 'Asks the owner of a document or folder for access.',
  input: z.object({ ...targetInput, note: z.string().max(500).optional().describe('Why.') }),
  run: async (ctx, i) => { await requestAccess(ctx, toTarget(i), i.note?.trim() || null); return { sent: true }; },
});
defineAction({
  name: 'read_access_request', title: 'Open an access request', effect: 'read', permission: ['document.view'], description: 'One request for access.',
  input: z.object({ request_id: z.string().uuid().describe('The request.') }), run: (ctx, i) => getAccessRequest(ctx, i.request_id),
});
defineAction({
  name: 'answer_access_request', title: 'Answer an access request', effect: 'final', permission: ['document.view'], description: 'Approves a request with a level, or declines it (no level).',
  input: z.object({ request_id: z.string().uuid().describe('The request.'), level: level.nullable().describe('Level to give, or null to decline.') }),
  run: async (ctx, i) => { await decideAccess(ctx, i.request_id, i.level); return { done: true }; },
});
defineAction({
  name: 'transfer_document_ownership', title: 'Transfer ownership of a document', effect: 'final', permission: ['document.edit'], description: 'Makes another staff member the owner.',
  input: z.object({ document_id: z.string().uuid().describe('The document.'), user_id: z.string().describe('The new owner.') }),
  run: async (ctx, i) => { await transferOwnership(ctx, i.document_id, i.user_id); return { done: true }; },
});
defineAction({
  name: 'create_document_link', title: 'Make a link for anyone', effect: 'final', permission: ['document.edit'], description: 'A link anyone can open for a document that is about no member. Off unless the agency allows it.',
  input: z.object({ document_id: z.string().uuid().describe('The document.'), days: z.number().int().min(1).max(365).describe('Days until the link ends.'), password: z.string().min(8, 'Password needs at least 8 characters.').max(100).optional().describe('Password to open it.'), no_download: z.boolean().optional().describe('Hide download and print.'), watermark: z.boolean().optional().describe('Stamp each page.') }),
  run: (ctx, i) => createPublicLink(ctx, { kind: 'view', target: { type: 'file', id: i.document_id }, days: i.days, password: i.password, noDownload: i.no_download, watermark: i.watermark }),
});
defineAction({
  name: 'invite_to_document', title: 'Share a document with people outside', effect: 'final', permission: ['document.edit'], description: 'Emails named people outside the agency a link to a document that is about no member. Each confirms the address with a code. Off unless the agency allows it.',
  input: z.object({ document_id: z.string().uuid().describe('The document.'), emails: z.array(z.string().trim().toLowerCase().email('Type a complete email address.')).min(1, 'Email is required.').max(25).describe('Their email addresses.'), days: z.number().int().min(1).max(365).describe('Days until the link ends.'), no_download: z.boolean().optional().describe('Hide download and print.'), watermark: z.boolean().optional().describe('Stamp each page with their address.') }),
  run: (ctx, i) => createPublicLink(ctx, { kind: 'view', target: { type: 'file', id: i.document_id }, days: i.days, emails: i.emails, noDownload: i.no_download, watermark: i.watermark }),
});
defineAction({
  name: 'share_documents', title: 'Share several documents', effect: 'final', permission: ['document.view'], description: 'Gives one person, role, team, or the whole agency the same access to several documents. Says which ones could not be shared.',
  input: z.object({ document_ids: z.array(z.string().uuid()).min(1).max(200).describe('The documents.'), who_type: z.enum(['user', 'role', 'team', 'agency']).describe('Who.'), who_id: z.string().max(80).default('').describe('User, role, or team ID. Empty for the agency.'), level: level.describe('previewer, viewer, commenter, editor, or manager.') }),
  run: async (ctx, i) => {
    const results: Array<{ id: string; ok: boolean; message?: string }> = [];
    for (const id of i.document_ids) results.push(await setGrant(ctx, { type: 'file', id }, { type: i.who_type, id: i.who_id }, i.level, true).then(() => ({ id, ok: true }), (error: unknown) => { if (!(error instanceof HttpError)) throw error; return { id, ok: false, message: error.message }; }));
    const shared = results.filter((r) => r.ok).length;
    // One notice for all of them, not one for each.
    if (shared && i.who_type === 'user' && i.who_id !== ctx.user.id) await notifyUsers(ctx.agency.id, [i.who_id], { kind: 'action', title: `${ctx.user.name} shared ${count(shared, 'document')} with you`, link: '/documents?view=shared' });
    return { results };
  },
});
defineAction({
  name: 'copy_folder_access', title: 'Copy folder access to another person', effect: 'final', permission: ['setup.customize'], description: 'Gives one staff member the same folder access that another has by name. What they already have is never lowered. Access through a role or team is not copied.',
  input: z.object({ from_user_id: z.string().min(1, 'Person is required.').describe('Whose access is copied.'), to_user_id: z.string().min(1, 'Person is required.').describe('Who receives it.'), folder_id: z.string().uuid().optional().describe('Only this folder and what is under it.') }),
  run: async (ctx, i) => copyFolderAccess(ctx, i.from_user_id, i.to_user_id, i.folder_id ?? null),
});
defineAction({
  name: 'create_upload_link', title: 'Make an upload link', effect: 'final', permission: ['document.create'], description: 'A link an outside person uploads through, into a folder or to a member, without seeing anything.',
  input: z.object({ target_type: z.enum(['folder', 'member']).describe('Where uploads land.'), target_id: z.string().uuid().describe('The folder or member.'), title: z.string().max(120).describe('The document asked for, shown to the person.'), days: z.number().int().min(1).max(90).describe('Days until the link ends.') }),
  run: (ctx, i) => createPublicLink(ctx, { kind: 'request', target: { type: i.target_type, id: i.target_id }, title: i.title, days: i.days }),
});
defineAction({
  name: 'revoke_document_link', title: 'Turn off a link', effect: 'change', permission: ['document.view'], description: 'The link stops working at once.',
  input: z.object({ link_id: z.string().uuid().describe('The link.') }), run: async (ctx, i) => { await revokePublicLink(ctx, i.link_id); return { done: true }; },
});
defineAction({
  name: 'send_document_outside', title: 'Record submission', effect: 'final', permission: ['document.view', 'document_send.create'],
  description: 'Records a document sent outside the agency. For a member’s document a recipient, purpose, and information shared are required, the sharing check runs, and the disclosure is logged.',
  input: z.object({
    document_id: z.string().uuid().describe('The document.'), recipient: z.string().trim().min(1, 'Recipient is required.').max(200).describe('Who receives it.'), detail: z.string().max(300).optional().describe('Address, fax number, or portal.'),
    route: z.enum(['portal', 'secure_email', 'fax', 'mail', 'sftp', 'hand', 'other']).describe('How it was sent.'), purpose: z.enum(['care_coordination', 'treatment', 'payment', 'operations', 'member_request', 'legal', 'mistake', 'other']).optional().describe('Why (member documents).'),
    categories: z.array(z.enum(disclosureCategories)).optional().describe('Kinds of information in it (member documents).'), required_by_law: z.string().max(300).optional().describe('The law or order that requires it.'), retry_reason: z.string().max(500).optional().describe('Why it is sent again.'), note: z.string().max(1000).optional().describe('Note.'),
    reference: z.string().trim().max(200).optional().describe('Confirmation number that the recipient, the portal or the fax machine gave.'), proof_document_id: z.string().uuid().optional().describe('File that proves the sending, such as the fax report.'),
    part2_notice: z.boolean().optional().describe('The person confirms that the federal notice page and the scope of the consent went with substance use treatment records.'),
    already_sent: z.boolean().optional().describe('The document already left, although the sharing check does not allow it: the entry then says that there was no legal basis.'),
  }),
  run: (ctx, i) => sendOutside(ctx, { reference: i.reference, proofDocumentId: i.proof_document_id, part2Notice: i.part2_notice, happened: i.already_sent, documentId: i.document_id, recipient: i.recipient, detail: i.detail, route: i.route, purpose: i.purpose, categories: i.categories, requiredByLaw: i.required_by_law, retryReason: i.retry_reason, note: i.note }),
});
defineAction({
  name: 'fax_document', title: 'Send a document by fax', effect: 'final', waits: 'fax', permission: ['document.view', 'document_send.create'], description: 'Faxes a PDF and records the send. It goes only to a number that was confirmed with the receiver (list_fax_numbers), and to a health plan only at its approved number.',
  input: z.object({
    document_id: z.string().uuid().describe('The document.'), recipient: z.string().trim().min(1, 'Recipient is required.').max(200).describe('Who receives it.'), number: z.string().max(30).optional().describe('Fax number, one of list_fax_numbers.'), payer_id: z.string().uuid().optional().describe('Health plan, instead of a number.'),
    purpose: z.enum(['care_coordination', 'treatment', 'payment', 'operations', 'member_request', 'legal', 'mistake', 'other']).optional().describe('Why (member documents).'), categories: z.array(z.enum(disclosureCategories)).optional().describe('Kinds of information (member documents).'), required_by_law: z.string().max(300).optional().describe('The law or order that requires it.'), retry_reason: z.string().max(500).optional().describe('Why it is sent again.'),
  }),
  run: (ctx, i) => faxDocument(ctx, { documentId: i.document_id, recipient: i.recipient, number: i.number, payerId: i.payer_id, purpose: i.purpose, categories: i.categories, requiredByLaw: i.required_by_law, retryReason: i.retry_reason }),
});
defineAction({
  name: 'record_plan_document_request', title: 'Record a plan’s request for documents', effect: 'change', permission: ['document.edit', 'task.create'], description: 'When a health plan asks for more documents: links the uploaded request to the case and makes a task with what to send and by when.',
  input: z.object({ document_id: z.string().uuid().describe('The uploaded request, filed to the member.'), checklist: z.string().trim().min(3, 'Enter what the plan is asking for.').max(2000).describe('Each document it asks for, one on a line.'), due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('The date the plan gave, if any.'), claim_id: z.string().uuid().optional().describe('The claim it is about.'), authorization_id: z.string().uuid().optional().describe('The authorization it is about.') }),
  run: (ctx, i) => recordPlanRequest(ctx, { documentId: i.document_id, dueDate: i.due_date, checklist: i.checklist, claimId: i.claim_id, authorizationId: i.authorization_id }),
});
