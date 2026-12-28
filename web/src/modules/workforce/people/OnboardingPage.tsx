// Staff › Onboarding. Follows BambooHR onboarding and offboarding checklists: a checklist per person with progress,
// each item with who does it and when it is due, templates for new hires and for people leaving, and a warning
// about what depends on a person before their offboarding starts.
import { MinusCircleOutlined } from '@ant-design/icons';
import { Button, Card, Checkbox, Form, Input, InputNumber, Modal, Progress, Select, Space, Typography } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { RecordForm } from '../../../platform/RecordForm';
import { Loading, useActions, usePick, useRefreshOnSave } from './helpers';
import { States } from '../../../platform/Views';
import { PeopleFrame, useWorkforce, useWorkforceRefresh, type Person } from './shared';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { Icon } from '../../../ui/Icon';
import { Nothing, Notice, Status } from '../../../ui/Page';
import { toneOf } from '../../../ui/tone';

interface Task { id: string; subject: string; status: string; due_date: string | null; assignee: string | null; access_removal: boolean }
interface Run { id: string; number: string | null; user_id: string; name: string; kind: string; template: string | null; anchor_date: string; status: string; total: number; done: number; tasks: Task[] }
interface Step { title: string; owner: 'new_hire' | 'hr' | 'it' | 'supervisor'; due_days: number; access_removal?: boolean; details?: string }

const OWNERS = [{ value: 'new_hire', label: 'New hire' }, { value: 'hr', label: 'HR' }, { value: 'it', label: 'IT' }, { value: 'supervisor', label: 'Supervisor' }];
const TASK_STATUS: Record<string, { label: string; color?: string }> = { done: { label: 'Done', color: 'green' }, cancelled: { label: 'Canceled' }, in_progress: { label: 'In progress', color: 'blue' }, open: { label: 'To do' }, todo: { label: 'To do' }, pending: { label: 'To do' } };

export function Onboarding() {
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const runs = useWorkforce<{ runs: Run[] }>('checklists');
  const [starting, setStarting] = useState(false);
  const manage = can('workforce.manage');
  const [params] = useSearchParams(); const tab = params.get('tab') === 'templates' && can('staff_checklist_template.view') ? 'templates' : 'runs';
  const start = <Button type="primary" icon={<Icon name="plus" />} onClick={() => setStarting(true)}>Start checklist</Button>;
  return (
    <PeopleFrame actions={manage && !(tab === 'runs' && runs.data?.runs.length === 0) ? start : undefined}>
      <Loading query={runs}>
        {(d) => (
          <>
            {can('staff_checklist_template.view') && <div className="ss-list-toolbar"><States value={tab} onChange={refresh} options={[{ value: 'runs', label: 'Checklists' }, { value: 'templates', label: 'Templates' }]} /></div>}
            {tab === 'templates' ? <Templates /> : d.runs.length ? <RunsTable runs={d.runs} /> : <Nothing sign="list" title="No checklists" action={manage && start}>A checklist gives each step of somebody joining or leaving to the person who does it, with its date.</Nothing>}
          </>
        )}
      </Loading>
      {starting && <StartDialog onClose={() => setStarting(false)} onDone={refresh} />}
    </PeopleFrame>
  );
}

function RunsTable({ runs }: { runs: Run[] }) {
  const pick = usePick();
  const [kind, setKind] = useState<string>();
  const [status, setStatus] = useState<string>('in_progress');
  const [q, setQ] = useState('');
  const shown = runs.filter((r) => (!kind || r.kind === kind) && (status === 'all' || r.status === status) && (!q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase())));
  const columns: ColumnsType<Run> = [
    { title: 'Staff member', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, r) => <Link to={`/workforce/staff/${r.user_id}${r.kind === 'offboarding' && r.status === 'in_progress' ? '?tab=leaving' : ''}`}>{r.name}</Link> },
    { title: 'Type', key: 'k', render: (_, r) => <Status tone={r.kind === 'offboarding' ? 'warn' : 'info'}>{pick('wf_checklist_kind', r.kind)}</Status> },
    { title: 'Template', dataIndex: 'template', responsive: ['lg'] },
    { title: 'Start or last day', key: 'a', defaultSortOrder: 'descend', sorter: (a, b) => a.anchor_date.localeCompare(b.anchor_date), render: (_, r) => formatDate(r.anchor_date) },
    { title: 'Progress', key: 'p', sorter: (a, b) => (a.total ? a.done / a.total : 0) - (b.total ? b.done / b.total : 0), render: (_, r) => (r.total ? <span className="wf-progress"><Progress percent={Math.round((r.done / r.total) * 100)} size="small" showInfo={false} /> <Typography.Text type="secondary">{r.done} of {r.total}</Typography.Text></span> : <Typography.Text type="secondary">No items</Typography.Text>) },
    { title: 'Status', key: 's', render: (_, r) => <Status tone={r.status === 'completed' ? 'good' : r.status === 'in_progress' ? 'info' : 'none'}>{pick('wf_checklist_status', r.status)}</Status> },
  ];
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <div className="wf-filters">
        <Input.Search allowClear className="wf-search" placeholder="Search staff" aria-label="Search staff" onChange={(e) => setQ(e.target.value)} />
        <Select allowClear placeholder="Type" aria-label="Type" value={kind} onChange={setKind} options={[{ value: 'onboarding', label: 'Onboarding' }, { value: 'offboarding', label: 'Offboarding' }]} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'in_progress', label: 'In progress' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Canceled' }, { value: 'all', label: 'All' }]} />
      </div>
      <DataTable<Run> opens={null} rowKey="id" size="middle" columns={columns} dataSource={shown} pagination={shown.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} locale={{ emptyText: status === 'all' ? 'No checklists' : `No checklists ${status === 'in_progress' ? 'in progress' : status === 'completed' ? 'completed' : 'canceled'}` }} cards={[]} scroll={{ x: 'max-content' }}
        expandable={{ rowExpandable: (r) => r.tasks.length > 0, expandedRowRender: (r) => (
          <DataTable<Task> opens={{ to: (t) => `/o/task/${t.id}` }} rowKey="id" size="small" pagination={false} dataSource={r.tasks} cards={[]} scroll={{ x: 'max-content' }} columns={[
            { title: 'Item', key: 'i', render: (_, t) => <span><Link to={`/o/task/${t.id}`} className="ss-row-link">{t.subject}</Link>{t.access_removal ? <span className="wf-tag-gap"><Status tone="bad">Access removal</Status></span> : null}</span> },
            { title: 'Owner', dataIndex: 'assignee' },
            { title: 'Due date', key: 'd', sorter: (a, b) => String(a.due_date ?? '').localeCompare(String(b.due_date ?? '')), render: (_, t) => (t.due_date && t.due_date < agencyToday() && t.status !== 'done' && t.status !== 'cancelled' ? <span className="wf-late">{formatDate(t.due_date)}</span> : formatDate(t.due_date)) },
            { title: 'Status', key: 's', render: (_, t) => <Status tone={toneOf(TASK_STATUS[t.status]?.color)}>{TASK_STATUS[t.status]?.label ?? t.status.replace(/_/g, ' ')}</Status> },
          ]} />
        ) }} />
    </div>
  );
}

export function StartDialog({ kind, userId: given, onClose, onDone }: { kind?: 'onboarding' | 'offboarding'; userId?: string; onClose: () => void; onDone: () => void }) {
  const { meta } = useMeta();
  const act = useActions();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const directory = useWorkforce<{ people: Person[] }>('directory');
  const templates = useRecords('staff_checklist_template', { filters: [{ field: 'active', op: 'eq', value: true }], sort: [{ field: 'name', dir: 'asc' }], pageSize: 100 });
  const userId = Form.useWatch('userId', form) as string | undefined;
  const templateId = Form.useWatch('templateId', form) as string | undefined;
  const template = templates.data?.records.find((t) => t.id === templateId);
  const offboarding = template?.kind === 'offboarding';
  const warnings = useWorkforce<{ warnings: string[] }>(`staff/${userId}/departure-warnings`, Boolean(offboarding && userId));
  const people = meta.people.filter((p) => p.status === 'active').map((p) => ({ value: p.id, label: p.name }));
  const offered = (templates.data?.records ?? []).filter((t) => !kind || t.kind === kind);
  // One template of the kind that was asked for needs no choice.
  useEffect(() => { if (kind && offered[0] && !form.getFieldValue('templateId')) form.setFieldValue('templateId', offered[0].id); });
  return (
    <Modal open title={kind === 'offboarding' ? 'Start offboarding' : 'Start checklist'} okText={kind === 'offboarding' ? 'Start offboarding' : 'Start checklist'} confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true);
        const ok = await act.save(() => api('/api/workforce/checklists', { json: { userId: v.userId, templateId: v.templateId, anchorDate: v.anchorDate.format('YYYY-MM-DD'), hrUserId: v.hrUserId, itUserId: v.itUserId, takeoverId: v.takeoverId ?? null } }), (r: { tasks: number }) => `Checklist started with ${r.tasks} ${r.tasks === 1 ? 'item' : 'items'}`);
        setBusy(false);
        if (ok) { onDone(); onClose(); }
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ userId: given, anchorDate: kind === 'offboarding' ? undefined : dayjs(agencyToday()), hrUserId: meta.user.id, itUserId: meta.user.id }}>
        <Form.Item name="userId" label="Staff member" hidden={Boolean(given)} rules={[{ required: true, message: 'Staff member is required.' }]}>
          <Select showSearch optionFilterProp="label" loading={directory.isLoading} options={(directory.data?.people ?? []).filter((p) => p.account_status === 'active' && p.status !== 'former').map((p) => ({ value: p.user_id, label: p.name }))} />
        </Form.Item>
        <Form.Item name="templateId" label="Template" rules={[{ required: true, message: 'Template is required.' }]}>
          <Select loading={templates.isLoading} options={offered.map((t) => ({ value: t.id, label: kind ? String(t.name) : `${String(t.name)} · ${t.kind === 'offboarding' ? 'Offboarding' : 'Onboarding'}` }))} notFoundContent="No templates" />
        </Form.Item>
        {offboarding && userId && (
          <div className="ss-gap-bottom">
            {warnings.isLoading ? <Typography.Text type="secondary">Checking what depends on this person</Typography.Text> : warnings.error ? <Notice of={[{ tone: 'bad', title: (warnings.error as Error).message }]} /> : warnings.data?.warnings.length
              ? <Notice of={[{ tone: 'warn', title: 'Before they leave', why: <ul className="wf-org">{warnings.data.warnings.map((w) => <li key={w}>{w}</li>)}</ul> }]} />
              : <Notice of={[{ tone: 'info', title: 'No open work to hand over' }]} />}
          </div>
        )}
        <Form.Item name="anchorDate" label={offboarding ? 'Last day' : 'Start date'} rules={[{ required: true, message: offboarding ? 'Last day is required.' : 'Start date is required.' }]}><DatePicker format={DATE_FORMATS} disabledDate={offboarding ? (day) => day.format('YYYY-MM-DD') < agencyToday() : undefined} /></Form.Item>
        {offboarding && <Form.Item name="takeoverId" label="Takes over the work"><Select allowClear showSearch optionFilterProp="label" options={people.filter((p) => p.value !== userId)} /></Form.Item>}
        <Form.Item name="hrUserId" label="HR owner"><Select showSearch optionFilterProp="label" options={people} /></Form.Item>
        <Form.Item name="itUserId" label="IT owner"><Select showSearch optionFilterProp="label" options={people} /></Form.Item>
      </Form>
    </Modal>
  );
}

function Templates() {
  const { can } = useMeta();
  const refresh = useWorkforceRefresh();
  const pick = usePick();
  const list = useRecords('staff_checklist_template', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 100 });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [steps, setSteps] = useState<RecordRow | null>(null);
  useRefreshOnSave('staff_checklist_template');
  return (
    <Card size="small" title="Checklist templates" extra={can('staff_checklist_template.create') && <Button size="small" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add template</Button>}>
      <Loading query={list} rows={3}>
        {(d) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => can('staff_checklist_template.edit') }} rowKey="id" size="small" dataSource={d.records} pagination={false} locale={{ emptyText: 'No templates' }} cards={[]} scroll={{ x: 'max-content' }} columns={[
            { title: 'Template', dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
            { title: 'Type', key: 'k', render: (_, r) => pick('wf_checklist_kind', r.kind) },
            { title: 'Items', key: 'i', align: 'right', render: (_, r) => (Array.isArray(r.items) ? r.items.length : 0) },
            { title: 'Roles', key: 'r', responsive: ['md'], render: (_, r) => (Array.isArray(r.roles) ? (r.roles as string[]).map((x) => pick('wf_role', x)).join(', ') : '') },
            { title: 'Active', key: 'a', render: (_, r) => (r.active === false ? 'No' : 'Yes') },
            ...(can('staff_checklist_template.edit') ? [{ title: 'Actions', key: 'x', render: (_: unknown, r: RecordRow) => <Space size={4}><Button size="small" onClick={() => setSteps(r)}>Edit items</Button><Button size="small" onClick={() => setEditing(r)}>Edit</Button></Space> }] : []),
          ]} />
        )}
      </Loading>
      <RecordForm object="staff_checklist_template" open={adding || Boolean(editing)} record={editing ?? undefined} onClose={() => { setAdding(false); setEditing(null); }} onSaved={(r) => { refresh(); if (adding) setSteps(r); }} title={editing ? 'Edit template' : 'Add template'} />
      {steps && <StepsDialog template={steps} onClose={() => setSteps(null)} onDone={() => { refresh(); void list.refetch(); }} />}
    </Card>
  );
}

function StepsDialog({ template, onClose, onDone }: { template: RecordRow; onClose: () => void; onDone: () => void }) {
  const act = useActions();
  const [form] = Form.useForm<{ items: Step[] }>();
  const [busy, setBusy] = useState(false);
  const initial = (Array.isArray(template.items) ? (template.items as Step[]) : []).map((s) => ({ ...s }));
  return (
    <Modal open width={760} title={`Items: ${String(template.name)}`} okText="Save items" confirmLoading={busy} onCancel={onClose} destroyOnHidden className="wf-steps-modal"
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true);
        const items = (v.items ?? []).map((s) => ({ title: s.title.trim(), owner: s.owner, due_days: Number(s.due_days) || 0, ...(s.access_removal ? { access_removal: true } : {}), ...(s.details?.trim() ? { details: s.details.trim() } : {}) }));
        const ok = await act.save(() => api(`/api/o/staff_checklist_template/${template.id}`, { method: 'PATCH', json: { items, _version: template.updated_at } }), 'Items saved');
        setBusy(false);
        if (ok) { onDone(); onClose(); }
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ items: initial }}>
        <Form.List name="items">
          {(fields, { add, remove }) => (
            <div className="wf-stack l-flex l-col l-g16">
              {fields.map((field) => (
                <div key={field.key} className="wf-step-row">
                  <Form.Item name={[field.name, 'title']} label="Item" rules={[{ required: true, whitespace: true, message: 'Item is required.' }]} className="wf-step-title"><Input maxLength={200} /></Form.Item>
                  <Form.Item name={[field.name, 'owner']} label="Owner" rules={[{ required: true, message: 'Owner is required.' }]}><Select options={OWNERS} /></Form.Item>
                  <Form.Item name={[field.name, 'due_days']} label="Due offset (days)"><InputNumber min={-365} max={365} /></Form.Item>
                  <Form.Item name={[field.name, 'access_removal']} valuePropName="checked" label="Access removal"><Checkbox /></Form.Item>
                  <Button type="text" aria-label="Remove item" icon={<MinusCircleOutlined />} onClick={() => remove(field.name)} />
                </div>
              ))}
              <Button icon={<Icon name="plus" />} onClick={() => add({ owner: 'hr', due_days: 0 })}>Add item</Button>
            </div>
          )}
        </Form.List>
      </Form>
    </Modal>
  );
}
