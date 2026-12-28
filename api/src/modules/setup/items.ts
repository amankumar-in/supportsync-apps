// Everything an agency can set up, in one list, each item marked: as SupportSync shipped it, changed by the agency, or the agency's own; and the way back to the shipped one.
// What an item is and how it is written comes from the handlers of the setup packs, so there is no second reading of setup. An item that a starter package brought counts as
// shipped until somebody changes it. Precedents: Salesforce Setup (standard and custom, "Reset to default"); Epic Foundation System, where a changed standard item keeps its origin.
import { z } from 'zod';
import { FIXED_FEDERAL_HOLIDAYS, iso, movingFederalHolidays } from '../../lib/us-holiday-dates.js';
import { query, queryAs } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { permissionsFor, roleTemplates } from '../../platform/default-roles.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { getPicklist, slug } from '../../platform/registry.js';
import { sameState, setupItem } from '../../platform/setup-history.js';
import { LIBRARY_GOALS } from '../clinical/plan-library.js';
import { itemHash, type SnapshotEntry } from '../platform-console/packs/diff.js';
import { SECTION_KEYS, type PackContent, type PackItem, type SectionKey } from '../platform-console/packs/safety.js';
import { HANDLERS, loadEnv, type Env } from '../platform-console/packs/sections.js';
import { workflowItem } from '../platform-console/packs/store.js';
import type { AgencyRecord } from '../platform-console/tenant-info.js';
import { STARTER_TEMPLATES } from '../messaging/service.js';
import { STARTER_TYPES } from '../scheduling/starter.js';
import { starterRules } from '../workflow/automation.js';
import { forgetAgencyWorkflows } from '../workflow/runtime.js';
import { STARTER_FORMS } from '../consents/standard.js';
import { SETTING_AREAS } from './settings-history.js';

export type Origin = 'shipped' | 'changed' | 'own';
export const ORIGINS: Record<Origin, string> = { shipped: 'Shipped', changed: 'Changed by your agency', own: 'Created by your agency' };
export interface Item { key: string; label: string; origin: Origin; /** The starter package it came with. */ from: string | null; can_reset: boolean; to: string }
interface Group { key: string; label: string; to: string; permission: string; items: Item[] }

/** The setup of this agency, read and written as the person who works in it. */
export async function envOf(ctx: Ctx): Promise<Env> {
  const env = await loadEnv(ctx.agency as unknown as AgencyRecord, { user: ctx.user, ip: ctx.ip ?? '' }); return { ...env, ctx, actor: { id: ctx.user.id, name: ctx.user.name } };
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');
const SECTIONS: Record<SectionKey, { label: string; to: string; toItem?: (i: PackItem) => string; permission: string }> = {
  programs: { label: 'Programs', to: '/o/program', permission: 'program.view' }, program_rules: { label: 'Program rules', to: '/o/program', permission: 'program_rule.view' },
  picklists: { label: 'Picklists', to: '/setup/lists', toItem: (i) => `/setup/lists/${encodeURIComponent(i.key)}`, permission: 'setup.customize' }, custom_fields: { label: 'Custom fields', to: '/setup/objects', toItem: (i) => `/setup/objects/${text(i.data.object)}?tab=fields`, permission: 'setup.customize' },
  record_types: { label: 'Record names and page layouts', to: '/setup/objects', toItem: (i) => `/setup/objects/${i.key}`, permission: 'setup.customize' }, saved_views: { label: 'Shared list views', to: '/setup/objects', toItem: (i) => `/o/${text(i.data.object)}`, permission: 'setup.customize' },
  roles: { label: 'Roles', to: '/setup/roles', permission: 'setup.roles' }, workflows: { label: 'Workflows', to: '/setup/workflows', permission: 'setup.customize' }, automation_rules: { label: 'Automation rules', to: '/setup/automation', permission: 'automation.build' },
  approvals: { label: 'Approval processes', to: '/setup/approvals', permission: 'setup.customize' }, forms: { label: 'Forms and note templates', to: '/setup/forms', permission: 'forms.build' }, care_goals: { label: 'Care plan goals and actions', to: '/care-plans/library', permission: 'care_plan_template.view' },
  care_plans: { label: 'Care plan templates', to: '/care-plans/library', permission: 'care_plan_set.view' }, appointment_types: { label: 'Appointment types', to: '/o/appointment_type', permission: 'appointment_type.view' }, task_templates: { label: 'Task templates', to: '/admin/todo?tab=templates', permission: 'task_template.view' },
  holidays: { label: 'Holidays', to: '/o/agency_holiday', permission: 'agency_holiday.view' }, reports: { label: 'Shared reports', to: '/reports', permission: 'reports.view' }, document_templates: { label: 'Document templates', to: '/o/document_template', permission: 'document_template.view' }, message_templates: { label: 'Message templates', to: '/messages/templates', permission: 'message_template.view' },
  service_codes: { label: 'Service codes', to: '/o/service_code', permission: 'service_code.view' }, note_rules: { label: 'Note rules', to: '/notes/settings', permission: 'setup.customize' }, courses: { label: 'Courses', to: '/workforce/training', permission: 'training_course.view' },
  need_categories: { label: 'Needs of the resource directory', to: '/admin/referrals', permission: 'need_category.view' }, credential_rules: { label: 'Expired credentials', to: '/workforce/settings', permission: 'workforce.manage' },
};

/** What a starter package that is still installed left for each item. A later install of the same item counts. */
interface Brought { name: string; hash: string; item: PackItem }
export async function broughtBy(agencyId: string): Promise<Map<string, Brought>> {
  const rows = await queryAs<{ name: string; snapshot: SnapshotEntry[]; content: PackContent }>('controls', `select p.name, i.snapshot, v.content from pc_pack_install i join pc_pack p on p.id = i.pack_id join pc_pack_version v on v.id = i.version_id where i.agency_id = $1 and i.status = 'applied' and p.kind = 'starter' order by i.installed_at`, [agencyId]); const out = new Map<string, Brought>();
  for (const r of rows) for (const s of r.snapshot) { const item = r.content.sections[s.section]?.find((x) => x.key === s.key); if (item) out.set(`${s.section}:${s.key}`, { name: r.name, hash: s.afterHash, item }); } return out;
}

/** The shipped form of an item that every agency gets without a package, or null when SupportSync ships none. */
function shippedItem(section: SectionKey, item: PackItem): PackItem | null {
  if (section === 'workflows') return workflowItem(item.key);
  if (section === 'automation_rules') { const r = starterRules.find((x) => x.seedKey === item.key); return r ? { key: r.seedKey, label: r.name, data: { name: r.name, description: r.description, object: r.object, category: r.category, body: r.body as unknown as Record<string, unknown> } } : null; }
  if (section === 'roles') { const r = roleTemplates.find((x) => x.key === item.key); return r ? { key: r.key, label: r.name, data: { name: r.name, description: r.description, permissions: permissionsFor(r).sort(), recordAccess: r.recordAccess, ...(item.data.basedOn ? { basedOn: item.data.basedOn } : {}) } } : null; }
  if (section === 'appointment_types') { const t = STARTER_TYPES.find((x) => slug(String(x.name)) === item.key); return t ? { key: item.key, label: String(t.name), data: { ...t, status: 'active' } } : null; }
  if (section === 'message_templates') for (const t of STARTER_TEMPLATES) for (const es of [false, true]) {
    const name = es ? `${t.name} (Spanish, needs review)` : t.name; const language = es ? 'spanish' : 'english';
    if ((es && !t.es) || `${language}:${t.channel}:${slug(name)}` !== item.key) continue;
    return { key: item.key, label: name, data: { name, channel: t.channel, purpose: t.purpose, language, folder: t.folder, scope: 'team', body: es ? t.es! : t.body, active: true, ...(es ? {} : { shortcut: t.shortcut, ...(t.subject ? { subject: t.subject } : {}) }) } };
  }
  if (section === 'document_templates') { const f = STARTER_FORMS.find((x) => `signable:${slug(x.name)}` === item.key); return f ? { key: item.key, label: f.name, data: { name: f.name, body: f.body, summary: f.summary, what_it_means: f.what_it_means } } : null; }
  return null;
}
/** Items whose parts the agency can only change: without a change there is nothing to list. */
const OVERRIDES = new Set<SectionKey>(['picklists', 'record_types']);
const asShippedList = (key: string, options: unknown): boolean => {
  const shipped = getPicklist(key)?.options; const mine = (options ?? []) as Array<{ value: string; label: string; active?: boolean }>; if (!shipped) return false; const own = mine.filter((o) => !shipped.some((x) => x.value === o.value));
  return own.every((o) => o.active === false) && sameState(mine.filter((o) => !own.includes(o)).map(faceOf), shipped.map(faceOf));
};
/** The federal holidays every agency starts with. */
const federal = (name: string, date: string): boolean => [...movingFederalHolidays(Number(date.slice(0, 4))), ...FIXED_FEDERAL_HOLIDAYS].some((h) => h.name === name && date.endsWith('date' in h ? h.date.slice(4) : iso(2000, h.month, h.day).slice(4)));
const faceOf = (o: object) => { const { value, label, color, active } = o as { value: string; label: string; color?: string | null; active?: boolean }; return { value, label, color: color ?? null, active: active !== false }; };
/** What the list compares: a shipped part that the agency's record leaves empty is not a change. */
const differs = (section: SectionKey, is: PackItem, shipped: PackItem): boolean => {
  if (section === 'automation_rules') return !sameState({ n: is.data.name, b: is.data.body }, { n: shipped.data.name, b: shipped.data.body });
  if (section === 'workflows') return !sameState({ n: is.data.name, b: is.data.body }, { n: shipped.data.name, b: shipped.data.body });
  // A pack does not carry the Spanish name, so its absence there says nothing about a change.
  return Object.entries(shipped.data).some(([k, v]) => !(v === false && !is.data[k]) && !(k === 'name_es' && !(k in is.data)) && !sameState(Array.isArray(v) ? [...v].sort() : v, Array.isArray(is.data[k]) ? [...(is.data[k] as unknown[])].sort() : is.data[k]));
};

/** Roles that a person at the agency changed, by key. What SupportSync itself added to a role is no change of the agency. */
async function rolesTouched(agencyId: string): Promise<Set<string>> { return new Set((await query<{ key: string }>(`select distinct r.key from setup_change c join role r on r.id::text = c.item and r.agency_id = c.agency_id where c.agency_id = $1 and c.kind = 'role' and c.user_id is not null`, [agencyId])).map((r) => r.key)); }

export async function setupGroups(ctx: Ctx, only?: string | null): Promise<Group[]> {
  const env = await envOf(ctx); const brought = await broughtBy(ctx.agency.id); const touched = await rolesTouched(ctx.agency.id); const groups: Group[] = [];
  for (const section of SECTION_KEYS) {
    const def = SECTIONS[section]; if ((only && only !== section) || !ctx.can(def.permission)) continue; const h = HANDLERS[section]; const { items, leftOut } = await h.read(env); const standard = (await h.standard?.(env)) ?? new Set<string>();
    const mayWrite = ctx.can(def.permission.replace(/\.view$/, '.edit'));
    const list = items.map((i): Item => {
      const b = brought.get(`${section}:${i.key}`); const to = def.toItem?.(i) ?? def.to; const base = { key: i.key, label: section === 'holidays' ? `${i.label}, ${String(i.data.date).slice(0, 4)}` : i.label, to };
      if (b) { const same = itemHash(i) === b.hash; return { ...base, origin: same ? 'shipped' : 'changed', from: b.name, can_reset: !same && mayWrite }; }
      // After a reset a value that records may hold stays on the list, no longer offered. The list is the shipped one again.
      if (section === 'picklists' && asShippedList(i.key, i.data.options)) return { ...base, origin: 'shipped', from: null, can_reset: false };
      if (section === 'holidays' && federal(String(i.data.name), String(i.data.date).slice(0, 10))) return { ...base, origin: 'shipped', from: null, can_reset: false };
      if (OVERRIDES.has(section)) return { ...base, origin: section === 'picklists' && !getPicklist(i.key) ? 'own' : 'changed', from: null, can_reset: mayWrite && !(section === 'picklists' && !getPicklist(i.key)) };
      if (standard.has(i.key)) return { ...base, origin: 'shipped', from: null, can_reset: false };
      if ((section === 'care_goals' || section === 'care_plans') && i.data.library_key) return { ...base, origin: 'changed', from: null, can_reset: section === 'care_goals' && mayWrite };
      const shipped = shippedItem(section, i); if (!shipped) return { ...base, origin: 'own', from: null, can_reset: false };
      const changed = section === 'roles' ? touched.has(i.key) && differs(section, i, shipped) : differs(section, i, shipped); return { ...base, origin: changed ? 'changed' : 'shipped', from: null, can_reset: changed && mayWrite && section !== 'document_templates' /* new wording needs its approval, on the page of consent forms */ };
    });
    // What a pack leaves out is still the agency's own.
    for (const x of leftOut) if (!list.some((i) => i.label === x.label)) list.push({ key: slug(x.label), label: x.label, origin: 'own', from: null, can_reset: false, to: def.to });
    if (section === 'forms') for (const f of await query<{ key: string; name: string }>(`select key, name from o_form_definition where agency_id = $1 and deleted_at is null and standard`, [ctx.agency.id])) list.push({ key: f.key, label: f.name, origin: 'shipped', from: null, can_reset: false, to: def.to });
    groups.push({ key: section, label: def.label, to: def.to, permission: def.permission, items: list.sort((a, b2) => a.label.localeCompare(b2.label)) });
  }
  if ((!only || only === 'settings') && ctx.can('setup.agency')) {
    const s = (ctx.agency.settings ?? {}) as Record<string, unknown>; const set = (v: unknown): boolean => v !== null && v !== undefined && !(typeof v === 'object' && Object.keys(v as object).length === 0);
    groups.push({ key: 'settings', label: 'Settings', to: '/admin?tab=settings', permission: 'setup.agency', items: Object.entries(SETTING_AREAS).map(([key, a]): Item => ({ key, label: a.label, origin: set(s[key]) ? 'changed' : 'shipped', from: null, can_reset: set(s[key]) && !a.own, to: a.to })).sort((a, b) => a.label.localeCompare(b.label)) });
  }
  return groups;
}

/** Puts an item back the way SupportSync shipped it. The change goes into the setup history, so that the agency's own version can be put back in turn. */
export async function resetItem(ctx: Ctx, section: string, key: string): Promise<{ label: string }> {
  const [group] = await setupGroups(ctx, section); const item = group?.items.find((i) => i.key === key); if (!group || !item) throw badRequest('This item was not found.');
  if (item.origin === 'own') throw badRequest('Your agency created this item, so there is no shipped version of it.'); if (item.origin === 'shipped') throw badRequest('This item is as it was shipped.'); if (!item.can_reset) throw badRequest(`${item.label} is changed back on its own page.`);
  if (!ctx.can(group.permission.replace(/\.view$/, '.edit'))) throw forbidden(); const how = { source: 'restore' as const, note: 'Put back as shipped' };
  if (section === 'settings') { await setupItem('setting')!.apply!(ctx, key, null, how); return { label: item.label }; }
  const env = await envOf(ctx); const sec = section as SectionKey; const b = (await broughtBy(ctx.agency.id)).get(`${section}:${key}`);
  if (!b && sec === 'picklists') { await setupItem('picklist')!.apply!(ctx, key, null, how); return { label: item.label }; }
  if (!b && sec === 'record_types') { for (const kind of ['record_type', 'record_layout']) if (await setupItem(kind)!.read!(ctx, key)) await setupItem(kind)!.apply!(ctx, key, null, how); return { label: item.label }; }
  const is = (await HANDLERS[sec].read(env)).items.find((i) => i.key === key)!; const goal = sec === 'care_goals' ? LIBRARY_GOALS.find((g) => g.key === is.data.library_key) : null;
  const shipped = b?.item ?? (goal ? { ...is, data: { ...is.data, problem: null, ...(({ key: _k, ...g }) => g)(goal) } } : shippedItem(sec, is)); if (!shipped) throw badRequest(`${item.label} is changed back on its own page.`);
  if (sec === 'roles') { const [r] = await query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [ctx.agency.id, key]); await setupItem('role')!.apply!(ctx, r!.id, { name: shipped.data.name, description: shipped.data.description ?? null, permissions: shipped.data.permissions, record_access: shipped.data.recordAccess } as never, how); return { label: item.label }; }
  const refs = is.refs; await HANDLERS[sec].apply(env, { ...shipped, ...(refs ? { refs } : {}) }); invalidateAgencySetup(ctx.agency.id); forgetAgencyWorkflows(ctx.agency.id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Put back as shipped: ${item.label}`, ip: ctx.ip });
  return { label: item.label };
}

const anyone = (ctx: Ctx) => { if (!['setup.agency', 'setup.customize', 'setup.users', 'setup.roles'].some((p) => ctx.can(p))) throw forbidden('Only administrators can open Admin.'); };
defineAction({
  name: 'list_setup_items', title: 'View what is shipped and what your agency changed', effect: 'read', permission: [], description: 'Every item an agency sets up (programs, lists, fields, layouts, roles, workflows, rules, forms, templates, settings), each marked as shipped by SupportSync, changed by the agency or created by it, with the starter package it came from.',
  input: z.object({ group: z.enum([...SECTION_KEYS, 'settings']).nullish().describe('Only this kind of item, such as roles or workflows') }),
  run: async (ctx, i) => { anyone(ctx); const groups = await setupGroups(ctx, i.group); return { groups: groups.map((g) => ({ ...g, counts: { shipped: g.items.filter((x) => x.origin === 'shipped').length, changed: g.items.filter((x) => x.origin === 'changed').length, own: g.items.filter((x) => x.origin === 'own').length } })) }; },
});
defineAction({
  name: 'reset_setup_item', title: 'Put a setup item back as shipped', effect: 'final', permission: [], description: 'Replaces the agency’s changes to one item with the version SupportSync shipped, or the version of the starter package it came from. The change is in the setup history.',
  input: z.object({ group: z.enum([...SECTION_KEYS, 'settings']).describe('The kind of item, from list_setup_items'), key: z.string().max(200).describe('The item, from list_setup_items') }),
  run: async (ctx, i) => { anyone(ctx); return resetItem(ctx, i.group, i.key); },
});
