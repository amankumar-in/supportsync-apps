// The compliance program: what is due and when, policies, corrective action plans, chart audits, access reviews, legal holds and the retention
// schedule, each a list of its own. Precedent: Compliancy Group's program pages, and Box Governance for holds and the retention schedule.
import { Narrow, ViewTabs } from '../../platform/Views';
import { COMPLIANCE_VIEWS } from './views';
import { App, Button } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Head, Nothing, Page } from '../../ui/Page';
import { Agreements } from './Agreements';
import { Auditors } from './Auditors';
import { AuditResults, StartAudit } from './ChartAudits';
import { ComplianceCalendar } from './ComplianceCalendar';
import { TestData } from './CaseFacts';
import { Downtime } from './Downtime';
import { Parts } from './Parts';
import '../../styles/compliance.css';

const GROUPS: Record<string, string> = { calendar: 'What is due', duties: 'What is due', downtime: 'What is due', policies: 'Rules', agreements: 'Rules', retention: 'Rules', holds: 'Rules', plans: 'Reviews', audits: 'Reviews', access: 'Reviews', auditors: 'Reviews' };
const ORDER = ['calendar', 'duties', 'downtime', 'plans', 'audits', 'access', 'auditors', 'policies', 'agreements', 'holds', 'retention'];
const AUDITS = [{ value: 'audits', label: 'Audits' }, { value: 'checklists', label: 'Checklists' }, { value: 'results', label: 'Results' }]; const PLANS = [{ value: 'plans', label: 'Plans' }, { value: 'actions', label: 'Corrective actions' }];

export function ProgramPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [busy, setBusy] = useState(false); const [adding, setAdding] = useState(false); const [starting, setStarting] = useState(false); const manages = can('compliance.manage');
  const start = () => { setBusy(true); void api<{ id: string }>('/api/compliance/access-reviews', { json: {} }).then((r) => navigate(recordPath('access_review', r.id))).catch((e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not start the review. Try again.')).finally(() => setBusy(false)); };
  const lists: Array<{ key: string; label: string; object: string; show: boolean }> = [
    { key: 'calendar', label: 'Calendar', object: 'compliance_duty', show: manages }, { key: 'duties', label: 'Duties', object: 'compliance_duty', show: manages }, { key: 'policies', label: 'Policies', object: 'policy', show: true }, { key: 'plans', label: 'Corrective action plans', object: 'corrective_plan', show: true },
    { key: 'audits', label: 'Chart audits', object: 'chart_audit', show: true }, { key: 'access', label: 'Access reviews', object: 'access_review', show: can('privacy.access_review') }, { key: 'auditors', label: 'Outside auditors', object: 'access_review', show: can('privacy.grant_sensitive') }, { key: 'agreements', label: 'Agreements', object: 'compliance_duty', show: manages }, { key: 'holds', label: 'Legal holds', object: 'legal_hold', show: manages || can('compliance.legal_hold') }, { key: 'retention', label: 'Retention schedule', object: 'retention_rule', show: manages }, { key: 'downtime', label: 'Downtime', object: 'compliance_duty', show: manages },
  ].filter((l) => l.show && can(`${l.object}.view`)).sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  // The single corrective actions had a tab of their own before there were plans.
  const asked = params.get('tab') === 'actions' ? 'plans' : params.get('tab'); const tab = lists.find((l) => l.key === asked)?.key ?? lists[0]?.key;
  const part = (options: typeof AUDITS) => options.find((o) => o.value === (params.get('tab') === 'actions' ? 'actions' : params.get('show')))?.value ?? options[0]!.value;
  const choose = (options: typeof AUDITS) => <div className="cp-bar"><Narrow label="Show" value={part(options)} onChange={(v) => setParams((now) => { const next = new URLSearchParams(now); next.set('tab', tab!); if (v === options[0]!.value) next.delete('show'); else next.set('show', String(v)); return next; }, { replace: true })} options={options} /></div>;
  const body = (key: string, object: string): ReactNode => key === 'calendar' ? <ComplianceCalendar adding={adding} onAdded={() => setAdding(false)} />
    : key === 'auditors' ? <Auditors adding={adding} onAdded={() => setAdding(false)} /> : key === 'agreements' ? <Agreements /> : key === 'downtime' ? <Downtime /> : key === 'audits' ? <>{manages && choose(AUDITS)}{!manages || part(AUDITS) === 'audits' ? <ObjectListPage object="chart_audit" embedded noCreate /> : part(AUDITS) === 'checklists' ? <ObjectListPage object="chart_checklist" embedded /> : <AuditResults />}</>
      : key === 'plans' ? <>{choose(PLANS)}<ObjectListPage key={part(PLANS)} object={part(PLANS) === 'plans' ? 'corrective_plan' : 'corrective_action'} embedded openCreated={part(PLANS) === 'plans'} /></>
        : <>
          <ObjectListPage object={object} embedded openCreated={key === 'holds'} noCreate={['access', 'retention'].includes(key)} />
          {key === 'retention' && <p className="cp-quiet">SupportSync does not store card numbers, bank account numbers or staff pay rates. The Social Security number field on the member is off unless your agency turns it on, and its values are stored encrypted.</p>}
        </>;
  const action = tab === 'access' ? <Button type="primary" loading={busy} onClick={start}>Start access review</Button> : tab === 'audits' && manages && part(AUDITS) === 'audits' ? <Button type="primary" onClick={() => setStarting(true)}>Start chart audit</Button> : tab === 'auditors' ? <Button type="primary" onClick={() => setAdding(true)}>Approve an auditor</Button> : tab === 'calendar' ? <Button onClick={() => setAdding(true)}>Add standard duties</Button> : undefined;
  return (
    <Page cards>
      <Head title="Compliance" tab="Compliance program" status={<TestData />} actions={action} />
      <ViewTabs views={COMPLIANCE_VIEWS} />
      {!tab ? <Nothing title="Your role can’t open anything on this page" /> : (
        <Parts label="Program lists" value={tab} parts={lists.map((l) => ({ key: l.key, label: l.label, group: GROUPS[l.key]! }))}
          onChange={(key) => { setAdding(false); setParams((now) => { const next = new URLSearchParams(now); next.set('tab', key); next.delete('show'); return next; }); }}>
          {body(tab, lists.find((l) => l.key === tab)!.object)}
        </Parts>
      )}
      {starting && <StartAudit onClose={() => setStarting(false)} />}
    </Page>
  );
}
