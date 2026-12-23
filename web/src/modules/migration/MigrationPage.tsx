// One migration on one page: setup, files, field mapping, runs, the review queue, the proof and the approvals. Precedents: Flatfile Spaces for
// files and mapping, Salesforce Bulk Data Load Jobs for runs, FloQast for the checklist and the approvals. Research: screen PL-S-30.
import { ArrowLeftOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Result, Space, Tabs, Tag, Typography } from 'antd';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { StageTag } from './bits';
import type { View } from './data';
import { FilesTab } from './FilesTab';
import { LogTab } from './LogTab';
import { MappingTab } from './MappingTab';
import { ReportTab } from './ReportTab';
import { ReviewTab } from './ReviewTab';
import { RunsTab } from './RunsTab';
import { SetupTab } from './SetupTab';
import { SignOffTab } from './SignOffTab';
import '../../styles/imports.css';

export function MigrationPage() {
  const { id = '' } = useParams(); const navigate = useNavigate(); const { can } = useMeta(); const [params, setParams] = useSearchParams();
  const { data: v, error, refetch } = useQuery({ queryKey: ['migration', id], queryFn: () => act<View>('get_migration', { migration_id: id }), refetchInterval: (q) => (q.state.data?.detail?.runs.some((r) => ['running', 'undoing'].includes(r.status)) ? 2000 : false) });
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />; if (!v) return <div className="ss-page" aria-busy="true" />;
  const p = v.project; const d = v.detail; const review = d?.review.reduce((n, r) => n + r.n, 0) ?? 0; const open = !d?.files.length ? 0 : d.exceptions.filter((e) => e.state === 'open').length; const props = d ? { view: v, detail: d } : null;
  const items = [{ key: 'setup', label: 'Setup', children: <SetupTab view={v} /> }, ...(props ? [
    { key: 'files', label: open ? `Files (${open} ${open === 1 ? 'exception' : 'exceptions'})` : 'Files', children: <FilesTab {...props} /> }, { key: 'mapping', label: 'Field mapping', children: <MappingTab {...props} /> }, { key: 'runs', label: 'Runs', children: <RunsTab {...props} /> }, { key: 'review', label: review ? `Review (${review})` : 'Review', children: <ReviewTab {...props} /> },
    { key: 'report', label: 'Reconciliation', children: <ReportTab {...props} /> }, { key: 'signoff', label: 'Approvals and cutover', children: <SignOffTab {...props} /> }] : []), ...(v.my_slots.includes('privacy') || can('compliance.manage') ? [{ key: 'log', label: 'Staging log', children: <LogTab id={p.id} /> }] : [])];
  const wanted = params.get('tab') ?? (d && p.stage !== 'planned' ? { inventory: 'files', mapping: 'mapping', rehearsal: 'runs', reconciling: 'report', signed_off: 'signoff', cut_over: 'signoff', closed: 'signoff' }[p.stage] : undefined) ?? 'setup'; const tab = items.some((i) => i.key === wanted) ? wanted : 'setup';
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Space align="center"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Migrations" onClick={() => navigate('/migrations')} /><div><Typography.Title level={3} className="ss-page-title">{p.name} <Space size={4}><StageTag stage={p.stage} />{p.kind === 'fictional' && <Tag>Fictional data</Tag>}</Space></Typography.Title><Typography.Text type="secondary">{[p.source_system, p.cutover_on ? `Cutover ${formatDate(p.cutover_on)}` : null, p.lead].filter(Boolean).join(' · ')}</Typography.Text></div></Space></header>
      <Tabs activeKey={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} destroyOnHidden items={items} />
      {!v.inside && <Result status="info" title="You are not on this migration" subTitle="The privacy approver lets people into the staging area." />}
    </div>
  );
}
