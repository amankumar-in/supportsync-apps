// Admin, Documents: storage, sharing rules, the Trash period, refused types, category setup, tag colors, and what left
// the agency or could be reached from outside.
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { audit } from '../../platform/audit.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, getRecord, resolveObject } from '../../platform/engine.js';
import { listDocuments, storageUsage } from './files.js';
import { librarySettings, saveLibrarySettings } from './library-settings.js';
import { ALLOWED_TYPES, removeQuarantined, virusScanner } from './storage.js';

registerSetupItem({ kind: 'document_category', label: 'Document category', permission: 'setup.customize' });

export interface CategorySetup { category: string; required_fields: string[]; folders: Record<string, string> }
/** Records that have a chart of folders: a view over the documents linked to them, never copies. */
export const CHART_OBJECTS = ['member', 'organization', 'staff_profile', 'claim'] as const;
/** Details a category can ask for when a document is filed under it. */
export const REQUIRED_DETAILS = ['document_date', 'expires_on', 'member_id', 'description'] as const;

export const categorySetups = (agencyId: string) => query<CategorySetup>(`select category, required_fields, folders from doc_category_setup where agency_id = $1`, [agencyId]);

/** Who a category is limited to, by name. A category without a line is open. */
export const categoryAccess = (agencyId: string) => query<{ category: string; type: 'role' | 'user' | 'team'; id: string; name: string }>(`select a.category, a.who_type as type, a.who_id as id, coalesce(r.name, t.name, u.name, 'Deleted') as name from doc_category_access a
  left join role r on a.who_type = 'role' and r.id::text = a.who_id and r.agency_id = a.agency_id left join team t on a.who_type = 'team' and t.id::text = a.who_id and t.agency_id = a.agency_id left join "user" u on a.who_type = 'user' and u.id = a.who_id where a.agency_id = $1 order by a.who_type, 4`, [agencyId]);

export async function librarySetup(ctx: Ctx) {
  const [setups, colors, picklists, fields] = await Promise.all([
    categorySetups(ctx.agency.id), query<{ tag: string; color: string }>(`select tag, color from doc_tag_color where agency_id = $1 order by tag`, [ctx.agency.id]),
    agencyPicklists(ctx.agency.id), resolveObject(ctx.agency.id, 'document'),
  ]);
  const byCategory = new Map(setups.map((s) => [s.category, s])); const access = await categoryAccess(ctx.agency.id);
  const categories = (picklists.find((p) => p.key === 'document_category')?.options ?? []).filter((o) => o.active !== false)
    .map((o) => ({ value: o.value, label: o.label, color: o.color ?? null, required_fields: byCategory.get(o.value)?.required_fields ?? [], folders: byCategory.get(o.value)?.folders ?? {}, access: access.filter((a) => a.category === o.value).map(({ type, id, name }) => ({ type, id, name })) }));
  return { settings: librarySettings(ctx.agency), categories, tags: colors, custom_fields: fields.fields.filter((f) => f.custom).map((f) => ({ key: f.key, label: f.label, type: f.type })), types: Object.keys(ALLOWED_TYPES) };
}

/** The folders of one record's chart: its documents grouped by where each category stands. */
export async function chartFolders(ctx: Ctx, object: (typeof CHART_OBJECTS)[number], id: string) {
  await getRecord(ctx, object, id);
  const { documents } = await listDocuments(ctx, { object, recordId: id, viaRecord: true, pageSize: 500 });
  const setups = new Map((await categorySetups(ctx.agency.id)).map((s) => [s.category, s]));
  const labels = new Map((await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'document_category')?.options.map((o) => [o.value, o.label]));
  const folders = new Map<string, { name: string; categories: Set<string>; count: number }>();
  const name = (category: string | null) => (category ? setups.get(category)?.folders[object] || labels.get(category) || category : 'No category');
  // Folders the template names show even while empty.
  for (const setup of setups.values()) if (setup.folders[object]) folders.set(setup.folders[object]!, { name: setup.folders[object]!, categories: new Set([setup.category]), count: 0 });
  for (const doc of documents) {
    const at = folders.get(name(doc.category)) ?? { name: name(doc.category), categories: new Set<string>(), count: 0 };
    at.categories.add(doc.category ?? ''); at.count += 1; folders.set(at.name, at);
  }
  return { folders: [...folders.values()].map((f) => ({ ...f, categories: [...f.categories] })).sort((a, b) => a.name.localeCompare(b.name)) };
}

export async function outsideReport(ctx: Ctx, days: number) {
  const since = new Date(now().getTime() - days * 86400_000);
  const [sends, links, shares, downloads, events] = await Promise.all([
    query(`select s.number, s.destination, s.route, s.sent_at, d.number as document, u.name as by_name, s.member_id is not null as about_member from o_document_send s left join o_document d on d.id = s.document_id left join "user" u on u.id = s.sent_by where s.agency_id = $1 and s.deleted_at is null and s.sent_at >= $2 order by s.sent_at desc limit 500`, [ctx.agency.id, since]),
    query(`select l.id, l.kind, l.target_type, l.expires_at, l.opens, l.uploads, l.created_at, l.revoked_at, u.name as by_name, d.number as document from doc_public_link l left join "user" u on u.id = l.created_by left join o_document d on d.id = l.target_id where l.agency_id = $1 and (l.created_at >= $2 or (l.revoked_at is null and l.expires_at > $3)) order by l.created_at desc limit 500`, [ctx.agency.id, since, now()]),
    query(`select count(*)::int as grants from doc_grant where agency_id = $1`, [ctx.agency.id]),
    // Large: a zip of several documents, or one file of 10 MB or more.
    query(`select a.at, a.user_name, a.record_label, a.summary, a.ip, d.size from audit_log a left join o_document d on d.id::text = a.record_id::text where a.agency_id = $1 and a.action = 'document_download' and a.at >= $2 and (d.size >= 10485760 or a.summary = 'Downloaded in a zip file') order by a.at desc limit 500`, [ctx.agency.id, since]),
    query(`select at, user_name, record_label, summary from audit_log where agency_id = $1 and action = 'security_event' and at >= $2 order by at desc limit 200`, [ctx.agency.id, since]),
  ]);
  return { sends, links, grants: (shares[0] as { grants: number }).grants, downloads, events };
}

const admin = (ctx: Ctx) => { if (!ctx.can('setup.customize')) throw forbidden('Only an administrator can change how documents are kept and shared.'); };

defineAction({ name: 'read_document_setup', title: 'See document settings', effect: 'read', permission: ['setup.customize'], description: 'Storage use, sharing rules, Trash period, refused types, categories, and tag colors.', input: z.object({}), run: async (ctx) => ({ ...(await librarySetup(ctx)), usage: await storageUsage(ctx) }) });
defineAction({
  name: 'update_library_settings', title: 'Change document library rules', effect: 'final', permission: ['setup.customize'], description: 'Changes sharing rules, the Trash period, refused file types, the largest file, and the storage warning.',
  input: z.object({ max_file_mb: z.number('Largest file is required.').int('Enter a whole number.').min(1).max(50, 'The largest file can be up to 50 MB.').optional().describe('Largest file a person may add, in MB.'), public_links: z.boolean().optional().describe('Allow links anyone can open.'), guest_links: z.boolean().optional().describe('Allow links for invited people outside.'), share_domains: z.array(z.string().trim().toLowerCase().regex(/^(?=.{3,120}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Type a domain such as partner.example.org.')).max(200).optional().describe('Only addresses at these domains can be invited. Empty means any.'), upload_links: z.boolean().optional().describe('Allow upload links.'), trash_days: z.number().int().min(1).max(3650).optional().describe('Days kept in Trash.'), blocked_types: z.array(z.string().regex(/^[a-z0-9]{1,8}$/)).max(60).optional().describe('File endings refused.'), storage_warn_percent: z.number().int().min(50).max(100).optional().describe('Warn at this percent of the limit.') }),
  run: (ctx, i) => { admin(ctx); return saveLibrarySettings(ctx, i); },
});
defineAction({
  name: 'set_document_category_rules', title: 'Set up a document category', effect: 'change', permission: ['setup.customize'], description: 'The details a category requires and the folder it stands in for members, organizations, staff, and claims.',
  input: z.object({ category: z.string().min(1).max(60).describe('Category.'), required_fields: z.array(z.enum(REQUIRED_DETAILS)).describe('Required details.'), folders: z.partialRecord(z.enum(CHART_OBJECTS), z.string().trim().max(80)).describe('Folder name per record type.') }),
  run: async (ctx, i) => {
    admin(ctx);
    const folders = Object.fromEntries(Object.entries(i.folders).filter(([, v]) => v));
    await query(`insert into doc_category_setup (agency_id, category, required_fields, folders) values ($1,$2,$3,$4) on conflict (agency_id, category) do update set required_fields = excluded.required_fields, folders = excluded.folders`, [ctx.agency.id, i.category, i.required_fields, JSON.stringify(folders)]);
    return librarySetup(ctx);
  },
});
const WHO_EXISTS = {
  user: `select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, role: `select 1 from role where agency_id = $1 and id::text = $2 and retired_at is null`, team: `select 1 from team where agency_id = $1 and id::text = $2`,
} as const;
/** The names a history line shows. */
const accessWords = (rows: Array<{ type: string; name: string }>) => ({ 'Opens for': rows.length ? rows.map((r) => r.name).join(', ') : 'Everyone who can open documents' });
defineAction({
  name: 'set_document_category_access', title: 'Limit who opens a document category', effect: 'final', permission: ['setup.customize'], description: 'Limits the documents of one category to the roles, teams and people named, or opens the category again to everyone who can open documents. Whoever added a document keeps it.',
  input: z.object({ category: z.string().min(1, 'Category is required.').max(60).describe('Category.'), access: z.array(z.object({ type: z.enum(['role', 'team', 'user']).describe('Role, team or person.'), id: z.string().min(1).max(80).describe('Its id.') })).max(200).describe('Who may open it. Empty: everyone who can open documents.') }),
  run: async (ctx, i) => {
    admin(ctx); const category = (await librarySetup(ctx)).categories.find((c) => c.value === i.category); if (!category) throw fieldError('category', 'Choose a category of your agency.');
    const had = new Set(category.access.map((a) => `${a.type}:${a.id}`));
    for (const a of i.access) if (!had.has(`${a.type}:${a.id}`) && !(await query(WHO_EXISTS[a.type], [ctx.agency.id, a.id])).length) throw fieldError('access', 'Choose a role, team or person of your agency.');
    await transaction(async (q) => {
      await q(`delete from doc_category_access where agency_id = $1 and category = $2`, [ctx.agency.id, i.category]);
      for (const a of i.access) await q(`insert into doc_category_access (agency_id, category, who_type, who_id, created_by, created_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, i.category, a.type, a.id, ctx.user.id, now()]);
    });
    const after = (await categoryAccess(ctx.agency.id)).filter((a) => a.category === i.category);
    await recordSetupChange(ctx, { kind: 'document_category', item: i.category, label: `Document category: ${category.label}`, before: accessWords(category.access), after: accessWords(after) });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Changed who opens documents of the category ${category.label}`, changes: { access: { from: category.access.map((a) => a.name), to: after.map((a) => a.name) } }, ip: ctx.ip });
    return librarySetup(ctx);
  },
});
defineAction({
  name: 'set_document_tag_color', title: 'Color a document tag', effect: 'change', permission: ['setup.customize'], description: 'Gives a tag a color, or removes it.',
  input: z.object({ tag: z.string().trim().min(1, 'Tag is required.').max(40).describe('The tag.'), color: z.enum(['blue', 'green', 'gold', 'orange', 'red', 'purple', 'cyan']).nullable().describe('Color, or null.') }),
  run: async (ctx, i) => {
    admin(ctx);
    if (i.color) await query(`insert into doc_tag_color (agency_id, tag, color) values ($1,$2,$3) on conflict (agency_id, tag) do update set color = excluded.color`, [ctx.agency.id, i.tag, i.color]);
    else await query(`delete from doc_tag_color where agency_id = $1 and tag = $2`, [ctx.agency.id, i.tag]);
    return librarySetup(ctx);
  },
});
defineAction({
  name: 'list_stopped_files', title: 'See files the virus check stopped', effect: 'read', permission: ['setup.customize'], description: 'Files in which the virus scanner found something and files it could not check: when, from whom, and what was found.', input: z.object({}),
  run: async (ctx) => ({ scanner: { connected: virusScanner().connected, name: virusScanner().name }, waiting: (await query<{ n: number }>(`select count(*)::int as n from doc_blob where agency_id = $1 and scan_status = 'not_scanned'`, [ctx.agency.id]))[0]?.n ?? 0,
    files: await query(`select q.id, q.name, q.size::int as size, q.found, q.found is null as unchecked, q.at, u.name as sent_by, q.removed_at from doc_quarantine q left join "user" u on u.id = q.sent_by where q.agency_id = $1 order by q.at desc limit 200`, [ctx.agency.id]) }),
});
defineAction({
  name: 'delete_stopped_file', title: 'Delete a stopped file', effect: 'final', permission: ['setup.customize'], description: 'Deletes the contents of a file in which a virus was found. The entry stays on the list.', input: z.object({ id: z.string().uuid().describe('The entry.') }),
  run: async (ctx, i) => { admin(ctx); await removeQuarantined(ctx.agency.id, i.id, ctx.user.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'document_delete', object: 'document', recordId: i.id, summary: 'Deleted a file stopped by the virus check', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true }; },
});
defineAction({ name: 'read_outside_sharing_report', title: 'See what left the agency', effect: 'read', permission: ['setup.customize'], description: 'Sends, links, large downloads, and security events on documents.', input: z.object({ days: z.number().int().min(1).max(366).default(90).describe('How far back.') }), run: (ctx, i) => outsideReport(ctx, i.days) });
defineAction({ name: 'list_record_folders', title: 'See a record’s document folders', effect: 'read', permission: ['document.view'], description: 'The folders of a member, organization, staff member, or claim, with counts.', input: z.object({ object: z.enum(CHART_OBJECTS).describe('Record type.'), record_id: z.string().uuid().describe('The record.') }), run: (ctx, i) => chartFolders(ctx, i.object, i.record_id) });
