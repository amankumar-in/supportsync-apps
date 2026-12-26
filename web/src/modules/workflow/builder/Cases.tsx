// The cases that follow this workflow, by state, and the dialog that moves active ones to the version in use. What the move closes is shown before anything changes.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDate } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { recordPath } from '../../../platform/FieldValue';
import { Choose } from '../../../ui/Choose';
import { Nothing, Status } from '../../../ui/Page';
import { errorText, type ApplyResult, type InstanceRow } from './model';

const useCases = (id: string) => useQuery({ queryKey: ['workflow', 'definition', id, 'instances'], queryFn: () => api<{ instances: InstanceRow[] }>(`/api/workflow/definitions/${id}/instances`) });
const STATES = [{ key: 'active', label: 'Active' }, { key: 'completed', label: 'Completed' }, { key: 'cancelled', label: 'Canceled' }];

export function MoveCases({ definitionId, onClose }: { definitionId: string; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState(false); const [picked, setPicked] = useState<string[] | null>(null); const [refused, setRefused] = useState<string | null>(null); const cases = useCases(definitionId);
  const preview = useQuery({ queryKey: ['workflow', 'definition', definitionId, 'move'], queryFn: () => api<ApplyResult>(`/api/workflow/definitions/${definitionId}/apply`, { json: { dryRun: true } }), staleTime: 0, gcTime: 0 });
  const rows = preview.data?.instances ?? []; const chosen = picked ?? rows.map((r) => r.instanceId); const names = new Map((cases.data?.instances ?? []).map((i) => [i.id, i.subject_label])); const closed = rows.filter((r) => chosen.includes(r.instanceId)).reduce((n, r) => n + r.openStepsClosed.length, 0);
  const run = async () => {
    setBusy(true); setRefused(null);
    try { const r = await api<ApplyResult>(`/api/workflow/definitions/${definitionId}/apply`, { json: { dryRun: false, instanceIds: chosen } }); message.success(`${count(r.instances.length, 'case')} moved to version ${r.toVersion}`); onClose(true); }
    catch (e) { setRefused(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open width={640} title={`Move cases to version ${preview.data?.toVersion ?? ''}`} onCancel={() => onClose(false)} footer={rows.length ? undefined : <Button onClick={() => onClose(false)}>Close</Button>} okText={`Move ${count(chosen.length, 'case')}`} okButtonProps={{ disabled: !chosen.length, loading: busy }} onOk={() => void run()}>
      {preview.isLoading ? <Skeleton active /> : preview.error ? <Nothing title="The cases could not be checked" action={<Button onClick={() => void preview.refetch()}>Try again</Button>}>{errorText(preview.error)}</Nothing> : !rows.length ? <Nothing title="All active cases are on this version" /> : <>
        <p className="wfb-say">Finished steps stay as they are. {closed ? `${count(closed, 'open step')} that ${closed === 1 ? 'is' : 'are'} not in the new version ${closed === 1 ? 'is' : 'are'} closed.` : 'No open step is closed.'}</p>
        <DataTable opens={null} rowKey="instanceId" dataSource={rows} pagination={rows.length > 10 ? { pageSize: 10, showSizeChanger: false } : false} rowSelection={{ selectedRowKeys: chosen, onChange: (keys) => setPicked(keys as string[]) }} columns={[
          { title: 'Case', key: 'case', render: (_, r) => <b>{names.get(r.instanceId) ?? 'Case'}</b> },
          { title: 'Now on', key: 'from', width: 100, render: (_, r) => `Version ${r.fromVersion}` },
          { title: 'New steps', key: 'added', width: 100, align: 'right', render: (_, r) => r.stepsAdded },
          { title: 'Steps closed', key: 'closed', render: (_, r) => (r.openStepsClosed.length ? <ul className="wfb-links">{r.openStepsClosed.map((t) => <li key={t}>{t}</li>)}</ul> : <span className="l-quiet l-plain">None</span>) },
        ]} />
        {refused && <Alert type="error" showIcon className="ss-gap-top" title={refused} />}
      </>}
    </Modal>
  );
}

export function Cases({ definitionId, latest }: { definitionId: string; latest: number | null }) {
  const [params, setParams] = useSearchParams(); const cases = useCases(definitionId); const all = cases.data?.instances ?? []; const status = STATES.some((s) => s.key === params.get('state')) ? params.get('state')! : 'active'; const rows = all.filter((r) => r.status === status);
  if (cases.isLoading) return <Skeleton active />;
  if (cases.error) return <Nothing title="The cases could not be loaded" action={<Button onClick={() => void cases.refetch()}>Try again</Button>}>{errorText(cases.error)}</Nothing>;
  return (
    <>
      <div className="ss-list-toolbar"><Choose view label="State" value={status} onChange={(v) => setParams((p) => { const n = new URLSearchParams(p); n.set('state', v); return n; }, { replace: true })} options={STATES.map((s) => ({ value: s.key, label: `${s.label} (${all.filter((r) => r.status === s.key).length})` }))} /></div>
      <DataTable<InstanceRow> opens={{ to: (r) => recordPath(r.subject_object ?? 'episode', r.subject_id) }} rowKey="id" dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['version', 'open']} locale={{ emptyText: <Nothing title="No cases" /> }} columns={[
        { title: 'Case', key: 'case', render: (_, r) => <b>{r.subject_label ?? 'Case'}</b> },
        { title: 'Version', key: 'version', render: (_, r) => <>Version {r.version}{status === 'active' && latest !== null && r.version < latest && <> <Status tone="warn">Older</Status></>}</> },
        { title: 'Started', key: 'started', render: (_, r) => formatDate(r.started_at) },
        ...(status === 'active' ? [{ title: 'Open steps', key: 'open', render: (_: unknown, r: InstanceRow) => <>{r.open_steps}{r.overdue_steps > 0 && <> <Status tone="bad">{r.overdue_steps} overdue</Status></>}</> }] : [{ title: 'Ended', key: 'ended', render: (_: unknown, r: InstanceRow) => (r.completed_at ? formatDate(r.completed_at) : <span className="l-quiet l-plain">Not recorded</span>) }]),
      ]} />
    </>
  );
}
