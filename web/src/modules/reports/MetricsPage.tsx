// Metric definitions: what each figure of the product counts, where its rule comes from and its version, the agency's own ones, and what cannot be counted, with
// the reason. Precedent: Looker's data dictionary and Tableau's certified metrics.
import { App, Button, Drawer, Input, Skeleton, Tabs } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Facts, Head, Nothing, Page, Section, Status } from '../../ui/Page';
import type { ReportDefinition } from './api';
import { HowCountedBody, type HowCountedAnswer } from './HowCounted';

export interface MetricRow { key: string; name: string; area: string; object: string; means: string; version: number; basis: 'law' | 'plan' | 'product' | 'agency'; basis_label: string; source: string | null; how: HowCountedAnswer; definition: ReportDefinition; may_open: boolean; sees_all: boolean }
interface Uncounted { key: string; name: string; area: string; state: 'not_yet' | 'not_available'; why: string }
export const useMetrics = (enabled = true) => useQuery({ queryKey: ['reports', 'metrics'], queryFn: () => act<{ metrics: MetricRow[]; uncounted: Uncounted[] }>('list_metrics'), enabled, staleTime: 60_000 });

function MetricPanel({ metric, onClose }: { metric: MetricRow | null; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const { can } = useMeta(); const own = metric?.key.startsWith('agency_') ?? false;
  const versions = useQuery({ queryKey: ['reports', 'metric-versions', metric?.key], queryFn: () => act<{ versions: Array<{ version: number; note: string | null; saved_by_name: string | null; saved_at: string }> }>('show_metric_versions', { key: metric!.key }), enabled: own });
  const retire = () => void modal.confirm({ title: `Retire “${metric!.name}”?`, content: 'Reports that use it keep their numbers. Nobody can choose it for a new report.', okText: 'Retire metric', onOk: async () => { try { await act('retire_metric', { key: metric!.key, retired: true }); void message.success('Metric retired'); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { void message.error((error as Error).message); } } });
  return (
    <Drawer open={Boolean(metric)} onClose={onClose} size={640} title={metric?.name} destroyOnHidden extra={metric?.may_open && can('reports.build') && <Button onClick={() => navigate(`/reports/new?metric=${metric.key}`)}>Use in a new report</Button>} footer={own && can('setup.customize') ? <Button danger type="text" onClick={retire}>Retire metric</Button> : undefined}>
      {metric && <><p className="rp-means">{metric.means}</p><HowCountedBody how={metric.how} /></>}
      {own && (versions.data?.versions.length ?? 0) > 1 && <Section title="Versions"><Facts items={versions.data!.versions.map((v) => [`Version ${v.version}`, `${v.saved_by_name ?? ''}, ${formatDateTime(v.saved_at)}${v.note ? `. ${v.note}` : ''}`])} /></Section>}
    </Drawer>
  );
}

export function MetricsPage() {
  const metrics = useMetrics(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'metrics'; const [q, setQ] = useState(''); const [open, setOpen] = useState<string | null>(null);
  const data = metrics.data; const all = data?.metrics ?? []; const shown = all.filter((m) => `${m.name} ${m.area} ${m.means}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Page>
      <Head title="Metric definitions" tab="Metric definitions" back={{ to: '/reports', label: 'Reports' }} />
      {!data ? (metrics.error ? <Nothing title="Could not load the definitions" action={<Button onClick={() => void metrics.refetch()}>Try again</Button>}>{(metrics.error as Error).message}</Nothing> : <Skeleton active />) : (
        <>
          <Tabs activeKey={tab} onChange={(key) => setParams(key === 'metrics' ? {} : { tab: key }, { replace: true })} items={[{ key: 'metrics', label: `Metrics (${all.length})` }, { key: 'uncounted', label: `Not available (${data.uncounted.length})` }]} />
          {tab === 'metrics' ? (
            <>
              <div className="ss-list-toolbar"><Input.Search className="ss-list-search" allowClear placeholder="Search" aria-label="Search metrics" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <DataTable<MetricRow> opens={{ run: (m) => setOpen(m.key) }} rowKey="key" dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No results' }} cards={['Area', 'Defined by']}
                columns={[
                  { title: 'Metric', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, m) => <div className="rp-name"><b>{m.name}</b><small>{m.means}</small></div> },
                  { title: 'Area', dataIndex: 'area', width: 170, sorter: (a, b) => a.area.localeCompare(b.area) }, { title: 'Defined by', key: 'b', width: 150, render: (_, m) => m.basis_label }, { title: 'Version', dataIndex: 'version', width: 90, align: 'right' },
                ]} />
            </>
          ) : (
            <DataTable<Uncounted> opens={null} rowKey="key" dataSource={data.uncounted} pagination={false} cards={['Status', 'Reason']}
              columns={[{ title: 'Metric', key: 'n', render: (_, m) => <b>{m.name}</b> }, { title: 'Area', dataIndex: 'area', width: 150 }, { title: 'Status', key: 's', width: 170, render: (_, m) => <Status tone={m.state === 'not_yet' ? 'warn' : 'none'}>{m.state === 'not_yet' ? 'Not yet available' : 'Not available'}</Status> }, { title: 'Reason', dataIndex: 'why' }]} />
          )}
        </>
      )}
      <MetricPanel metric={all.find((m) => m.key === open) ?? null} onClose={() => setOpen(null)} />
    </Page>
  );
}
