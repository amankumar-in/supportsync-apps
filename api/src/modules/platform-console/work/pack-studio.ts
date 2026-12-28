// Making and changing setup packs in the console. A pack is changed in one draft that is kept as one goes; "Save version" turns it into the next version through the same safety check an
// uploaded file gets. A built-in pack is never changed: a copy is. Two people cannot overwrite each other, because every change names the state it was made on.
// Precedents: Salesforce change sets (add components, compare, version); HubSpot's template editor. Releases, starter sets and their screens' addresses are registered here too.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query, transaction } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, notFound } from '../../../lib/errors.js';
import { count } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { getPicklist, slug } from '../../../platform/registry.js';
import { ruleEntry } from '../../programs/rule-catalog.js';
import { starterProgram } from '../../programs/starter-catalog.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { PACK_FORMAT, refusalMessage, scanPack, SECTION_KEYS, SECTION_LABELS, type ItemSource, type PackContent, type PackItem, type PackRef, type SectionKey } from '../packs/safety.js';
import { HANDLERS, keyFor } from '../packs/sections.js';
import { ensureStarterPacks, getPack, getVersionRow, saveVersion, type PackRow, type VersionRow } from '../packs/store.js';
import { idOf } from './pack-plan.js';
import { readShelf, shelves, shownShelf } from './pack-library.js';
import { releaseRoutes } from './pack-release.js';
import { differences, fieldsFor, itemLines, readData, SOURCE_KINDS, sourceWords } from './pack-words.js';
import { starterSetRoutes } from './starter-sets.js';

export { installSet, suggestSets } from './starter-sets.js';

registerDdl(`create table if not exists pc_pack_draft (pack_id uuid primary key references pc_pack(id) on delete cascade, base_version integer not null default 0, content jsonb not null, rev integer not null default 1,
  started_at timestamptz not null, updated_at timestamptz not null, updated_by text not null, updated_by_name text not null)`);

/** A pack belongs to all agencies, so somebody who looks after one agency only reads it. */
export const forAll = (o: Operator): void => { if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); };
interface Draft { pack_id: string; base_version: number; content: PackContent; rev: number; updated_at: Date; updated_by: string; updated_by_name: string }
const draftRow = async (packId: string): Promise<Draft | null> => (await query<Draft>(`select * from pc_pack_draft where pack_id = $1`, [packId]))[0] ?? null;
const latestOf = async (packId: string): Promise<VersionRow | null> => (await query<VersionRow>(`select * from pc_pack_version where pack_id = $1 order by version desc limit 1`, [packId]))[0] ?? null;
const empty = (pack: PackRow): PackContent => ({ format: PACK_FORMAT, formatVersion: 1, name: pack.name, description: pack.description, sections: {}, leftOut: [] });

// ---------- What the page shows ----------
const shownItem = (section: SectionKey, i: PackItem) => ({ id: idOf(section, i.key), key: i.key, label: i.label, lines: itemLines(section, i), source: sourceWords(i.source), belongs: Object.values(i.refs ?? {}).map((r) => r.name), ...(fieldsFor(section, i) ? { data: i.data } : {}) });
export async function studio(id: string) {
  await ensureStarterPacks(); const pack = await getPack(id); const [draft, latest] = await Promise.all([draftRow(pack.id), latestOf(pack.id)]); const content = draft?.content ?? latest?.content ?? empty(pack);
  const copies = pack.kind === 'starter' ? await query<{ id: string; name: string }>(`select id, name from pc_pack where copied_from = $1 and not archived order by created_at`, [pack.id]) : [];
  return {
    pack: { id: pack.id, key: pack.key, name: pack.name, description: pack.description, kind: pack.kind, archived: pack.archived }, builtIn: pack.kind === 'starter', copies, version: latest?.version ?? 0,
    draft: draft ? { rev: draft.rev, base: draft.base_version, at: draft.updated_at, by: draft.updated_by_name, /** Somebody saved a version beside this draft. */ behind: (latest?.version ?? 0) > draft.base_version } : null, rev: draft?.rev ?? 0,
    sections: SECTION_KEYS.map((key) => ({ key, label: SECTION_LABELS[key], about: HANDLERS[key].about, typed: Boolean(fieldsFor(key)), items: (content.sections[key] ?? []).map((i) => shownItem(key, i)) })), sources: SOURCE_KINDS,
  };
}

// ---------- Changing the draft ----------
/** One change to the draft, made on the state that the person saw. The whole draft passes the safety check each time, so nothing that cannot be saved ever lies in it. */
async function change(o: Operator, id: string, rev: number, edit: (sections: PackContent['sections']) => void): Promise<{ rev: number }> {
  forAll(o); const pack = await getPack(id); if (pack.kind === 'starter') throw badRequest('Built-in packs can’t be changed. Make a copy first.'); if (pack.archived) throw badRequest('This pack is archived.');
  const [draft, latest] = await Promise.all([draftRow(pack.id), latestOf(pack.id)]); if ((draft?.rev ?? 0) !== rev) throw taken(draft);
  const content = structuredClone(draft?.content ?? latest?.content ?? empty(pack)); edit(content.sections); for (const k of SECTION_KEYS) if (!content.sections[k]?.length) delete content.sections[k];
  const findings = scanPack(content); if (findings.length) throw badRequest(refusalMessage(findings)); const at = now();
  const [saved] = draft ? await query<{ rev: number }>(`update pc_pack_draft set content = $3, rev = rev + 1, updated_at = $4, updated_by = $5, updated_by_name = $6 where pack_id = $1 and rev = $2 returning rev`, [pack.id, rev, JSON.stringify(content), at, o.user.id, o.user.name])
    : await query<{ rev: number }>(`insert into pc_pack_draft (pack_id, base_version, content, started_at, updated_at, updated_by, updated_by_name) values ($1,$2,$3,$4,$4,$5,$6) on conflict (pack_id) do nothing returning rev`, [pack.id, latest?.version ?? 0, JSON.stringify(content), at, o.user.id, o.user.name]);
  if (!saved) throw taken(await draftRow(pack.id)); return { rev: saved.rev };
}
const taken = (d: Draft | null) => conflict(d ? `${d.updated_by_name} changed this draft in the meantime. Open it again.` : 'This draft was saved or discarded in the meantime. Open the pack again.');
const listOf = (sections: PackContent['sections'], section: SectionKey) => (sections[section] ??= []);

const words = (n: number) => z.string().trim().max(n); const section = z.enum(SECTION_KEYS); const rev = z.number().int().min(0);
const source = z.object({ kind: z.enum(['law', 'plan', 'standard', 'supportsync']), document: words(300).min(1, 'Document is required.'), edition: words(120).default(''), confirmed: z.boolean(), open: words(300).nullish() });
function readSource(s: z.infer<typeof source>): ItemSource {
  // "Confirmed" says that a person read this edition of this document. Without the edition nobody can tell which one that was.
  if (s.confirmed && s.kind !== 'supportsync' && !s.edition) throw fieldError('edition', 'Edition is required before a source is confirmed.');
  return { kind: s.kind, document: s.document, edition: s.edition || 'Edition not recorded', confirmed: s.confirmed, ...(s.open && !s.confirmed ? { open: s.open } : {}) };
}
const itemInput = z.object({ rev, section, key: words(300).nullish(), data: z.record(z.string(), z.unknown()), source: source.nullish() });
export async function putItem(o: Operator, id: string, i: z.infer<typeof itemInput>): Promise<{ rev: number; id: string }> {
  let made = '';
  const done = await change(o, id, i.rev, (sections) => {
    const list = listOf(sections, i.section); const at = i.key ? list.findIndex((x) => x.key === i.key) : -1; const old = at >= 0 ? list[at]! : null; if (i.key && !old) throw notFound('Item');
    if (!fieldsFor(i.section, old)) throw badRequest(`${SECTION_LABELS[i.section]} are taken from another pack as a whole.`); if (!old && i.section === 'picklists') throw badRequest('Add a list from the library first.');
    const { program, type, ...data } = { program: undefined, type: undefined, ...readData(i.section, i.data, old) } as Record<string, unknown>; let refs: Record<string, PackRef> | undefined = old?.refs; const keepsType = i.section !== 'credential_rules'; if (keepsType && type !== undefined) data.type = type; if (i.section !== 'program_rules' && program !== undefined) data.program = program;
    if (i.section === 'program_rules' && !old) { const p = starterProgram(String(program)); if (!p) throw fieldError('program', 'Program is required.'); refs = { program: { kind: 'program', name: p.name, code: p.code, type: p.type } }; }
    // A pack finds an item again at an agency by its key. Where the key follows the name, a new name is a new item.
    const key = i.section === 'roles' ? old?.key ?? slug(String(data.name)).slice(0, 80) : i.section === 'credential_rules' ? old?.key ?? String(type) : i.section === 'picklists' ? old!.key : keyFor(i.section, data, refs); if (!key) throw badRequest('This item has no name that an agency could find it by.');
    if (list.some((x, n) => n !== at && x.key === key)) throw conflict('This pack already has an item with this name.');
    const label = i.section === 'picklists' ? old!.label : i.section === 'credential_rules' ? getPicklist('wf_credential_type')?.options.find((x) => x.value === key)?.label ?? key : i.section === 'program_rules' ? `${refs?.program?.name ?? ''}${refs?.payer ? `, ${refs.payer.name}` : ''}: ${ruleEntry(String(data.rule_key))?.label ?? data.rule_key}` : String(data.name ?? data.title ?? data.code ?? key);
    const from = i.source ? readSource(i.source) : i.source === null ? undefined : old?.source; const next: PackItem = { key, label, data, ...(refs ? { refs } : {}), ...(from ? { source: from } : {}) };
    if (at >= 0) list[at] = next; else list.push(next); made = idOf(i.section, key);
  });
  return { ...done, id: made };
}
const pointInput = z.object({ rev, items: z.array(z.object({ section, key: words(300) })).min(1, 'Choose at least one item.').max(500) });
const removeItems = (o: Operator, id: string, i: z.infer<typeof pointInput>) => change(o, id, i.rev, (sections) => { for (const x of i.items) sections[x.section] = (sections[x.section] ?? []).filter((y) => y.key !== x.key); });
const sourceInput = z.object({ rev, section, key: words(300), source: source.nullable() });
const setSource = (o: Operator, id: string, i: z.infer<typeof sourceInput>) => change(o, id, i.rev, (sections) => { const item = sections[i.section]?.find((x) => x.key === i.key); if (!item) throw notFound('Item'); if (i.source) item.source = readSource(i.source); else delete item.source; });
const takeInput = z.object({ rev, from: words(80), version: z.number().int().min(1).nullish(), items: z.array(words(400)).min(1, 'Choose at least one item.').max(500) });
/** Copies items from the library, in place of an item with the same key. */
export async function takeItems(o: Operator, id: string, i: z.infer<typeof takeInput>): Promise<{ rev: number }> {
  const { shelf } = await readShelf(i.from, i.version); const wanted = new Set(i.items); const found = shelf.flatMap((s) => s.items.filter((x) => wanted.has(idOf(s.section, x.key))).map((item) => ({ section: s.section, item }))); if (found.length !== wanted.size) throw notFound('Item'); return putWhole(o, id, i.rev, found);
}
export const putWhole = (o: Operator, id: string, at: number, items: Array<{ section: SectionKey; item: PackItem }>): Promise<{ rev: number }> => change(o, id, at, (sections) => { for (const { section: s, item } of items) { const list = listOf(sections, s); const n = list.findIndex((x) => x.key === item.key); if (n >= 0) list[n] = item; else list.push(item); } });

async function discard(o: Operator, id: string, at: number): Promise<{ ok: true }> { forAll(o); const pack = await getPack(id); const [gone] = await query(`delete from pc_pack_draft where pack_id = $1 and rev = $2 returning pack_id`, [pack.id, at]); if (!gone) throw taken(await draftRow(pack.id)); await consoleAudit(o, { action: 'pack.draft_discard', area: 'packs', target: pack.key, summary: `Discarded the draft of the pack “${pack.name}”.` }); return { ok: true }; }

const saveInput = z.object({ rev, notes: words(1000).min(3, 'Say what changed.'), anyway: z.boolean().optional() });
export async function saveDraft(o: Operator, id: string, i: z.infer<typeof saveInput>): Promise<{ version: number }> {
  forAll(o); const pack = await getPack(id);
  return transaction(async () => {
    const [draft] = await query<Draft>(`delete from pc_pack_draft where pack_id = $1 and rev = $2 returning *`, [pack.id, i.rev]); if (!draft) throw taken(await draftRow(pack.id));
    const latest = await latestOf(pack.id); if ((latest?.version ?? 0) > draft.base_version && !i.anyway) throw conflict(`Version ${latest!.version} was saved after this draft began. Compare the two before you save.`);
    const saved = await saveVersion(o, { packId: pack.id, content: draft.content, notes: i.notes, source: 'Changed in the console' }); if (!saved.created) throw badRequest(`Nothing differs from version ${saved.version.version}.`);
    const news = differences(latest?.content.sections ?? {}, draft.content.sections); const n = (w: string) => news.filter((x) => x.what === w).length;
    await consoleAudit(o, { action: 'pack.version', area: 'packs', target: pack.key, summary: `Saved version ${saved.version.version} of the pack “${pack.name}”: ${n('Added')} added, ${n('Changed')} changed, ${n('Removed')} removed.`, reason: i.notes, after: { version: saved.version.version, hash: saved.version.hash, items: news.slice(0, 200).map((x) => `${x.what}: ${x.sectionLabel}, ${x.label}`) } });
    return { version: saved.version.version };
  });
}

// ---------- New packs and copies ----------
const nameFree = async (name: string) => { const [same] = await query(`select 1 from pc_pack where lower(name) = lower($1) and not archived`, [name]); if (same) throw fieldError('name', 'A pack with this name already exists.'); };
async function newPack(o: Operator, i: { name: string; description: string | null }): Promise<{ id: string }> {
  forAll(o); await nameFree(i.name); const base = slug(i.name).slice(0, 60) || 'pack'; const used = new Set((await query<{ key: string }>(`select key from pc_pack where key like $1`, [`${base}%`])).map((x) => x.key)); let key = base; for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
  const [made] = await query<{ id: string }>(`insert into pc_pack (key, name, description, kind, created_at, created_by, created_by_name, updated_at) values ($1,$2,$3,'pack',$4,$5,$6,$4) on conflict (key) do nothing returning id`, [key, i.name, i.description, now(), o.user.id, o.user.name]); if (!made) throw conflict('Somebody just made a pack with this name.');
  await consoleAudit(o, { action: 'pack.new', area: 'packs', target: key, summary: `Started the pack “${i.name}”.` }); return made;
}
export async function copyPack(o: Operator, id: string, name: string): Promise<{ id: string }> {
  forAll(o); await ensureStarterPacks(); const pack = await getPack(id); const v = await getVersionRow(pack.id); await nameFree(name);
  const saved = await saveVersion(o, { name, description: pack.description, content: v.content, notes: `Copied from “${pack.name}”, version ${v.version}.`, source: `Copy of ${pack.name}` }); await query(`update pc_pack set copied_from = $2 where id = $1`, [saved.pack.id, pack.id]);
  await consoleAudit(o, { action: 'pack.copy', area: 'packs', target: saved.pack.key, summary: `Copied the pack “${pack.name}” version ${v.version} as “${name}”.` }); return { id: saved.pack.id };
}

// ---------- Compare, and who has it ----------
async function compare(id: string, from: string, to: string) {
  const pack = await getPack(id); const read = async (v: string): Promise<{ label: string; content: PackContent }> => { if (v === 'draft') { const d = await draftRow(pack.id); if (!d) throw notFound('Draft'); return { label: 'Draft', content: d.content }; } const n = Number(v); if (!Number.isInteger(n) || n < 1) throw badRequest('Choose a version.'); const row = await getVersionRow(pack.id, n); return { label: `Version ${n}`, content: row.content }; };
  const [a, b] = [await read(from), await read(to)]; return { from: a.label, to: b.label, items: differences(a.content.sections, b.content.sections) };
}
export async function whoHas(o: Operator, id: string) {
  const pack = await getPack(id); const latest = await latestOf(pack.id);
  const rows = await query<{ agency_id: string; agency: string; version: number; at: Date; by: string | null }>(`select distinct on (i.agency_id) i.agency_id, a.name as agency, i.version, i.installed_at as at, i.installed_by_name as by from pc_pack_install i join agency a on a.id = i.agency_id where i.pack_id = $1 and i.status = 'applied' and ($2::uuid is null or i.agency_id = $2) order by i.agency_id, i.installed_at desc`, [pack.id, o.scopeAgencyId]);
  return { latest: latest?.version ?? 0, agencies: rows.sort((x, y) => x.agency.localeCompare(y.agency)) };
}

type P = { Params: { id: string }; Querystring: Record<string, string | undefined> };
export async function packStudioRoutes(app: FastifyInstance): Promise<void> {
  const op = (request: FastifyRequest) => requireOperator(request, 'packs.manage');
  app.get<P>('/api/console/packs/:id/draft', async (request) => { await op(request); return studio(request.params.id); });
  app.get<P>('/api/console/packs/:id/draft/fields', async (request) => { await op(request); const q = z.object({ section, key: words(300).optional(), rule: words(120).optional() }).parse(request.query); if (!q.key) return { fields: fieldsFor(q.section, q.rule ? { key: '', label: '', data: { rule_key: q.rule } } : null) }; const pack = await getPack(request.params.id); const content = (await draftRow(pack.id))?.content ?? (await latestOf(pack.id))?.content; const item = content?.sections[q.section]?.find((x) => x.key === q.key); if (!item) throw notFound('Item'); return { fields: fieldsFor(q.section, item) }; });
  app.put<P>('/api/console/packs/:id/draft/item', async (request) => putItem(await op(request), request.params.id, itemInput.parse(request.body)));
  app.post<P>('/api/console/packs/:id/draft/remove', async (request) => removeItems(await op(request), request.params.id, pointInput.parse(request.body)));
  app.post<P>('/api/console/packs/:id/draft/source', async (request) => setSource(await op(request), request.params.id, sourceInput.parse(request.body)));
  app.post<P>('/api/console/packs/:id/draft/take', async (request) => takeItems(await op(request), request.params.id, takeInput.parse(request.body)));
  app.post<P>('/api/console/packs/:id/draft/discard', async (request) => discard(await op(request), request.params.id, z.object({ rev }).parse(request.body).rev));
  app.post<P>('/api/console/packs/:id/draft/save', async (request) => saveDraft(await op(request), request.params.id, saveInput.parse(request.body)));
  app.post('/api/console/packs/new', async (request) => newPack(await op(request), z.object({ name: words(120).min(2, 'Name is required.'), description: words(1000).nullish().transform((x) => x || null) }).parse(request.body)));
  app.post<P>('/api/console/packs/:id/copy', async (request) => copyPack(await op(request), request.params.id, z.object({ name: words(120).min(2, 'Name is required.') }).parse(request.body).name));
  app.get<P>('/api/console/packs/:id/compare', async (request) => { await op(request); const q = z.object({ from: words(10), to: words(10) }).parse(request.query); return compare(request.params.id, q.from, q.to); });
  app.get<P>('/api/console/packs/:id/agencies', async (request) => whoHas(await op(request), request.params.id));
  app.get('/api/console/pack-library', async (request) => { await op(request); return { shelves: await shelves() }; });
  app.get<{ Params: { key: string }; Querystring: { version?: string } }>('/api/console/pack-library/:key', async (request) => { await op(request); const r = await readShelf(request.params.key, z.coerce.number().int().min(1).optional().parse(request.query.version)); return { label: r.label, version: r.version, versions: r.versions, sections: shownShelf(r.shelf), items: count(r.shelf.reduce((n, s) => n + s.items.length, 0), 'item') }; });
  await releaseRoutes(app); await starterSetRoutes(app);
}
