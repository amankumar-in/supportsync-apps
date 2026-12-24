// The review queue: what the import could not decide. A person compares the row with what is already here and says what happens;
// who, when and why are kept. Restricted items are seen by people with that access and released by the privacy approver alone.
// Precedent: Salesforce duplicate record sets; research PL-224.
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { visibleIds } from '../../platform/engine.js';
import { getPicklist } from '../../platform/registry.js';
import { fileOf, stagedBytes, stagedTable } from './files.js';
import { latestMapping, sheetKey } from './mapping.js';
import type { Candidate, Decision } from './run.js';
import { log, openProject, REASONS, slotsOf, type Project, type Reason, type FileRow } from './tables.js';
import { shownRow, TARGETS, targetOf } from './targets.js';

/** What was decided, as the log says it. */
const DONE: Record<string, string> = { link: 'linked to a record', create: 'added as new', skip: 'left out', export: 'new export requested', release: 'sensitivity set', take: 'prior system used', keep: 'ours kept' };
export interface Item { id: string; project_id: string; number: number; object: string; external_id: string; reason: Reason; detail: string | null; critical: boolean; restricted: boolean; file_id: string; n: number; candidates: Candidate[]; owner_id: string | null; state: 'open' | 'decided' | 'released'; decision: Decision | null; decided_by_name: string | null; decided_at: Date | null; first_seen: Date }
export interface ItemFilter { reason?: Reason | null; owner_id?: string | null; state?: 'open' | 'decided' | null; object?: string | null; older_than_days?: number | null; ids?: string[] | null }
/** What a person may answer, by reason. */
export const ANSWERS: Record<Reason, Decision['do'][]> = { identity: ['link', 'create', 'skip', 'export'], missing_original: ['skip', 'export'], orphan: ['link', 'skip', 'export'], unreadable: ['skip', 'export'], restriction: ['release', 'skip'], value: ['create', 'skip'], conflict: ['take', 'keep'], signature: ['create', 'skip', 'export'], inaccessible: ['skip', 'export'] };
const seesRestricted = (ctx: Ctx, p: Project) => ctx.can('phi.sensitive') || slotsOf(p, ctx.user.id).includes('privacy');

const where = (ctx: Ctx, p: Project, f: ItemFilter): [string, unknown[]] => [`i.project_id = $1 and ($2::text is null or i.reason = $2) and ($3::text is null or i.owner_id = $3) and i.state = $4 and ($5::text is null or i.object = $5) and ($6::timestamptz is null or i.first_seen < $6) and ($7::uuid[] is null or i.id = any($7)) and ($8 or not i.restricted)`,
  [p.id, f.reason ?? null, f.owner_id ?? null, f.state ?? 'open', f.object ?? null, f.older_than_days ? new Date(now().getTime() - f.older_than_days * 86_400_000) : null, f.ids?.length ? f.ids : null, seesRestricted(ctx, p)]];
export async function listItems(ctx: Ctx, projectId: string, f: ItemFilter, page = 1, size = 50) {
  const p = await openProject(ctx, projectId); const [w, v] = where(ctx, p, f);
  const [items, [t], reasons] = await Promise.all([query<Item & { owner: string | null; file: string }>(`select i.*, u.name as owner, m.name as file from mig_item i left join "user" u on u.id = i.owner_id join mig_file m on m.id = i.file_id where ${w} order by i.critical desc, i.first_seen, i.number limit $9 offset $10`, [...v, size, (page - 1) * size]), query<{ n: number }>(`select count(*)::int as n from mig_item i where ${w}`, v), query<{ reason: Reason; n: number }>(`select reason, count(*)::int as n from mig_item i where i.project_id = $1 and i.state = 'open' and ($2 or not i.restricted) group by reason`, [p.id, seesRestricted(ctx, p)])]);
  return { items: items.map((i) => ({ ...i, object_label: targetOf(i.object).label, answers: ANSWERS[i.reason] })), total: t!.n, reasons: reasons.map((r) => ({ ...r, label: REASONS[r.reason] })) };
}

/** One item with the row as it came, and the records it may be about, for a look side by side. */
export async function openItem(ctx: Ctx, projectId: string, id: string) {
  const p = await openProject(ctx, projectId); const [i] = await query<Item>(`select * from mig_item where id = $1 and project_id = $2`, [id, p.id]); if (!i || (i.restricted && !seesRestricted(ctx, p))) throw notFound('Item'); const f = await fileOf(p.id, i.file_id);
  const cells = i.n > 0 && f.state === 'staged' && f.kind === 'table' ? (await stagedTable(p.agency_id, f)).rows[i.n - 1] ?? null : null; const m = await latestMapping(p.id, true); const sheet = m?.content.sheets.find((s) => s.file_name === sheetKey(f)); await log(ctx, p.id, 'view_row', `Item ${i.number}`, f.name);
  const original = await originalFor(p, i, f, cells, sheet?.special.file); const object = i.reason === 'orphan' ? 'member' : i.object; const open = await visibleIds(ctx, object, i.candidates.map((c) => c.id).filter(Boolean));
  return { item: { ...i, candidates: i.candidates.map((c) => ({ ...c, open: open.has(c.id), name: !c.id || i.reason === 'conflict' || open.has(c.id) ? c.name : 'A record you can’t open' })), answers: ANSWERS[i.reason], object_label: targetOf(i.object).label, reason_label: REASONS[i.reason] }, file: { id: f.id, name: f.name, kind: f.kind, mime: f.mime }, original, row: cells ? shownRow(f.headers, cells, (h) => sheet?.columns.find((c) => c.column === h)?.field ?? null) : [], sensitivities: i.reason === 'restriction' ? getPicklist('legacy_sensitivity')!.options.map((o) => ({ value: o.value, label: o.label })) : [] };
}

export async function decideItems(ctx: Ctx, projectId: string, f: ItemFilter, d: Decision): Promise<{ changed: number }> {
  const p = await openProject(ctx, projectId); const [w, v] = where(ctx, p, { ...f, state: 'open' }); const items = await query<Item>(`select i.* from mig_item i where ${w}`, v); if (!items.length) throw badRequest('There are no open items to decide.'); const reasons = new Set(items.map((i) => i.reason));
  for (const r of reasons) if (!ANSWERS[r].includes(d.do)) throw badRequest(`“${REASONS[r]}” cannot be answered this way.`); if (reasons.has('restriction') && !slotsOf(p, ctx.user.id).includes('privacy')) throw forbidden('Only the privacy approver decides on restriction labels.');
  if (d.do === 'skip' && !d.reason?.trim()) throw badRequest('Reason is required.'); if (d.do === 'link') { if (items.length > 1) throw badRequest('Link one item at a time.'); if (!d.id) throw badRequest('Record is required.'); const object = items[0]!.reason === 'orphan' ? 'member' : items[0]!.object; if (!(await visibleIds(ctx, object, [d.id])).has(d.id)) throw badRequest('Choose a record you can open.'); }
  if (d.do === 'release' && !getPicklist('legacy_sensitivity')!.options.some((o) => o.value === d.sensitivity)) throw badRequest('Sensitivity is required.');
  for (const i of items) { const decision: Decision = { do: d.do, id: d.id ?? null, reason: d.reason?.trim() || null, sensitivity: d.sensitivity ?? null, ...(i.reason === 'conflict' ? { row: i.candidates[0]?.name } : {}) }; await query(`update mig_item set state = 'decided', decision = $2, decided_by_name = $3, decided_at = $4 where id = $1`, [i.id, JSON.stringify(decision), ctx.user.name, now()]); }
  await log(ctx, p.id, 'decide', `${count(items.length, 'item')}: ${DONE[d.do] ?? d.do}${d.reason ? `, ${d.reason}` : ''}`); return { changed: items.length };
}
export async function reopenItem(ctx: Ctx, projectId: string, id: string): Promise<void> { const p = await openProject(ctx, projectId); const [i] = await query<Item>(`update mig_item set state = 'open', decision = null, decided_by_name = null, decided_at = null where id = $1 and project_id = $2 and state = 'decided' returning *`, [id, p.id]); if (!i) throw notFound('Item'); await log(ctx, p.id, 'reopen', `Item ${i.number}`); }
export async function assignItems(ctx: Ctx, projectId: string, f: ItemFilter, userId: string): Promise<{ changed: number }> {
  const p = await openProject(ctx, projectId); const slots = slotsOf(p, userId); if (!slots.length && !(await query(`select 1 from mig_person where project_id = $1 and user_id = $2 and state = 'approved'`, [p.id, userId])).length) throw badRequest('Owner: choose a person who is on this migration.');
  const [w, v] = where(ctx, p, { ...f, state: 'open' }); const ids = (await query<{ id: string; restricted: boolean }>(`select i.id, i.restricted from mig_item i where ${w}`, v)).filter((i) => !i.restricted || slots.includes('privacy')).map((i) => i.id); await query(`update mig_item set owner_id = $2 where id = any($1::uuid[])`, [ids, userId]); return { changed: ids.length };
}
/** The stored document an item is about: the file itself, or the one its row names. */
async function originalFor(p: Project, i: Item, f: FileRow, cells: string[] | null, column: string | undefined): Promise<{ id: string; name: string; mime: string | null } | null> {
  if (f.kind === 'document') return { id: f.id, name: f.name, mime: f.mime }; const name = column && cells ? (cells[f.headers.indexOf(column)] ?? '').trim().split(/[\\/]/).at(-1) : ''; if (!name || i.reason === 'missing_original') return null;
  const found = await query<{ id: string; name: string; mime: string | null }>(`select id, name, mime from mig_file where project_id = $1 and kind = 'document' and state = 'staged' and replaced_by is null and lower(name) = lower($2) limit 2`, [p.id, name]); return found.length === 1 ? found[0]! : null;
}
/** The original of an item a person may see. Looking at it is on the log. */
export async function itemFile(ctx: Ctx, projectId: string, itemId: string): Promise<{ data: Buffer; mime: string; name: string }> {
  const p = await openProject(ctx, projectId); const { original } = await openItem(ctx, p.id, itemId); if (!original) throw notFound('File'); const f = await fileOf(p.id, original.id); await log(ctx, p.id, 'preview', null, f.name); return { data: await stagedBytes(p.agency_id, f), mime: f.mime ?? 'application/octet-stream', name: f.name };
}
