// A case's form holds: what is on hold and why, who has it, how long, and how each earlier hold was cleared. A hold
// stops one form only; it never stops notes, tasks, outreach or other forms. Shown only when the case has any.
import { PauseCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Collapse, Tag, Typography } from 'antd';
import { useNavigate } from 'react-router';
import { formatDate } from '../../lib/format';
import '../../styles/planforms.css';
import { getCaseHolds, type CaseHold } from './api';

export function FormHoldsCard({ episodeId }: { episodeId: string }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['form-holds', episodeId], queryFn: () => getCaseHolds(episodeId) });
  const holds = q.data?.holds ?? [];
  if (!holds.length) return null;
  const open = holds.filter((h) => !h.cleared); const cleared = holds.filter((h) => h.cleared);
  const line = (h: CaseHold) => (
    <li key={h.id} className="pf-hold">
      <div className="pf-hold-main">
        <Typography.Text strong>{h.formTitle}</Typography.Text>
        <Typography.Text>{h.reason}</Typography.Text>
        {h.cleared
          ? <Typography.Text type="secondary">Cleared {formatDate(h.cleared.at)}{h.cleared.by ? ` by ${h.cleared.by}` : ''} after {h.days} {h.days === 1 ? 'day' : 'days'}: {h.cleared.how}</Typography.Text>
          : <Typography.Text type="secondary">What will clear it: {h.clearsWhen} · {h.owner ? `With ${h.owner}` : 'No owner'} · on hold {h.days === 0 ? 'since today' : `for ${h.days} ${h.days === 1 ? 'day' : 'days'}`}</Typography.Text>}
      </div>
      {!h.cleared && <Button size="small" onClick={() => navigate(`/plan-forms/${h.formId}`)}>Open the form</Button>}
    </li>
  );
  return (
    <section className="pf-card" aria-label="Form holds">
      <Typography.Title level={5}><PauseCircleOutlined /> Form holds {open.length > 0 && <Tag color="gold" variant="filled">{open.length} open</Tag>}</Typography.Title>
      <Typography.Paragraph type="secondary">A hold stops one form only. Notes, tasks, outreach and other forms carry on. Only a person clears a hold.</Typography.Paragraph>
      {open.length > 0 ? <ul className="pf-holds">{open.map(line)}</ul> : <Typography.Text type="secondary">Nothing is on hold now.</Typography.Text>}
      {cleared.length > 0 && <Collapse ghost size="small" className="pf-holds-past" items={[{ key: 'c', label: `Cleared holds (${cleared.length})`, children: <ul className="pf-holds">{cleared.map(line)}</ul> }]} />}
    </section>
  );
}
