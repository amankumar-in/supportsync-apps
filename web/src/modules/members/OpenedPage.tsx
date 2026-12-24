// Who opened a member's record, for the privacy officer: person, role at the time, time, what was opened, reason. Precedent: the access report privacy
// officers run in FairWarning and Epic's "Who has accessed this chart".
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Select } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { useRecord } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { LeftOut } from '../../platform/LeftOut';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from '../documents/api';
import { MemberFacts } from './Head';

interface View { id: string; at: string; user_id: string | null; name: string; role: string | null; did: string; object: string; record_id: string; what: string; label: string | null; summary: string | null; reason: string | null }
interface Answer { views: View[]; more: boolean; people: Array<{ id: string; name: string }> }

export function OpenedPage() {
  const { id = '' } = useParams(); const member = useRecord('member', id).data;
  const [only, setOnly] = useState<{ user_id?: string; from?: string; to?: string }>({});
  const list = useInfiniteQuery({ queryKey: ['record-views', id, only], initialPageParam: null as string | null, queryFn: ({ pageParam }) => act<Answer>('list_record_views', { member_id: id, ...only, ...(pageParam ? { before: pageParam } : {}) }), getNextPageParam: (last) => (last.more ? last.views.at(-1)?.at ?? null : null) });
  const rows = list.data?.pages.flatMap((p) => p.views) ?? []; const people = list.data?.pages[0]?.people ?? []; const set = (patch: typeof only) => setOnly((v) => Object.fromEntries(Object.entries({ ...v, ...patch }).filter(([, x]) => x)));
  return (
    <Page>
      <Head title="Who opened this record" back={{ to: `/o/member/${id}`, label: String(member?._name ?? 'Member') }} about={<span className="pg-who"><Link to={`/o/member/${id}`}>{String(member?._name ?? 'Member')}</Link><MemberFacts id={id} /></span>} />
      <div className="chs-bar">
        <Select allowClear showSearch optionFilterProp="label" placeholder="Anybody" aria-label="Staff member" value={only.user_id} onChange={(v) => set({ user_id: v ?? '' })} options={people.map((p) => ({ value: p.id, label: p.name }))} />
        <DateInput aria-label="From" placeholder="From" allowClear value={only.from} onChange={(from) => set({ from: from ?? '' })} />
        <DateInput aria-label="To" placeholder="To" allowClear value={only.to} onChange={(to) => set({ to: to ?? '' })} />
      </div>
      {list.error ? <Nothing title="The list did not load" action={<Button onClick={() => void list.refetch()}>Try again</Button>}>{errorText(list.error)}</Nothing> : (
        <DataTable<View> rowKey="id" loading={list.isLoading} pagination={false} dataSource={rows} opens={{ to: (v) => (v.object === 'member' ? null : recordPath(v.object, v.record_id)) }} cards={['name', 'at', 'did']} locale={{ emptyText: 'No entries' }}
          columns={[
            { title: 'Staff member', key: 'name', render: (_, v) => <strong>{v.name}</strong> },
            { title: 'Role', key: 'role', render: (_, v) => v.role ?? '' },
            { title: 'Time', key: 'at', render: (_, v) => formatDateTime(v.at) },
            { title: 'Action', key: 'did', render: (_, v) => (v.did === 'Emergency access' ? <Status tone="bad">{v.did}</Status> : v.did) },
            { title: 'Record', key: 'what', render: (_, v) => [v.what, v.label].filter(Boolean).join(', ') },
            { title: 'Details', key: 'why', render: (_, v) => [v.summary, v.reason].filter(Boolean).join('. ') },
          ]} />
      )}
      {list.hasNextPage && <Button className="ss-gap-top" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>Show earlier</Button>}
      <LeftOut what="Restricted records are not listed here." />
    </Page>
  );
}
