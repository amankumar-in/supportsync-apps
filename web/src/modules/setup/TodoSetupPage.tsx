// Admin › To Do setup, after the benchmark EHR's To Do Configuration (M-217; docs/requirements/tasks-rebuild-precedents.md):
// Statuses (the agency's own, each mapped to one of the five fixed categories, any made inactive), Categories (colored,
// shown on every task row; some can require a member), Templates, Subjects, and team Queues.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Form, Input, Modal, Result, Select, Skeleton, Switch, Table, Tabs, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import '../../styles/tasks.css';

interface Status { key: string; label: string; category: 'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled'; active: boolean }
interface Setup { statuses: Status[]; memberRequired: string[]; canEdit: boolean }
const COLORS = [{ value: 'default', label: 'Gray' }, { value: 'blue', label: 'Blue' }, { value: 'cyan', label: 'Cyan' }, { value: 'green', label: 'Green' }, { value: 'gold', label: 'Gold' }, { value: 'orange', label: 'Orange' }, { value: 'red', label: 'Red' }, { value: 'magenta', label: 'Magenta' }, { value: 'purple', label: 'Purple' }];
const CATEGORIES = [{ value: 'open', label: 'To do' }, { value: 'in_progress', label: 'In progress' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Cancelled' }];
const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 's_$1').slice(0, 40);

export function TodoSetupPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'statuses';
  if (!can('setup.customize')) return <div className="ss-page"><Result status="403" title="To Do setup is for administrators" /></div>;
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">To Do setup</Typography.Title>
          <Typography.Text type="secondary">Your agency’s task statuses, categories, templates, subjects and team queues.</Typography.Text>
        </div>
      </header>
      <Tabs activeKey={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} items={[
        { key: 'statuses', label: 'Statuses', children: <StatusesTab /> },
        { key: 'categories', label: 'Categories', children: <CategoriesTab /> },
        { key: 'templates', label: 'Templates', children: <ObjectListPage object="task_template" embedded /> },
        { key: 'subjects', label: 'Subjects', children: <SubjectsTab /> },
        { key: 'queues', label: 'Team queues', children: <QueuesTab /> },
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
  const { picklist, refresh: refreshMeta } = useMeta();
  const { data, isPending, refetch } = useSetup();
  if (isPending || !data) return <Skeleton active />;
  const options = (picklist('task_type')?.options ?? []).filter((o) => o.active !== false);
  const recolor = async (value: string, color: string) => {
    const all = picklist('task_type')?.options ?? [];
    try { await api('/api/setup/picklists/task_type', { method: 'PUT', json: { options: all.map((o) => (o.value === value ? { ...o, color } : o)) } }); await refreshMeta(); void message.success('Color saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const toggle = async (value: string, on: boolean) => {
    const memberRequired = on ? [...new Set([...data.memberRequired, value])] : data.memberRequired.filter((v) => v !== value);
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired } }); await refetch(); void message.success('Saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Card extra={<Link to="/setup/lists?list=task_type">Add or rename categories</Link>}>
      <Typography.Paragraph type="secondary">Each task has a category, shown on the task in its color. Tick a category to require that its tasks are linked to a member.</Typography.Paragraph>
      <Table rowKey="value" dataSource={options} pagination={false} size="small"
        columns={[
          { title: 'Category', key: 'l', render: (_, o) => <Tag color={o.color && o.color !== 'default' ? o.color : undefined}>{o.label}</Tag> },
          { title: 'Color', key: 'c', width: 160, render: (_, o) => <Select size="small" value={o.color ?? 'default'} disabled={!data.canEdit} onChange={(v) => void recolor(o.value, v)} aria-label={`Color for ${o.label}`} className="tk-status-select"
            options={COLORS.map((c) => ({ value: c.value, label: <Tag color={c.value === 'default' ? undefined : c.value}>{c.label}</Tag> }))} /> },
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

interface QueueRow { id: string; name: string; description: string | null; member_ids: string[] | null; active: boolean | null }

/** Team queues: a name, who works from it, and whether it is in use. Members see the queue's tasks and can take them. */
function QueuesTab() {
  const { meta, personName } = useMeta();
  const { message } = App.useApp();
  const queues = useQuery({ queryKey: ['records', 'task_queue', 'setup'], queryFn: () => api<{ records: QueueRow[] }>('/api/o/task_queue/query', { json: { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 } }) });
  const counts = useQuery({ queryKey: ['tasks', 'queues'], queryFn: () => api<{ queues: Array<{ id: string; open: number }> }>('/api/tasks/queues') });
  const [editing, setEditing] = useState<Partial<QueueRow> | null>(null);
  const [saving, setSaving] = useState(false);
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.title ? `${p.name} · ${p.title}` : p.name }));
  const save = async () => {
    if (!editing?.name?.trim()) { void message.error('Give the queue a name.'); return; }
    setSaving(true);
    const body = { name: editing.name.trim(), description: editing.description?.trim() || null, member_ids: editing.member_ids ?? [], active: editing.active !== false };
    try {
      if (editing.id) await api(`/api/o/task_queue/${editing.id}`, { method: 'PATCH', json: body }); else await api('/api/o/task_queue', { json: body });
      setEditing(null); await queues.refetch(); void counts.refetch(); void message.success('Queue saved');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  if (queues.isPending) return <Skeleton active />;
  return (
    <Card extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ member_ids: [], active: true })}>New queue</Button>}>
      <Typography.Paragraph type="secondary">A queue holds tasks for a team until one of its members takes it. Members see its tasks in Tasks › Team queues; supervisors see every queue.</Typography.Paragraph>
      <Table rowKey="id" dataSource={queues.data?.records ?? []} pagination={false} size="small" locale={{ emptyText: 'No queues yet.' }}
        onRow={(r) => ({ onClick: () => setEditing({ ...r }), className: 'tk-clickable' })}
        columns={[
          { title: 'Queue', key: 'n', render: (_, r) => <span>{r.name}{r.description ? <Typography.Text type="secondary"> · {r.description}</Typography.Text> : null}</span> },
          { title: 'Members', key: 'm', render: (_, r) => ((r.member_ids ?? []).length ? (r.member_ids ?? []).map((id) => personName(id)).join(', ') : <Typography.Text type="warning">No members yet</Typography.Text>) },
          { title: 'Waiting', key: 'w', width: 90, render: (_, r) => counts.data?.queues.find((q) => q.id === r.id)?.open ?? 0 },
          { title: 'In use', key: 'a', width: 80, render: (_, r) => (r.active === false ? 'No' : 'Yes') },
          { title: '', key: 'e', width: 70, render: (_, r) => <Button size="small" onClick={(e) => { e.stopPropagation(); setEditing({ ...r }); }}>Edit</Button> },
        ]} />
      <Modal open={Boolean(editing)} title={editing?.id ? 'Edit queue' : 'New queue'} okText="Save" confirmLoading={saving} onOk={() => void save()} onCancel={() => setEditing(null)} destroyOnHidden>
        <Form layout="vertical">
          <Form.Item label="Name" required><Input autoFocus value={editing?.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={80} placeholder="For example: Intake queue" /></Form.Item>
          <Form.Item label="Members" extra="They see the queue’s tasks and can take them."><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} value={editing?.member_ids ?? []} onChange={(v) => setEditing({ ...editing, member_ids: v })} options={people} placeholder="Choose people" aria-label="Members" /></Form.Item>
          <Form.Item label="What goes here"><Input.TextArea value={editing?.description ?? ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
          <Form.Item label="In use"><Switch checked={editing?.active !== false} onChange={(v) => setEditing({ ...editing, active: v })} aria-label="In use" /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
