// Compliance: what is due first, then each register. Precedent: the work queue and registers of RLDatix and Symplr.
import { Stopped } from '../../platform/Stopped';
import { Narrow, useViews, ViewTabs } from '../../platform/Views';
import { COMPLIANCE_VIEWS } from './views';
import { DisclosuresPage } from './Disclosures';
import { ProgramPage } from './ProgramPage';
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Head, Notice, Page, Status, MoreActions } from '../../ui/Page';
import { EmergencyAccessTab } from '../security/EmergencyAccess';
import { PrivacySignals } from '../security/PrivacySignals';
import { RestrictedAccessTab } from '../security/RestrictedAccess';
import { Due, StatusOf, TestData } from './CaseFacts';
import { SupportAccessList } from '../security/SupportAccess';
import { ReportConcern } from './ReportConcern';
import { Reports } from './Reports';
import { ServiceIncidents } from './ServiceIncidents';
import { Safety } from './Safety';
import { useSize } from '../../ui/size';
import { Parts, type Part } from './Parts';
import '../../styles/compliance.css';

interface Item { object: string; id: string; number: string | null; title: string; status: string; status_list: string; due_on: string | null; days_left: number | null; assigned_name: string | null; path: string }

type Show = 'all' | 'mine' | 'late';
function OpenItems({ items, loading, show, setShow, manages }: { items: Item[]; loading: boolean; show: Show; setShow: (v: Show) => void; manages: boolean }) {
  const { object } = useMeta(); const late = items.filter((i) => i.days_left !== null && i.days_left < 0);
  return (
    <>
      <div className="cp-bar"><Narrow label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All open items' }, ...(manages ? [{ value: 'mine' as const, label: 'Assigned to me' }] : []), { value: 'late', label: late.length ? `Overdue (${late.length})` : 'Overdue' }]} /></div>
      <DataTable<Item> rowKey={(i) => `${i.object}${i.id}`} loading={loading} dataSource={show === 'late' ? late : items} opens={{ to: (i) => i.path }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Due date', 'Status']} locale={{ emptyText: show === 'late' ? 'No overdue items' : 'No open items' }} columns={[
        // What it is stands first, in words; its number is the second line.
        { title: 'Item', render: (_, i) => { const own = ['corrective_action', 'corrective_plan', 'chart_audit', 'compliance_duty'].includes(i.object); const what = own ? i.title : i.object === 'grievance' ? i.title : object(i.object)?.label ?? i.title; const sub = own ? object(i.object)?.label : i.number; return <span className="cp-stack"><strong>{what}</strong>{sub && <small>{sub}</small>}</span>; } },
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
  const { slug } = useParams(); const [params, setParams] = useSearchParams(); const { can } = useMeta();
  const phone = useSize() === 'phone';
  const [show, setShow] = useState<Show>('all'); const mine = show === 'mine'; const [reporting, setReporting] = useState(false);
  const q = useQuery({ queryKey: ['compliance', 'items', mine], queryFn: () => api<{ items: Item[]; manages: boolean }>(`/api/compliance/items?mine=${mine}`) });
  // A grievance without limits has no clock: whoever runs compliance is told until the agency's own limits are entered.
  const limits = useQuery({ queryKey: ['compliance', 'settings', 'limits'], enabled: can('compliance.manage'), queryFn: () => api<{ settings: { ack_days: number | null; resolution_days: number | null; privacy_officer_id: string | null } }>('/api/compliance/settings') });
  if (['holds', 'retention', 'plans', 'audits'].includes(slug ?? '') || params.get('tab') === 'program') { const old: Record<string, string> = { policy: 'policies', corrective_action: 'actions', corrective_plan: 'plans', chart_audit: 'audits', access_review: 'access', legal_hold: 'holds', retention_rule: 'retention' }; return <Navigate to={`/compliance?view=program&tab=${slug ?? old[params.get('list') ?? ''] ?? 'duties'}`} replace />; }
  if (slug) return <Navigate to={`/compliance?tab=${slug}`} replace />;
  const manages = can('compliance.manage');
  // How many of the open items stand in each register, and whether one of them is late.
  const open = q.data?.items ?? []; const of = (o?: string) => open.filter((i) => !o || i.object === o);
  const counted = (o?: string) => ({ count: of(o).length, late: of(o).some((i) => i.days_left !== null && i.days_left < 0) });
  const items: Array<Part & { children: ReactNode }> = [
    { key: 'open', label: 'Open items', group: 'To do', ...counted(), children: <OpenItems items={open} loading={q.isLoading} show={show} setShow={setShow} manages={manages} /> },
    ...REGISTERS.filter(([, , o]) => can(`${o}.view`)).map(([key, label, object]) => ({ key, label, group: 'Registers', ...counted(object), children: <ObjectListPage object={object} embedded openCreated /> })),
    ...(manages || can('safety.lift_hold') ? [{ key: 'safety', label: 'Safety holds', group: 'Protected access', children: <Safety /> }] : []),
    ...(can('phi.break_glass') ? [{ key: 'emergency-access', label: 'Emergency access', group: 'Protected access', children: <EmergencyAccessTab /> }] : []),
    ...(can('privacy.grant_sensitive') ? [{ key: 'restricted-access', label: 'Restricted access', group: 'Protected access', children: <RestrictedAccessTab /> }] : []),
    ...(manages ? [{ key: 'support-access', label: 'Support access', group: 'Protected access', children: <SupportAccessList /> }] : []),
    ...(manages ? [{ key: 'signals', label: 'Privacy signals', group: 'Watch', children: <PrivacySignals /> }, { key: 'service', label: 'SupportSync incidents', group: 'Watch', children: <ServiceIncidents /> }, { key: 'reports', label: 'Reports', group: 'Watch', children: <Reports /> }] : []),
  ];
  const tab = items.some((i) => i.key === params.get('tab')) ? params.get('tab')! : 'open';
  const lacking = limits.data && [!limits.data.settings.ack_days || !limits.data.settings.resolution_days ? 'the time limits for grievances' : null, !limits.data.settings.privacy_officer_id ? 'a privacy officer' : null].filter(Boolean);
  return (
    <Page cards>
      <Head title="Compliance" tab="Compliance" status={<TestData />} actions={phone ? <MoreActions items={[{ key: 'concern', label: 'Report a concern', onClick: () => setReporting(true) }]} /> : <Button onClick={() => setReporting(true)}>Report a concern</Button>} />
      <ViewTabs views={COMPLIANCE_VIEWS} />
      <Notice of={[lacking?.length && (tab === 'open' || tab === 'grievances') ? { tone: 'warn', title: `Not set: ${lacking.join(' and ')}`, why: phone ? undefined : 'Some grievances get no due date, and new items go to nobody by name.', action: <Link to="/admin/compliance"><Button>Compliance settings</Button></Link> } : null]} />
      <Parts label="Compliance lists" value={tab} parts={items} onChange={(key) => setParams((now) => { const next = new URLSearchParams(now); if (key === 'open') next.delete('tab'); else next.set('tab', key); return next; })}>
        {items.find((i) => i.key === tab)?.children}
      </Parts>
      {reporting && <ReportConcern onClose={() => setReporting(false)} />}
    </Page>
  );
}
