// Values of a national list that an agency does not use and has hidden from its choices. The value stays valid: records that have it keep it, files still carry it,
// and code may still write it. Only the lists that people choose from leave it out.
import type { PicklistOption } from './types.js';

type Source = (agencyId: string) => Promise<Map<string, Set<string>>>;
let source: Source = async () => new Map();
/** One module keeps what is hidden, by list. */
export const registerHiddenOptions = (s: Source): void => { source = s; };
export async function markHidden<T extends { key: string; options: PicklistOption[] }>(agencyId: string, lists: T[]): Promise<T[]> {
  const hidden = await source(agencyId); if (!hidden.size) return lists;
  return lists.map((l) => { const off = hidden.get(l.key); return off ? { ...l, options: l.options.map((o) => (off.has(o.value) ? { ...o, hidden: true } : o)) } : l; });
}
