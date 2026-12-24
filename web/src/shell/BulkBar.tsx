// A change to many records that runs while the person works on: how far it is, a way to stop it, and what failed. The full list is the page Bulk changes.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Progress, Spin } from 'antd';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { act } from '../lib/act';
import { formatDateTime, formatNumber } from '../lib/format';
import { useMeta } from '../lib/meta';
import { useWaiting } from '../lib/waiting';
import { DataTable } from '../platform/DataTable';
import { Head, Page, Status, type Tone } from '../ui/Page';
import { Icon } from '../ui/Icon';

export interface BulkChange { id: string; object: string; label: string; plural: string; action: 'update' | 'delete'; field: string | null; total: number; at: number; failed_count: number; state: 'running' | 'done' | 'stopped' | 'refused'; started_at: string; ended_at: string | null; failed?: Array<{ id: string; name: string | null; message: string }> }
const key = ['bulk-changes'];
export const useBulkChanges = () => { const { can } = useMeta(); return useQuery({ queryKey: key, enabled: can('data.bulk_edit'), queryFn: async () => (await act<{ changes: BulkChange[] }>('list_bulk_changes', {})).changes, refetchInterval: (q) => (q.state.data?.some((b) => b.state === 'running') ? 2000 : false) }); };
const n = (x: number) => formatNumber(x);
const what = (b: BulkChange) => `${b.action === 'delete' ? 'Deleting' : `Changing ${b.field ? `${b.field.toLowerCase()} of` : ''}`} ${n(b.total)} ${b.plural.toLowerCase()}`.replace(/ +/g, ' ');

export function BulkBar() {
  const { data } = useBulkChanges(); const client = useQueryClient(); const { notification } = App.useApp(); const watched = useRef(new Set<string>());
  useEffect(() => {
    for (const b of data ?? []) {
      if (b.state === 'running') { watched.current.add(b.id); continue; } if (!watched.current.delete(b.id)) continue;
      void client.invalidateQueries({ queryKey: ['records'] }); void client.invalidateQueries({ queryKey: ['aggregate'] });
      const done = b.at - b.failed_count; const said = `${n(done)} ${(done === 1 ? b.label : b.plural).toLowerCase()} ${b.action === 'delete' ? 'deleted' : 'updated'}`;
      if (b.failed_count || b.state !== 'done') notification.warning({ title: said, description: <>{b.failed_count > 0 && `${n(b.failed_count)} could not be changed. `}{b.state === 'stopped' && 'You stopped the rest. '}{b.state === 'refused' && 'Your role no longer allows the rest. '}<Link to={`/bulk-changes?id=${b.id}`}>See the results</Link></>, duration: 0 });
      else notification.success({ title: said, duration: 6 });
    }
  }, [data, client, notification]);
  const open = (data ?? []).filter((b) => b.state === 'running'); if (!open.length) return null;
  return <>{open.map((b) => <div key={b.id} className="sh-bulk" role="status"><Icon name="refresh" /><span>{what(b)}</span><Progress percent={Math.round((b.at / b.total) * 100)} size="small" showInfo={false} aria-label="Progress" /><small>{n(b.at)} of {n(b.total)}</small><Button size="small" onClick={() => void act('stop_bulk_change', { id: b.id }).then(() => client.invalidateQueries({ queryKey: key }))}>Stop</Button></div>)}</>;
}

/** A file that takes longer than a moment: that it goes on, and a way to stop it. */
export function FileBar() {
  const list = useWaiting(); if (!list.length) return null;
  return <>{list.map((w) => <div key={w.id} className="sh-bulk" role="status"><Spin size="small" /><span>Preparing the file</span><Button size="small" type="text" onClick={w.stop}>Cancel</Button></div>)}</>;
}

const STATE: Record<BulkChange['state'], [Tone, string]> = { running: ['info', 'Running'], done: ['good', 'Finished'], stopped: ['none', 'Stopped'], refused: ['bad', 'Access ended'] };
export function BulkChangesPage() {
  const { data, isLoading } = useBulkChanges();
  return (
    <Page className="ss-list">
      <Head title="Bulk changes" />
      <DataTable<BulkChange> opens={null} rowKey="id" loading={isLoading} dataSource={data ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No bulk changes in the last 30 days' }}
        expandable={{ rowExpandable: (b) => b.failed_count > 0, expandedRowRender: (b) => <Failed id={b.id} label={b.label} />, defaultExpandedRowKeys: [new URLSearchParams(window.location.search).get('id') ?? ''] }}
        columns={[{ title: 'Change', render: (_, b) => <b>{b.action === 'delete' ? 'Delete' : `Change ${b.field?.toLowerCase() ?? 'fields'}`}</b> }, { title: 'Records', render: (_, b) => `${n(b.total)} ${(b.total === 1 ? b.label : b.plural).toLowerCase()}` }, { title: 'Status', render: (_, b) => <Status tone={STATE[b.state][0]}>{STATE[b.state][1]}</Status> },
          { title: 'Changed', align: 'right', render: (_, b) => n(b.at - b.failed_count) }, { title: 'Not changed', align: 'right', render: (_, b) => n(b.failed_count + (b.state === 'running' ? 0 : b.total - b.at)) }, { title: 'Started', render: (_, b) => formatDateTime(b.started_at) }]} />
    </Page>
  );
}
function Failed({ id, label }: { id: string; label: string }) {
  const { data, isLoading } = useQuery({ queryKey: [...key, id], queryFn: () => act<BulkChange>('show_bulk_change', { id }) });
  return <DataTable opens={null} size="small" rowKey="id" loading={isLoading} dataSource={data?.failed ?? []} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: label, render: (_, f) => f.name ?? 'Not available' }, { title: 'Reason', dataIndex: 'message' }]} />;
}
