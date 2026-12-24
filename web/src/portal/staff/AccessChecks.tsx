// What the member website, connected apps, notices, invitations and records requests showed or refused about this member, by day, with the reason (PORT-057).
import { useQuery } from '@tanstack/react-query';
import { Button, Segmented, Typography } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { act } from '../../modules/cards/data';
import { Nothing, Status } from '../../ui/Page';

interface Entry { day: string; person_name: string | null; door: string; part: string; allowed: boolean; why: string; n: number; last_at: string }
export function AccessChecks({ memberId, parts }: { memberId: string; parts: Record<string, string> }) {
  const [open, setOpen] = useState(false); const [show, setShow] = useState<'all' | 'refused'>('all');
  const q = useQuery({ queryKey: ['portal-checks', memberId], enabled: open, queryFn: () => act<{ entries: Entry[] }>('list_member_website_checks', { member_id: memberId }) });
  const rows = (q.data?.entries ?? []).filter((e) => show === 'all' || !e.allowed);
  return (
    <section className="ps-card" aria-label="What was shown">
      <header className="ps-head"><Typography.Title level={5}>What was shown</Typography.Title><Button onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</Button></header>
      {open && (q.error ? <Nothing title="The list could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : <>
        <Segmented className="ss-gap-bottom" value={show} onChange={(v) => setShow(v as 'all' | 'refused')} options={[{ value: 'all', label: 'All' }, { value: 'refused', label: 'Refused' }]} aria-label="Which checks" />
        <DataTable<Entry> opens={null} size="small" loading={q.isLoading} rowKey={(e) => `${e.day}${e.person_name}${e.door}${e.part}${e.why}`} dataSource={rows} cards={['Person', 'Result', 'Where']} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: show === 'all' ? 'Nothing was opened yet' : 'Nothing was refused' }} columns={[
          { title: 'Person', dataIndex: 'person_name', render: (v: string | null) => <strong>{v ?? 'Not recorded'}</strong> }, { title: 'Day', dataIndex: 'day', render: (v: string) => formatDate(v) }, { title: 'Where', dataIndex: 'door' }, { title: 'Part', dataIndex: 'part', render: (v: string) => parts[v] ?? v },
          { title: 'Result', dataIndex: 'allowed', render: (v: boolean) => <Status tone={v ? 'good' : 'warn'}>{v ? 'Shown' : 'Refused'}</Status> }, { title: 'Reason', dataIndex: 'why' }, { title: 'Checks', dataIndex: 'n', align: 'right' }, { title: 'Last', dataIndex: 'last_at', render: (v: string) => formatDateTime(v) },
        ]} />
      </>)}
    </section>
  );
}
