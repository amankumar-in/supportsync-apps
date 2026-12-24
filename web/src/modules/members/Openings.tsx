// Who opened this member's record: name, role, time and reason. Precedent: the access report on a chart in Epic.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Tag } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LeftOut } from '../../platform/LeftOut';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { actionName, needsReason, ReasonToOpen } from '../setup/AuditTrail';

interface Opening { id: number; at: string; user_name: string; role: string | null; what: string | null; record: string | null; action: string; refused: boolean; emergency: boolean; reason: string | null }

export function Openings({ memberId }: { memberId: string }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['record-openings', memberId, page], retry: (n, e) => !(e instanceof ApiError) && n < 2, placeholderData: keepPreviousData, queryFn: () => act<{ openings: Opening[]; total: number; people: number }>('list_record_openings', { object: 'member', id: memberId, page }) });
  if (needsReason(q.error)) return <ReasonToOpen onOpened={() => q.refetch()} />;
  return <>
    <Notice of={[q.error && { tone: 'bad', title: (q.error as Error).message }]} />
    <LeftOut what="Restricted records are not listed here." />
    <DataTable<Opening> opens={null} rowKey="id" size="small" loading={q.isFetching} dataSource={q.data?.openings ?? []} cards={['User', 'Opened']} locale={{ emptyText: 'No entries' }}
      pagination={{ current: page, pageSize: 50, total: q.data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (t) => `${t.toLocaleString('en-US')} ${t === 1 ? 'entry' : 'entries'} by ${q.data?.people ?? 0} ${q.data?.people === 1 ? 'person' : 'people'}` }}
      columns={[
        { title: 'User', key: 'user', render: (_, o) => <strong>{o.user_name}</strong> },
        { title: 'Role', dataIndex: 'role' },
        { title: 'Action', key: 'action', render: (_, o) => <>{o.refused ? <Tag color="red">Refused</Tag> : <Tag>{actionName(o.action)}</Tag>}{o.emergency && <Tag color="gold">Emergency access</Tag>}</> },
        { title: 'Opened', key: 'what', render: (_, o) => [o.what, o.record].filter(Boolean).join(': ') },
        { title: 'Reason', dataIndex: 'reason' },
        { title: 'Date and time', key: 'at', render: (_, o) => formatDateTime(o.at) },
      ]} />
  </>;
}
