// Who opened this member's record: name, role, time and reason. Precedent: the access report on a chart in Epic.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Select, Tag } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { LeftOut } from '../../platform/LeftOut';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { actionName, needsReason, ReasonToOpen } from '../setup/AuditTrail';

interface Opening { id: number; at: string; user_name: string; role: string | null; what: string | null; record: string | null; action: string; refused: boolean; emergency: boolean; reason: string | null }

export function Openings({ memberId }: { memberId: string }) {
  const [page, setPage] = useState(1); const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const [only, setOnly] = useState<{ user_id?: string; from?: string; to?: string }>({}); const narrow = (patch: typeof only) => { setPage(1); setOnly((v) => ({ ...v, ...patch })); };
  const q = useQuery({ queryKey: ['record-openings', memberId, page, only], retry: (n, e) => !(e instanceof ApiError) && n < 2, placeholderData: keepPreviousData, queryFn: async () => { const list = await act<{ openings: Opening[]; total: number; people: number; staff: Array<{ id: string; name: string }> }>('list_record_openings', { object: 'member', id: memberId, page, ...only }); if (page === 1) setStaff(list.staff); return list; } });
  if (needsReason(q.error)) return <ReasonToOpen onOpened={() => q.refetch()} />;
  return <>
    <Notice of={[q.error && { tone: 'bad', title: (q.error as Error).message }]} />
    <LeftOut what="Restricted records are not listed here." />
    <div className="chs-bar l-flex l-wrap l-g8 ss-gap-bottom">
      <Select allowClear showSearch optionFilterProp="label" placeholder="Anybody" aria-label="Staff member" value={only.user_id} onChange={(v) => narrow({ user_id: v })} options={staff.map((p) => ({ value: p.id, label: p.name }))} />
      <DateInput aria-label="From" placeholder="From" allowClear value={only.from} onChange={(from) => narrow({ from: from ?? undefined })} />
      <DateInput aria-label="To" placeholder="To" allowClear value={only.to} onChange={(to) => narrow({ to: to ?? undefined })} />
    </div>
    <DataTable<Opening> opens={null} rowKey="id" size="small" loading={q.isFetching} dataSource={q.data?.openings ?? []} cards={['User', 'Opened']} locale={{ emptyText: 'No entries' }}
      pagination={{ current: page, pageSize: 50, total: q.data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (t) => `${formatNumber(t)} ${t === 1 ? 'entry' : 'entries'} by ${q.data?.people ?? 0} ${q.data?.people === 1 ? 'person' : 'people'}` }}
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
