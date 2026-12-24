// Whose access a rule works with (CUST-120): every record type and field (SupportSync automation, as rules always did), the person who set it off, or a named access that lists
// the record types and fields it may write. Kept in the agency's workflow settings; every write of a rule asks here first.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getObject } from '../../platform/registry.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { agencySetup, saveAgencySetup, type WorkflowSettings } from './store.js';
import { fieldName, typeName } from './words.js';
import type { RuleBody } from './types.js';

export type NamedAccess = NonNullable<WorkflowSettings['ruleAccess']>[number];
export const accessesOf = async (agencyId: string): Promise<NamedAccess[]> => (await agencySetup(agencyId)).settings.ruleAccess ?? [];

/** Why this access does not allow the write, or null. */
export async function accessRefusal(agencyId: string, access: NamedAccess, op: 'create' | 'change' | 'delete', object: string, keys: string[]): Promise<string | null> {
  const type = access.types.find((t) => t.object === object); const said = { create: 'create', change: 'change', delete: 'delete' }[op]; const plural = getObject(object)?.plural.toLowerCase() ?? 'these records';
  if (!type?.[op]) return `The access “${access.name}” does not let this rule ${said} ${plural}.`;
  if (op === 'delete' || !type.fields.length) return null;
  const shut = keys.filter((k) => !type.fields.includes(k)); return shut.length ? `The access “${access.name}” does not let this rule set ${(await Promise.all(shut.map((k) => fieldName(agencyId, object, k)))).join(', ')} of ${plural}.` : null;
}

const Type = z.object({ object: z.string().min(1).max(60), create: z.boolean(), change: z.boolean(), delete: z.boolean(), fields: z.array(z.string().max(80)).max(300) });
async function said(agencyId: string, a: NamedAccess): Promise<Record<string, string>> {
  const rows = await Promise.all(a.types.map(async (t) => [await typeName(agencyId, t.object), `${[t.create && 'create', t.change && 'change', t.delete && 'delete'].filter(Boolean).join(', ') || 'nothing'}; ${t.fields.length ? (await Promise.all(t.fields.map((f) => fieldName(agencyId, t.object, f)))).join(', ') : 'every field'}`] as const));
  return { Name: a.name, ...Object.fromEntries(rows) };
}
const usedBy = (agencyId: string, id: string) => query<{ name: string }>(`select name from auto_rule where agency_id = $1 and deleted_at is null and body->'settings'->'runAs'->>'id' = $2 order by name`, [agencyId, id]);

export async function checkRunAs(agencyId: string, body: RuleBody): Promise<void> { const as = body.settings?.runAs; if (as?.type === 'access' && !(await accessesOf(agencyId)).some((a) => a.id === as.id)) throw badRequest('The access this rule runs with no longer exists. Choose it again.'); }

defineAction({ name: 'list_rule_accesses', title: 'List accesses for rules', description: 'The named accesses that an automation rule can run with, each with the record types and fields it may write, and the rules that use it.', effect: 'read', permission: ['automation.build'], input: z.object({}),
  run: async (ctx: Ctx) => ({ accesses: await Promise.all((await accessesOf(ctx.agency.id)).map(async (a) => ({ ...a, rules: (await usedBy(ctx.agency.id, a.id)).map((r) => r.name) }))) }) });
defineAction({ name: 'save_rule_access', title: 'Save an access for rules', description: 'Adds or changes a named access: which record types an automation rule may create, change or delete, and which fields it may set.', effect: 'final', permission: ['automation.activate'],
  input: z.object({ id: z.uuid().optional().describe('The access to change; empty to add one'), name: z.string().max(80).describe('Its name'), types: z.array(Type).max(100).describe('Record types with what a rule may do; no fields means every field') }),
  run: async (ctx: Ctx, input) => {
    const name = input.name.trim(); if (!name) throw fieldError('name', 'Name is required.'); if (!input.types.length) throw fieldError('types', 'Add at least one record type.');
    const all = await accessesOf(ctx.agency.id); const before = input.id ? all.find((a) => a.id === input.id) : undefined; if (input.id && !before) throw notFound('Access');
    if (all.some((a) => a.id !== input.id && a.name.toLowerCase() === name.toLowerCase())) throw fieldError('name', 'Another access has this name.');
    for (const t of input.types) { const def = getObject(t.object); if (!def) throw fieldError('types', 'A record type no longer exists. Remove it.'); if (!t.create && !t.change && !t.delete) throw fieldError('types', `Choose what a rule may do with ${def.plural.toLowerCase()}.`); }
    if (new Set(input.types.map((t) => t.object)).size !== input.types.length) throw fieldError('types', 'Each record type stands in the list once.');
    const access: NamedAccess = { id: before?.id ?? randomUUID(), name, types: input.types };
    await saveAgencySetup(ctx.agency.id, ctx.user.id, { settings: { ruleAccess: before ? all.map((a) => (a.id === access.id ? access : a)) : [...all, access] } });
    await recordSetupChange(ctx, { kind: 'rule_access', item: access.id, label: name, before: before ? await said(ctx.agency.id, before) : null, after: await said(ctx.agency.id, access) }); return { access };
  } });
defineAction({ name: 'delete_rule_access', title: 'Delete an access for rules', description: 'Deletes a named access that no automation rule uses.', effect: 'final', permission: ['automation.activate'], input: z.object({ id: z.uuid().describe('The access') }),
  run: async (ctx: Ctx, { id }) => {
    const all = await accessesOf(ctx.agency.id); const access = all.find((a) => a.id === id); if (!access) throw notFound('Access'); const rules = await usedBy(ctx.agency.id, id);
    if (rules.length) throw conflict(`This access is used by ${rules.map((r) => `“${r.name}”`).join(', ')}. Choose another one there first.`);
    await saveAgencySetup(ctx.agency.id, ctx.user.id, { settings: { ruleAccess: all.filter((a) => a.id !== id) } }); await recordSetupChange(ctx, { kind: 'rule_access', item: id, label: access.name, before: await said(ctx.agency.id, access), after: null }); return { ok: true };
  } });
