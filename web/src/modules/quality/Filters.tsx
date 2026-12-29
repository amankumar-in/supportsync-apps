import { Select } from 'antd';
import { useSearchParams } from 'react-router';
import { agencyToday } from '../../lib/format';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { FilterFold } from '../../platform/Views';
import type { Scope } from './data';

export function useScope(): [Scope, (change: Partial<Record<keyof Scope, string | null>>) => void, string] {
  const [params, setParams] = useSearchParams();
  const scope: Scope = { year: Number(params.get('year')) || Number(agencyToday().slice(0, 4)), ...(params.get('program_id') ? { program_id: params.get('program_id')! } : {}), ...(params.get('care_manager_id') ? { care_manager_id: params.get('care_manager_id')! } : {}) };
  const set = (change: Partial<Record<keyof Scope, string | null>>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(change)) { if (v) next.set(k, v); else next.delete(k); } setParams(next, { replace: true }); };
  const kept = new URLSearchParams(Object.entries(scope).map(([k, v]) => [k, String(v)])); return [scope, set, `?${kept.toString()}`];
}
export function ScopeBar({ scope, set }: { scope: Scope; set: (c: Partial<Record<keyof Scope, string | null>>) => void }) {
  const now = Number(agencyToday().slice(0, 4));
  return (
    <div className="l-flex l-wrap l-g8 ss-gap-bottom">
      <Select aria-label="Year" value={scope.year} onChange={(v) => set({ year: String(v) })} options={[0, 1, 2, 3].map((n) => ({ value: now - n, label: String(now - n) }))} />
      <FilterFold active={(scope.program_id ? 1 : 0) + (scope.care_manager_id ? 1 : 0)}>
      <span className="qm-wide"><LookupInput object="program" value={scope.program_id} onChange={(v) => set({ program_id: (v as string | null) ?? null })} placeholder="Program" /></span>
      <span className="qm-wide"><UserInput placeholder="Care manager" value={scope.care_manager_id} onChange={(v) => set({ care_manager_id: (v as string | null) ?? null })} /></span>
      </FilterFold>
    </div>
  );
}
