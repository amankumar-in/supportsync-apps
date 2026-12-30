// What was deleted, by whom and when, and the way back.
import { recordPath } from './FieldValue';
import { Stopped } from './Stopped';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Button, Input, Select } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../lib/act';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useMeta } from '../lib/meta';
import { Icon } from '../ui/Icon';
import { Head, Nothing, Page } from '../ui/Page';
import { DataTable } from './DataTable';

interface Row { object: string; label: string; id: string; name: string; deleted_at: string; deleted_by: string | null; reason: string | null }
interface Answer { total: number; restore_days: number | null; types: Array<{ key: string; label: string }>; records: Row[] }
const PERIODS = [{ value: 30, label: '30 days' }, { value: 90, label: '90 days' }, { value: 180, label: '180 days' }, { value: 365, label: '1 year' }, { value: 0, label: 'No time limit' }];

export function DeletedRecordsPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const may = can('data.restore');
  const [text, setText] = useState(''); const [q, setQ] = useState(''); const [object, setObject] = useState<string>(); const [page, setPage] = useState(1); const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);
  const { data, isLoading, isFetching, refetch } = useQuery({ queryKey: ['deleted-records', object, q, page], enabled: may, placeholderData: keepPreviousData, queryFn: () => act<Answer>('list_deleted_records', { object, q: q || undefined, page }) });
  if (!may) return <Stopped kind="refused" title="You do not have access to deleted records" />;
  const restore = async (r: Row) => {
    setBusy(r.id);
    try { await api(`/api/o/${r.object}/${r.id}/restore`, { method: 'POST', json: {} }); message.success({ content: <>{r.name} restored <Button type="link" size="small" onClick={() => navigate(recordPath(r.object, r.id))}>Open</Button></>, duration: 6 }); await refetch(); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not restore.'); } finally { setBusy(null); }
  };
  const period = async (days: number) => { try { await act('set_restore_period', { days: days || null }); message.success('Saved'); await refetch(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const kept = data?.restore_days ?? 0;
  const within = can('setup.customize') && data && <label className="l-mid l-flex l-wrap l-g12"><span>Deleted records can be restored for</span><Select value={kept} options={PERIODS.some((p) => p.value === kept) ? PERIODS : [...PERIODS, { value: kept, label: `${kept} days` }]} onChange={(v) => void period(v)} popupMatchSelectWidth={false} aria-label="Can be restored for" /></label>;
  return (
    <Page cards parts className="is-setup">
      <Head title="Deleted records" />
      <section className="pg-sheet" aria-label="Deleted records">
      {(data?.total || text || object) ? <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Search" aria-label="Search deleted records" value={text} onChange={(e) => setText(e.target.value)} />
        <Select allowClear placeholder="All record types" aria-label="Record type" value={object} onChange={(v) => { setObject(v); setPage(1); }} options={data?.types.map((t) => ({ value: t.key, label: t.label }))} popupMatchSelectWidth={false} />
      </div> : null}
      {!data && !isLoading ? <Nothing title="Deleted records could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} />
        : data && !data.total && !isFetching ? <Nothing sign={q || object ? 'search' : 'trash'} title={q || object ? 'No matches' : 'No deleted records'} action={(q || object) && <Button onClick={() => { setText(''); setObject(undefined); }}>Clear filters</Button>} /> : (
          <DataTable<Row> rowKey="id" opens={null} loading={isLoading} dataSource={data?.records ?? []} cards={['Record type', 'Deleted']}
            pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }}
            columns={[
              { title: 'Name', dataIndex: 'name', render: (v: string) => <b>{v}</b> }, { title: 'Record type', dataIndex: 'label' },
              { title: 'Deleted', dataIndex: 'deleted_at', render: (v: string) => <span className="ss-keep">{formatDateTime(v)}</span> }, { title: 'Deleted by', dataIndex: 'deleted_by', render: (v: string | null) => v ?? 'System' },
              ...(data?.records.some((r) => r.reason) ? [{ title: 'Reason', dataIndex: 'reason' }] : []),
              { title: '', key: 'restore', align: 'right' as const, render: (_: unknown, r: Row) => <Button size="small" loading={busy === r.id} onClick={() => void restore(r)}>Restore</Button> },
            ]} />
        )}
      </section>
      {within && <section className="pg-sheet" aria-label="How long">{within}</section>}
    </Page>
  );
}
