// What one person can do, and why: every function of every record type with the role that gives it, how far it reaches and what is withheld. Beside it: two
// sides of a step that needs two people, giving a person the access of a colleague, and moving everybody from one role to another.
// Precedent: "View summary" of a user's permission sets in the leading CRM, and "copy access from" of the leading document products.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { agencyObjects, updateRecord } from '../../platform/engine.js';
import { permissionCatalog, specialPermissions } from '../../platform/permissions.js';
import { limitsOf, lockOf, MORE_ROLES, type Reach, type RolePart, together } from '../../platform/staff-roles.js';
import { heldPermissions } from '../platform-console/holdings.js';
import { switchedOff } from '../platform-console/switches.js';
import { assertDatedPeople, assertMayGrantRole } from './access.js';
import { INTERNAL } from './objects-people.js';
import { setPrograms } from './service.js';

const PERSON = (words: string) => z.string().min(1, `${words} is required.`).max(80).describe(`${words}, from find_staff.`);
interface Holder { user_id: string; name: string; status: string; team_id: string | null; main: RolePart; more: RolePart[] }
async function holderOf(ctx: Ctx, userId: string): Promise<Holder> {
  const [m] = await query<{ user_id: string; name: string; status: string; team_id: string | null; main: RolePart; more_roles: RolePart[] }>(`select m.user_id, u.name, m.status, m.team_id, json_build_object('id', r.id, 'key', r.key, 'name', r.name, 'based_on', r.based_on, 'permissions', r.permissions, 'record_access', r.record_access) as main, ${MORE_ROLES}
    from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
  if (!m) throw notFound('Staff member'); return { ...m, more: m.more_roles };
}

// ---------- Two sides of one step ----------
/** Rights that together let one person ask and decide. Nobody ever decides on their own request; whoever holds both needs a second person for their own. */
const PAIRS: Array<{ ask: string; decide: string; what: string }> = [
  { ask: 'billing.request_write_off', decide: 'billing.write_off', what: 'Ask for write-offs and approve them' },
  { ask: 'payer_contract.edit', decide: 'billing.approve_setup', what: 'Change contracts and rates, and approve these changes' },
  { ask: 'data.export', decide: 'report_release.edit', what: 'Ask to share a report outside the agency, and approve it' },
  { ask: 'notes.sign', decide: 'notes.cosign', what: 'Write notes and co-sign them' },
  { ask: 'flex_fund.create', decide: 'notes.approve_funds', what: 'Ask for flexible funds and approve them' },
  { ask: 'grants.manage', decide: 'grants.flag_review', what: 'Charge grants and resolve duplicate funding' },
];
const pairsOf = (held: Iterable<string>) => { const has = new Set(held); return PAIRS.filter((p) => has.has(p.ask) && has.has(p.decide)).map((p) => p.what); };

defineAction({
  name: 'check_role_for_staff', title: 'Check a role before giving it', effect: 'read', permission: ['setup.users'], description: 'Says what a role would add for a staff member, which steps need a second person because they would hold both sides, and why the role cannot be given, if so.',
  input: z.object({ user_id: PERSON('Staff member'), role_id: z.uuid('Role is required.').describe('The role.'), as_main: z.boolean().default(false).describe('In place of the main role instead of beside it.') }),
  run: async (ctx, i) => {
    const h = await holderOf(ctx, i.user_id); const [role] = await query<RolePart>(`select id, key, name, based_on, permissions, record_access from role where id = $1 and agency_id = $2 and retired_at is null`, [i.role_id, ctx.agency.id]); if (!role) throw fieldError('role_id', 'Choose a role.');
    const had = together(h.main, h.more, ctx.agency.timezone).permissions; const next = i.as_main ? together(role, h.more.filter((r) => r.id !== role.id), ctx.agency.timezone).permissions : together(h.main, [...h.more, { ...role, starts_on: null, ends_on: null }], ctx.agency.timezone).permissions;
    const before = new Set(pairsOf(had)); const one = !i.as_main && (limitsOf(h.main) || limitsOf(role)) ? 'A trainee or an auditor holds one role only.' : null;
    return { blocked: one, both_sides: pairsOf(next).filter((p) => !before.has(p)), adds: next.filter((p) => !had.includes(p)).length, removes: had.filter((p) => !next.includes(p)).length };
  },
});

// ---------- What this person can do ----------
defineAction({
  name: 'show_staff_permissions', title: 'See what a person can do', effect: 'read', permission: ['setup.users'], description: 'Every function a staff member has today by area and record type, with the role that gives it, how far it reaches (own, team or all records), and what their role allows but the agency does not have on.',
  input: z.object({ user_id: PERSON('Staff member') }),
  run: async (ctx, i) => {
    const h = await holderOf(ctx, i.user_id); const all = together(h.main, h.more, ctx.agency.timezone); const [limit] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and (cardinality(within_programs) > 0 or cardinality(within_sites) > 0)`, [ctx.agency.id, i.user_id]); const { permissions, withheld } = heldPermissions(ctx.agency, all.permissions, (await switchedOff('read_only', ctx.agency.id))?.message);
    const givers = (p: string) => all.roles.filter((r) => r.permissions.includes(p) && !lockOf(r, p)).map((r) => r.name);
    const catalog = permissionCatalog(); const own = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o.plural]));
    const right = (p: string) => (all.permissions.includes(p) ? { from: givers(p), withheld: withheld.get(p)?.message ?? null } : null);
    const objects = catalog.objects.flatMap((o) => {
      const functions = catalog.actions.flatMap((action) => { const r = right(`${o.key}.${action}`); return r ? [{ action, ...r }] : []; });
      return functions.length ? [{ key: o.key, label: own.get(o.key) ?? o.label, group: o.group, reach: (limit && all.reach(o.key) === 'all' ? 'within' : all.reach(o.key)) as Reach, functions }] : [];
    });
    const special = specialPermissions.flatMap((s) => { const r = right(s.key); return r ? [{ key: s.key, label: s.label, group: s.group, ...r }] : []; });
    const roles = all.roles.map((r) => r.id);
    const categories = await query<{ category: string }>(`select category from doc_category_access where agency_id = $1 group by category having bool_or((who_type = 'user' and who_id = $2) or (who_type = 'role' and who_id = any($3::text[])) or (who_type = 'team' and who_id = $4)) is not true`, [ctx.agency.id, i.user_id, roles, h.team_id]);
    return {
      name: h.name, active: h.status === 'active', roles: all.roles.map((r) => ({ id: r.id, name: r.name, main: r.id === h.main.id, reach: r.record_access, starts_on: r.starts_on ?? null, ends_on: r.ends_on ?? null })), later: h.more.filter((r) => r.starts_on && r.starts_on > agencyToday(ctx)).map((r) => ({ name: r.name, starts_on: r.starts_on })),
      objects, special, both_sides: pairsOf(permissions), closed_categories: permissions.has('setup.customize') ? [] : categories.map((c) => c.category),
    };
  },
});

// ---------- The access of a colleague ----------
const PARTS = ['roles', 'team', 'programs', 'site', 'folders', 'categories'] as const; type Part = (typeof PARTS)[number];
export const PART_LABEL: Record<Part, string> = { roles: 'Additional roles', team: 'Team', programs: 'Programs', site: 'Site', folders: 'Document folders', categories: 'Document categories' };
/** Why the person who copies may not copy this part, or null. */
const mayPart = (ctx: Ctx, part: Part): string | null => (part === 'roles' && !ctx.can('setup.roles') ? 'Needs the right to manage roles' : ['programs', 'site'].includes(part) && !ctx.can('workforce.manage') ? 'Needs the right to manage staff profiles' : ['folders', 'categories'].includes(part) && !ctx.can('setup.customize') ? 'Needs the right to customize' : null);
async function difference(ctx: Ctx, from: Holder, to: Holder) {
  const a = ctx.agency.id; const today = agencyToday(ctx);
  const profile = async (id: string) => (await query<{ id: string; program_ids: string[] | null; site_id: string | null }>(`select id, program_ids, site_id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [a, id]))[0];
  const [pf, pt] = [await profile(from.user_id), await profile(to.user_id)];
  // A role that ends, ends for both on the same day. Limits of a trainee or an auditor stay.
  const roles = limitsOf(to.main) ? [] : from.more.filter((r) => (!r.ends_on || r.ends_on >= today) && r.id !== to.main.id && !limitsOf(r) && !to.more.some((t) => t.id === r.id));
  const team = from.team_id && from.team_id !== to.team_id ? await query<{ id: string; name: string }>(`select id, name from team where id = $1 and agency_id = $2`, [from.team_id, a]) : [];
  const programs = await query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and deleted_at is null and id::text = any($2::text[]) and not id::text = any($3::text[]) order by name`, [a, pf?.program_ids ?? [], pt?.program_ids ?? []]);
  const site = pf?.site_id && pf.site_id !== pt?.site_id ? await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and id = $2 and deleted_at is null`, [a, pf.site_id]) : [];
  const folders = await query<{ id: string; name: string; level: string }>(`select g.target_id as id, f.name, g.level from doc_grant g join o_document_folder f on f.id = g.target_id and f.deleted_at is null where g.agency_id = $1 and g.target_type = 'folder' and g.who_type = 'user' and g.who_id = $2 and not exists (select 1 from doc_grant t where t.target_type = 'folder' and t.target_id = g.target_id and t.who_type = 'user' and t.who_id = $3) order by f.name`, [a, from.user_id, to.user_id]);
  const lists = await query<{ id: string }>(`select category as id from doc_category_access c where agency_id = $1 and who_type = 'user' and who_id = $2 and not exists (select 1 from doc_category_access t where t.agency_id = c.agency_id and t.category = c.category and t.who_type = 'user' and t.who_id = $3)`, [a, from.user_id, to.user_id]);
  const names = lists.length ? new Map((await (await import('../documents/admin.js')).librarySetup(ctx)).categories.map((c) => [c.value, c.label])) : new Map<string, string>();
  return { roles, team, programs, site, folders, categories: lists.map((c) => ({ id: c.id, name: names.get(c.id) ?? 'A category that is no longer used' })), profiles: { from: pf, to: pt } };
}
const pairOf = async (ctx: Ctx, i: { from_user_id: string; to_user_id: string }) => {
  if (i.from_user_id === i.to_user_id) throw fieldError('from_user_id', 'Choose someone else.'); if (i.to_user_id === ctx.user.id) throw forbidden('Somebody else must change your own access.');
  const [from, to] = [await holderOf(ctx, i.from_user_id), await holderOf(ctx, i.to_user_id)]; return { from, to, diff: await difference(ctx, from, to) };
};
const COPY = { from_user_id: PERSON('Copy from'), to_user_id: PERSON('Staff member') };

defineAction({
  name: 'compare_staff_access', title: 'Compare the access of two people', effect: 'read', permission: ['setup.users'], description: 'What one staff member has that another does not: additional roles, team, programs, site, and the document folders and categories opened to them by name. Read this before copy_staff_access.',
  input: z.object(COPY),
  run: async (ctx, i) => {
    const { from, to, diff } = await pairOf(ctx, i);
    return { from: { name: from.name, role: from.main.name }, to: { name: to.name, role: to.main.name }, parts: PARTS.map((part) => ({ part, label: PART_LABEL[part], items: diff[part].map((x) => x.name), refused: mayPart(ctx, part) })) };
  },
});
defineAction({
  name: 'copy_staff_access', title: 'Copy access from a colleague', effect: 'final', permission: ['setup.users'], description: 'Gives a staff member the chosen parts of a colleague’s access, beside what they have. The main role is not copied, and nothing is taken away. Folders of members and shared single files are not copied.',
  input: z.object({ ...COPY, parts: z.array(z.enum(PARTS)).min(1, 'Choose what to copy.').max(PARTS.length).describe('What to copy.') }),
  run: async (ctx, i) => {
    const { from, to, diff } = await pairOf(ctx, i); if (to.status === 'deactivated') throw badRequest(`${to.name} has no access. Activate it first.`); const a = ctx.agency.id; const at = now(); const done: Record<string, { from: unknown; to: unknown }> = {};
    for (const part of i.parts) { const why = mayPart(ctx, part); if (why) throw forbidden(`${PART_LABEL[part]}: ${why.charAt(0).toLowerCase()}${why.slice(1)}.`); }
    const chosen = (part: Part) => i.parts.includes(part) && diff[part].length > 0; const names = (part: Part) => diff[part].map((x) => x.name);
    if (chosen('roles')) for (const r of diff.roles) { await assertMayGrantRole(ctx, r.id); await query(`insert into staff_role (agency_id, user_id, role_id, starts_on, ends_on, added_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, user_id, role_id) do nothing`, [a, to.user_id, r.id, r.starts_on ?? null, r.ends_on ?? null, ctx.user.id, at]); }
    if (chosen('team')) await query(`update membership set team_id = $3, updated_at = $4 where agency_id = $1 and user_id = $2`, [a, to.user_id, from.team_id, at]);
    if (chosen('programs')) await setPrograms(ctx, to.user_id, [...(diff.profiles.to?.program_ids ?? []), ...diff.programs.map((p) => p.id)]);
    if (chosen('site') && diff.profiles.to) await updateRecord(ctx, 'staff_profile', diff.profiles.to.id, { site_id: diff.site[0]!.id, [INTERNAL]: true }, { system: true });
    if (chosen('folders')) for (const f of diff.folders) await query(`insert into doc_grant (agency_id, target_type, target_id, who_type, who_id, level, created_by, created_at) values ($1,'folder',$2,'user',$3,$4,$5,$6) on conflict (target_type, target_id, who_type, who_id) do nothing`, [a, f.id, to.user_id, f.level, ctx.user.id, at]);
    if (chosen('categories')) for (const c of diff.categories) await query(`insert into doc_category_access (agency_id, category, who_type, who_id, created_by, created_at) values ($1,$2,'user',$3,$4,$5) on conflict do nothing`, [a, c.id, to.user_id, ctx.user.id, at]);
    for (const part of PARTS) if (chosen(part)) done[PART_LABEL[part]] = { from: null, to: names(part) };
    if (!Object.keys(done).length) throw conflict(`${to.name} has all of this already.`);
    await audit({ agencyId: a, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: to.user_id, recordLabel: to.name, summary: `Copied access from ${from.name}: ${Object.keys(done).map((k) => k.toLowerCase()).join(', ')}`, changes: done, ip: ctx.ip, userAgent: ctx.userAgent });
    return { copied: Object.keys(done) };
  },
});

defineAction({
  name: 'set_staff_places', title: 'Set a person’s site and programs', effect: 'change', permission: ['workforce.manage'], description: 'Sets the site a staff member works at and the programs they work in. The courses and screenings of the programs are assigned at once.',
  input: z.object({ user_id: PERSON('Staff member'), site_id: z.uuid().nullable().describe('The site, or empty.'), program_ids: z.array(z.uuid()).max(100).describe('All programs of the person.'),
    limit_program_ids: z.array(z.uuid()).max(100).optional().describe('The person sees only the leads and referrals of these programs. Empty for no limit. Leave out to keep.'),
    limit_counties: z.array(z.string().max(60)).max(60).optional().describe('The person sees only the leads and referrals of these counties. Empty for no limit. Leave out to keep.'),
    limit_site_ids: z.array(z.uuid()).max(100).optional().describe('The person sees only the leads and referrals of programs at these sites. Empty for no limit. Leave out to keep.') }),
  run: async (ctx, i) => {
    const [profile] = await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, i.user_id]); if (!profile) throw notFound('Staff profile');
    if (i.site_id && !(await query(`select 1 from o_site where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, i.site_id])).length) throw fieldError('site_id', 'Choose a site of your agency.');
    const limits = Object.fromEntries((['limit_program_ids', 'limit_counties', 'limit_site_ids'] as const).flatMap((k) => (i[k] ? [[k, i[k]]] : [])));
    // Nobody widens or lifts the limit on their own access.
    if (Object.keys(limits).length && i.user_id === ctx.user.id) throw forbidden('Somebody else must change your own limits.');
    await updateRecord(ctx, 'staff_profile', profile.id, { site_id: i.site_id, ...limits, [INTERNAL]: true }, { system: true }); await setPrograms(ctx, i.user_id, i.program_ids); return { ok: true };
  },
});

// ---------- Everybody of one role ----------
const holdersOfRole = (agencyId: string, roleId: string) => query<{ user_id: string; name: string; main: boolean; status: string }>(`select m.user_id, u.name, m.role_id = $2 as main, m.status from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and (m.role_id = $2 or exists (select 1 from staff_role s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.role_id = $2)) order by u.name`, [agencyId, roleId]);
defineAction({
  name: 'list_people_of_role', title: 'List who holds a role', effect: 'read', permission: ['setup.roles'], description: 'The staff members with a role, as their main role or beside it. A role that somebody holds cannot be deleted; move_role_holders gives them another one.', input: z.object({ role_id: z.uuid('Role is required.').describe('The role.') }),
  run: async (ctx, i) => ({ people: await holdersOfRole(ctx.agency.id, i.role_id) }),
});
defineAction({
  name: 'move_role_holders', title: 'Move people to another role', effect: 'final', permission: ['setup.users', 'setup.roles'], description: 'Gives everybody who holds one role another one in its place. Their other roles stay.', input: z.object({ role_id: z.uuid('Role is required.').describe('The role they have.'), to_role_id: z.uuid('New role is required.').describe('The role they get.') }),
  run: async (ctx, i) => {
    if (i.role_id === i.to_role_id) throw fieldError('to_role_id', 'Choose another role.'); const [old] = await query<{ name: string }>(`select name from role where id = $1 and agency_id = $2`, [i.role_id, ctx.agency.id]); if (!old) throw notFound('Role');
    const role = await assertMayGrantRole(ctx, i.to_role_id); const people = await holdersOfRole(ctx.agency.id, i.role_id); if (!people.length) throw conflict('Nobody has this role.');
    if (people.some((p) => p.user_id === ctx.user.id)) throw badRequest('You hold this role yourself. Somebody else must move you to another role.');
    const more = new Set((await query<{ user_id: string }>(`select user_id from staff_role where agency_id = $1 and role_id <> $2`, [ctx.agency.id, i.role_id])).map((r) => r.user_id));
    const stuck = limitsOf(role) ? people.filter((p) => !p.main || more.has(p.user_id)) : []; if (stuck.length) throw badRequest(`${role.name} can only be somebody’s one role. Remove the additional roles of ${stuck.map((p) => p.name).join(', ')} first.`);
    await assertDatedPeople(ctx.agency.id, people.map((p) => p.user_id), role);
    // At least one person who can manage users and roles stays: the person who does this holds both rights and is not among them.
    const { transaction } = await import('../../db/client.js'); const at = now();
    await transaction(async (q) => {
      await q(`update membership set role_id = $3, updated_at = $4 where agency_id = $1 and role_id = $2`, [ctx.agency.id, i.role_id, i.to_role_id, at]);
      await q(`insert into staff_role (agency_id, user_id, role_id, starts_on, ends_on, added_by, created_at) select s.agency_id, s.user_id, $3, s.starts_on, s.ends_on, $4, $5 from staff_role s join membership m on m.agency_id = s.agency_id and m.user_id = s.user_id where s.agency_id = $1 and s.role_id = $2 and m.role_id <> $3 on conflict (agency_id, user_id, role_id) do nothing`, [ctx.agency.id, i.role_id, i.to_role_id, ctx.user.id, at]);
      await q(`delete from staff_role s using membership m where m.agency_id = s.agency_id and m.user_id = s.user_id and s.agency_id = $1 and (s.role_id = $2 or (s.role_id = $3 and m.role_id = $3))`, [ctx.agency.id, i.role_id, i.to_role_id]);
      await q(`update invitation set role_id = $3 where agency_id = $1 and role_id = $2 and accepted_at is null and revoked_at is null`, [ctx.agency.id, i.role_id, i.to_role_id]);
    });
    for (const p of people) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: p.user_id, recordLabel: p.name, summary: `Moved from the role ${old.name} to ${role.name}`, changes: { [p.main ? 'Role' : 'Additional role']: { from: old.name, to: role.name } }, ip: ctx.ip, userAgent: ctx.userAgent });
    return { moved: people.length, message: `${count(people.length, 'person', 'people')} moved to ${role.name}` };
  },
});
