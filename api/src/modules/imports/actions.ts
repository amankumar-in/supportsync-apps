// The steps of an import as named actions, called by the wizard and by the assistant alike.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { filterSchema, setSchema } from '../../platform/routes.js';
import { agencyObjects, invalidateAgencySetup, type ListOptions } from '../../platform/engine.js';
import { DATE_ORDERS } from './detect.js';
import { assertMayImport, compareRow, controlBatch, decideRows, fixRow, importSettings, loadBatch, rowsOf, saveMapping, setColumns, startBatch, startCheck, startMassUpdate, startRun, startUndo, tableFromText, viewBatch, type Batch, type RowState } from './service.js';
import { importType, mayImport } from './types.js';

const id = z.uuid('Import is required.').describe('The import.');
const orders = z.enum(Object.keys(DATE_ORDERS) as ['mdy', 'dmy', 'ymd']);
export const columnMap = z.object({
  column: z.string().max(300), field: z.string().max(80).nullable(), date_order: orders.nullable().optional(), values: z.record(z.string(), z.string().nullable()).optional(), fallback: z.string().max(500).nullable().optional(),
  join: z.array(z.string().max(300)).max(5).optional(), join_with: z.string().max(5).optional(), split_by: z.string().max(3).optional(), split_part: z.enum(['first', 'rest', 'last']).optional(), skip_reason: z.string().max(300).nullable().optional(),
});
const states = ['create', 'update', 'same', 'duplicate', 'error', 'skip', 'created', 'updated', 'unchanged', 'failed', 'skipped', 'undone', 'kept'] as const;
const brief = ({ mapping: _m, headers: _h, lease_until: _l, ...b }: Batch) => b;

/** Every record type this person may import, for the picker on the Imports page. */
export async function importTypes(ctx: Ctx): Promise<Array<{ key: string; plural: string; group: string }>> {
  const out: Array<{ key: string; plural: string; group: string }> = [];
  for (const o of await agencyObjects(ctx.agency.id)) { const t = await importType(ctx, o.key).catch((e: unknown) => { if (e instanceof HttpError) return null; throw e; }); if (t && mayImport(ctx, t)) out.push({ key: t.key, plural: t.plural, group: o.group }); }
  const staff = await importType(ctx, 'staff'); if (mayImport(ctx, staff)) out.push({ key: 'staff', plural: staff.plural, group: 'workforce' }); return out.sort((a, b) => a.plural.localeCompare(b.plural));
}

defineAction({
  name: 'list_imports', title: 'List imports', effect: 'read', permission: ['data.import'], description: 'Imports of this agency, newest first: file, record type, who started it, status, how many records were added, updated and failed, and until when it can be undone.',
  input: z.object({ object: z.string().max(60).nullable().optional().describe('Only this record type.'), page: z.number().int().min(1).default(1).describe('Page.') }),
  run: async (ctx, i) => {
    const types = await importTypes(ctx); const p = [ctx.agency.id, i.object ?? null, types.map((t) => t.key)]; const where = `where agency_id = $1 and ($2::text is null or object = $2) and object = any($3) and source <> 'migration'`;
    const [rows, [t]] = await Promise.all([query<Batch>(`select * from import_batch ${where} order by created_at desc limit 50 offset $4`, [...p, (i.page - 1) * 50]), query<{ n: number }>(`select count(*)::int as n from import_batch ${where}`, p)]);
    return { imports: rows.map((b) => ({ ...brief(b), plural: types.find((x) => x.key === b.object)?.plural ?? b.object })), total: t!.n, types, undo_days: importSettings(ctx.agency).undo_days, now: now().toISOString() };
  },
});
defineAction({
  name: 'start_import', title: 'Start an import', effect: 'draft', permission: ['data.import'], description: 'Reads pasted rows with a header row (CSV or tab-separated) and suggests a field for each column. Nothing is saved to records yet. Next: set_import_columns, check_import, run_import.',
  input: z.object({ object: z.string().min(1, 'Record type is required.').max(60).describe('Record type, for example lead, member or staff.'), text: z.string().min(1, 'Rows are required.').max(10_000_000).describe('The rows, with the header row first.') }),
  run: async (ctx, i) => { await assertMayImport(ctx, i.object); const b = await startBatch(ctx, { object: i.object, fileName: 'Pasted rows', table: tableFromText(i.text) }); return { import_id: b.id }; },
});
defineAction({
  name: 'start_mass_update', title: 'Update every record of a list', effect: 'draft', permission: ['data.import'], description: 'Sets the same new values on every record of one type that a filter finds, up to 50,000. Every record is checked first and nothing is saved yet; get_import shows how many will change. Next: run_import, which can be undone with undo_import.',
  input: z.object({
    object: z.string().min(1, 'Record type is required.').max(60).describe('Record type, for example member or lead.'), set: z.record(z.string().max(80), z.unknown()).describe('Field to new value. Null empties the field.'), automations: z.boolean().default(true).describe('Workflows and automation rules react to the change.'),
    list: z.object({ q: z.string().max(200).optional().describe('Search words.'), filters: z.array(filterSchema).max(30).default([]).describe('Filters: field, op, value, as in a list.'), match: z.enum(['and', 'or']).optional().describe('All filters (and) or any of them (or).'), within: z.array(setSchema(2)).max(10).optional().describe('Filters in brackets.'), current: z.boolean().default(true).describe('Leave out records that are out of use, as a list does.') }).describe('Which records: the filter of a list.'),
  }),
  run: async (ctx, { list, ...i }) => ({ import_id: (await startMassUpdate(ctx, { ...i, list: list as ListOptions })).id }),
});
defineAction({ name: 'get_import', title: 'Open an import', effect: 'read', permission: ['data.import'], description: 'One import: its columns with the field each is matched to, words to match, what is still missing, and the counts.', input: z.object({ import_id: id }), run: async (ctx, i) => viewBatch(ctx, await loadBatch(ctx, i.import_id)) });
defineAction({
  name: 'set_import_columns', title: 'Match the columns of an import', effect: 'draft', permission: ['data.import'], description: 'Says which field each column fills, how dates are written, what words in the file mean, and whether existing records are updated.',
  input: z.object({
    import_id: id, mapping: z.array(columnMap).max(500).optional().describe('One entry per column: column, field (null: not imported), date_order (mdy, dmy, ymd), values (word in the file to list value).'), mode: z.enum(['create', 'update', 'upsert']).optional().describe('create: only add. update: only change existing records. upsert: change those that exist, add the rest.'),
    match_field: z.string().max(80).nullable().optional().describe('The unique field that finds an existing record. Needed for update and upsert.'), automations: z.boolean().optional().describe('Tasks, workflows and automation rules react to the records.'), notify: z.boolean().optional().describe('Appointments: tell members and guests about future ones.'), use_mapping: z.uuid().nullable().optional().describe('A saved mapping to apply.'),
    same: z.record(z.string().max(80), z.string().max(120)).optional().describe('For required list fields the file has no column for: field to the list value every row gets, for example {"source":"outreach_event"}.'),
  }),
  run: async (ctx, { import_id, automations, notify, same, ...i }) => viewBatch(ctx, await setColumns(ctx, import_id, { ...i, options: { ...(same === undefined ? {} : { same }), ...(automations === undefined ? {} : { automations }), ...(notify === undefined ? {} : { notify }) } })),
});
defineAction({ name: 'check_import', title: 'Check an import', effect: 'draft', permission: ['data.import'], description: 'Checks every row with the same rules as a normal save and looks for duplicates. Changes no record. Runs in the background; get_import shows when it is ready.', input: z.object({ import_id: id }), run: async (ctx, i) => brief(await startCheck(ctx, i.import_id)) });
defineAction({
  name: 'list_import_rows', title: 'List the rows of an import', effect: 'read', permission: ['data.import'], description: 'Rows of an import with their problems, possible duplicates and result.',
  input: z.object({ import_id: id, states: z.array(z.enum(states)).optional().describe('Only rows in these states. duplicate: a possible duplicate to decide. error: a problem to fix.'), page: z.number().int().min(1).default(1).describe('Page.'), page_size: z.number().int().min(1).max(200).default(50).describe('Rows on a page.') }),
  run: (ctx, i) => rowsOf(ctx, i.import_id, { state: i.states as RowState[] | undefined, page: i.page, page_size: i.page_size }),
});
defineAction({ name: 'fix_import_row', title: 'Correct a row of an import', effect: 'draft', permission: ['data.import'], description: 'Changes cells of one row before the import and checks the row again. The file itself is not changed.', input: z.object({ import_id: id, row: z.number().int().min(1).describe('Row number, counted without the header.'), values: z.record(z.string().max(300), z.string().max(5000)).describe('Column heading to new text.') }), run: (ctx, i) => fixRow(ctx, i.import_id, i.row, i.values) });
defineAction({
  name: 'decide_import_rows', title: 'Decide on possible duplicates', effect: 'draft', permission: ['data.import'], description: 'For rows that look like an existing record: skip them, update the existing record, or add a new record anyway. Members are never joined on name and birth date alone; name the record for each.',
  input: z.object({ import_id: id, rows: z.array(z.number().int().min(1)).max(500).nullable().describe('Row numbers. Null: every row with a possible duplicate.'), decision: z.enum(['skip', 'update', 'create', 'none']).describe('none: take a decision back.'), record_id: z.uuid().nullable().optional().describe('For update: the existing record.') }),
  run: (ctx, i) => decideRows(ctx, i.import_id, i),
});
defineAction({ name: 'compare_import_row', title: 'Compare a row with a record', effect: 'read', permission: ['data.import'], description: 'Which fields of an existing record a row would change.', input: z.object({ import_id: id, row: z.number().int().min(1).describe('Row number.'), record_id: z.uuid().describe('The existing record.') }), run: (ctx, i) => compareRow(ctx, i.import_id, i.row, i.record_id) });
defineAction({ name: 'run_import', title: 'Import the rows', effect: 'final', permission: ['data.import'], description: 'Saves every row that is ready. Rows with problems and undecided duplicates are left out. Runs in the background.', input: z.object({ import_id: id }), run: async (ctx, i) => brief(await startRun(ctx, i.import_id)) });
defineAction({ name: 'control_import', title: 'Pause, resume or cancel an import', effect: 'change', permission: ['data.import'], description: 'Pauses, resumes or cancels an import. Records already saved stay and can be removed with undo_import.', input: z.object({ import_id: id, step: z.enum(['pause', 'resume', 'cancel']).describe('What to do.') }), run: async (ctx, i) => brief(await controlBatch(ctx, i.import_id, i.step)) });
defineAction({ name: 'undo_import', title: 'Undo an import', effect: 'final', permission: ['data.import'], description: 'Removes the records an import added and puts back the values it changed. Records that people changed or used since are left as they are and listed.', input: z.object({ import_id: id }), run: async (ctx, i) => brief(await startUndo(ctx, i.import_id)) });
defineAction({ name: 'list_import_mappings', title: 'List saved import mappings', effect: 'read', permission: ['data.import'], description: 'Column mappings saved under a name for one record type.', input: z.object({ object: z.string().max(60).describe('Record type.') }), run: async (ctx, i) => { await assertMayImport(ctx, i.object); return { mappings: await query(`select id, name, created_by_name, updated_at from import_mapping where agency_id = $1 and object = $2 order by lower(name)`, [ctx.agency.id, i.object]) }; } });
defineAction({ name: 'save_import_mapping', title: 'Save an import mapping', effect: 'change', permission: ['data.import'], description: 'Keeps the column matches of an import under a name, for the next file with the same columns.', input: z.object({ import_id: id, name: z.string().trim().min(1, 'Name is required.').max(80).describe('Name of the mapping.') }), run: (ctx, i) => saveMapping(ctx, i.import_id, i.name) });
defineAction({ name: 'delete_import_mapping', title: 'Delete a saved import mapping', effect: 'final', permission: ['data.import'], description: 'Deletes a saved mapping. Imports made with it are not affected.', input: z.object({ mapping_id: z.uuid().describe('The saved mapping.') }), run: async (ctx, i) => { const [m] = await query<{ object: string }>(`select object from import_mapping where id = $1 and agency_id = $2`, [i.mapping_id, ctx.agency.id]); if (!m) throw notFound('Saved mapping'); await assertMayImport(ctx, m.object); await query(`delete from import_mapping where id = $1 and agency_id = $2`, [i.mapping_id, ctx.agency.id]); return { ok: true }; } });
defineAction({
  name: 'save_import_settings', title: 'Save import settings', effect: 'change', permission: ['setup.customize'], description: 'Sets for how many days an import can be undone. The rows of a file are deleted after that time.', input: z.object({ undo_days: z.number().int().min(1, 'Undo period is 1 to 90 days.').max(90, 'Undo period is 1 to 90 days.').describe('Days, 1 to 90.') }),
  run: async (ctx, i) => { assertCan(ctx, 'setup.customize'); const before = importSettings(ctx.agency).undo_days; await query(`update agency set settings = jsonb_set(settings, '{imports}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify({ undo_days: i.undo_days }), now()]); invalidateAgencySetup(ctx.agency.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'agency', recordId: ctx.agency.id, summary: 'Changed the undo period of imports', changes: { undo_days: { from: before, to: i.undo_days } }, ip: ctx.ip, userAgent: ctx.userAgent }); return { undo_days: i.undo_days }; },
});
