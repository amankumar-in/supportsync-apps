// The versions of a workflow and what differs between two of them.
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Section, Status } from '../../../ui/Page';
import { errorText, type Detail, type DiffResult, type VersionRow } from './model';
import { Changes } from './Review';

const state = (v: VersionRow) => (v.status === 'published' ? <Status tone="good">In use</Status> : v.status === 'draft' ? <Status tone="info">Draft</Status> : <Status tone="none">Earlier</Status>);
export const viewOf = (v: Pick<VersionRow, 'version' | 'status'>): number | 'draft' | 'published' => (v.status === 'draft' ? 'draft' : v.status === 'published' ? 'published' : v.version);

export function Versions({ detail, onView }: { detail: Detail; onView: (version: number | 'draft' | 'published') => void }) {
  const id = detail.definition.id; const versions = [...detail.versions].sort((a, b) => b.version - a.version); const [pair, setPair] = useState<{ from?: number; to?: number }>({}); const to = pair.to ?? versions[0]?.version; const from = pair.from ?? versions.find((v) => v.version !== to)?.version;
  const diff = useQuery({ queryKey: ['workflow', 'definition', id, 'diff', from, to, detail.draft?.updatedAt], enabled: Boolean(from && to && from !== to), queryFn: () => api<DiffResult>(`/api/workflow/definitions/${id}/diff?from=${from}&to=${to}`), staleTime: 0 });
  const options = versions.map((v) => ({ value: v.version, label: `Version ${v.version}${v.status === 'draft' ? ' (draft)' : v.status === 'published' ? ' (in use)' : ''}` }));
  return (
    <>
      <DataTable<VersionRow> opens={{ run: (v) => onView(viewOf(v)) }} rowKey="version" dataSource={versions} pagination={versions.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} cards={['status', 'date']} columns={[
        { title: 'Version', key: 'version', width: 120, render: (_, v) => <b>Version {v.version}</b> },
        { title: 'Status', key: 'status', width: 120, render: (_, v) => state(v) },
        { title: 'Date', key: 'date', render: (_, v) => formatDateTime(v.published_at ?? v.updated_at ?? v.created_at) },
        { title: 'What changed and why', key: 'notes', render: (_, v) => v.notes ?? <span className="l-quiet l-plain">None</span> },
        { title: 'Active cases', key: 'running', align: 'right', width: 120, render: (_, v) => v.running ?? 0 },
      ]} />
      {versions.length > 1 && <Section title="Compare" className="wfb-gap" extra={<div className="wfb-compare l-mid l-flex l-wrap l-g8"><Select prefix="From" aria-label="Earlier version" value={from} options={options} onChange={(v: number) => setPair({ from: v, to })} showSearch={searchBox(options.length)} /><Select prefix="To" aria-label="Later version" value={to} options={options} onChange={(v: number) => setPair({ from, to: v })} showSearch={searchBox(options.length)} /></div>}>
        {from === to ? <p className="wfb-say">Choose two different versions.</p> : diff.isLoading ? <Skeleton active /> : diff.error ? <Nothing title="The versions could not be compared" action={<Button onClick={() => void diff.refetch()}>Try again</Button>}>{errorText(diff.error)}</Nothing> : <Changes of={diff.data?.changes ?? []} />}
      </Section>}
    </>
  );
}
