// The lists on a member's page follow the chosen case (?case= in the address, the same word as on the Case tab): "All cases", or the records of one
// case. A member with one case sees no choice and every record. A list of its own adds <ListCase> above it and `caseWithin(useListCase(id))` to its question (`inCase` for loaded rows).
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { FilterSet, ObjectDef } from '../../lib/types';
import { useMeta } from '../../lib/meta';
import { Choose } from '../../ui/Choose';
import { useCase } from './case';

/** The case the lists are narrowed to: only one that was chosen and belongs to this member. */
export function useListCase(memberId: string | undefined): string | null {
  const chosen = useSearchParams()[0].get('case'); const cases = useCase(memberId ?? '', Boolean(memberId)).data?.cases ?? [];
  return chosen && cases.length > 1 && cases.some((c) => c.id === chosen) ? chosen : null;
}
/** The records of one case, and those that name no case: what nobody filed under a case is about the member and is never hidden. Goes into `within` of a list's question. */
export const caseWithin = (id: string | null): FilterSet[] => (id ? [{ match: 'or', filters: [{ field: 'episode_id', op: 'eq', value: id }, { field: 'episode_id', op: 'is_empty' }] }] : []);
/** The same for rows that are already loaded. */
export const inCase = (id: string | null, row: { episode_id?: unknown }) => !id || !row.episode_id || row.episode_id === id;

/** For the count on a tab: whether the member's lists are narrowed just now. */
export const useNarrowed = (memberId: string) => useListCase(memberId) !== null;

export function ListCase({ memberId }: { memberId: string }) {
  const [params, setParams] = useSearchParams(); const { option } = useMeta(); const cases = useCase(memberId).data?.cases ?? []; const chosen = params.get('case');
  if (cases.length < 2) return null;
  const stage = (v: string) => option('episode_stage', v)?.label ?? v;
  return <div className="ss-gap-bottom"><Choose view label="Case" value={chosen && cases.some((c) => c.id === chosen) ? chosen : ''} onChange={(id) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('case', id); else n.delete('case'); return n; }, { replace: true })} options={[{ value: '', label: 'All cases' }, ...cases.map((c) => ({ value: c.id, label: `${c.program ?? c.number}, ${stage(c.stage)}` }))]} /></div>;
}

/** Around a general list of the member's records: the choice above it, and the list narrowed when its records name a case. */
export function MemberListScope({ memberId, other, children }: { memberId: string; other: ObjectDef; children: (more: { within: FilterSet[]; defaults: Record<string, unknown> }) => ReactNode }) {
  const chosen = useListCase(memberId); const named = other.key !== 'episode' && other.fields.some((f) => f.key === 'episode_id');
  return <>{named && <ListCase memberId={memberId} />}{children({ within: named ? caseWithin(chosen) : [], defaults: named && chosen ? { episode_id: chosen } : {} })}</>;
}
