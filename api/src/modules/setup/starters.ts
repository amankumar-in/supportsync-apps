// Starter packages, installed and kept up to date by the agency itself. Before anything changes the page lists every item: what it adds, what it would change here and where it comes from.
// When SupportSync ships a new version, the page says what changed in it and which of those items the agency has changed too; the agency takes the new one or keeps its own, item by item.
// The packs themselves, the comparison and the way back are those of the console (platform-console/packs). Precedents: Salesforce managed packages (an upgrade never overwrites a subscriber's
// change); Epic Foundation System updates, where a site reviews each item it built on.
import { z } from 'zod';
import { across } from '../../db/scope.js';
import { query, queryAs } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import type { ChangeLine } from '../../platform/readable.js';
import type { Operator } from '../platform-console/access.js';
import { itemHash, previewToken, type SnapshotEntry } from '../platform-console/packs/diff.js';
import { SECTION_LABELS, type ItemSource, type PackItem, type SectionKey } from '../platform-console/packs/safety.js';
import { buildPreview, contentSummary, ensureStarterPacks, installIntoAgency, rollbackInstall, rollbackPreview, type PackRow, type VersionRow } from '../platform-console/packs/store.js';
import { plainLines } from './history-words.js';
import { envOf } from './items.js';

const SOURCE_WORDS: Record<ItemSource['kind'], string> = { law: 'Law', plan: 'Health plan', standard: 'Outside standard', supportsync: 'SupportSync' };
const assertMay = (ctx: Ctx) => { if (!ctx.can('setup.customize')) throw forbidden('Only administrators can install starter packages.'); };
const asOperator = (ctx: Ctx): Operator => ({ user: ctx.user, ip: ctx.ip ?? '', scopeAgencyId: ctx.agency.id, role: 'agency', title: null, keys: new Set(), userAgent: '', can: () => false });

/** A starter package and its versions. The library is shared by all agencies and holds the packs of others too, so only starters leave this function. */
async function packOf(id: string): Promise<{ pack: PackRow; versions: VersionRow[] }> {
  return across('controls', async () => { await ensureStarterPacks(); const [pack] = await queryAs<PackRow>('controls', `select * from pc_pack where (id::text = $1 or key = $1) and kind = 'starter' and not archived`, [id]); if (!pack) throw notFound('Starter package'); return { pack, versions: await queryAs<VersionRow>('controls', `select * from pc_pack_version where pack_id = $1 order by version desc`, [pack.id]) }; });
}
interface Install { id: string; pack_id: string; version: number; status: string; summary: { kept?: string[] }; snapshot: SnapshotEntry[]; installed_at: Date; installed_by_name: string | null }
const installsOf = (ctx: Ctx, packId?: string) => query<Install>(`select id, pack_id, version, status, summary, snapshot, installed_at, installed_by_name from pc_pack_install where agency_id = $1 and ($2::uuid is null or pack_id = $2) order by installed_at desc`, [ctx.agency.id, packId ?? null]);

export type Choice = 'add' | 'update' | 'keep' | 'none' | 'blocked';
export interface StarterItem { id: string; label: string; /** What happens when nobody chooses otherwise. */ suggested: Choice; words: string; mine: boolean; changes: ChangeLine[]; problems: string[]; notes: string[]; source: { label: string; document: string; edition: string; confirmed: boolean; open: string | null } | null }

/** What differs, with the steps of a workflow or the actions of a rule one by one. */
const wordsOfChange = (here: PackItem, next: PackItem): ChangeLine[] => { const flat = ({ body, ...rest }: Record<string, unknown>) => ({ ...rest, ...((body ?? {}) as Record<string, unknown>) }); return plainLines(flat(here.data), flat(next.data)).slice(0, 30); };

async function compare(ctx: Ctx, id: string) {
  const { pack, versions } = await packOf(id); const version = versions[0]!; const env = await envOf(ctx); const installs = (await installsOf(ctx, pack.id)).filter((i) => i.status === 'applied');
  const { diffs, current } = await buildPreview(env, version.content, Object.keys(version.content.sections) as SectionKey[]);
  // What the package left here last, item by item, and the version it came from.
  const left = new Map<string, { hash: string; version: number }>(); for (const i of [...installs].reverse()) for (const s of i.snapshot) left.set(`${s.section}:${s.key}`, { hash: s.afterHash, version: i.version });
  const last = installs[0] ?? null; const before = last && last.version !== version.version ? versions.find((v) => v.version === last.version) ?? null : null;
  const sections = diffs.map((d) => ({
    key: d.section, label: SECTION_LABELS[d.section], items: d.items.map((x): StarterItem => {
      const item = version.content.sections[d.section]!.find((i) => i.key === x.key)!; const here = current[d.section]?.find((i) => i.key === x.key) ?? null; const was = left.get(`${d.section}:${x.key}`); const old = (last && last.version === version.version ? version : before)?.content.sections[d.section]?.find((i) => i.key === x.key) ?? null;
      const mine = Boolean(here) && x.change === 'changed' && (!was || itemHash(here!) !== was.hash); const shippedNew = !old || itemHash(old) !== itemHash(item);
      const gone = !here && Boolean(was); // The agency deleted it after it was installed.
      const suggested: Choice = x.problems.length ? 'blocked' : x.change === 'unchanged' ? 'none' : gone ? 'keep' : x.change === 'added' ? 'add' : mine ? 'keep' : shippedNew ? 'update' : 'none';
      const words = suggested === 'blocked' ? 'Cannot be installed' : x.change === 'unchanged' ? 'Already here' : gone ? 'Your agency deleted it' : x.change === 'added' ? 'New' : mine && was && shippedNew ? 'Changed by your agency and by SupportSync' : mine && was ? 'Changed by your agency' : mine ? 'Your agency has its own' : shippedNew ? 'New version' : 'Already here';
      const s = item.source; return { id: `${d.section}:${x.key}`, label: x.label, suggested, words, mine, changes: x.change === 'changed' ? wordsOfChange(here!, item) : [], problems: x.problems, notes: x.change === 'unchanged' || d.section === 'program_rules' ? [] : x.warnings, source: s ? { label: SOURCE_WORDS[s.kind], document: s.document, edition: s.edition, confirmed: s.confirmed, open: s.open ?? null } : null };
    }),
  })).filter((s) => s.items.length);
  return { pack, version, versions, env, installs, diffs, sections };
}
/** What a version changed against the one before it, in words: the names of the items it added, changed and took out. */
function newsOf(to: VersionRow, from: VersionRow | undefined): { added: string[]; changed: string[]; removed: string[] } {
  const flat = (v: VersionRow | undefined) => new Map(Object.entries(v?.content.sections ?? {}).flatMap(([k, items]) => (items ?? []).map((i) => [`${k}:${i.key}`, i] as [string, PackItem]))); const a = flat(from); const b = flat(to);
  return { added: from ? [...b].filter(([k]) => !a.has(k)).map(([, i]) => i.label) : [], changed: [...b].filter(([k, i]) => a.has(k) && itemHash(a.get(k)!) !== itemHash(i)).map(([, i]) => i.label), removed: [...a].filter(([k]) => !b.has(k)).map(([, i]) => i.label) };
}

defineAction({
  name: 'list_starter_packages', title: 'View starter packages', effect: 'read', permission: ['setup.customize'], description: 'The ready-made packages of SupportSync (such as ECM, Community Supports, and CRM and referral development), what each holds, whether it is installed here, and whether a newer version waits.', input: z.object({}),
  run: async (ctx) => {
    let refused: Array<{ key: string; name: string }> = [];
    const rows = await across('controls', async () => { const left = await ensureStarterPacks(); refused = left; return queryAs<PackRow & { version: number; content: VersionRow['content']; at: Date }>('controls', `select distinct on (p.id) p.*, v.version, v.content, v.created_at as at from pc_pack p join pc_pack_version v on v.pack_id = p.id where p.kind = 'starter' and not p.archived order by p.id, v.version desc`); }); const installs = await installsOf(ctx);
    const usual = ['starter_ecm', 'starter_community_supports', 'starter_crm']; const place = (k: string) => (usual.includes(k) ? usual.indexOf(k) : 9);
    return { refused: refused.map((r) => r.name), packages: rows.filter((r) => !refused.some((x) => x.key === r.key)).sort((a, b) => place(a.key) - place(b.key) || a.name.localeCompare(b.name)).map((p) => { const mine = installs.find((i) => i.pack_id === p.id && i.status === 'applied') ?? null; return { id: p.key, name: p.name, about: p.description, version: p.version, holds: contentSummary(p.content).map((c) => ({ label: c.label, count: c.count })), installed: mine ? { version: mine.version, at: mine.installed_at, by: mine.installed_by_name } : null, update: Boolean(mine && mine.version < p.version) }; }) };
  },
});
const PACKAGE = z.string().max(80).describe('The package, from list_starter_packages');
defineAction({
  name: 'show_starter_package', title: 'View a starter package before installing', effect: 'read', permission: ['setup.customize'], description: 'Every item of a package, and for each what installing it does here: new, new version, already here, or changed by the agency, with the differences, the source, its edition, and whether it is confirmed. Also what each version changed and earlier installs.', input: z.object({ package: PACKAGE }),
  run: async (ctx, i) => {
    const c = await compare(ctx, i.package); const last = c.installs[0] ?? null; const waits = Boolean(last && last.version < c.version.version);
    return { id: c.pack.key, name: c.pack.name, about: c.pack.description, version: c.version.version, token: previewToken(c.diffs), sections: c.sections, installed: last ? { version: last.version, at: last.installed_at, by: last.installed_by_name } : null, update: waits,
      versions: c.versions.map((v, n) => ({ version: v.version, at: v.created_at, news: newsOf(v, c.versions[n + 1]) })), installs: (await installsOf(ctx, c.pack.id)).map((x) => ({ id: x.id, version: x.version, at: x.installed_at, by: x.installed_by_name, items: x.snapshot.length, kept: x.summary.kept?.length ?? 0, taken_back: x.status !== 'applied' })) };
  },
});
defineAction({
  name: 'install_starter_package', title: 'Install or update a starter package', effect: 'final', permission: ['setup.customize'], description: 'Installs the chosen items of a starter package, or takes their new version. Items that are not chosen stay as they are. New automation rules arrive switched off, templates wait for approval, and rules of plans arrive as not confirmed. No member record changes.',
  input: z.object({ package: PACKAGE, version: z.number().int().describe('The version that was looked at, from show_starter_package'), token: z.string().max(80).describe('From show_starter_package: the install stops when the setup changed since'), items: z.array(z.string().max(300)).min(1, 'Choose at least one item.').max(500).describe('IDs of the items to install or update, from show_starter_package') }),
  run: async (ctx, i) => {
    assertMay(ctx); const c = await compare(ctx, i.package); if (c.version.version !== i.version || previewToken(c.diffs) !== i.token) throw conflict('Your setup or the package has changed since you opened this page. Look at the items again.');
    const all = new Map(c.sections.flatMap((s) => s.items.map((x) => [x.id, x]))); const bad = i.items.find((x) => !all.has(x) || all.get(x)!.suggested === 'blocked'); if (bad) throw badRequest(`${all.get(bad)?.label ?? 'An item'} cannot be installed. ${all.get(bad)?.problems.join(' ') ?? ''}`.trim());
    // An item that needs the program of this package cannot come without it.
    const chosen = new Set(i.items); const lacksProgram = c.version.content.sections.programs?.length && !c.env.programs.some((p) => p.type === String(c.version.content.sections.programs![0]!.data.type)) && !c.version.content.sections.programs.some((p) => chosen.has(`programs:${p.key}`)) && [...chosen].some((x) => c.version.content.sections[x.split(':')[0] as SectionKey]?.find((p) => `${x.split(':')[0]}:${p.key}` === x)?.refs?.program);
    if (lacksProgram) throw badRequest(`Choose the program ${c.version.content.sections.programs![0]!.label} too. The workflow and the rules of this package belong to it.`);
    const done = await installIntoAgency(asOperator(ctx), c.pack.id, { agencyId: ctx.agency.id, confirm: true, own: { env: c.env, pack: c.pack, version: c.version, chosen } });
    return { installed: done.applied ?? 0, skipped: done.skipped ?? [], message: done.applied ? null : done.message ?? null };
  },
});
const INSTALL = z.uuid().describe('The install, from show_starter_package');
defineAction({ name: 'preview_package_removal', title: 'Preview taking back a package', effect: 'read', permission: ['setup.customize'], description: 'What taking back an install would do, item by item. An item that the agency changed afterwards stays.', input: z.object({ install_id: INSTALL }), run: async (ctx, i) => { const p = await rollbackPreview(asOperator(ctx), i.install_id); return { items: p.items.map((x) => ({ label: x.label, section: x.sectionLabel, does: x.ok ? x.action : 'Stays', why: x.reason })), possible: p.canRollBack }; } });
defineAction({
  name: 'take_back_package', title: 'Take back an install of a package', effect: 'final', permission: ['setup.customize'], description: 'Removes what an install added and puts back what was there before it. An item that was changed afterwards, or that is in use, stays.', input: z.object({ install_id: INSTALL, reason: z.string().trim().min(5, 'Reason is required.').max(1000).describe('Why the package is taken back') }),
  run: async (ctx, i) => { assertMay(ctx); const [row] = await query<{ pack_id: string }>(`select pack_id from pc_pack_install where id = $1 and agency_id = $2`, [i.install_id, ctx.agency.id]); if (!row) throw notFound('Install'); const { pack } = await packOf(row.pack_id); return rollbackInstall(asOperator(ctx), i.install_id, { confirm: true, reason: i.reason, own: { env: await envOf(ctx), pack } }); },
});
