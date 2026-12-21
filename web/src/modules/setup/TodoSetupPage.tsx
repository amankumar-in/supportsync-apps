// Admin › To Do setup, after the benchmark EHR's To Do Configuration (M-217; docs/requirements/tasks-rebuild-precedents.md):
// Statuses (the agency's own, each mapped to one of the five fixed categories, any made inactive), Categories (colored,
// shown on every task row; some can require a member), Templates, Subjects, and team Queues.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Input, Result, Select, Skeleton, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import '../../styles/tasks.css';

interface Status { key: string; label: string; category: 'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled'; active: boolean }
interface Setup { statuses: Status[]; memberRequired: string[]; canEdit: boolean }
const CATEGORIES = [{ value: 'open', label: 'To do' }, { value: 'in_progress', label: 'In progress' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' }];
const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 's_$1').slice(0, 40);

export function TodoSetupPage() {
  const { can } = useMeta();
  if (!can('setup.customize')) return <div className="ss-page"><Result status="403" title="To Do setup is for administrators" /></div>;
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">To Do setup</Typography.Title>
          <Typography.Text type="secondary">Your agency’s task statuses, categories, templates, subjects and team queues.</Typography.Text>
        </div>
      </header>
      <Tabs items={[
        { key: 'statuses', label: 'Statuses', children: <StatusesTab /> },
        { key: 'categories', label: 'Categories', children: <CategoriesTab /> },
        { key: 'templates', label: 'Templates', children: <ObjectListPage object="task_template" embedded /> },
        { key: 'subjects', label: 'Subjects', children: <SubjectsTab /> },
        { key: 'queues', label: 'Team queues', children: <ObjectListPage object="task_queue" embedded /> },
      ]} />
    </div>
  );
}

function useSetup() {
  return useQuery({ queryKey: ['tasks', 'setup'], queryFn: () => api<Setup>('/api/tasks/setup') });
}

function StatusesTab() {
  const { message } = App.useApp();
  const { data, isPending, refetch } = useSetup();
  const [rows, setRows] = useState<Status[]>([]);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setRows(data.statuses); }, [data]);
  if (isPending || !data) return <Skeleton active />;
  const change = (i: number, patch: Partial<Status>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = async () => {
    setSaving(true);
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: rows.filter((r) => r.label.trim()).map((r) => ({ ...r, key: r.key || keyOf(r.label) })), memberRequired: data.memberRequired } }); await refetch(); void message.success('Statuses saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  return (
    <Card>
      <Typography.Paragraph type="secondary">Every task has one of five fixed statuses: To do, In progress, Waiting, Done or Cancelled. Add your own statuses within them, for example “Waiting for the county” under Waiting. A status you stop using can be made inactive; tasks that have it keep it.</Typography.Paragraph>
      <Table rowKey={(_, i) => String(i)} dataSource={rows} pagination={false} size="small" locale={{ emptyText: 'No statuses of your own yet. Tasks use the five fixed statuses.' }}
        columns={[
          { title: 'Status', key: 'label', render: (_, r, i) => <Input value={r.label} maxLength={60} onChange={(e) => change(i, { label: e.target.value })} disabled={!data.canEdit} aria-label="Status name" /> },
          { title: 'Belongs to', key: 'category', width: 180, render: (_, r, i) => <Select value={r.category} options={CATEGORIES} onChange={(v) => change(i, { category: v })} disabled={!data.canEdit} aria-label="Fixed status" className="tk-status-select" /> },
          { title: 'In use', key: 'active', width: 90, render: (_, r, i) => <Switch checked={r.active} onChange={(v) => change(i, { active: v })} disabled={!data.canEdit} aria-label="In use" /> },
          { title: '', key: 'x', width: 48, render: (_, r, i) => (!r.key || !data.statuses.some((s) => s.key === r.key) ? <Button type="text" icon={<DeleteOutlined />} aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))} /> : null) },
        ]} />
      {data.canEdit && (
        <div className="ss-gap-top">
          <Button icon={<PlusOutlined />} onClick={() => setRows([...rows, { key: '', label: '', category: 'waiting', active: true }])}>Add a status</Button>{' '}
          <Button type="primary" loading={saving} onClick={() => void save()}>Save statuses</Button>
        </div>
      )}
    </Card>
  );
}

function CategoriesTab() {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const { data, isPending, refetch } = useSetup();
  if (isPending || !data) return <Skeleton active />;
  const options = (picklist('task_type')?.options ?? []).filter((o) => o.active !== false);
  const toggle = async (value: string, on: boolean) => {
    const memberRequired = on ? [...new Set([...data.memberRequired, value])] : data.memberRequired.filter((v) => v !== value);
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired } }); await refetch(); void message.success('Saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Card extra={<Link to="/setup/lists?list=task_type">Add, rename or color categories</Link>}>
      <Typography.Paragraph type="secondary">Each task has a category, shown on the task in its color. Tick a category to require that its tasks are linked to a member.</Typography.Paragraph>
      <Table rowKey="value" dataSource={options} pagination={false} size="small"
        columns={[
          { title: 'Category', key: 'l', render: (_, o) => <Tag color={o.color && o.color !== 'default' ? o.color : undefined}>{o.label}</Tag> },
          { title: 'Must be linked to a member', key: 'm', render: (_, o) => <Checkbox checked={data.memberRequired.includes(o.value)} disabled={!data.canEdit} onChange={(e) => void toggle(o.value, e.target.checked)} aria-label={`${o.label} must be linked to a member`} /> },
        ]} />
    </Card>
  );
}

function SubjectsTab() {
  const { picklist } = useMeta();
  const options = (picklist('task_subject')?.options ?? []).filter((o) => o.active !== false);
  return (
    <Card extra={<Link to="/setup/lists?list=task_subject">Edit the list</Link>}>
      <Typography.Paragraph type="secondary">Standard task titles people pick from when they create a task, so the same work is named the same way.</Typography.Paragraph>
      <ul className="todo-subjects">{options.map((o) => <li key={o.value}>{o.label}</li>)}</ul>
    </Card>
  );
}
