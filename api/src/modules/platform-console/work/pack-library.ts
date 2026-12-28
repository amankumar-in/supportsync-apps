// Where the items of a pack are taken from: what the product ships, and any other pack or version. The browser names an item and the server looks it up, so nothing gets into a pack that was
// not already checked. Precedents: Salesforce's "Add components" to a change set; Notion's template gallery.
import { notFound } from '../../../lib/errors.js';
import { query } from '../../../db/client.js';
import { permissionsFor, roleTemplates } from '../../../platform/default-roles.js';
import { allPicklists, slug } from '../../../platform/registry.js';
import { STARTER_PROGRAMS, starterTaskValues, starterValues } from '../../programs/starter-catalog.js';
import { starterRules } from '../../workflow/automation.js';
import { templates as workflowTemplates } from '../../workflow/templates/index.js';
import { firstMember } from '../packs/first-days.js';
import { pick, SECTION_LABELS, type PackItem, type SectionKey } from '../packs/safety.js';
import { ensureStarterPacks, getPack, getVersionRow, OWN, ruleItems, workflowItem } from '../packs/store.js';
import { idOf } from './pack-plan.js';
import { itemLines, roleItem, sourceWords } from './pack-words.js';

type Shelf = Array<{ section: SectionKey; items: PackItem[] }>;
const at = (section: SectionKey, items: PackItem[]) => ({ section, items });
const SHIPPED: Record<string, { label: string; read: () => Shelf }> = {
  programs: { label: 'Starter programs', read: () => [at('programs', STARTER_PROGRAMS.map((p) => ({ key: `${p.type}:${slug(p.code)}`, label: p.name, data: starterValues(p), source: OWN }))), at('program_rules', STARTER_PROGRAMS.flatMap((p) => ruleItems(p)))] },
  tasks: { label: 'Task templates', read: () => [at('task_templates', STARTER_PROGRAMS.flatMap((p) => [...p.tasks.map((x) => ({ key: slug(x.name), label: x.name, data: starterTaskValues(x), source: OWN })), { ...firstMember(p.name), source: OWN }]))] },
  workflows: { label: 'Workflow templates', read: () => [at('workflows', workflowTemplates.map((t) => workflowItem(t.key)).filter((w): w is PackItem => Boolean(w)))] },
  rules: { label: 'Automation rules', read: () => [at('automation_rules', starterRules.map((r) => ({ key: r.seedKey, label: r.name, data: { name: r.name, description: r.description, object: r.object, category: r.category, body: r.body as unknown as Record<string, unknown> }, source: OWN })))] },
  lists: { label: 'Lists', read: () => [at('picklists', allPicklists().filter((l) => !l.locked).map((l) => ({ key: l.key, label: l.label, data: { options: l.options.map((o) => pick(o as unknown as Record<string, unknown>, ['value', 'label', 'color', 'active', 'closed', 'outcome', 'pipelines', 'probability', 'forecast', 'stale_days', 'guidance', 'required', 'moves_to', 'in_stage', 'counts_as', 'reverse', 'forward_only'])) }, source: OWN })))] },
  roles: { label: 'Roles', read: () => [at('roles', roleTemplates.map((r) => ({ ...roleItem(r.key, r.name, r.description, r.recordAccess, permissionsFor(r)), source: OWN })))] },
};

/** What can be opened as a shelf: the shipped ones, then the packs, the built-in ones first. */
export async function shelves(): Promise<Array<{ key: string; label: string; group: string }>> {
  await ensureStarterPacks(); const packs = await query<{ id: string; name: string; kind: string }>(`select p.id, p.name, p.kind from pc_pack p where not p.archived and exists (select 1 from pc_pack_version v where v.pack_id = p.id) order by (p.kind = 'starter') desc, lower(p.name)`);
  return [...Object.entries(SHIPPED).map(([key, s]) => ({ key, label: s.label, group: 'SupportSync' })), ...packs.map((p) => ({ key: `pack:${p.id}`, label: p.name, group: p.kind === 'starter' ? 'Built-in packs' : 'Packs' }))];
}
export async function readShelf(key: string, version?: number | null): Promise<{ label: string; shelf: Shelf; version: number | null; versions: number[] }> {
  if (key.startsWith('pack:')) { const pack = await getPack(key.slice(5)); const v = await getVersionRow(pack.id, version); const versions = (await query<{ version: number }>(`select version from pc_pack_version where pack_id = $1 order by version desc`, [pack.id])).map((x) => x.version); return { label: pack.name, shelf: (Object.entries(v.content.sections) as Array<[SectionKey, PackItem[]]>).map(([s, items]) => at(s, items)), version: v.version, versions }; }
  const s = Object.hasOwn(SHIPPED, key) ? SHIPPED[key] : undefined; if (!s) throw notFound('Library'); return { label: s.label, shelf: s.read(), version: null, versions: [] };
}
export const shownShelf = (shelf: Shelf) => shelf.filter((s) => s.items.length).map((s) => ({ key: s.section, label: SECTION_LABELS[s.section], items: s.items.map((i) => ({ id: idOf(s.section, i.key), key: i.key, label: i.label, lines: itemLines(s.section, i), source: sourceWords(i.source) })) }));
