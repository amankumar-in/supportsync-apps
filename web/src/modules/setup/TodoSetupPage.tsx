// Admin › Task settings, after the benchmark EHR's To Do Configuration (M-217; docs/requirements/tasks-rebuild-precedents.md):
// Statuses (the agency's own, each mapped to one of the five fixed categories, any made inactive), Categories (colored,
// shown on every task row; some can require a member), Templates, Subjects, and team Queues.
import { Stopped } from '../../platform/Stopped';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Skeleton, Space, Switch, Tag, Typography } from 'antd';
import { Head, Nothing, Page, Section } from '../../ui/Page';
import { useEffect, useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { searchBox } from '../../ui/Choose';
import { DataTable } from '../../platform/DataTable';
import '../../styles/tasks.css';

interface Status { key: string; label: string; category: 'open' | 'in_progress' | 'waiting' | 'done' | 'cancelled'; active: boolean }
interface Wait { backup?: number; supervisor?: number }
type Priority = 'urgent' | 'high' | 'normal' | 'low';
interface Setup { consentDays?: number; authDays?: number; statuses: Status[]; memberRequired: string[]; evidenceTypes: string[]; escalation: Record<string, Wait>; deleteOthers: boolean; dueDays: Record<Priority, number>; priorities: Record<string, Priority>; canEdit: boolean }
const COLORS = [{ value: 'default', label: 'Gray' }, { value: 'blue', label: 'Blue' }, { value: 'cyan', label: 'Cyan' }, { value: 'green', label: 'Green' }, { value: 'gold', label: 'Gold' }, { value: 'orange', label: 'Orange' }, { value: 'red', label: 'Red' }, { value: 'magenta', label: 'Magenta' }, { value: 'purple', label: 'Purple' }];
const CATEGORIES = [{ value: 'open', label: 'To do' }, { value: 'in_progress', label: 'In progress' }, { value: 'waiting', label: 'Waiting' }, { value: 'done', label: 'Done' }, { value: 'cancelled', label: 'Canceled' }];
const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 's_$1').slice(0, 40);

export function TodoSetupPage() {
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'statuses';
  if (!can('setup.customize')) return <Stopped kind="refused" />;
  return (
    <Page cards parts>
      <Head title="Task settings" />
      <PartTabs activeKey={tab} onChange={(k) => setParams({ tab: k }, { replace: true })} items={[
        { key: 'statuses', label: 'Statuses', children: <StatusesTab /> },
        { key: 'categories', label: 'Categories', children: <CategoriesTab /> },
        { key: 'templates', label: 'Templates', children: <ObjectListPage object="task_template" embedded /> },
        { key: 'subjects', label: 'Subjects', children: <SubjectsTab /> },
        { key: 'due', label: 'Due dates', children: <DueDatesTab /> },
        { key: 'escalation', label: 'Escalation', children: <EscalationTab /> },
        { key: 'queues', label: 'Team queues', children: <QueuesTab /> },
      ]} />
    </Page>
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
  const add = () => setRows([...rows, { key: '', label: '', category: 'waiting', active: true }]);
  return (
    <Section title="Your own statuses" extra={data.canEdit && rows.length > 0 && <Button size="small" icon={<PlusOutlined />} onClick={add}>Add status</Button>}>
      <DataTable className="pg-rows" opens={null} rowKey={(_, i) => String(i)} dataSource={rows} pagination={false} size="small" locale={{ emptyText: <Nothing sign="tasks" title="No statuses of your own" action={data.canEdit && <Button icon={<PlusOutlined />} onClick={add}>Add status</Button>}>Every task is open, in progress or done. Add a status for a step that your agency tracks.</Nothing> }}
        columns={[
          { title: 'Status', key: 'label', render: (_, r, i) => <Input value={r.label} maxLength={60} onChange={(e) => change(i, { label: e.target.value })} disabled={!data.canEdit} aria-label="Status name" /> },
          { title: 'Status category', key: 'category', width: 180, render: (_, r, i) => <Select value={r.category} options={CATEGORIES} onChange={(v) => change(i, { category: v })} disabled={!data.canEdit} aria-label="Status category" className="tk-status-select" /> },
          { title: 'Active', key: 'active', width: 90, render: (_, r, i) => <Switch checked={r.active} onChange={(v) => change(i, { active: v })} disabled={!data.canEdit} aria-label="Active" /> },
          { title: '', key: 'x', width: 48, render: (_, r, i) => (!r.key || !data.statuses.some((s) => s.key === r.key) ? <Button type="text" icon={<DeleteOutlined />} aria-label="Remove" onClick={() => setRows(rows.filter((_, j) => j !== i))} /> : null) },
        ]} />
      {data.canEdit && JSON.stringify(rows) !== JSON.stringify(data.statuses) && <div className="pg-asks-end"><Button type="primary" loading={saving} onClick={() => void save()}>Save</Button></div>}
    </Section>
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
  const save = async (patch: { evidenceTypes?: string[]; deleteOthers?: boolean; priorities?: Record<string, Priority> }) => {
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired: data.memberRequired, ...patch } }); await refetch(); void message.success('Saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <Section title="Categories" extra={<Link to="/setup/lists/task_type">Edit picklist</Link>}>
      <Checkbox className="ss-gap-bottom" checked={data.deleteOthers} disabled={!data.canEdit} onChange={(e) => void save({ deleteOthers: e.target.checked })}>People who may delete tasks can also delete tasks and comments made by others</Checkbox>
      <DataTable className="pg-rows" opens={null} rowKey="value" dataSource={options} pagination={false} size="small"
        columns={[
          { title: 'Category', key: 'l', render: (_, o) => <Tag color={o.color && o.color !== 'default' ? o.color : undefined}>{o.label}</Tag> },
          { title: 'Color', key: 'c', width: 160, render: (_, o) => <Select size="small" value={o.color ?? 'default'} disabled={!data.canEdit} onChange={(v) => void recolor(o.value, v)} aria-label={`Color for ${o.label}`} className="tk-status-select"
            options={COLORS.map((c) => ({ value: c.value, label: <Tag color={c.value === 'default' ? undefined : c.value}>{c.label}</Tag> }))} /> },
          { title: 'Default priority', key: 'p', width: 150, render: (_, o) => <Select size="small" value={data.priorities[o.value] ?? 'normal'} disabled={!data.canEdit} onChange={(v: Priority) => void save({ priorities: { ...data.priorities, [o.value]: v } })} aria-label={`Default priority for ${o.label}`} className="tk-status-select" options={(picklist('priority')?.options ?? []).map((x) => ({ value: x.value, label: x.label }))} /> },
          { title: 'Member required', key: 'm', render: (_, o) => <Checkbox checked={data.memberRequired.includes(o.value)} disabled={!data.canEdit} onChange={(e) => void toggle(o.value, e.target.checked)} aria-label={`${o.label} must be linked to a member`} /> },
          { title: 'Evidence required', key: 'e', render: (_, o) => <Checkbox checked={data.evidenceTypes.includes(o.value)} disabled={!data.canEdit} onChange={(e) => void save({ evidenceTypes: e.target.checked ? [...data.evidenceTypes, o.value] : data.evidenceTypes.filter((v) => v !== o.value) })} aria-label={`${o.label} needs evidence to complete`} /> },
        ]} />
    </Section>
  );
}

/** The agency's own targets for tasks the system creates when the work has no confirmed deadline. */
function DueDatesTab() {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const { data, isPending, refetch } = useSetup();
  const [saving, setSaving] = useState(false);
  if (isPending || !data) return <Skeleton active />;
  const save = async (dueDays: Record<Priority, number>) => {
    setSaving(true);
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired: data.memberRequired, dueDays } }); await refetch(); void message.success('Due dates saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  const saveLead = async (lead: { consentDays: number; authDays: number }) => {
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired: data.memberRequired, ...lead } }); await refetch(); void message.success('Saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return (
    <>
    <Section title="Default due dates for automatic tasks">
      <Form layout="vertical" initialValues={data.dueDays} className="pg-asks" onFinish={(v: Record<Priority, number>) => void save(v)} disabled={!data.canEdit}>
        <>
          {(['urgent', 'high', 'normal', 'low'] as const).map((key) => (
            <Form.Item key={key} name={key} label={`${picklist('priority')?.options.find((o) => o.value === key)?.label ?? key} priority`} rules={[{ required: true, message: 'Enter a number.' }]}>
              <InputNumber min={0} max={60} precision={0} suffix="business days" />
            </Form.Item>
          ))}
        </>
        {data.canEdit && <div className="pg-asks-end"><Button type="primary" htmlType="submit" loading={saving}>Save</Button></div>}
      </Form>
    </Section>
    <Section title="Show ending dates on My work">
      <Form layout="vertical" initialValues={{ consentDays: data.consentDays ?? 30, authDays: data.authDays ?? 30 }} className="pg-asks" onFinish={(v: { consentDays: number; authDays: number }) => void saveLead(v)} disabled={!data.canEdit}>
        <>
          <Form.Item name="consentDays" label="Consent expiring" rules={[{ required: true, message: 'Enter a number.' }]}><InputNumber min={1} max={365} precision={0} suffix="days before" /></Form.Item>
          <Form.Item name="authDays" label="Authorization ending" rules={[{ required: true, message: 'Enter a number.' }]}><InputNumber min={1} max={365} precision={0} suffix="days before" /></Form.Item>
        </>
        {data.canEdit && <div className="pg-asks-end"><Button type="primary" htmlType="submit">Save</Button></div>}
      </Form>
    </Section>
    </>
  );
}

/** How many days past its date a task waits before the backup, and then the supervisor, is told. Empty means nobody is. */
function EscalationTab() {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const { data, isPending, refetch } = useSetup();
  const [rows, setRows] = useState<Record<string, Wait>>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) setRows(data.escalation); }, [data]);
  if (isPending || !data) return <Skeleton active />;
  const types = (picklist('task_type')?.options ?? []).filter((o) => o.active !== false);
  // One rule for every task type; a type is listed only when it waits differently.
  const own = types.filter((o) => rows[o.value]);
  const save = async () => {
    setSaving(true);
    const escalation = Object.fromEntries(Object.entries(rows).filter(([, v]) => v.backup || v.supervisor));
    try { await api('/api/tasks/setup', { method: 'PUT', json: { statuses: data.statuses, memberRequired: data.memberRequired, escalation } }); await refetch(); void message.success('Escalation saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  const cell = (who: keyof Wait, value: string, label: string) => <InputNumber size="small" min={1} max={who === 'backup' ? 90 : 180} precision={0} suffix="days" disabled={!data.canEdit} aria-label={`${label}: ${who === 'backup' ? 'tell the backup after' : 'tell the supervisor after'}`}
    value={rows[value]?.[who] ?? null} onChange={(n) => setRows({ ...rows, [value]: { ...rows[value], [who]: n ?? undefined } })} />;
  const without = (value: string) => Object.fromEntries(Object.entries(rows).filter(([k]) => k !== value));
  return (
    <Section title="When an overdue task is escalated">
      <dl className="todo-escalation"><dt>Tell the backup after</dt><dd>{cell('backup', '*', 'All types')}</dd><dt>Tell the supervisor after</dt><dd>{cell('supervisor', '*', 'All types')}</dd></dl>
      {own.length > 0 && <DataTable className="pg-rows" opens={null} rowKey="value" dataSource={own} pagination={false} size="small"
        columns={[
          { title: 'Task type exceptions', key: 'l', render: (_, o) => o.label },
          { title: 'Tell the backup after', key: 'b', width: 180, render: (_, o) => cell('backup', o.value, o.label) },
          { title: 'Tell the supervisor after', key: 's', width: 200, render: (_, o) => cell('supervisor', o.value, o.label) },
          { title: '', key: 'x', width: 90, render: (_, o) => data.canEdit && <Button size="small" type="text" onClick={() => setRows(without(o.value))}>Remove</Button> },
        ]} />}
      {data.canEdit && <div className="ss-gap-top"><Space wrap>
        <Select placeholder="Add task type exception" aria-label="Add task type exception" value={null} popupMatchSelectWidth={false} options={types.filter((o) => !rows[o.value])} onChange={(value: string | null) => value && setRows({ ...rows, [value]: { ...rows['*'] } })} />
        <Button type="primary" loading={saving} onClick={() => void save()}>Save</Button>
      </Space></div>}
    </Section>
  );
}

function SubjectsTab() {
  const { picklist } = useMeta();
  const options = (picklist('task_subject')?.options ?? []).filter((o) => o.active !== false);
  return (
    <Section title="Subjects" extra={<Link to="/setup/lists/task_subject">Edit picklist</Link>}>
      <ul className="todo-subjects">{options.map((o) => <li key={o.value}>{o.label}</li>)}</ul>
    </Section>
  );
}

interface QueueRow { id: string; name: string; description: string | null; member_ids: string[] | null; active: boolean | null; owner_id: string | null; backup_user_id: string | null; accept_hours: number | null }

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
    if (!editing?.name?.trim()) { void message.error('Name is required.'); return; }
    setSaving(true);
    const body = { name: editing.name.trim(), description: editing.description?.trim() || null, member_ids: editing.member_ids ?? [], active: editing.active !== false, owner_id: editing.owner_id ?? null, backup_user_id: editing.backup_user_id ?? null, accept_hours: editing.accept_hours ?? null };
    try {
      if (editing.id) await api(`/api/o/task_queue/${editing.id}`, { method: 'PATCH', json: body }); else await api('/api/o/task_queue', { json: body });
      setEditing(null); await queues.refetch(); void counts.refetch(); void message.success('Queue saved');
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  if (queues.isPending) return <Skeleton active />;
  return (
    <Section title="Team queues" extra={<Button size="small" icon={<PlusOutlined />} onClick={() => setEditing({ member_ids: [], active: true })}>New queue</Button>}>
      <DataTable className="pg-rows" opens={{ run: (r) => setEditing({ ...r }) }} rowKey="id" dataSource={queues.data?.records ?? []} pagination={false} size="small" locale={{ emptyText: 'No queues' }}
        columns={[
          { title: 'Queue', key: 'n', render: (_, r) => <span>{r.name}{r.description ? <Typography.Text type="secondary"> · {r.description}</Typography.Text> : null}</span> },
          { title: 'Members', key: 'm', render: (_, r) => ((r.member_ids ?? []).length ? (r.member_ids ?? []).map((id) => personName(id)).join(', ') : <Typography.Text type="warning">No members</Typography.Text>) },
          { title: 'Owner', key: 'o', render: (_, r) => (r.owner_id ? personName(r.owner_id) : 'None') },
          { title: 'Open tasks', key: 'w', width: 90, render: (_, r) => counts.data?.queues.find((q) => q.id === r.id)?.open ?? 0 },
          { title: 'Active', key: 'a', width: 80, render: (_, r) => (r.active === false ? 'No' : 'Yes') },
          { title: '', key: 'e', width: 70, render: (_, r) => <Button size="small" onClick={() => setEditing({ ...r })}>Edit</Button> },
        ]} />
      <Modal open={Boolean(editing)} title={editing?.id ? 'Edit queue' : 'New queue'} okText="Save" confirmLoading={saving} onOk={() => void save()} onCancel={() => setEditing(null)} destroyOnHidden>
        <Form layout="vertical">
          <Form.Item label="Name" required><Input autoFocus value={editing?.name ?? ''} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={80} /></Form.Item>
          <Form.Item label="Members"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} value={editing?.member_ids ?? []} onChange={(v) => setEditing({ ...editing, member_ids: v })} options={people} placeholder="Select members" aria-label="Members" /></Form.Item>
          <Form.Item label="Owner"><Select allowClear aria-label="Owner" placeholder="None" showSearch={searchBox(people.length)} value={editing?.owner_id ?? undefined} onChange={(v) => setEditing({ ...editing, owner_id: v ?? null })} options={people} /></Form.Item>
          <Form.Item label="Backup owner"><Select allowClear aria-label="Backup owner" placeholder="None" showSearch={searchBox(people.length)} value={editing?.backup_user_id ?? undefined} onChange={(v) => setEditing({ ...editing, backup_user_id: v ?? null })} options={people} /></Form.Item>
          <Form.Item label="Accept leads within" htmlFor="accept-hours"><InputNumber id="accept-hours" min={0} max={720} value={editing?.accept_hours ?? null} suffix="hours" onChange={(v) => setEditing({ ...editing, accept_hours: v })} /></Form.Item>
          <Form.Item label="Description"><Input.TextArea value={editing?.description ?? ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>
          <Form.Item label="Active"><Switch checked={editing?.active !== false} onChange={(v) => setEditing({ ...editing, active: v })} aria-label="Active" /></Form.Item>
        </Form>
      </Modal>
    </Section>
  );
}
