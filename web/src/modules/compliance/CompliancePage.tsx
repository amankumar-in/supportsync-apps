// Compliance: what is due first, then each register. Precedent: the work queue and registers of RLDatix and Symplr.
import { useQuery } from '@tanstack/react-query';
import { Button, Segmented, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { EmergencyAccessTab } from '../security/EmergencyAccess';
import { PrivacySignals } from '../security/PrivacySignals';
import { RestrictedAccessTab } from '../security/RestrictedAccess';
import { SupportAccessList } from '../security/SupportAccess';
import { ReportConcern } from './ReportConcern';
import { Reports } from './Reports';
import { Safety } from './Safety';
import '../../styles/compliance.css';

interface Item { object: string; id: string; number: string | null; title: string; status: string; status_list: string; due_on: string | null; days_left: number | null; assigned_name: string | null; path: string }

function OpenItems({ items, loading, mine, setMine, manages }: { items: Item[]; loading: boolean; mine: boolean; setMine: (v: boolean) => void; manages: boolean }) {
  const { option, object } = useMeta();
  return (
    <>
      {manages && <div className="cp-bar"><Segmented value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All' }, { value: 'mine', label: 'Assigned to me' }]} /></div>}
      <DataTable<Item> rowKey={(i) => `${i.object}${i.id}`} loading={loading} dataSource={items} opens={{ to: (i) => i.path }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No open items' }} columns={[
        { title: 'Item', render: (_, i) => <strong>{i.number ?? i.title}</strong> }, { title: 'Type', render: (_, i) => (i.object === 'grievance' ? i.title : object(i.object)?.label ?? i.title) },
        { title: 'Status', render: (_, i) => { const o = option(i.status_list, i.status); return <Tag color={o?.color === 'default' ? undefined : o?.color}>{o?.label ?? i.status}</Tag>; } },
        { title: 'Due date', render: (_, i) => (i.due_on ? <>{formatDate(i.due_on)} {i.days_left !== null && i.days_left < 0 ? <Tag color="red">Overdue</Tag> : i.days_left !== null && i.days_left <= 2 ? <Tag color="gold">{i.days_left === 0 ? 'Today' : i.days_left === 1 ? 'Tomorrow' : 'In 2 days'}</Tag> : null}</> : '') },
        { title: 'Assigned to', dataIndex: 'assigned_name' },
      ]} />
    </>
  );
}

const REGISTERS: Array<[string, string, string]> = [['grievances', 'Grievances', 'grievance'], ['incidents', 'Incidents', 'incident_report'], ['privacy', 'Privacy', 'privacy_incident'], ['records', 'Records requests', 'records_request']];

export function CompliancePage() {
  const { slug } = useParams(); const [params, setParams] = useSearchParams(); const { can } = useMeta();
  const [mine, setMine] = useState(false); const [reporting, setReporting] = useState(false);
  const q = useQuery({ queryKey: ['compliance', 'items', mine], queryFn: () => api<{ items: Item[]; manages: boolean }>(`/api/compliance/items?mine=${mine}`) });
  if (slug === 'holds' || slug === 'retention' || params.get('tab') === 'program') { const old: Record<string, string> = { policy: 'policies', corrective_action: 'actions', access_review: 'access', legal_hold: 'holds', retention_rule: 'retention' }; return <Navigate to={`/compliance/program?tab=${slug ?? old[params.get('list') ?? ''] ?? 'duties'}`} replace />; }
  if (slug) return <Navigate to={`/compliance?tab=${slug}`} replace />;
  const manages = can('compliance.manage');
  const items = [
    { key: 'open', label: `Open items${q.data?.items.length ? ` (${q.data.items.length})` : ''}`, children: <OpenItems items={q.data?.items ?? []} loading={q.isLoading} mine={mine} setMine={setMine} manages={manages} /> },
    ...REGISTERS.filter(([, , o]) => can(`${o}.view`)).map(([key, label, object]) => ({ key, label, children: <ObjectListPage object={object} embedded openCreated /> })),
    ...(manages || can('safety.lift_hold') ? [{ key: 'safety', label: 'Safety', children: <Safety /> }] : []),
    ...(can('phi.break_glass') ? [{ key: 'emergency-access', label: 'Emergency access', children: <EmergencyAccessTab /> }] : []),
    ...(can('privacy.grant_sensitive') ? [{ key: 'restricted-access', label: 'Restricted access', children: <RestrictedAccessTab /> }] : []),
    ...(manages ? [{ key: 'support-access', label: 'Support access', children: <SupportAccessList /> }] : []),
    ...(manages ? [{ key: 'signals', label: 'Signals', children: <PrivacySignals /> }] : []),
    ...(manages ? [{ key: 'reports', label: 'Reports', children: <Reports /> }] : []),
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : 'open';
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={1} className="ss-page-title">Compliance</Typography.Title><Button onClick={() => setReporting(true)}>Report a concern</Button></header>
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'open' ? {} : { tab: key }, { replace: true })} destroyOnHidden items={items} />
      {reporting && <ReportConcern onClose={() => setReporting(false)} />}
    </div>
  );
}
