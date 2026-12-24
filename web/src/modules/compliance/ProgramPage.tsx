// The compliance program: recurring duties, policies, corrective actions, access reviews, legal holds and the retention schedule, each a list of
// its own. Precedent: Compliancy Group's program pages, and Box Governance for holds and the retention schedule.
import { App, Button, Tabs } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { Head, Nothing, Page } from '../../ui/Page';
import '../../styles/compliance.css';

export function ProgramPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const [busy, setBusy] = useState(false); const manages = can('compliance.manage');
  const start = () => { setBusy(true); void api<{ id: string }>('/api/compliance/access-reviews', { json: {} }).then((r) => navigate(recordPath('access_review', r.id))).catch((e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Could not start the review. Try again.')).finally(() => setBusy(false)); };
  const lists: Array<{ key: string; label: string; object: string; show: boolean }> = [
    { key: 'duties', label: 'Duties', object: 'compliance_duty', show: manages }, { key: 'policies', label: 'Policies', object: 'policy', show: true }, { key: 'actions', label: 'Corrective actions', object: 'corrective_action', show: true },
    { key: 'access', label: 'Access reviews', object: 'access_review', show: can('privacy.access_review') }, { key: 'holds', label: 'Legal holds', object: 'legal_hold', show: manages || can('compliance.legal_hold') }, { key: 'retention', label: 'Retention schedule', object: 'retention_rule', show: manages },
  ].filter((l) => l.show && can(`${l.object}.view`));
  const tab = lists.find((l) => l.key === params.get('tab'))?.key ?? lists[0]?.key;
  return (
    <Page>
      <Head title="Compliance program" tab="Compliance program" actions={tab === 'access' ? <Button type="primary" loading={busy} onClick={start}>Start access review</Button> : undefined} />
      {!tab ? <Nothing title="Your role can’t open anything on this page" /> : <Tabs activeKey={tab} onChange={(key) => setParams(key === lists[0]!.key ? {} : { tab: key }, { replace: true })} destroyOnHidden items={lists.map((l) => ({
        key: l.key, label: l.label, children: <>
          <ObjectListPage object={l.object} embedded openCreated={l.key === 'holds'} noCreate={['access', 'retention'].includes(l.key)} />
          {l.key === 'retention' && <p className="cp-quiet">SupportSync does not store card numbers, bank account numbers or staff pay rates. A Social Security number is stored only when staff enter it for a member.</p>}
        </>,
      }))} />}
    </Page>
  );
}
