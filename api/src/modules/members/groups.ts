// Groups: a named list of members, contacts, leads or organizations, picked one by one or kept by filter rules, to use as a filter, a broadcast
// audience or the people of a campaign, and for members a set of tasks or a letter run. A group never opens a record the person could not already see.
// In member_group_item, member_id is the id of whatever the group is of.
// Precedent: Salesforce list views and campaign members; Epic reporting workbench lists.
import { logContact } from '../casework/contact.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, ifRefused } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, deleteRecord, getRecord, GROUP_OBJECTS, listRecords, updateRecord, visibleIds, type ListOptions, assertFilterValues } from '../../platform/engine.js';
import { registerDdl } from '../../platform/ddl.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask } from '../clinical/common.js';
import { generateLetter } from '../documents/templates.js';

registerDdl(`create table if not exists member_group_item (group_id uuid not null, member_id uuid not null, agency_id uuid not null references agency(id) on delete cascade, added_by text, added_at timestamptz not null, primary key (group_id, member_id))`,
  // Names one row, so that a merge can be undone.
  `alter table member_group_item add column if not exists id uuid not null default gen_random_uuid()`);

const groupId = z.uuid('Group is required.').describe('The group.');
const inGroup = (id: string): NonNullable<ListOptions['filters']>[number] => ({ field: 'member_group', op: 'in', value: [id] });
const LIMIT = 2000;
const ofOf = (g: RecordRow) => String(g.of_object ?? 'member');
const ofName = (of: string) => ({ member: 'members', contact: 'contacts', lead: 'leads', organization: 'organizations' })[of] ?? of;
const ofInput = z.enum(GROUP_OBJECTS as [string, ...string[]]);
/** Everyone in the group this person may see. */
export async function groupMembers(ctx: Ctx, id: string, what: string): Promise<RecordRow[]> {
  const g = await getRecord(ctx, 'member_group', id); if (ofOf(g) !== 'member') throw badRequest(`Only ${what} members. This group has ${ofName(ofOf(g))}.`);
  const { records, total } = await listRecords(ctx, 'member', { filters: [inGroup(id)], sort: [{ field: 'last_name', dir: 'asc' }], pageSize: LIMIT });
  if (total > LIMIT) throw badRequest(`This group has ${total.toLocaleString('en-US')} members. ${what} a maximum of ${LIMIT.toLocaleString('en-US')} at a time.`);
  if (!total) throw badRequest('This group has no members you can see.'); return records;
}
const own = async (ctx: Ctx, id: string) => { const g = await getRecord(ctx, 'member_group', id); if (g.created_by !== ctx.user.id && !ctx.can('setup.customize')) throw forbidden('Only the person who made this group can change it. Copy it to make your own.'); return g; };

defineAction({
  name: 'list_member_groups', title: 'List groups', effect: 'read', permission: [], description: 'The groups this person may use, what each is of, and how many of its records they can see.', input: z.object({ of: ofInput.optional().describe('Only groups of members, contacts, leads or organizations.'), q: z.string().max(100).optional().describe('Part of the name.') }),
  run: async (ctx, i) => {
    const { records } = await listRecords(ctx, 'member_group', { q: i.q, ...(i.of ? { filters: [{ field: 'of_object', op: 'in' as const, value: [i.of] }] } : {}), sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }); const groups = [];
    for (const g of records) groups.push({ id: g.id, name: g.name, description: g.description, of: ofOf(g), kind: g.kind, shared: g.shared, owner: (g._labels as Record<string, string> | undefined)?.created_by ?? null, mine: g.created_by === ctx.user.id, updated_at: g.updated_at, members: (await listRecords(ctx, ofOf(g), { filters: [inGroup(g.id)], pageSize: 1 }).catch(ifRefused({ total: 0 }))).total });
    return { groups };
  },
});
defineAction({
  name: 'save_member_group', title: 'Save a group', effect: 'change', permission: [], description: 'Makes or changes a group of members, contacts, leads or organizations. kind picked: members are added by hand. kind rules: whoever matches the filters is in the group, always up to date.',
  input: z.object({ group_id: z.uuid().optional().describe('The group to change. Left out: a new one.'), name: z.string().trim().min(1, 'Name is required.').max(120).describe('Name.'), description: z.string().trim().max(500).nullable().optional().describe('What it is for.'), of: ofInput.default('member').describe('What the group is of. It cannot change later.'), kind: z.enum(['picked', 'rules'], { error: 'Type is required.' }).describe('picked or rules.'), shared: z.boolean().default(false).describe('true: all staff may use it. false: only you.'),
    filters: z.array(z.object({ field: z.string(), op: z.string(), value: z.unknown().optional() })).max(20).optional().describe('Rules on the member record, as in the member list. Needed for kind rules.'), match: z.enum(['and', 'or']).default('and').describe('and: all rules. or: any rule.'), member_ids: z.array(z.uuid()).max(LIMIT).optional().describe('First members of a new picked group.') }),
  run: async (ctx, i) => {
    const before = i.group_id ? await own(ctx, i.group_id) : null; const of = before ? ofOf(before) : i.of; if (!ctx.can(`${of}.view`)) throw forbidden();
    if (i.kind === 'rules') {
      if (!i.filters?.length) throw fieldError('filters', 'Add at least one rule.'); if (i.filters.some((f) => f.field === 'member_group')) throw fieldError('filters', 'A group can’t be used as a rule in another group.');
      await assertFilterValues(ctx, of, i.filters);
      await listRecords(ctx, of, { filters: i.filters as ListOptions['filters'], match: i.match, pageSize: 1 });
    }
    const values = { name: i.name, description: i.description ?? null, kind: i.kind, shared: i.shared, filters: i.kind === 'rules' ? i.filters : null, match: i.match };
    let group: RecordRow;
    if (before) { if (before.kind !== i.kind) throw fieldError('kind', 'The type cannot be changed. Make a new group.'); group = await updateRecord(ctx, 'member_group', before.id, values, { system: true }); }
    else group = await createRecord(ctx, 'member_group', { ...values, of_object: of }, { system: true });
    if (i.kind === 'picked' && i.member_ids?.length) await add(ctx, group, i.member_ids);
    return { group };
  },
});
async function add(ctx: Ctx, group: RecordRow, members: string[]): Promise<number> {
  const seen = [...(await visibleIds(ctx, ofOf(group), members))]; if (seen.length < new Set(members).size) throw badRequest('Some of these records do not exist or are not open to you.');
  return (await query(`insert into member_group_item (group_id, member_id, agency_id, added_by, added_at) select $1, x, $3, $4, $5 from unnest($2::uuid[]) x on conflict do nothing returning 1`, [group.id, seen, ctx.agency.id, ctx.user.id, now()])).length;
}
defineAction({
  name: 'change_group_members', title: 'Add or remove group members', effect: 'change', permission: [], description: 'Adds members to a picked group or takes them out.', input: z.object({ group_id: groupId, add: z.array(z.uuid()).max(LIMIT).default([]).describe('Members to add.'), remove: z.array(z.uuid()).max(LIMIT).default([]).describe('Members to take out.') }),
  run: async (ctx, i) => {
    const g = await own(ctx, i.group_id); if (g.kind !== 'picked') throw conflict('This group is rule-based. Change its rules instead.');
    const added = i.add.length ? await add(ctx, g, i.add) : 0; const removed = i.remove.length ? (await query(`delete from member_group_item where group_id = $1 and agency_id = $2 and member_id = any($3::uuid[]) returning 1`, [g.id, ctx.agency.id, i.remove])).length : 0;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member_group', recordId: g.id, recordLabel: String(g.name), summary: `${added} added, ${removed} removed`, ip: ctx.ip }); return { added, removed };
  },
});
defineAction({
  name: 'copy_member_group', title: 'Copy a group', effect: 'change', permission: [], description: 'Makes your own copy of a group, with the same rules or the members you can see.', input: z.object({ group_id: groupId, name: z.string().trim().min(1, 'Name is required.').max(120).describe('Name of the copy.') }),
  run: async (ctx, i) => {
    const g = await getRecord(ctx, 'member_group', i.group_id); const copy = await createRecord(ctx, 'member_group', { name: i.name, description: g.description, of_object: ofOf(g), kind: g.kind, shared: false, filters: g.filters, match: g.match }, { system: true });
    if (g.kind === 'picked') { const { records } = await listRecords(ctx, ofOf(g), { filters: [inGroup(g.id)], pageSize: LIMIT }); if (records.length) await add(ctx, copy, records.map((r) => r.id)); } return { group: copy };
  },
});
defineAction({ name: 'delete_member_group', title: 'Delete a group', effect: 'change', permission: [], description: 'Deletes the group. The members stay.', input: z.object({ group_id: groupId }), run: async (ctx, i) => { await own(ctx, i.group_id); await deleteRecord(ctx, 'member_group', i.group_id, { system: true }); return { ok: true }; } });

defineAction({
  name: 'create_group_tasks', title: 'Create a task for each group member', effect: 'change', permission: ['task.create', 'member.view'], description: 'Makes one task for every member of the group, for their lead care manager or one person. Running it again with the same subject does not make a second open task.',
  input: z.object({ group_id: groupId, subject: z.string().trim().min(1, 'Subject is required.').max(200).describe('Starts with a verb.'), due_date: z.iso.date().nullable().optional().describe('Due date.'), assign_to: z.string().min(1, 'Assignee is required.').describe('care_manager for each member’s lead care manager, or one person’s user id.'), description: z.string().trim().max(2000).optional().describe('More for the person doing it.') }),
  run: async (ctx, i) => {
    if (i.assign_to !== 'care_manager' && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assign_to])).length) throw fieldError('assign_to', 'Choose a staff member.');
    const people = await groupMembers(ctx, i.group_id, 'Tasks can be made for'); let made = 0; let fallback = 0;
    for (const m of people) { const who = i.assign_to === 'care_manager' ? (m.care_manager_id as string | null) : i.assign_to; if (!who) fallback += 1; await createTask(ctx, { subject: i.subject, due_date: i.due_date ?? null, assignee_id: who ?? ctx.user.id, member_id: m.id, description: i.description ?? null, source: 'Member group', source_key: `group:${i.group_id}:${m.id}:${i.subject.toLowerCase()}`.slice(0, 200) }); made += 1; }
    return { tasks: made, assigned_to_you: fallback };
  },
});
defineAction({
  name: 'create_group_letters', title: 'Create a letter for each group member', effect: 'change', permission: ['document.create', 'member.view'], description: 'Fills a letter template for every member of the group and files each letter on the member. Nothing is sent: staff post them, and can record that they did. A letter that would have an empty part is not made, and the part is named: write it on the template first.', input: z.object({ group_id: groupId, template_id: z.uuid('Template is required.').describe('A letter template.'), mailed: z.boolean().optional().describe('Record each letter as mailed today: an outreach attempt by mail.') }),
  run: async (ctx, i) => {
    const people = await groupMembers(ctx, i.group_id, 'Letters can be made for'); const letters: Array<{ member_id: string; name: string; document_id: string | null; missing: string[]; problem: string | null }> = [];
    for (const m of people) { try { if (i.mailed && m.mail_returned_on) throw badRequest('Mail came back from this address. Correct the address first.'); const r = await generateLetter(ctx, i.template_id, { memberId: m.id } as never); if (i.mailed) await logContact(ctx, m.id, { method: 'mail', outcome: 'other', comment: 'Outreach letter mailed' }); letters.push({ member_id: m.id, name: String(m._name), document_id: r.document.id, missing: r.missing, problem: null }); } catch (e) { letters.push({ member_id: m.id, name: String(m._name), document_id: null, missing: [], problem: (e as Error).message.replace('Write it in the text,', 'Write it on the template,') }); } }
    return { letters };
  },
});
