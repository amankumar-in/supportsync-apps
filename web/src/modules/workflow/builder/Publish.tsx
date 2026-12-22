// Versions: what changed between two of them, publishing a draft, applying a published version to running
// cases (always previewed first), and the list of running cases.
import { CheckCircleFilled, EyeOutlined, SyncOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Col, Empty, Input, List, Modal, Result, Row, Select, Skeleton, Space, Statistic, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime, fromNow } from '../../../lib/format';
import { recordPath } from '../../../platform/FieldValue';
import { errorText, useEditor, type ApplyResult, type Detail, type DiffResult, type InstanceRow, type VersionRow } from './model';
import { DataTable } from '../../../platform/DataTable';

function DiffBody({ diff, onOpen }: { diff: DiffResult; onOpen?: (key: string) => void }) {
  const total = diff.addedSteps.length + diff.removedSteps.length + diff.changedSteps.length + diff.changedClocks.length + diff.removedClocks.length;
  if (!total) return <div className="wfb-allgood"><CheckCircleFilled className="wfb-good" /> No changes between version {diff.from} and version {diff.to}</div>;
  const group = (title: string, tone: string, items: Array<{ key: string; label: string }>, openable: boolean) => (items.length ? (
    <div className="wfb-diff-group">
      <Typography.Text strong><Tag color={tone} variant="filled">{items.length}</Tag>{title}</Typography.Text>
      <ul className="wfb-diff-list">{items.map((item) => <li key={item.key}>{openable && onOpen ? <Button type="link" size="small" className="wfb-link-cell" onClick={() => onOpen(item.key)}>{item.label}</Button> : item.label}</li>)}</ul>
    </div>
  ) : null);
  return (
    <div className="wfb-diff">
      <Typography.Paragraph>From version {diff.from} to version {diff.to}: {[diff.addedSteps.length && `${diff.addedSteps.length} added`, diff.changedSteps.length && `${diff.changedSteps.length} changed`, diff.removedSteps.length && `${diff.removedSteps.length} removed`].filter(Boolean).join(', ') || 'no step changes'}{diff.changedClocks.length + diff.removedClocks.length ? `; ${diff.changedClocks.length + diff.removedClocks.length} deadline ${diff.changedClocks.length + diff.removedClocks.length === 1 ? 'change' : 'changes'}` : ''}.</Typography.Paragraph>
      {group('Steps added', 'green', diff.addedSteps.map((s) => ({ key: s.key, label: s.title })), true)}
      {group('Steps changed', 'gold', diff.changedSteps.map((s) => ({ key: s.key, label: s.title })), true)}
      {group('Steps removed', 'red', diff.removedSteps.map((s) => ({ key: s.key, label: s.title })), false)}
      {group('Deadlines added or changed', 'gold', diff.changedClocks.map((c) => ({ key: c.key, label: c.name })), false)}
      {group('Deadlines removed', 'red', diff.removedClocks.map((c) => ({ key: c.key, label: c.name })), false)}
    </div>
  );
}

function useDiff(definitionId: string, from: number | undefined, to: number | undefined, enabled: boolean, stamp?: string) {
  return useQuery({
    queryKey: ['workflow', 'definition', definitionId, 'diff', from ?? 'published', to ?? 'draft', stamp], enabled,
    queryFn: () => api<DiffResult>(`/api/workflow/definitions/${definitionId}/diff${from || to ? `?${[from ? `from=${from}` : '', to ? `to=${to}` : ''].filter(Boolean).join('&')}` : ''}`),
    staleTime: 0, gcTime: 0,
  });
}

export function CompareView({ detail, onView }: { detail: Detail; onView: (version: number | 'draft' | 'published') => void }) {
  const editor = useEditor();
  const id = detail.definition.id;
  const versions = [...detail.versions].sort((a, b) => b.version - a.version);
  const [from, setFrom] = useState<number | undefined>(detail.published?.version);
  const [to, setTo] = useState<number | undefined>(detail.draft?.version ?? detail.published?.version);
  const diff = useDiff(id, from, to, Boolean(from && to && from !== to), detail.draft?.updatedAt);
  const label = (v: VersionRow) => `v${v.version} · ${v.status === 'draft' ? 'draft' : v.status === 'published' ? 'published' : 'older'}`;
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={13}>
        <Card title="Versions">
          <DataTable<VersionRow> opens={{ run: (row) => onView(row.status === 'draft' ? 'draft' : row.status === 'published' ? 'published' : row.version) }} rowKey="version" size="small" pagination={false} dataSource={versions} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Version', dataIndex: 'version', render: (v: number, row) => <Space size={4}><strong>v{v}</strong>{row.status === 'published' ? <Tag color="green" variant="filled">Published</Tag> : row.status === 'draft' ? <Tag color="gold" variant="filled">Draft</Tag> : <Tag>Older</Tag>}</Space> },
              { title: 'Date', render: (_, row) => formatDateTime(row.published_at ?? row.updated_at ?? row.created_at) },
              { title: 'Notes', dataIndex: 'notes', render: (v: string | null) => v ? <Typography.Text className="wfb-notes">{v}</Typography.Text> : <span className="ss-empty">—</span> },
              { title: 'Active cases', dataIndex: 'running', align: 'right', render: (v: number | undefined) => v ?? 0 },
              { key: 'view', width: 90, render: (_, row) => <Button size="small" icon={<EyeOutlined />} onClick={() => onView(row.status === 'draft' ? 'draft' : row.status === 'published' ? 'published' : row.version)}>View</Button> },
            ]} />
        </Card>
      </Col>
      <Col xs={24} xl={11}>
        <Card title="Changes">
          {versions.length < 2 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No versions to compare" /> : (
            <>
              <div className="wfb-inline ss-gap-bottom">
                <span>From</span><Select className="wfb-grow" aria-label="From version" value={from} onChange={setFrom} options={versions.map((v) => ({ value: v.version, label: label(v) }))} />
                <span>To</span><Select className="wfb-grow" aria-label="To version" value={to} onChange={setTo} options={versions.map((v) => ({ value: v.version, label: label(v) }))} />
              </div>
              {from === to ? <Typography.Text type="secondary">Select two different versions.</Typography.Text> : diff.isLoading ? <Skeleton active /> : diff.error ? <Alert type="error" showIcon title={errorText(diff.error, 'Could not compare versions.')} /> : diff.data ? <DiffBody diff={diff.data} onOpen={(key) => (editor.body.steps.some((s) => s.key === key) ? editor.openStep(key) : undefined)} /> : null}
            </>
          )}
        </Card>
      </Col>
    </Row>
  );
}

export function PublishModal({ open, detail, problems, softCount, onClose, onShowProblems }: { open: boolean; detail: Detail; problems: string[]; softCount: number; onClose: (published?: { version: number; runningOnOlder: number }) => void; onShowProblems: () => void }) {
  const { message } = App.useApp();
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const id = detail.definition.id;
  const diff = useDiff(id, undefined, undefined, open && Boolean(detail.published) && Boolean(detail.draft), detail.draft?.updatedAt);
  useEffect(() => { if (open) { setNotes(''); setRefusal(null); } }, [open]);
  if (!open || !detail.draft) return null;
  const publish = async () => {
    setBusy(true);
    setRefusal(null);
    try {
      const result = await api<{ version: number; runningOnOlder: number }>(`/api/workflow/definitions/${id}/publish`, { json: { notes: notes.trim() || null } });
      message.success(`Version ${result.version} published`);
      onClose(result);
    } catch (e) { setRefusal(errorText(e, 'Could not publish.')); } finally { setBusy(false); }
  };
  const blocked = problems.length > 0;
  return (
    <Modal open width={640} title={`Publish draft v${detail.draft.version}`} okText="Publish" onOk={() => void publish()} okButtonProps={{ disabled: blocked }} confirmLoading={busy} onCancel={() => onClose()} destroyOnHidden>
      {blocked ? (
        <Alert type="error" showIcon className="ss-gap-bottom" title={`${problems.length} ${problems.length === 1 ? 'issue' : 'issues'} to fix first`} description={<><ul className="wfb-diff-list">{problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}</ul>{problems.length > 6 && <div>{problems.length - 6} more</div>}<Button size="small" onClick={onShowProblems}>Show all issues</Button></>} />
      ) : (
        <>
          <Typography.Paragraph>New cases start on this version immediately. {detail.definition.running > 0 ? <strong>{detail.definition.running} active {detail.definition.running === 1 ? 'case stays' : 'cases stay'} on {detail.definition.running === 1 ? 'its' : 'their'} version</strong> : 'No active cases'}{detail.definition.running > 0 ? ' until you apply the update.' : '.'}</Typography.Paragraph>
          {softCount > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${softCount} ${softCount === 1 ? 'item' : 'items'} to review (does not block publishing)`} action={<Button size="small" onClick={onShowProblems}>Show</Button>} />}
          {detail.published && <Card size="small" title="Changes since the published version" className="ss-gap-bottom">{diff.isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : diff.data ? <DiffBody diff={diff.data} /> : <Typography.Text type="secondary">{errorText(diff.error, 'Could not load the changes.')}</Typography.Text>}</Card>}
          <Typography.Text strong>Version notes</Typography.Text>
          <Input.TextArea className="wfb-gap-top" autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} placeholder="Comments" value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="Version notes" />
        </>
      )}
      {refusal && <Alert type="error" showIcon className="ss-gap-top" title="Could not publish" description={refusal} />}
    </Modal>
  );
}

export function ApplyModal({ open, definitionId, version, onClose }: { open: boolean; definitionId: string; version: number | null; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp();
  const [preview, setPreview] = useState<ApplyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const instances = useQuery({ queryKey: ['workflow', 'definition', definitionId, 'instances', 'active'], enabled: open, queryFn: () => api<{ instances: InstanceRow[] }>(`/api/workflow/definitions/${definitionId}/instances?status=active`), staleTime: 0 });
  useEffect(() => {
    if (!open) return;
    setPreview(null); setError(null);
    api<ApplyResult>(`/api/workflow/definitions/${definitionId}/apply`, { json: { dryRun: true } })
      .then((result) => { setPreview(result); setSelected(result.instances.map((i) => i.instanceId)); })
      .catch((e) => setError(errorText(e, 'Could not load preview.')));
  }, [open, definitionId]);
  if (!open) return null;
  const labels = new Map((instances.data?.instances ?? []).map((i) => [i.id, i]));
  const run = async () => {
    setBusy(true);
    try {
      const result = await api<ApplyResult>(`/api/workflow/definitions/${definitionId}/apply`, { json: { dryRun: false, instanceIds: selected } });
      message.success(`${result.instances.length} active ${result.instances.length === 1 ? 'case' : 'cases'} moved to version ${result.toVersion}`);
      onClose(true);
    } catch (e) { setError(errorText(e, 'Could not apply version.')); } finally { setBusy(false); }
  };
  const closing = preview?.instances.filter((i) => selected.includes(i.instanceId)).reduce((sum, i) => sum + i.openStepsClosed.length, 0) ?? 0;
  return (
    <Modal open width={820} title={`Apply version ${preview?.toVersion ?? version ?? ''} to active cases`} onCancel={() => onClose(false)} destroyOnHidden
      footer={[<Button key="c" onClick={() => onClose(false)}>Cancel</Button>, <Button key="ok" type="primary" icon={<SyncOutlined />} loading={busy} disabled={!preview || !selected.length} onClick={() => void run()}>Apply to {selected.length} {selected.length === 1 ? 'case' : 'cases'}</Button>]}>
      {error ? <Alert type="error" showIcon title={error} /> : !preview ? <Skeleton active /> : !preview.instances.length ? (
        <Result status="success" title="All active cases are on this version" />
      ) : (
        <>
          <Alert type="info" showIcon className="ss-gap-bottom" title="Preview only. Nothing has changed yet." description="Completed steps are unchanged. Open steps removed in the new version are closed and listed below." />
          <div className="wfb-template-facts ss-gap-bottom">
            <Statistic title="Cases" value={selected.length} suffix={`of ${preview.instances.length}`} />
            <Statistic title="Steps to close" value={closing} />
            <Statistic title="Steps added" value={Math.max(0, ...preview.instances.map((i) => i.stepsAdded))} />
          </div>
          <DataTable opens={null} size="small" rowKey="instanceId" pagination={{ pageSize: 10, hideOnSinglePage: true }} dataSource={preview.instances} scroll={{ x: 'max-content' }}
            rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]) }}
            columns={[
              { title: 'Case', render: (_, row) => { const info = labels.get(row.instanceId); return info?.subject_object ? <Link to={recordPath(info.subject_object, row.subjectId)} target="_blank">{info.subject_label ?? 'Open record'}</Link> : 'Case'; } },
              { title: 'From', dataIndex: 'fromVersion', render: (v: number) => `v${v}` },
              { title: 'To', dataIndex: 'toVersion', render: (v: number) => `v${v}` },
              { title: 'Steps added', dataIndex: 'stepsAdded', align: 'right' },
              { title: 'Steps renamed', dataIndex: 'stepsRenamed', align: 'right' },
              { title: 'Steps to close', dataIndex: 'openStepsClosed', render: (v: string[]) => (v.length ? <span className="wfb-chips">{v.map((key) => <Tag key={key} color="red" variant="filled">{key}</Tag>)}</span> : <span className="ss-empty">None</span>) },
            ]} />
        </>
      )}
    </Modal>
  );
}

export function InstancesList({ definitionId, latest, onApply }: { definitionId: string; latest: number | null; onApply: () => void }) {
  const [status, setStatus] = useState<string>('active');
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['workflow', 'definition', definitionId, 'instances', status], queryFn: () => api<{ instances: InstanceRow[] }>(`/api/workflow/definitions/${definitionId}/instances${status === 'all' ? '' : `?status=${status}`}`) });
  const rows = data?.instances ?? [];
  const older = rows.filter((r) => r.status === 'active' && latest !== null && r.version < latest).length;
  if (error) return <Empty description={errorText(error, 'Could not load cases.')}><Button onClick={() => void refetch()}>Retry</Button></Empty>;
  return (
    <>
      <div className="wfb-bar">
        <Select className="wfb-filter-sm" aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' }, { value: 'all', label: 'All' }]} />
        <span className="ss-toolbar-spacer" />
        {older > 0 && <Button icon={<SyncOutlined />} onClick={onApply}>Apply v{latest} to {older} older {older === 1 ? 'case' : 'cases'}</Button>}
      </div>
      <List
        className="wfb-cases" loading={isLoading} dataSource={rows} pagination={rows.length > 20 ? { pageSize: 20, size: 'small' } : false}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={'No cases'} /> }}
        renderItem={(row) => (
          <List.Item>
            <List.Item.Meta
              title={<Space size={6} wrap>{row.subject_object ? <Link to={recordPath(row.subject_object, row.subject_id)}>{row.subject_label ?? 'Open record'}</Link> : row.subject_label}<Tag>v{row.version}</Tag>{row.status === 'active' && latest !== null && row.version < latest && <Tag color="orange" variant="filled">Older version</Tag>}{row.status !== 'active' && <Tag>{row.status === 'completed' ? 'Completed' : 'Cancelled'}</Tag>}</Space>}
              description={`Started ${fromNow(row.started_at)} · ${row.open_steps} open ${row.open_steps === 1 ? 'step' : 'steps'}`}
            />
            {row.overdue_steps > 0 && <Tag color="red" variant="filled">{row.overdue_steps} overdue</Tag>}
          </List.Item>
        )}
      />
    </>
  );
}
