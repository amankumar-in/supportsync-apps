// Which of the member's cases the Case and Workflow tabs show. The choice stands in the address (?case=), so both tabs and a link keep it.
import { useSearchParams } from 'react-router';
import { Choose } from '../../ui/Choose';
import { useMeta } from '../../lib/meta';
import type { Overview } from './case';

export function CaseChoice({ cases, value }: { cases: Overview['cases']; value: string }) {
  const [, setParams] = useSearchParams(); const { option } = useMeta();
  if (cases.length < 2) return null;
  const stage = (v: string) => option('episode_stage', v)?.label ?? v;
  return <div className="ss-gap-bottom"><Choose label="Case" value={value} onChange={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set('case', id); return n; }, { replace: true })} options={cases.map((c) => ({ value: c.id, label: `${c.program ?? c.number}, ${stage(c.stage)}` }))} /></div>;
}
