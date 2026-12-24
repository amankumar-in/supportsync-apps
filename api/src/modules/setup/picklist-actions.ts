// The picklists page: every list with its fields, and one list with its values, where each value is used and why a list is locked. Each step is saved by itself
// and starts from the version the person saw. Precedent: Salesforce Setup, "Picklist Value Sets" (values, active and inactive, chart colors, where it is used).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, forbidden, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { guarded } from '../../platform/guardrails.js';
import { count } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, resolveObject, updateRecord, visibleNames } from '../../platform/engine.js';
import { tableOf } from '../../platform/ddl.js';
import { getPicklist, slug } from '../../platform/registry.js';
import { latestNumber, refuseStale } from '../../platform/setup-history.js';
import type { PicklistOption } from '../../platform/types.js';
import { usesOfValue } from './field-uses.js';
import { LIST_PLACES, lockReason, RENAMED_ONLY, STAGE_LISTS } from './picklist-facts.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { applyPicklist, fieldsWith, liveUseOf, recordsWith, stagesOf, standingIn } from './picklists.js';

const permission: string[] = ['setup.customize'];
const KEY = z.string().max(160).describe('Key of the picklist, such as task_type.'); const VALUE = z.string().max(80).describe('Stored value, as the list gives it.');
const VERSION = z.number().int().min(0).nullish().describe('Version of the list the change starts from. Refused when somebody changed the list since.');
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'enter a valid date.').nullish();
const listOf = async (ctx: Ctx, key: string) => { const list = (await agencyPicklists(ctx.agency.id)).find((l) => l.key === key); if (!list) throw notFound('Picklist'); return list; };
/** The list as it is kept, without what today's date makes of it. */
const kept = (options: PicklistOption[]) => options.map(({ dated, ...o }) => (dated ? { ...o, active: true } : o));
const open = async (ctx: Ctx, key: string, version: number | null | undefined) => { const list = await listOf(ctx, key); if (list.locked && !RENAMED_ONLY.includes(key)) throw guarded('standard_lists', `These values cannot be changed. ${lockReason(key)}`); await refuseStale(ctx.agency.id, 'picklist', key, version); return kept(list.options); };
const save = async (ctx: Ctx, key: string, options: PicklistOption[]) => { await applyPicklist(ctx, key, { options }, { source: 'change' }); return { version: (await latestNumber(ctx.agency.id, 'picklist', key)).number }; };
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Two values with one name cannot be told apart in a list, an import or a report. */
const free = (options: PicklistOption[], label: string, path: string, except?: string) => { const hit = options.find((o) => o.value !== except && same(o.label, label)); if (hit) throw fieldError(path, hit.active === false ? `“${hit.label}” is an inactive value of this list. Activate it instead.` : `“${hit.label}” is already in this list.`); };

/** What a stage can ask for, when the list is the stages of a record type that people move by hand. */
async function stageRules(ctx: Ctx, key: string): Promise<{ records: string; fields: Array<{ value: string; label: string }>; roles: Array<{ value: string; label: string }> } | null> {
  const mine = stagesOf(key).filter((o) => !o.fields.find((f) => f.key === o.stageField)?.readOnly); if (!mine.length || getPicklist(key)?.locked) return null;
  const all = await Promise.all(mine.map((o) => resolveObject(ctx.agency.id, o.key))); const fields = all[0]!.fields.filter((f) => !f.readOnly && !f.required && !f.sql && f.type !== 'boolean' && f.type !== 'json' && f.key !== all[0]!.base.stageField && all.every((o) => o.fields.some((x) => x.key === f.key && !x.readOnly)));
  return { records: all.map((o) => o.plural.toLowerCase()).join(' and '), fields: fields.map((f) => ({ value: f.key, label: f.label })), roles: (await query<{ key: string; name: string }>(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id])).map((r) => ({ value: r.key, label: r.name })) };
}

/** Lists whose values rules and reports read: a value the agency adds says which built-in one it counts as (BILL-010, COMM-224). */
export const COUNTED_AS = ['hold_reason', 'non_billable_reason', 'write_off_reason', 'claim_tag', 'work_item_outcome', 'denial_close_cause', 'payer_category', 'outreach_outcome'];
/** Lists whose values carry a sentence for the person who works on them (CUST-058). */
const WITH_WORDS = ['hold_reason'];
const builtInOf = (key: string, countsAs: string | null | undefined): string | undefined => { if (!COUNTED_AS.includes(key)) return undefined; if (!countsAs) throw fieldError('counts_as', 'Counts as is required.'); if (!getPicklist(key)?.options.some((b) => b.value === countsAs)) throw fieldError('counts_as', 'Choose a standard value of this list.'); return countsAs; };
const COUNTS = z.string().max(80).nullish().describe('Only for billing reasons, tags, actions, payer categories and call outcomes, and required there: the standard value the new one counts as in rules and reports.');

defineAction({
  name: 'list_picklists', title: 'List picklists', effect: 'read', permission, description: 'Every picklist of the agency: how many values are active, the fields that offer it, whether its values are fixed and whether the agency changed it.',
  input: z.object({}),
  run: async (ctx) => {
    const lists = await agencyPicklists(ctx.agency.id); const changed = new Set((await query<{ key: string }>(`select key from picklist_override where agency_id = $1`, [ctx.agency.id])).map((r) => r.key)); const out = [];
    for (const l of lists) { const fields = await fieldsWith(ctx.agency.id, l.key); out.push({ key: l.key, label: l.label, locked: l.locked, own: !getPicklist(l.key), changed: Boolean(getPicklist(l.key)) && changed.has(l.key), values: l.options.filter((o) => o.active !== false).length, stages: STAGE_LISTS[l.key] ?? null, used_in: [...new Set([...fields.map((f) => f.object.plural), ...(LIST_PLACES[l.key] ? [LIST_PLACES[l.key]!.name] : [])])] }); }
    return { lists: out.sort((a, b) => a.label.localeCompare(b.label)) };
  },
});
defineAction({
  name: 'get_picklist', title: 'Read a picklist', effect: 'read', permission, description: 'One picklist: its values with colors, dates and how many records hold each, the fields that offer it, and why it is locked when it is.',
  input: z.object({ key: KEY }),
  run: async (ctx, { key }) => {
    const list = await listOf(ctx, key); const base = getPicklist(key); const [fields, held, version] = await Promise.all([fieldsWith(ctx.agency.id, key), recordsWith(ctx.agency.id, key), latestNumber(ctx.agency.id, 'picklist', key)]);
    const [changed] = await query(`select 1 from picklist_override where agency_id = $1 and key = $2`, [ctx.agency.id, key]); const place = LIST_PLACES[key];
    return {
      key, label: list.label, locked: list.locked ? lockReason(key) : null, renamed_only: RENAMED_ONLY.includes(key), standing: Object.fromEntries(await standingIn(ctx.agency.id, key)), stage_rules: await stageRules(ctx, key), in_stages: key === 'episode_sub_status' ? (await listOf(ctx, 'episode_stage')).options.map((o) => ({ value: o.value, label: o.label })) : null, own: !base, changed: Boolean(base && changed), version: version.number, stages: STAGE_LISTS[key] ?? null, counted: !place, with_words: WITH_WORDS.includes(key), reverse: key === 'crm_relationship_role', counts_as: COUNTED_AS.includes(key) ? base!.options.map((b) => ({ value: b.value, label: list.options.find((o) => o.value === b.value)?.label ?? b.label })) : null,
      used_in: [...fields.map((f) => ({ name: `${f.object.label}: ${f.field.label}`, to: `/setup/objects/${f.object.key}?field=${f.field.key}` })), ...(place ? [{ name: place.name, to: place.to ?? null }] : [])],
      options: list.options.map((o) => ({ ...o, own: !base?.options.some((b) => b.value === o.value), records: held.filter((h) => h.value === o.value).reduce((n, h) => n + h.n, 0) })),
    };
  },
});
defineAction({
  name: 'get_picklist_value_uses', title: 'See where a picklist value is used', effect: 'read', permission, description: 'Where one value of a picklist is used: how many records hold it in each field, and the fields, automation rules, reports and workflows that name it.',
  input: z.object({ key: KEY, value: VALUE }),
  run: async (ctx, { key, value }) => { await listOf(ctx, key); const [held, uses] = await Promise.all([recordsWith(ctx.agency.id, key), usesOfValue(ctx, key, value)]); return { records: held.filter((h) => h.value === value).map((h) => ({ name: `${h.object.label}: ${h.field.label}`, n: h.n })).sort((a, b) => b.n - a.n), uses }; },
});
defineAction({
  name: 'add_picklist_values', title: 'Add values to a picklist', effect: 'change', permission, description: 'Adds one or more values at the end of a picklist.',
  input: z.object({ key: KEY, labels: z.array(z.string().max(120)).min(1).max(100).describe('Labels of the new values, in order.'), counts_as: COUNTS, version: VERSION }),
  run: async (ctx, { key, labels, counts_as, version }) => { const countsAs = builtInOf(key, counts_as);
    if (STAGE_LISTS[key]) throw badRequest('Stages are added on the Pipelines page, with their rules.'); const options = await open(ctx, key, version); const words = labels.map((l) => l.trim()).filter(Boolean); if (!words.length) throw fieldError('labels', 'Enter at least one value.');
    for (const label of words) { free(options, label, 'labels'); const root = (slug(label) || 'value').slice(0, 70); let value = root; for (let n = 2; options.some((o) => o.value === value); n++) value = `${root}_${n}`; options.push({ value, label, active: true, ...(countsAs ? { counts_as: countsAs } : {}) }); }
    if (options.length > 300) throw fieldError('labels', 'A picklist can have 300 values at most.'); return { ...(await save(ctx, key, options)), added: words.length };
  },
});
defineAction({
  name: 'change_picklist_value', title: 'Change a picklist value', effect: 'change', permission, description: 'Changes one value of a picklist: its label, color, the days on which it can be chosen, or whether it is active. Records keep their value, under its new label.',
  input: z.object({ key: KEY, value: VALUE, label: z.string().max(120).nullish().describe('New label. The stored value stays the same.'), color: z.string().max(20).nullish().describe('Color name, or default for none.'), icon: z.string().max(20).nullish().describe('Small picture shown with a task type: phone, video, chat, mail, visit, group, place, car, documents, signature, clock, flag, or none.'), start_date: DAY.describe('First day on which the value can be chosen. Null for no limit.'), end_date: DAY.describe('Last day on which the value can be chosen. Null for no limit.'), active: z.boolean().nullish().describe('False: no longer offered. Records keep it.'), reverse: z.string().max(120).nullish().describe('For relationships: how the other record reads the link.'), tells: z.string().trim().max(300).nullish().describe('For hold reasons: what it means and what to do, in plain words. Shown to the biller. Empty takes it away.'),
    moves_to: z.array(z.string().max(80)).max(100).nullish().describe('For stages: the stages a record may go to from here, by stored value. Empty for any.'), required: z.array(z.string().max(80)).max(100).nullish().describe('For stages: fields that must be filled before a record enters, by key.'), roles: z.array(z.string().max(80)).max(100).nullish().describe('For stages: roles that may move a record here, by key. Empty for everyone who can edit.'), in_stage: z.string().max(80).nullish().describe('For case sub-statuses: the stage of the case in which it can be chosen. Null for any.'), counts_as: COUNTS, version: VERSION }),
  run: async (ctx, i) => {
    const options = await open(ctx, i.key, i.version); const at = options.findIndex((o) => o.value === i.value); if (at < 0) throw notFound('Value'); const next = { ...options[at]! };
    if (i.label !== undefined && i.label !== null) { const label = i.label.trim(); if (!label) throw fieldError('label', 'Label is required.'); free(options, label, 'label', i.value); next.label = label; }
    if (i.color) next.color = i.color; if (i.icon) next.icon = i.icon === 'none' ? undefined : i.icon; if (i.active !== undefined && i.active !== null) next.active = i.active; if (i.reverse !== undefined) next.reverse = i.reverse?.trim() || undefined; if (i.tells !== undefined && WITH_WORDS.includes(i.key)) next.tells = i.tells || undefined;
    if (stagesOf(i.key).length) for (const k of ['moves_to', 'required', 'roles'] as const) if (i[k] !== undefined) next[k] = i[k] ?? [];
    if (i.in_stage !== undefined && i.key === 'episode_sub_status') { if (i.in_stage && !(await listOf(ctx, 'episode_stage')).options.some((o) => o.value === i.in_stage)) throw fieldError('in_stage', 'Choose a stage of the case.'); next.in_stage = i.in_stage || null; }
    for (const k of ['start_date', 'end_date'] as const) if (i[k] !== undefined) { if (i[k]) next[k] = i[k]; else delete next[k]; }
    if (i.counts_as) { if (getPicklist(i.key)?.options.some((b) => b.value === i.value)) throw fieldError('counts_as', 'A standard value counts as itself.'); next.counts_as = builtInOf(i.key, i.counts_as); }
    options[at] = next; return save(ctx, i.key, options);
  },
});
defineAction({
  name: 'move_stage_records', title: 'Move the records of a stage', effect: 'final', permission, description: 'Moves every record that stands in one stage to another, so that the stage can be taken out of use. Each record keeps the move in its history. A few hundred at a time: call again while `left` is not 0.',
  input: z.object({ key: KEY, from: VALUE.describe('The stage they leave, by stored value.'), to: VALUE.describe('The stage they go to, by stored value.') }),
  run: async (ctx, { key, from, to }) => {
    const options = await open(ctx, key, null); const [was, target] = [from, to].map((v) => options.find((o) => o.value === v)); if (!was || !stagesOf(key).length) throw notFound('Stage'); if (!target || target.active === false || from === to) throw fieldError('to', 'Choose another stage that is in use.');
    if (key === 'lead_status' && (to === 'converted' || from === 'converted')) throw fieldError('to', 'A lead becomes converted only by converting it.');
    const use = await liveUseOf(ctx, key, from); if (use) throw badRequest(`${was.label} is used by the ${use}. Change it there first.`);
    const reason = `${was.label} is no longer used`; let moved = 0; const failed: Array<{ name: string; why: string }> = [];
    await openTags('keeping', async () => {
      for (const o of stagesOf(key)) {
        for (const r of await query<{ id: string }>(`select id from ${tableOf(o)} where agency_id = $1 and deleted_at is null and "${o.stageField}" = $2 order by created_at limit ${300 - moved}`, [ctx.agency.id, from])) {
          try { await updateRecord(ctx, o.key, r.id, { [o.stageField!]: to }, { system: true, quiet: true, reason }); moved++; }
          catch (error) { if (!(error instanceof HttpError)) throw error; const name = (await visibleNames(ctx, o.key, [r.id])).get(r.id); failed.push({ name: name ?? `Restricted ${o.label.toLowerCase()}`, why: error.message }); if (failed.length >= 20) break; }
        }
        // A deleted record can come back, and then stands in the new stage too.
        await query(`update ${tableOf(o)} set "${o.stageField}" = $3, updated_at = $4, updated_by = $5 where agency_id = $1 and deleted_at is not null and "${o.stageField}" = $2`, [ctx.agency.id, from, to, now(), ctx.user.id]);
      }
    });
    return { moved, left: (await standingIn(ctx.agency.id, key)).get(from) ?? 0, failed };
  },
});
defineAction({
  name: 'order_picklist_values', title: 'Put a picklist in order', effect: 'change', permission, description: 'Puts the values of a picklist in the given order, or in the order of the alphabet.',
  input: z.object({ key: KEY, values: z.array(VALUE).max(300).nullish().describe('Stored values in their new order. Values left out keep their place.'), by_label: z.boolean().nullish().describe('True: from A to Z.'), version: VERSION }),
  run: async (ctx, { key, values, by_label, version }) => {
    const options = await open(ctx, key, version); if (by_label && STAGE_LISTS[key]) throw badRequest('Stages stay in workflow order.');
    if (by_label) return save(ctx, key, [...options].sort((a, b) => Number(/^other\b/i.test(a.label)) - Number(/^other\b/i.test(b.label)) || a.label.localeCompare(b.label)));
    const wanted = values ?? []; const moved = wanted.map((v) => options.find((o) => o.value === v)); if (!wanted.length || new Set(wanted).size !== wanted.length || moved.some((o) => !o)) throw conflict('The list changed since you opened it. Reload and try again.');
    let n = 0; return save(ctx, key, options.map((o) => (wanted.includes(o.value) ? moved[n++]! : o)));
  },
});
// SCRM-173: before a value is retired its records can be moved to another one, each through the engine, so rules and the audit trail see it.
defineAction({
  name: 'replace_picklist_value', title: 'Replace a picklist value on records', effect: 'final', permission, description: 'Puts another value of the list on every record that holds this value. Stages are changed on the records themselves.',
  input: z.object({ key: KEY, value: VALUE, with: VALUE.describe('The active value the records get.') }),
  run: async (ctx, i) => {
    if (STAGE_LISTS[i.key]) throw badRequest('A stage is changed on the records themselves.');
    const list = await listOf(ctx, i.key); const from = list.options.find((o) => o.value === i.value); const to = list.options.find((o) => o.value === i.with);
    if (!from) throw notFound('Value'); if (!to || to.active === false || to.value === from.value) throw fieldError('with', 'Choose another active value.');
    let changed = 0; let left = 0;
    for (const { object, field } of await fieldsWith(ctx.agency.id, i.key)) {
      const many = field.type === 'multipicklist'; const column = field.custom ? (many ? `t.custom->'${field.key}'` : `t.custom->>'${field.key}'`) : `t."${field.key}"`;
      const has = many ? (field.custom ? `${column} ? $2` : `$2 = any(${column})`) : `${column} = $2`;
      const rows = await query<{ id: string; held: unknown }>(`select t.id, ${column} as held from ${tableOf(object.key)} t where t.agency_id = $1 and t.deleted_at is null and ${has}`, [ctx.agency.id, from.value]);
      for (const row of rows) {
        const next = many ? [...new Set((row.held as string[]).map((v) => (v === from.value ? to.value : v)))] : to.value;
        try { await updateRecord(ctx, object.key, row.id, { [field.key]: next }, { system: true, quiet: true, reason: `Picklist value ${from.label} replaced by ${to.label}` }); changed++; } catch (error) { left++; logFailure('Replacing a picklist value on one record')(error); }
      }
    }
    return { changed, left };
  },
});
defineAction({
  name: 'delete_picklist_value', title: 'Delete a picklist value', effect: 'final', permission, description: 'Deletes a value the agency added, when no record holds it and nothing in the setup names it. Standard values are deactivated instead.',
  input: z.object({ key: KEY, value: VALUE, version: VERSION }),
  run: async (ctx, { key, value, version }) => {
    const options = await open(ctx, key, version); const o = options.find((x) => x.value === value); if (!o) throw notFound('Value'); if (getPicklist(key)?.options.some((b) => b.value === value)) throw badRequest(`${o.label} is a standard value. Deactivate it instead.`);
    const uses = await usesOfValue(ctx, key, value); if (uses.length) throw badRequest(`${o.label} is used in ${count(uses.length, 'other place')}. Take it out there first, or deactivate the value.`); return save(ctx, key, options.filter((x) => x !== o));
  },
});
defineAction({
  name: 'reset_picklist', title: 'Return a picklist to its standard values', effect: 'final', permission, description: 'Labels, colors, dates and order return to the standard. Values the agency added are deactivated.',
  input: z.object({ key: KEY, version: VERSION }),
  run: async (ctx, { key, version }) => { await open(ctx, key, version); if (!getPicklist(key)) throw badRequest('Only standard lists can be reset.'); await applyPicklist(ctx, key, null, { source: 'change' }); return { version: (await latestNumber(ctx.agency.id, 'picklist', key)).number }; },
});
