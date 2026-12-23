// The risk level from the agency's own formula, with every input and the history. It informs; it changes nothing by itself.
import { Card, Space, Tag, Timeline, Typography } from 'antd';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useClinical } from '../api';
import { LoadError } from '../shared';

interface Value { level: string; total: number; inputs: Array<{ label: string; value: number; points: number }>; formula: string }
interface View { configured: boolean; current: Value | null; history: Array<{ id: string; level: string; total: number; computed_on: string; computed_by: string | null }> }

export function RiskCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const q = useClinical<View>(['risk', memberId], can('risk_level.view') ? `/members/${memberId}/risk` : null);
  if (!can('risk_level.view')) return null;
  if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} />;
  const current = q.data?.current;
  return (
    <Card size="small" title="Risk level" className="ss-gap-bottom">
      {!q.data ? null : !current ? <Typography.Text type="secondary">Not confirmed: no formula is set up</Typography.Text> : (
        <>
          <Space wrap><Tag>{current.level}</Tag><Typography.Text>{current.total} {current.total === 1 ? 'point' : 'points'}</Typography.Text></Space>
          {current.inputs.map((i) => <div key={i.label} className="cl-score-row"><span>{i.label}: {i.value}</span><span className="ss-num">{i.points}</span></div>)}
          <Typography.Paragraph type="secondary" className="cl-muted">{current.formula}</Typography.Paragraph>
          {q.data.history.length > 1 && <Timeline items={q.data.history.slice(0, 8).map((h) => ({ content: `${formatDate(h.computed_on)} · ${h.level} (${h.total})` }))} />}
        </>
      )}
    </Card>
  );
}
