// The compliance program: what is due and when, policies, corrective action plans, chart audits, access reviews, legal holds and the retention
// schedule, each a list of its own. Precedent: Compliancy Group's program pages, and Box Governance for holds and the retention schedule.
import { Narrow } from '../../platform/Views';
import { App, Button } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { recordPath } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { MoreActions, Nothing } from '../../ui/Page';
import { NewButton } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { Agreements } from './Agreements';
import { Auditors } from './Auditors';
import { AuditResults, StartAudit } from './ChartAudits';
import { ComplianceCalendar } from './ComplianceCalendar';
import { Downtime } from './Downtime';
import { ComplianceFrame, useLists } from './Parts';

const AUDITS = [{ value: 'audits', label: 'Audits' }, { value: 'checklists', label: 'Checklists' }, { value: 'results', label: 'Results' }]; const PLANS = [{ value: 'plans', label: 'Plans' }, { value: 'actions', label: 'Corrective actions' }];

export function ProgramPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [busy, setBusy] = useState(false); const [adding, setAdding] = useState(false); const [starting, setStarting] = useState(false); const manages = can('compliance.manage'); const phone = useSize() === 'phone';
  useEffect(() => setAdding(false), [params.get('tab')]);
  // Where no period is confirmed yet, the status would say the same in every row: it is said once, above the list.
  const periods = useQuery({ queryKey: ['records', 'retention_rule', 'all'], enabled: params.get('tab') === 'retention', queryFn: () => listRecords('retention_rule', { pageSize: 200 }) });
  const unconfirmed = Boolean(periods.data?.records.length) && periods.data!.records.every((r) => r.status === 'unconfirmed' && !r.reviewed_on);
  // With no audit yet the way to start one stands under the words; once there are audits it stands in the head. Never both.
  const audits = useQuery({ queryKey: ['records', 'chart_audit', 'first'], enabled: params.get('tab') === 'audits', queryFn: () => listRecords('chart_audit', { pageSize: 1 }) });
  const start = () => { setBusy(true); void api<{ id: string }>('/api/compliance/access-reviews', { json: {} }).then((r) => navigate(recordPath('access_review', r.id))).catch((e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not start the review. Try again.')).finally(() => setBusy(false)); };
  const lists = useLists().filter((l) => l.to.includes('view=program'));
  // The single corrective actions had a tab of their own before there were plans.
  const asked = params.get('tab') === 'actions' ? 'plans' : params.get('tab'); const tab = lists.find((l) => l.key === asked)?.key ?? lists[0]?.key;
  const part = (options: typeof AUDITS) => options.find((o) => o.value === (params.get('tab') === 'actions' ? 'actions' : params.get('show')))?.value ?? options[0]!.value;
  const choose = (options: typeof AUDITS) => <div className="cp-bar"><Narrow label="Show" value={part(options)} onChange={(v) => setParams((now) => { const next = new URLSearchParams(now); next.set('tab', tab!); if (v === options[0]!.value) next.delete('show'); else next.set('show', String(v)); return next; }, { replace: true })} options={options} /></div>;
  const body = (key: string, object: string): ReactNode => key === 'calendar' ? <ComplianceCalendar adding={adding} onAdded={() => setAdding(false)} />
    : key === 'auditors' ? <Auditors adding={adding} onAdded={() => setAdding(false)} /> : key === 'agreements' ? <Agreements /> : key === 'downtime' ? <Downtime /> : key === 'audits' ? <>{manages && choose(AUDITS)}{!manages || part(AUDITS) === 'audits' ? <ObjectListPage object="chart_audit" embedded noCreate empty={{ says: 'A chart audit checks a sample of member charts against a checklist.', action: manages ? <Button type="primary" onClick={() => setStarting(true)}>Start chart audit</Button> : undefined }} /> : part(AUDITS) === 'checklists' ? <ObjectListPage object="chart_checklist" embedded /> : <AuditResults />}</>
      : key === 'plans' ? <>{choose(PLANS)}<ObjectListPage key={part(PLANS)} object={part(PLANS) === 'plans' ? 'corrective_plan' : 'corrective_action'} embedded openCreated={part(PLANS) === 'plans'} empty={{ says: part(PLANS) === 'plans' ? 'A corrective action plan says what to fix, who does it and by when.' : 'A corrective action is one step of a plan, with a person and a date.' }} /></>
        : <>
          {key === 'retention' && unconfirmed && <p className="cp-quiet">No period is confirmed yet. Open one to confirm it.</p>}
          <ObjectListPage object={object} embedded openCreated={key === 'holds'} noCreate={['access', 'retention'].includes(key)} without={key === 'retention' ? ['counted_from', 'requirement_source', ...(unconfirmed ? ['status', 'reviewed_on'] : [])] : undefined}
            onPhone={key === 'access' ? ['number'] : undefined} />
          {key === 'retention' && <p className="cp-quiet">SupportSync does not store card numbers, bank account numbers or staff pay rates. The Social Security number field on the member is off unless your agency turns it on, and its values are stored encrypted.</p>}
        </>;
  const action = tab === 'access' ? <NewButton words="Start access review" loading={busy} onClick={start} /> : tab === 'audits' && manages && part(AUDITS) === 'audits' && Boolean(audits.data?.records.length) ? <NewButton words="Start chart audit" onClick={() => setStarting(true)} /> : tab === 'auditors' ? <NewButton words="Approve an auditor" onClick={() => setAdding(true)} />
    : tab === 'calendar' ? (phone ? <MoreActions items={[{ key: 'standard', label: 'Add standard duties', onClick: () => setAdding(true) }]} /> : <Button onClick={() => setAdding(true)}>Add standard duties</Button>) : undefined;
  return (
    <>
      {!tab ? <ComplianceFrame at="calendar"><Nothing title="Your role can’t open anything on this page" /></ComplianceFrame>
        : <ComplianceFrame at={tab} actions={action}>{body(tab, lists.find((l) => l.key === tab)!.object!)}</ComplianceFrame>}
      {starting && <StartAudit onClose={() => setStarting(false)} />}
    </>
  );
}
