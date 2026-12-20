// What installing a pack would change in an agency, worked out without touching anything (pure functions).
import { hashOf, SECTION_LABELS, stable, type PackItem, type SectionKey } from './safety.js';

export interface FieldChange { path: string; from: unknown; to: unknown }
export interface ItemCheck { problems: string[]; warnings: string[]; mapping: string[] }
export interface ItemDiff extends ItemCheck { key: string; label: string; change: 'added' | 'changed' | 'unchanged'; fields: FieldChange[] }
export interface SectionDiff {
  section: SectionKey; label: string; added: number; changed: number; unchanged: number; blocked: number;
  /** In the agency but not in the pack. Listed for information; an install never removes them. */
  wouldRemove: Array<{ key: string; label: string }>;
  items: ItemDiff[];
}

const isPlain = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const idOf = (v: unknown): string | null => (isPlain(v) ? (typeof v.key === 'string' ? v.key : typeof v.value === 'string' ? v.value : null) : null);
const short = (v: unknown): unknown => { const text = typeof v === 'string' ? v : v === undefined ? null : v; const s = typeof text === 'string' ? text : stable(text); return s.length > 160 ? `${s.slice(0, 157)}...` : text; };

/** Field-by-field differences between two pieces of configuration. Lists of keyed things are matched by key, not position. */
export function fieldChanges(from: unknown, to: unknown, path = '', out: FieldChange[] = [], limit = 40): FieldChange[] {
  if (out.length >= limit || stable(from) === stable(to)) return out;
  if (isPlain(from) && isPlain(to)) {
    for (const key of [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()) fieldChanges(from[key], to[key], path ? `${path}.${key}` : key, out, limit);
    return out;
  }
  if (Array.isArray(from) && Array.isArray(to) && [...from, ...to].every((v) => idOf(v) !== null)) {
    const a = new Map(from.map((v) => [idOf(v)!, v])); const b = new Map(to.map((v) => [idOf(v)!, v]));
    for (const id of new Set([...a.keys(), ...b.keys()])) {
      if (out.length >= limit) break;
      const at = `${path}[${id}]`;
      if (!a.has(id)) out.push({ path: at, from: null, to: short(b.get(id)) });
      else if (!b.has(id)) out.push({ path: at, from: short(a.get(id)), to: null });
      else fieldChanges(a.get(id), b.get(id), at, out, limit);
    }
    if (out.length < limit && stable(from.map(idOf)) !== stable(to.map(idOf)) && [...a.keys()].sort().join() === [...b.keys()].sort().join()) out.push({ path: `${path} (order)`, from: from.map(idOf).join(', '), to: to.map(idOf).join(', ') });
    return out;
  }
  out.push({ path, from: short(from), to: short(to) });
  return out;
}

const comparable = (item: PackItem) => ({ data: item.data, refs: item.refs ?? {} });

export function diffSection(section: SectionKey, packItems: PackItem[], currentItems: PackItem[], check: (item: PackItem, existing: PackItem | null) => ItemCheck = () => ({ problems: [], warnings: [], mapping: [] })): SectionDiff {
  const current = new Map(currentItems.map((i) => [i.key, i]));
  const seen = new Set<string>();
  const items: ItemDiff[] = [];
  for (const item of packItems) {
    const existing = current.get(item.key) ?? null;
    const checked = check(item, existing);
    if (seen.has(item.key)) checked.problems.push('The pack lists this item twice.');
    seen.add(item.key);
    const change = !existing ? 'added' : hashOf(comparable(existing)) === hashOf(comparable(item)) ? 'unchanged' : 'changed';
    items.push({ key: item.key, label: item.label, change, fields: change === 'changed' ? fieldChanges(comparable(existing!), comparable(item)) : [], ...checked });
  }
  const count = (c: ItemDiff['change']) => items.filter((i) => i.change === c && !i.problems.length).length;
  return {
    section, label: SECTION_LABELS[section], added: count('added'), changed: count('changed'), unchanged: items.filter((i) => i.change === 'unchanged').length,
    blocked: items.filter((i) => i.change !== 'unchanged' && i.problems.length > 0).length,
    wouldRemove: currentItems.filter((i) => !seen.has(i.key)).map((i) => ({ key: i.key, label: i.label })),
    items,
  };
}

export interface DiffTotals { added: number; changed: number; unchanged: number; blocked: number; wouldRemove: number; warnings: number }
export const totalsOf = (sections: SectionDiff[]): DiffTotals => sections.reduce((t, s) => ({
  added: t.added + s.added, changed: t.changed + s.changed, unchanged: t.unchanged + s.unchanged, blocked: t.blocked + s.blocked, wouldRemove: t.wouldRemove + s.wouldRemove.length,
  warnings: t.warnings + s.items.reduce((n, i) => n + i.warnings.length, 0),
}), { added: 0, changed: 0, unchanged: 0, blocked: 0, wouldRemove: 0, warnings: 0 });

/** A fingerprint of the differences shown to the Operator. The install must present the same one, so nothing is applied that was not seen. */
export const previewToken = (sections: SectionDiff[]): string => hashOf(sections.map((s) => [s.section, s.items.map((i) => [i.key, i.change, i.problems.length, i.fields.map((f) => f.path)])]));

// ---------- Rollback ----------

/** What an install recorded for one item it changed: what was there before, and the fingerprint of what it left behind. */
export interface SnapshotEntry { section: SectionKey; key: string; label: string; action: 'added' | 'changed'; before: PackItem | null; afterHash: string }

export type RollbackDecision = { ok: true; action: 'remove' | 'restore' } | { ok: false; reason: string };

/**
 * Rolling back restores the snapshot. It is refused for an item that someone changed again after the install,
 * because restoring would silently throw that later change away.
 */
export function rollbackDecision(entry: SnapshotEntry, current: PackItem | null): RollbackDecision {
  if (!current) return entry.action === 'added' ? { ok: false, reason: 'It was already removed after the install.' } : { ok: false, reason: 'It was removed after the install, so there is nothing to restore over.' };
  if (hashOf(comparable(current)) !== entry.afterHash) return { ok: false, reason: 'It was changed again after this install. Rolling back would lose that change.' };
  return { ok: true, action: entry.action === 'added' ? 'remove' : 'restore' };
}

export const itemHash = (item: PackItem): string => hashOf(comparable(item));

/** Differences between two versions of a pack, section by section (version compare on the pack screen). */
export function compareVersions(from: Partial<Record<SectionKey, PackItem[]>>, to: Partial<Record<SectionKey, PackItem[]>>): SectionDiff[] {
  const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])] as SectionKey[];
  return keys.map((section) => diffSection(section, to[section] ?? [], from[section] ?? [])).filter((s) => s.added || s.changed || s.wouldRemove.length || s.unchanged);
}
