// What a pack may change at one agency without undoing the agency's own work: only what is new, or what SupportSync itself left there and nobody touched since. Releases, starter sets and
// updates all ask here, so there is one answer. Precedents: Salesforce managed packages (an upgrade never overwrites a subscriber's change) and Epic Foundation System updates.
import { query } from '../../../db/client.js';
import { conflict, notFound } from '../../../lib/errors.js';
import type { Operator } from '../access.js';
import { itemHash, previewToken, type SectionDiff, type SnapshotEntry } from '../packs/diff.js';
import { SECTION_KEYS, SECTION_LABELS, type PackContent, type PackItem, type SectionKey } from '../packs/safety.js';
import { oneAtATime } from '../packs/one-at-a-time.js';
import { loadEnv, localize, type Env } from '../packs/sections.js';
import { buildPreview, getPack, getVersionRow, installIntoAgency, type InstallResult, type PackRow, type VersionRow } from '../packs/store.js';
import { loadAgency, type AgencyRecord } from '../tenant-info.js';

export { oneAtATime };
export const idOf = (section: string, key: string) => `${section}:${key}`;
export interface InstallLine { id: string; pack_id: string; version_id: string; version: number; status: string; summary: { kept?: string[]; skipped?: Array<{ section: string; label: string }> }; snapshot: SnapshotEntry[]; rollback_result: { kept?: Array<{ section: string; label: string }> } | null; installed_at: Date; content: PackContent }
/** The installs that still stand at an agency, the oldest first, with what each version held. */
export const standing = (agencyId: string, packId?: string): Promise<InstallLine[]> => query<InstallLine>(`select i.id, i.pack_id, i.version_id, i.version, i.status, i.summary, i.snapshot, i.rollback_result, i.installed_at, v.content from pc_pack_install i join pc_pack_version v on v.id = i.version_id where i.agency_id = $1 and i.status <> 'rolled_back' and ($2::uuid is null or i.pack_id = $2) order by i.installed_at, i.id`, [agencyId, packId ?? null]);

/** The state in which SupportSync last left each item: what an install wrote, or what was already the same when the pack arrived. */
export function leftBy(installs: InstallLine[], env: Env): Map<string, { hash: string; pack: string; label: string }> {
  const left = new Map<string, { hash: string; pack: string; label: string }>();
  for (const i of installs) {
    // Of an install that was partly taken back, only what stayed is still ours.
    const stayed = i.status === 'applied' ? null : new Set((i.rollback_result?.kept ?? []).map((s) => `${s.section}|${s.label}`)); const wrote = new Map(i.snapshot.filter((s) => !stayed || stayed.has(`${SECTION_LABELS[s.section]}|${s.label}`)).map((s) => [idOf(s.section, s.key), s])); const kept = new Set(i.summary?.kept ?? []); const refused = new Set((i.summary?.skipped ?? []).map((s) => `${s.section}|${s.label}`));
    for (const [section, items] of Object.entries(localize(env, i.content).content.sections) as Array<[SectionKey, PackItem[]]>) for (const item of items) {
      const id = idOf(section, item.key); const s = wrote.get(id);
      if (s) left.set(id, { hash: s.afterHash, pack: i.pack_id, label: item.label }); else if (!kept.has(id) && !refused.has(`${SECTION_LABELS[section]}|${item.label}`) && i.status === 'applied') left.set(id, { hash: itemHash(item), pack: i.pack_id, label: item.label });
    }
  }
  return left;
}

export type Fate = 'add' | 'update' | 'same' | 'own' | 'gone' | 'blocked';
export interface PlannedItem { /** Its key in the pack. */ id: string; /** Its key at this agency, which can name another program. */ at: string; section: SectionKey; sectionLabel: string; key: string; label: string; fate: Fate; /** Why it stays as it is, in words. */ why: string | null; warnings: string[]; here: PackItem | null; next: PackItem }
export interface Plan { env: Env; agency: AgencyRecord; diffs: SectionDiff[]; items: PlannedItem[]; token: string }
/** Each item of a pack beside what the agency has now. */
export async function planFor(o: Pick<Operator, 'user' | 'ip'>, agencyId: string, given: PackContent, only?: Set<string>): Promise<Plan> {
  const agency = await loadAgency(agencyId); const env = await loadEnv(agency, o); const { content, was: before } = localize(env, given); const packId = (id: string) => before.get(id) ?? id; const sections = SECTION_KEYS.filter((k) => content.sections[k]?.length); const { diffs, current } = await buildPreview(env, content, sections); const left = leftBy(await standing(agencyId), env);
  const items = diffs.flatMap((d) => d.items.filter((x) => !only || only.has(packId(idOf(d.section, x.key)))).map((x): PlannedItem => {
    const at = idOf(d.section, x.key); const here = current[d.section]?.find((i) => i.key === x.key) ?? null; const was = left.get(at); const next = content.sections[d.section]!.find((i) => i.key === x.key)!;
    // A program that the agency already runs under its own name or code is the same program.
    const twin = d.section === 'programs' && !here && next.data.type !== 'other' ? env.programs.find((p) => p.type === next.data.type) : undefined;
    const fate: Fate = x.change === 'unchanged' ? 'same' : x.problems.length ? 'blocked' : twin ? 'own' : !here ? (was ? 'gone' : 'add') : was && was.hash === itemHash(here) ? 'update' : 'own';
    const why = fate === 'blocked' ? x.problems.join(' ') : fate === 'gone' ? 'The agency removed it.' : twin ? `The agency has this program as “${twin.name}”.` : fate === 'own' ? (was ? 'The agency changed it.' : 'The agency has its own.') : null;
    return { id: packId(at), at, section: d.section, sectionLabel: d.label, key: x.key, label: x.label, fate, why, warnings: x.change === 'unchanged' ? [] : x.warnings, here, next };
  }));
  return { env, agency, diffs, items, token: previewToken(diffs) };
}
export const goesIn = (items: PlannedItem[]): PlannedItem[] => items.filter((i) => i.fate === 'add' || i.fate === 'update');
export const staysOut = (items: PlannedItem[]): Array<{ label: string; reason: string }> => items.filter((i) => i.why).map((i) => ({ label: i.label, reason: i.why! }));

export interface Installed { result: InstallResult; plan: Plan }
/** Installs what may go in. `also`: items of the agency's own that a person chose to replace, one by one. `only`: nothing beside these. */
export async function installPlanned(o: Pick<Operator, 'user' | 'ip' | 'scopeAgencyId' | 'reference'>, agencyId: string, pack: PackRow, version: VersionRow, choice: { only?: Set<string>; also?: Set<string>; note?: boolean; /** What the person saw. */ token?: string } = {}): Promise<Installed> {
  const plan = await planFor(o, agencyId, version.content); if (choice.token && choice.token !== plan.token) throw conflict('The agency’s setup changed since you looked. Look at the update again.'); const chosen = new Set(plan.items.filter((i) => (!choice.only || choice.only.has(i.id)) && (i.fate === 'add' || i.fate === 'update' || (choice.also?.has(i.id) && i.fate !== 'same' && i.fate !== 'blocked'))).map((i) => i.at));
  if (!chosen.size && !choice.note) return { plan, result: { agencyId, agencyName: plan.agency.name, ok: true, applied: 0, skipped: [] } };
  return { plan, result: await installIntoAgency(o, pack.id, { agencyId, version: version.version, chosen, note: choice.note, token: plan.token, confirm: true }) };
}

export async function packAt(packId: string, version?: number | null): Promise<{ pack: PackRow; version: VersionRow }> { const pack = await getPack(packId); if (pack.archived) throw notFound('Pack'); return { pack, version: await getVersionRow(pack.id, version) }; }
