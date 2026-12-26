// Partners › Activities: every call, email, meeting and note on CRM records in one list, as HubSpot lists activities.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Input, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { Choose } from '../../ui/Choose';
import { Head, Nothing, Page } from '../../ui/Page';
import '../../styles/crm.css';

interface Entry { id: string; object: string; record_id: string; record: string; type: string; subject: string | null; text: string | null; outcome: string | null; occurred_at: string; by: string | null }
const KINDS = [{ value: 'all', label: 'All kinds' }, { value: 'call', label: 'Calls' }, { value: 'email', label: 'Emails' }, { value: 'meeting', label: 'Meetings' }, { value: 'note', label: 'Notes' }];
const ONE: Record<string, string> = { call: 'Call', email: 'Email', meeting: 'Meeting', note: 'Note', sms: 'Text', visit: 'Visit', letter: 'Letter', fax: 'Fax', presentation: 'Presentation', stage_change: 'Status change', form: 'Form' };

export function ActivitiesPage() {
  const { option } = useMeta();
  const [params, setParams] = useSearchParams();
  const kind = params.get('tab') ?? 'all'; const mine = params.get('who') === 'me';
  const [q, setQ] = useState(''); const [page, setPage] = useState(1);
  const set = (key: string, value: string | null) => { const next = new URLSearchParams(params); if (value) next.set(key, value); else next.delete(key); setParams(next, { replace: true }); setPage(1); };
  const data = useQuery({ queryKey: ['crm-activities', kind, mine, q, page], placeholderData: keepPreviousData, queryFn: () => act<{ total: number; entries: Entry[] }>('list_crm_activities', { ...(kind === 'all' ? {} : { type: kind }), mine, ...(q ? { q } : {}), page }) });
  return (
    <Page>
      <Head title="Activities" tab="Activities" />
      <div className="crm-rule ss-gap-bottom">
        <Choose view label="Kind" value={kind} onChange={(v) => set('tab', v === 'all' ? null : v)} options={KINDS} />
        <Choose view label="Whose" value={mine ? 'me' : 'all'} onChange={(v) => set('who', v === 'me' ? 'me' : null)} options={[{ value: 'all', label: 'Everyone' }, { value: 'me', label: 'Mine' }]} />
        <Input.Search allowClear placeholder="Search" aria-label="Search activities" onSearch={(v) => { setQ(v); setPage(1); }} />
      </div>
      {data.isLoading ? <Skeleton active /> : data.error ? <Nothing title="Activities could not be loaded" action={<Button onClick={() => void data.refetch()}>Try again</Button>} /> : !data.data?.entries.length ? <Nothing title="No activities" /> : (
        <DataTable<Entry> rowKey="id" opens={{ to: (e) => recordPath(e.object, e.record_id) }} dataSource={data.data.entries} cards={['subject', 'record', 'at']}
          pagination={{ current: page, pageSize: 50, total: data.data.total, onChange: setPage, hideOnSinglePage: true, showSizeChanger: false }}
          columns={[
            { title: 'Subject', key: 'subject', render: (_, e) => <><b>{e.subject ?? ONE[e.type] ?? e.type}</b>{e.text && <div className="ss-quiet">{e.text}</div>}</> },
            { title: 'Kind', key: 'type', render: (_, e) => ONE[e.type] ?? e.type },
            { title: 'Linked to', key: 'record', render: (_, e) => e.record },
            { title: 'Outcome', key: 'outcome', render: (_, e) => (e.outcome ? option('outreach_outcome', e.outcome)?.label ?? e.outcome : null) },
            { title: 'Logged by', key: 'by', render: (_, e) => e.by },
            { title: 'Date and time', key: 'at', render: (_, e) => formatDateTime(e.occurred_at) },
          ]} />
      )}
    </Page>
  );
}
