// An onboarding plan: stages, their steps, who does each and when it is due (Rocketlane and GuideCX project plans).
// The client and SupportSync see the same plan; SupportSync can also change it.
import { App, Button, Card, Checkbox, Descriptions, Drawer, Form, Input, Modal, Progress, Select, Space, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorText } from '../console/api';
import { formatDate, formatDateTime } from '../lib/format';
import { DataTable } from '../platform/DataTable';
import { HEALTH, STATUS_LABEL, type Note, type ProjectView, type Side, type Task, type TaskStatus } from './types';
import { DayInput } from '../console/DayInput';
import { Section, Status as Tag } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { toneOf } from '../ui/tone';

export interface PlanActions {
  changeTask: (id: string, patch: Record<string, unknown>) => Promise<unknown>;
  addNote: (input: { body: string; taskId?: string | null; internal?: boolean }) => Promise<unknown>;
  addTask?: (input: Record<string, unknown>) => Promise<unknown>;
  removeTask?: (id: string) => Promise<unknown>;
}

const sideName = (side: Side, agency: string) => (side === 'client' ? agency : 'SupportSync');
/** The page a step is done on, so that its button can name it. */
const PAGE: Record<string, string> = { '/setup/agency': 'agency profile', '/o/site': 'sites', '/o/program': 'programs', '/setup/workflows': 'workflows', '/readiness': 'health plans and go-live', '/workforce/staff': 'staff directory', '/setup/roles': 'roles and permissions', '/admin/security': 'security settings', '/o/payer_contract': 'payer contracts', '/o/billing_provider': 'billing providers' };
/** Steps that finish when the work in the product is done cannot be ticked by the client. */
const canTick = (task: Task, side: Side) => (side === 'supportsync' || (task.side === 'client' && (!task.auto_key || task.auto_key === 'members' || task.auto_key.startsWith('setup:'))));

const whoTicks = (task: Task, side: Side) => (canTick(task, side) ? null : task.side === 'supportsync' ? 'Marked done by SupportSync' : 'Marked done when the work is complete');

export function PlanSummary({ view }: { view: ProjectView }) {
  const { project } = view;
  return (
    <Card size="small" className="l-mb12">
      <div className="ob-summary-row">
        <div className="ob-progress"><Typography.Text strong>{project.done} of {project.total} steps done</Typography.Text><Progress percent={project.total ? Math.round((project.done / project.total) * 100) : 0} showInfo={false} aria-label="Steps done" /></div>
        <Descriptions size="small" column={{ xs: 2, sm: 2, lg: 4 }} colon={false} layout="vertical" items={[
          { key: 'h', label: 'Status', children: project.status === 'on_hold' ? <Tag tone="none">On hold</Tag> : <Tag tone={toneOf(HEALTH[project.health].color)}>{HEALTH[project.health].label}</Tag> },
          { key: 't', label: 'Go-live date', children: formatDate(project.target_on) || 'Not set' },
          { key: 'o', label: 'SupportSync contact', children: project.owner_name ?? 'Not assigned' },
          { key: 'l', label: 'Steps past due', children: project.late },
        ]} />
      </div>
    </Card>
  );
}

export function PlanBoard({ view, side, actions, onQuestionnaire, linkFor }: { view: ProjectView; side: Side; actions: PlanActions; onQuestionnaire: () => void; linkFor?: (path: string) => string | null }) {
  const { message } = App.useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [show, setShow] = useState<'all' | Side>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const { project, tasks } = view;
  const stages = [...new Set(tasks.map((t) => t.stage))];
  const locked = project.status === 'complete';
  const run = async (id: string, work: () => Promise<unknown>) => { setBusy(id); try { await work(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  const chosen = tasks.find((t) => t.id === open);
  return (
    <>
      <Space className="ss-gap-bottom" wrap>
        <Select value={show} onChange={setShow} aria-label="Owner" className="ob-owner-filter" options={[{ value: 'all', label: 'All owners' }, { value: 'client', label: project.agency_name }, { value: 'supportsync', label: 'SupportSync' }]} />
      </Space>
      {stages.map((stage) => {
        const all = tasks.filter((t) => t.stage === stage);
        const rows = all.filter((t) => show === 'all' || t.side === show);
        const counted = all.filter((t) => t.status !== 'not_needed');
        if (!rows.length) return null;
        return (
          <Section key={stage}   title={stage} extra={<Typography.Text type="secondary">{counted.filter((t) => t.status === 'done').length} of {counted.length}</Typography.Text>}>
            <DataTable<Task>
              size="small" rowKey="id" dataSource={rows} pagination={false} showHeader={false} tableLayout="fixed" opens={{ run: (t) => setOpen(t.id) }}
              columns={[
                { key: 'tick', width: 44, render: (_, t) => (t.auto_key && t.status === 'done' && t.automatic ? <Icon name="ok" on className="ob-auto-done" label="Done" /> : <Tooltip title={whoTicks(t, side)}><Checkbox checked={t.status === 'done'} disabled={locked || !canTick(t, side) || busy === t.id} aria-label={`Done: ${t.title}`} onChange={(e) => void run(t.id, () => actions.changeTask(t.id, { status: e.target.checked ? 'done' : 'not_started' }))} /></Tooltip>) },
                { key: 'title', render: (_, t) => <span className={t.status === 'done' || t.status === 'not_needed' ? 'ob-title l-mid l-iflex l-wrap l-g8 is-closed' : 'ob-title l-mid l-iflex l-wrap l-g8'}>{t.title}{t.status === 'in_progress' && <Tag tone="info">In progress</Tag>}{t.status === 'not_needed' && <Tag tone="none">Not needed</Tag>}</span> },
                { key: 'who', width: 190, responsive: ['md'], ellipsis: true, render: (_, t) => <Typography.Text type="secondary">{t.assignee_name ?? sideName(t.side, project.agency_name)}</Typography.Text> },
                { key: 'due', width: 118, align: 'right', render: (_, t) => (t.due_on ? <Typography.Text type={t.due_on < project.today && !['done', 'not_needed'].includes(t.status) ? 'danger' : 'secondary'}>{formatDate(t.due_on)}</Typography.Text> : null) },
              ]}
            />
            {actions.addTask && !locked && <Button type="link" size="small" icon={<Icon name="plus" />} onClick={() => setAdding(stage)}>Add step</Button>}
          </Section>
        );
      })}
      {chosen && <TaskDrawer key={chosen.id} task={chosen} view={view} side={side} actions={actions} onClose={() => setOpen(null)} onQuestionnaire={() => { setOpen(null); onQuestionnaire(); }} linkFor={linkFor} />}
      {adding && actions.addTask && <AddTask stage={adding} agency={project.agency_name} onClose={() => setAdding(null)} onAdd={actions.addTask} />}
    </>
  );
}

function AddTask({ stage, agency, onClose, onAdd }: { stage: string; agency: string; onClose: () => void; onAdd: (input: Record<string, unknown>) => Promise<unknown> }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const save = async (v: Record<string, unknown>) => { setBusy(true); try { await onAdd({ stage, ...v, due_on: v.due_on || null }); onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={`Add step to ${stage}`} onCancel={onClose} onOk={() => form.submit()} okText="Add step" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ side: 'client' }} onFinish={(v) => void save(v)}>
        <Form.Item name="title" label="Title" rules={[{ required: true, message: 'Title is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="side" label="Owner"><Select options={[{ value: 'client', label: agency }, { value: 'supportsync', label: 'SupportSync' }]} /></Form.Item>
        <Form.Item name="due_on" label="Due date"><DayInput /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

function TaskDrawer({ task, view, side, actions, onClose, onQuestionnaire, linkFor }: { task: Task; view: ProjectView; side: Side; actions: PlanActions; onClose: () => void; onQuestionnaire: () => void; linkFor?: (path: string) => string | null }) {
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const staff = side === 'supportsync';
  const locked = view.project.status === 'complete';
  const path = task.link && task.link !== 'questionnaire' ? (linkFor ? linkFor(task.link) : task.link) : null;
  const save = async (v: Record<string, unknown>) => { setBusy(true); try { await actions.changeTask(task.id, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : x]))); void message.success('Step saved'); onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const statuses = (staff ? ['not_started', 'in_progress', 'done', 'not_needed'] : canTick(task, side) ? ['not_started', 'in_progress', 'done'] : ['not_started', 'in_progress']) as TaskStatus[];
  const editable = !locked && (staff || task.side === 'client') && !(task.status === 'done' && task.automatic);
  return (
    <Drawer open onClose={onClose} title={task.title} size={520}
      extra={staff && actions.removeTask && !locked ? <Button danger type="text" icon={<Icon name="trash" />} aria-label="Remove step" onClick={() => modal.confirm({ title: 'Remove this step?', okText: 'Remove', okButtonProps: { danger: true }, onOk: async () => { await actions.removeTask!(task.id); onClose(); } })} /> : null}>
      {task.description && <Typography.Paragraph className="l-pre">{task.description}</Typography.Paragraph>}
      {task.link === 'questionnaire' && <Button className="ss-gap-bottom" onClick={onQuestionnaire}>Open questionnaire</Button>}
      {path && !staff && <Link to={path}><Button className="ss-gap-bottom">Open {PAGE[path] ?? 'page'}</Button></Link>}
      <Form form={form} layout="vertical" disabled={!editable} initialValues={{ status: task.status, assignee_name: task.assignee_name ?? '', assignee_email: task.assignee_email ?? '', due_on: task.due_on ?? '', title: task.title, description: task.description ?? '' }} onFinish={(v) => void save(v)}>
        {staff && <Form.Item name="title" label="Title" rules={[{ required: true, message: 'Title is required.' }]}><Input maxLength={200} /></Form.Item>}
        <Form.Item name="status" label="Status"><Select options={[...new Set([...statuses, task.status])].map((s) => ({ value: s, label: STATUS_LABEL[s] }))} /></Form.Item>
        <Form.Item name="assignee_name" label="Assigned to"><Input maxLength={120} placeholder={sideName(task.side, view.project.agency_name)} /></Form.Item>
        <Form.Item name="assignee_email" label="Email for reminders" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input maxLength={200} /></Form.Item>
        {staff ? <Form.Item name="due_on" label="Due date"><DayInput /></Form.Item> : <Form.Item label="Due date">{formatDate(task.due_on) || 'Not set'}</Form.Item>}
        {staff && <Form.Item name="description" label="Description"><Input.TextArea maxLength={2000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
        {task.completed_at && <Typography.Paragraph type="secondary">Done {formatDateTime(task.completed_at)}{task.completed_by ? ` by ${task.completed_by}` : ''}</Typography.Paragraph>}
        {editable && <Button type="primary" htmlType="submit" loading={busy}>Save</Button>}
      </Form>
      <Typography.Title level={5} className="ss-gap-top">Comments</Typography.Title>
      <Comments notes={view.notes.filter((n) => n.task_id === task.id)} staff={staff} onAdd={(body, internal) => actions.addNote({ body, internal, taskId: task.id })} />
    </Drawer>
  );
}

export function Comments({ notes, staff, onAdd }: { notes: Note[]; staff: boolean; onAdd: (body: string, internal: boolean) => Promise<unknown> }) {
  const { message } = App.useApp();
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => { setBusy(true); try { await onAdd(text, internal); setText(''); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="ob-comments">
      <Input.TextArea value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} autoSize={{ minRows: 2, maxRows: 8 }} placeholder="Add a comment" aria-label="Comment" />
      <Space className="l-end ss-full">
        {staff && <Checkbox checked={internal} onChange={(e) => setInternal(e.target.checked)}>SupportSync only</Checkbox>}
        <Button type="primary" disabled={!text.trim()} loading={busy} onClick={() => void send()}>Comment</Button>
      </Space>
      {notes.map((n) => (
        <div key={n.id} className="ob-comment"><Space size={6} wrap><strong>{n.by_name}</strong><Typography.Text type="secondary">{formatDateTime(n.at)}</Typography.Text>{n.internal && <Tag tone="none">SupportSync only</Tag>}</Space><div className="l-any l-pre">{n.body}</div></div>
      ))}
    </div>
  );
}
