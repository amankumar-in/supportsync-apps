// Members with a safety hold or a confidential address, and when each hold was last reviewed.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Tag } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { StepDialog } from './StepDialog';

interface Held { id: string; number: string; name: string; safety_hold: boolean; confidential_address: boolean; set_at: string | null; set_by: string | null; reviewed_at: string | null; reviewed_by: string | null }
export function Safety() {
  const client = useQueryClient(); const [review, setReview] = useState<Held | null>(null);
  const q = useQuery({ queryKey: ['compliance', 'safety'], queryFn: () => api<{ members: Held[] }>('/api/compliance/safety') });
  return (
    <>
      <DataTable<Held> cards={['Protection', 'Last reviewed']} rowKey="id" loading={q.isLoading} dataSource={q.data?.members ?? []} opens={{ to: (m) => recordPath('member', m.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No members with a safety hold or a confidential address.' }} columns={[
        { title: 'Member', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Number', dataIndex: 'number' },
        { title: 'Protection', render: (_, m) => <>{m.safety_hold && <Tag color="red">Safety hold</Tag>}{m.confidential_address && <Tag color="purple">Confidential address</Tag>}</> },
        { title: 'Set', render: (_, m) => (m.set_at ? `${formatDate(m.set_at)}, ${m.set_by ?? ''}` : '') }, { title: 'Last reviewed', render: (_, m) => (m.reviewed_at ? `${formatDate(m.reviewed_at)}, ${m.reviewed_by ?? ''}` : 'Not reviewed') },
        { title: '', render: (_, m) => (m.safety_hold ? <Button data-saves size="small" onClick={() => setReview(m)}>Record review</Button> : null) },
      ]} />
      {review && <StepDialog onClose={() => setReview(null)} step={{ label: 'Record review', asks: [{ key: 'note', label: 'Reason to keep the hold', type: 'textarea', required: true }], run: async (v) => { await api(`/api/compliance/safety/${review.id}/reviewed`, { json: v }); await client.invalidateQueries({ queryKey: ['compliance'] }); } }} />}
    </>
  );
}
