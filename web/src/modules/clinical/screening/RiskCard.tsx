// The risk level from the agency's own formula, with every input and the history. It informs; it changes nothing by itself.
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { Facts, Fold, Section } from '../../../ui/Page';
import { useClinical } from '../api';
import { LoadError } from '../shared';
import '../../../styles/assessment.css';

interface Value { level: string; total: number; inputs: Array<{ label: string; value: number; points: number }>; formula: string }
interface View { configured: boolean; current: Value | null; history: Array<{ id: string; level: string; total: number; computed_on: string; computed_by: string | null }> }
const points = (n: number) => `${n} ${n === 1 ? 'point' : 'points'}`;

export function RiskCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const q = useClinical<View>(['risk', memberId], can('risk_level.view') ? `/members/${memberId}/risk` : null);
  if (!can('risk_level.view')) return null;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const current = q.data?.current;
  // A formula that is not set up is said once, where it is set up.
  if (!current) return null;
  return (
    <Section title="Risk level">
      <p className="rs-risk"><b>{current.level}</b> · {points(current.total)}</p>
      <Facts items={current.inputs.map((i) => [`${i.label}: ${i.value}`, points(i.points)])} />
      <p className="rs-quiet">{current.formula}</p>
      {(q.data?.history.length ?? 0) > 1 && <Fold title="History" summary={`${q.data!.history.length} entries`}><Facts items={q.data!.history.slice(0, 8).map((h) => [formatDate(h.computed_on), `${h.level} (${h.total})`])} /></Fold>}
    </Section>
  );
}
