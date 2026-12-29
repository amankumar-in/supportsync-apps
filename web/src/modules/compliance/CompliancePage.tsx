// Compliance: what is due first, then each register. Precedent: the work queue and registers of RLDatix and Symplr.
import { Stopped } from '../../platform/Stopped';
import { Narrow, useViews } from '../../platform/Views';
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
import { Notice, Status, MoreActions } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { EmergencyAccessTab } from '../security/EmergencyAccess';
import { PrivacySignals } from '../security/PrivacySignals';
import { RestrictedAccessTab } from '../security/RestrictedAccess';
import { Due, StatusOf } from './CaseFacts';
import { SupportAccessList } from '../security/SupportAccess';
import { ReportConcern } from './ReportConcern';
import { Reports } from './Reports';
import { ServiceIncidents } from './ServiceIncidents';
import { Safety } from './Safety';
import { useSize } from '../../ui/size';
import { ComplianceFrame, useItems, useLists, type Item } from './Parts';
import '../../styles/compliance.css';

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

const REGISTERS: Record<string, string> = { grievances: 'grievance', incidents: 'incident_report', privacy: 'privacy_incident', records: 'records_request' };

/** Compliance: the items and registers, the disclosure log and the program are views of one page. */
export function CompliancePage() {
  const { view, closed } = useViews(COMPLIANCE_VIEWS); const { slug } = useParams();
  if (closed && !slug) return <Stopped kind="refused" title={`Your role cannot open the ${closed}`} />;
  return slug || view === 'items' || !view ? <Items /> : view === 'disclosures' ? <DisclosuresPage /> : <ProgramPage />;
}

function Items() {
  const { slug } = useParams(); const [params] = useSearchParams(); const { can } = useMeta();
  const phone = useSize() === 'phone';
  const [show, setShow] = useState<Show>('all'); const mine = show === 'mine'; const [reporting, setReporting] = useState(false);
  const q = useItems(mine); const lists = useLists();
  // A grievance without limits has no clock: whoever runs compliance is told until the agency's own limits are entered.
  const limits = useQuery({ queryKey: ['compliance', 'settings', 'limits'], enabled: can('compliance.manage'), queryFn: () => api<{ settings: { ack_days: number | null; resolution_days: number | null; privacy_officer_id: string | null } }>('/api/compliance/settings') });
  if (['holds', 'retention', 'plans', 'audits'].includes(slug ?? '') || params.get('tab') === 'program') { const old: Record<string, string> = { policy: 'policies', corrective_action: 'actions', corrective_plan: 'plans', chart_audit: 'audits', access_review: 'access', legal_hold: 'holds', retention_rule: 'retention' }; return <Navigate to={`/compliance?view=program&tab=${slug ?? old[params.get('list') ?? ''] ?? 'duties'}`} replace />; }
  if (slug) return <Navigate to={`/compliance?tab=${slug}`} replace />;
  const manages = can('compliance.manage'); const open = q.data?.items ?? [];
  const tab = lists.some((l) => l.key === params.get('tab')) ? params.get('tab')! : 'open';
  const register = REGISTERS[tab];
  const body = register ? <ObjectListPage key={tab} object={register} embedded openCreated untitled={tab === 'incidents' || tab === 'privacy'} />
    : tab === 'safety' ? <Safety /> : tab === 'emergency-access' ? <EmergencyAccessTab /> : tab === 'restricted-access' ? <RestrictedAccessTab /> : tab === 'support-access' ? <SupportAccessList />
      : tab === 'signals' ? <PrivacySignals /> : tab === 'service' ? <ServiceIncidents /> : tab === 'reports' ? <Reports />
        : <OpenItems items={open} loading={q.isLoading} show={show} setShow={setShow} manages={manages} />;
  const lacking = limits.data && [!limits.data.settings.ack_days || !limits.data.settings.resolution_days ? 'grievance time limits' : null, !limits.data.settings.privacy_officer_id ? 'privacy officer' : null].filter(Boolean);
  return (
    <>
      <ComplianceFrame at={tab}
        actions={phone ? register ? null : <MoreActions items={[{ key: 'concern', label: 'Report a concern', onClick: () => setReporting(true) }]} /> : <Button onClick={() => setReporting(true)}>Report a concern</Button>}
        notice={!(lacking?.length && (tab === 'open' || tab === 'grievances')) ? undefined : phone ? <p className="l-flex l-mid l-g8 ss-gap-bottom"><Icon name="warning" /><Link to="/admin/compliance">Items get no due date. Finish settings</Link></p>
          : <Notice of={[{ tone: 'warn', title: 'Items get no due date or owner', why: `No ${lacking.join(' or ')} set.`, action: <Link to="/admin/compliance"><Button>Finish settings</Button></Link> }]} />}>
        {body}
      </ComplianceFrame>
      {reporting && <ReportConcern onClose={() => setReporting(false)} />}
    </>
  );
}
