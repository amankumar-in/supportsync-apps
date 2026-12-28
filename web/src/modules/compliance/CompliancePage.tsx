// Compliance: what is due first, then each register. Precedent: the work queue and registers of RLDatix and Symplr.
import '../../styles/member-list.css';
import { Stopped } from '../../platform/Stopped';
import { Narrow, States, useViews, ViewTabs } from '../../platform/Views';
import { COMPLIANCE_VIEWS } from './views';
import { DisclosuresPage } from './Disclosures';
import { ProgramPage } from './ProgramPage';
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Head, Notice, Page, Status, Panel } from '../../ui/Page';
import { EmergencyAccessTab } from '../security/EmergencyAccess';
import { PrivacySignals } from '../security/PrivacySignals';
import { RestrictedAccessTab } from '../security/RestrictedAccess';
import { Due, StatusOf, TestData } from './CaseFacts';
import { SupportAccessList } from '../security/SupportAccess';
import { ReportConcern } from './ReportConcern';
import { Reports } from './Reports';
import { ServiceIncidents } from './ServiceIncidents';
import { Safety } from './Safety';
import '../../styles/compliance.css';

interface Item { object: string; id: string; number: string | null; title: string; status: string; status_list: string; due_on: string | null; days_left: number | null; assigned_name: string | null; path: string }

type Show = 'all' | 'mine' | 'late';
function OpenItems({ items, loading, show, setShow, manages }: { items: Item[]; loading: boolean; show: Show; setShow: (v: Show) => void; manages: boolean }) {
  const { object } = useMeta(); const late = items.filter((i) => i.days_left !== null && i.days_left < 0);
  return (
    <>
      <div className="cp-bar"><Narrow label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All open items' }, ...(manages ? [{ value: 'mine' as const, label: 'Assigned to me' }] : []), { value: 'late', label: late.length ? `Overdue (${late.length})` : 'Overdue' }]} /></div>
      <DataTable<Item> rowKey={(i) => `${i.object}${i.id}`} loading={loading} dataSource={show === 'late' ? late : items} opens={{ to: (i) => i.path }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Due date', 'Type', 'Status']} locale={{ emptyText: show === 'late' ? 'No overdue items' : 'No open items' }} columns={[
        { title: 'Item', render: (_, i) => <strong>{i.object === 'corrective_action' || i.object === 'corrective_plan' || i.object === 'chart_audit' ? i.title : i.number ?? i.title}</strong> }, { title: 'Type', render: (_, i) => (i.object === 'grievance' ? i.title : object(i.object)?.label ?? i.title) },
        { title: 'Status', render: (_, i) => <StatusOf list={i.status_list} value={i.status} /> }, { title: 'Due date', render: (_, i) => (i.due_on ? <Due on={i.due_on} /> : i.object === 'grievance' ? <Status tone="warn">No time limit</Status> : null) }, { title: 'Assigned to', render: (_, i) => i.assigned_name ?? <Status tone="warn">Nobody</Status> },
      ]} />
    </>
  );
}

const REGISTERS: Array<[string, string, string]> = [['grievances', 'Grievances', 'grievance'], ['incidents', 'Incidents', 'incident_report'], ['privacy', 'Privacy', 'privacy_incident'], ['records', 'Records requests', 'records_request']];

/** Compliance: the items and registers, the disclosure log and the program are views of one page. */
export function CompliancePage() {
  const { view, closed } = useViews(COMPLIANCE_VIEWS); const { slug } = useParams();
  if (closed && !slug) return <Stopped kind="refused" title={`Your role cannot open the ${closed}`} />;
  return slug || view === 'items' || !view ? <Items /> : view === 'disclosures' ? <DisclosuresPage /> : <ProgramPage />;
}

function Items() {
  const { slug } = useParams(); const [params] = useSearchParams(); const { can } = useMeta();
  const [show, setShow] = useState<Show>('all'); const mine = show === 'mine'; const [reporting, setReporting] = useState(false);
  const q = useQuery({ queryKey: ['compliance', 'items', mine], queryFn: () => api<{ items: Item[]; manages: boolean }>(`/api/compliance/items?mine=${mine}`) });
  // A grievance without limits has no clock: whoever runs compliance is told until the agency's own limits are entered.
  const limits = useQuery({ queryKey: ['compliance', 'settings', 'limits'], enabled: can('compliance.manage'), queryFn: () => api<{ settings: { ack_days: number | null; resolution_days: number | null; privacy_officer_id: string | null } }>('/api/compliance/settings') });
  if (['holds', 'retention', 'plans', 'audits'].includes(slug ?? '') || params.get('tab') === 'program') { const old: Record<string, string> = { policy: 'policies', corrective_action: 'actions', corrective_plan: 'plans', chart_audit: 'audits', access_review: 'access', legal_hold: 'holds', retention_rule: 'retention' }; return <Navigate to={`/compliance?view=program&tab=${slug ?? old[params.get('list') ?? ''] ?? 'duties'}`} replace />; }
  if (slug) return <Navigate to={`/compliance?tab=${slug}`} replace />;
  const manages = can('compliance.manage');
  const items = [
    { key: 'open', label: `Open items${q.data?.items.length ? ` (${q.data.items.length})` : ''}`, children: <OpenItems items={q.data?.items ?? []} loading={q.isLoading} show={show} setShow={setShow} manages={manages} /> },
    ...REGISTERS.filter(([, , o]) => can(`${o}.view`)).map(([key, label, object]) => ({ key, label, children: <ObjectListPage object={object} embedded openCreated /> })),
    ...(manages || can('safety.lift_hold') ? [{ key: 'safety', label: 'Safety', children: <Safety /> }] : []),
    ...(can('phi.break_glass') ? [{ key: 'emergency-access', label: 'Emergency access', children: <EmergencyAccessTab /> }] : []),
    ...(can('privacy.grant_sensitive') ? [{ key: 'restricted-access', label: 'Restricted access', children: <RestrictedAccessTab /> }] : []),
    ...(manages ? [{ key: 'support-access', label: 'Support access', children: <SupportAccessList /> }] : []),
    ...(manages ? [{ key: 'service', label: 'SupportSync incidents', children: <ServiceIncidents /> }, { key: 'signals', label: 'Signals', children: <PrivacySignals /> }] : []),
    ...(manages ? [{ key: 'reports', label: 'Reports', children: <Reports /> }] : []),
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : 'open';
  const lacking = limits.data && [!limits.data.settings.ack_days || !limits.data.settings.resolution_days ? 'the time limits for grievances' : null, !limits.data.settings.privacy_officer_id ? 'a privacy officer' : null].filter(Boolean);
  return (
    <Page cards>
      <Head title="Compliance" tab="Compliance" status={<TestData />} actions={<Button onClick={() => setReporting(true)}>Report a concern</Button>} />
      <ViewTabs views={COMPLIANCE_VIEWS} />
      <Notice of={[lacking?.length ? { tone: 'warn', title: `Not set: ${lacking.join(' and ')}`, why: 'A grievance of a member whose health plan gives no limits gets no due date, and new items have nobody to go to by name.', action: <Link to="/admin/compliance"><Button>Compliance settings</Button></Link> } : null]} />
      <States value={tab} options={items.map((i) => ({ value: i.key, label: i.label }))} />
      <Panel className="lk-card">{items.find((i) => i.key === tab)?.children}</Panel>
      {reporting && <ReportConcern onClose={() => setReporting(false)} />}
    </Page>
  );
}
