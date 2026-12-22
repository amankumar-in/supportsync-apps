// The compliance program: the calendar of recurring duties, policies, corrective actions, legal holds, the retention
// schedule and access reviews. Each is a plain list with its own record page.
import { App, Button, Segmented } from 'antd';
import { useSearchParams } from 'react-router';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { recordPath } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';

export function Program() {
  const { can } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams();
  const manages = can('compliance.manage');
  const lists = [
    ...(manages ? [{ value: 'compliance_duty', label: 'Compliance duties' }] : []), { value: 'policy', label: 'Policies' }, { value: 'corrective_action', label: 'Corrective actions' },
    ...(manages || can('compliance.legal_hold') ? [{ value: 'legal_hold', label: 'Legal holds' }] : []), ...(manages ? [{ value: 'retention_rule', label: 'Retention schedule' }] : []), ...(can('privacy.access_review') ? [{ value: 'access_review', label: 'Access reviews' }] : []),
  ].filter((l) => can(`${l.value}.view`));
  const list = lists.find((l) => l.value === params.get('list'))?.value ?? lists[0]?.value;
  if (!list) return null;
  const run = async (work: () => Promise<void>) => { try { await work(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } };
  return (
    <>
      <div className="cp-bar">
        <Segmented className="cp-scroll" value={list} onChange={(v) => setParams({ tab: 'program', list: v }, { replace: true })} options={lists} />
        {list === 'access_review' && <Button type="primary" onClick={() => void run(async () => { const r = await api<{ id: string }>('/api/compliance/access-reviews', { json: {} }); navigate(recordPath('access_review', r.id)); })}>Start access review</Button>}
        {list === 'retention_rule' && <Button onClick={() => void run(async () => { const r = await api<{ added: number }>('/api/compliance/retention/starter', { json: {} }); void message.success(r.added ? `${r.added} rules added` : 'The suggested rules are already on the list'); })}>Add suggested rules</Button>}
      </div>
      <ObjectListPage key={list} object={list} embedded noCreate={list === 'access_review'} />
    </>
  );
}
