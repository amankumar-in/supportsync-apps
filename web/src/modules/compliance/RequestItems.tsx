// The records gathered for a request. Everything is included unless a person decides otherwise; withholding needs a
// licensed reviewer (45 CFR 164.524(a)(3)). Precedent: the release worklist in MRO and Epic Release of Information.
import { MoreOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { StepDialog, type Dialog } from './StepDialog';
import type { Ask, CaseDetail, RequestItem } from './types';

const text = (key: string, label: string, required = true, help?: string): Ask => ({ key, label, type: 'text', required, help });
const area = (key: string, label: string, required = true, help?: string): Ask => ({ key, label, type: 'textarea', required, help });

export function RequestItems({ detail, onDone }: { detail: CaseDetail; onDone: () => unknown }) {
  const { option, meta } = useMeta();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [filter, setFilter] = useState('all');
  const reviewers = useQuery({ queryKey: ['compliance', 'reviewers'], queryFn: () => api<{ people: Array<{ id: string; name: string }> }>('/api/compliance/reviewers') });
  const r = detail.record; const items = detail.items ?? [];
  const waiting = (i: RequestItem) => Boolean(i.asked_by && !i.decided_at);
  const open = ['gathering', 'review', 'ready'].includes(String(r.status));
  const outside = ['third_party', 'court'].includes(String(r.requester));
  const send = (i: RequestItem, action: string) => async (v: Record<string, unknown>) => { await api(`/api/compliance/records/${r.id}/items/${i.id}`, { json: { action, ...v } }); await onDone(); };
  const menu = (i: RequestItem) => {
    const out: Array<{ key: string; label: string; onClick: () => void }> = [];
    if (!open || i.state === 'hidden') return out;
    const add = (key: string, label: string, asks: Ask[], warning?: string) => out.push({ key, label, onClick: () => setDialog({ label, asks, warning, run: send(i, key) }) });
    if (i.state === 'left_out') add('include', 'Include', i.sensitive && outside ? [area('reason', 'How the release covers this record')] : []);
    if (i.state === 'included' && !waiting(i)) {
      if (r.requester !== 'member' || (r.scope as unknown[] | null)?.length || r.from_date || r.to_date) add('leave_out', 'Leave out', [area('reason', 'Reason')]);
      add('ask', 'Ask reviewer to withhold', [area('reason', 'Reason'), { key: 'reviewer', label: 'Licensed reviewer', type: 'user', required: true }]);
    }
    if (detail.can_review && i.asked_by !== meta.user.id) {
      if (waiting(i) || i.state === 'included') add('withhold', 'Withhold', [text('license', 'License number'), area('reason', 'Legal ground'), text('exception', 'Law that blocks sharing', false)], 'The requester is told that some records were not included.');
      if (waiting(i) || i.state === 'withheld') add('keep', 'Include', [area('reason', 'Reason')]);
    }
    return out;
  };
  const state = (i: RequestItem) => waiting(i) ? <Tag color="gold">Waiting for reviewer</Tag> : i.state === 'included' ? <Tag color="green">Included</Tag> : i.state === 'withheld' ? <Tag color="red">Withheld</Tag> : i.state === 'hidden' ? <Tag>Not for a representative</Tag> : <Tag>Left out</Tag>;
  const why = (i: RequestItem) => waiting(i) ? `${i.asked_by_name}: ${i.asked_reason}` : i.state === 'withheld' ? `${i.ground} (${i.reviewer_name}, license ${i.reviewer_license})` : i.state_reason;
  const rows = items.filter((i) => filter === 'all' || (filter === 'waiting' ? waiting(i) : i.state === filter));
  return (
    <>
      <div className="cp-bar"><Select value={filter} onChange={setFilter} aria-label="Status" className="cp-filter" options={[{ value: 'all', label: 'All records' }, { value: 'included', label: 'Included' }, { value: 'waiting', label: 'Waiting for reviewer' }, { value: 'withheld', label: 'Withheld' }, { value: 'left_out', label: 'Left out' }, { value: 'hidden', label: 'Not for a representative' }]} /></div>
      <DataTable<RequestItem> rowKey="id" size="small" dataSource={rows} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No records' }} columns={[
        { title: 'Record', dataIndex: 'label', render: (v: string, i) => <div className="cp-record"><strong>{v}</strong> {i.sensitive && <Tag color="purple">Restricted</Tag>}<div><Typography.Text type="secondary">{option('records_section', i.section)?.label ?? i.section}</Typography.Text></div></div> },
        { title: 'Date', dataIndex: 'item_date', render: formatDate },
        { title: 'Status', render: (_, i) => <>{state(i)}{why(i) && <div><Typography.Text type="secondary" className="cp-why">{why(i)}</Typography.Text></div>}{i.second_decision && <div><Typography.Text type="secondary">Second review: {option('second_review_decision', i.second_decision)?.label} ({i.second_reviewer_name})</Typography.Text></div>}</> },
        { title: '', width: 48, fixed: 'right', render: (_, i) => { const m = menu(i); return m.length ? <Dropdown trigger={['click']} menu={{ items: m }}><Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${i.label}`} /></Dropdown> : null; } },
      ]} />
      {dialog && <StepDialog step={{ ...dialog, asks: dialog.asks.map((a) => (a.key === 'reviewer' ? { ...a, people: reviewers.data?.people.map((p) => p.id) } : a)) }} onClose={() => setDialog(null)} />}
    </>
  );
}
