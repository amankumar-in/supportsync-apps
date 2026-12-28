// One change of an outside rule, from the source to the agencies: read it, have it confirmed by somebody else, do the work, tell the agencies.
// Precedents: a change in RegScan with its owner and tasks; Linear's issue page.
import { Button, Checkbox, Drawer, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Columns, Facts, Fold, MoreActions, Notice, Nothing, Page, Section, Side, Stages } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { ChangeDrawer } from './RuleChangeForm';
import { StateTag, type Brief } from './rule-change-parts';

interface Task { id: string; kind: string; kindLabel: string; to: string; title: string; ownerId: string | null; owner: string | null; dueOn: string | null; doneAt: string | null; doneBy: string | null }
interface Detail extends Brief { what: string; was: string | null; becomes: string | null; sourceTitle: string; sourceLink: string | null; foundOn: string; foundBy: string; review: 'rules' | 'clinical'; ownerId: string | null; reviewerId: string | null; reviewer: string | null; programs: string[]; plans: string[]; counties: string[]; checkedBy: string | null; checkedAt: string | null; confirmedBy: string | null; confirmedAt: string | null; toldBy: string | null; toldAt: string | null; closedBy: string | null; closedAt: string | null; closedReason: string | null; waiting: { id: string; by: string } | null; today: string; profiles: Array<{ key: string; name: string }>; touched: Array<{ id: string; name: string; unsure: boolean }>; people: Array<{ value: string; label: string }>; kinds: Array<{ value: string; label: string }>; tasks: Task[]; events: Array<{ at: string; by_name: string; what: string }> }
type Open = 'edit' | 'people' | 'checked' | 'not' | { task: Task | null } | null;
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];

export function RuleChangePage() {
  const { id = '' } = useParams(); const root = `/api/console/rule-changes/${id}`; const query = useConsole<Detail>(['rule-changes', id], root); const { data: me } = useOperator(); const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId); const go = useNavigate(); const { save, busy, problem } = useSave(); const [open, setOpen] = useState<Open>(null); const close = () => setOpen(null);
  const post = (path: string, done: string) => void save(`${root}/${path}`, 'POST', {}, done);
  return (
    <Page cards sheet>
      <QueryState query={query}>{(c) => {
        const left = c.tasks.filter((t) => !t.doneAt).length; const past = c.open && c.effectiveOn !== null && c.effectiveOn < c.today; const announce = `/console/announcements?new=1&title=${encodeURIComponent(c.title)}&change=${c.id}`; const at = { found: 0, checking: 1, confirmed: left ? 2 : 3, handed_out: left ? 2 : 4, done: 5, not_for_us: 0 }[c.state];
        // The one solid button is the next step; what is not yet possible is not offered.
        const next = !may || c.waits ? null : c.state === 'found' ? <Button type="primary" onClick={() => setOpen('checked')}>I read the source</Button> : c.state === 'checking' ? <Button data-saves type="primary" loading={busy} onClick={() => post('ask', 'Sent for approval')}>Ask to confirm</Button>
          : c.state === 'confirmed' && c.touched.length ? <><Button data-saves loading={busy} onClick={() => post('told', 'Saved')}>Agencies told</Button><Button type="primary" onClick={() => void go(announce)}>Write announcement</Button></> : c.state === 'confirmed' || c.state === 'handed_out' ? <Button data-saves type="primary" loading={busy} disabled={left > 0} title={left ? `${count(left, 'task')} still open` : undefined} onClick={() => post('done', 'Change done')}>Mark as done</Button> : null;
        const more = may ? c.open ? [{ key: 'edit', label: 'Edit', disabled: c.waits, onClick: () => setOpen('edit') }, ...(c.state === 'checking' ? [{ key: 'read', label: 'Read the source again', disabled: c.waits, onClick: () => setOpen('checked') }] : []), { key: 'not', label: 'Not for us', disabled: c.waits, onClick: () => setOpen('not') }] : [{ key: 'again', label: 'Open again', onClick: () => post('reopen', 'Opened again') }] : [];
        return <>
          <PageHead title={c.title} status={<StateTag c={c} />} back={{ to: '/console/rule-changes', label: 'Rule changes' }} actions={<>{more.length > 0 && <MoreActions items={more} />}{next}</>} />
          <Notice of={[c.waiting && { tone: 'info', title: `${c.waiting.by} asked for approval`, action: <Link to="/console/approvals">Open approvals</Link> }, past && { tone: 'warn', title: `The date passed on ${formatDate(c.effectiveOn)}` }, c.certainty === 'excerpt' && c.open && { tone: 'warn', title: 'Read only in an excerpt', why: 'Open the source and check the text and the date.' }, c.closedReason && { tone: 'info', title: `Not for us: ${c.closedReason}` }]} />
          <Problem error={problem} />
          <Columns side={<>
            <Side title="Who works on it" extra={may && c.open && <Button type="link" size="small" onClick={() => setOpen('people')}>Edit</Button>}><Facts items={[['Checks it', c.owner ?? 'Nobody'], [c.review === 'clinical' ? 'Clinical reviewer' : 'Reviewer', c.reviewer ?? 'Any other Operator']]} /></Side>
            <Side title="Agencies it touches">{c.touched.length ? c.touched.map((a) => <div key={a.id} className="pc-place-line"><Link to={`/console/agencies/${a.id}`}>{a.name}</Link>{a.unsure && <div className="pc-quiet">County not known</div>}</div>) : <p className="pc-quiet">None</p>}</Side>
            {c.events.length > 0 && <Side title="History">{c.events.map((e, i) => <div key={i} className="pc-place-line">{e.what}<div className="pc-quiet">{e.by_name}, {formatDateTime(e.at)}</div></div>)}</Side>}
          </>}>
            {c.state !== 'not_for_us' && <Stages label="Steps" at={at} items={[{ key: 'read', label: 'Source read', note: c.checkedAt ? `${c.checkedBy}, ${formatDate(c.checkedAt)}` : undefined }, { key: 'ok', label: 'Confirmed', note: c.confirmedAt ? `${c.confirmedBy}, ${formatDate(c.confirmedAt)}` : undefined }, { key: 'work', label: 'Tasks', note: left ? `${left} open` : undefined }, { key: 'tell', label: 'Agencies told', note: c.toldAt ? `${c.toldBy}, ${formatDate(c.toldAt)}` : undefined, skipped: c.state === 'done' && !c.toldAt }, { key: 'done', label: 'Done' }]} />}
            <Section title="What changes">
              <p>{c.what}</p>
              <Facts items={[c.was && ['Before', c.was], c.becomes && ['After', c.becomes], ['Takes effect', <>{c.effectiveOn ? formatDate(c.effectiveOn) : 'Not known'}{c.effectiveNote && <div className="pc-quiet">{c.effectiveNote}</div>}</>], ['Source', <>{c.sourceLink ? <a href={c.sourceLink} target="_blank" rel="noopener noreferrer">{c.sourceTitle}</a> : c.sourceTitle}<div className="pc-quiet">{c.publisher}</div></>], ['Touches', c.scope.length ? c.scope.join(', ') : 'All programs, plans and counties'], ['Found', `${formatDate(c.foundOn)}, ${c.foundBy}`]]} />
            </Section>
            <Section title="Tasks" extra={may && c.open && <Button size="small" onClick={() => setOpen({ task: null })}>Add a task</Button>}>
              {c.tasks.length ? <DataTable<Task> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Owner', 'Due']} dataSource={c.tasks} opens={may && c.open ? { run: (t) => setOpen({ task: t }) } : null} columns={[
                { title: 'Task', render: (_, t) => <><strong>{t.title}</strong><div className="pc-quiet">{t.kindLabel}</div></> }, { title: 'Owner', render: (_, t) => t.owner ?? <span className="pc-quiet">Nobody</span> }, { title: 'Due', render: (_, t) => (!t.dueOn ? '' : !t.doneAt && t.dueOn < c.today ? <Status tone="bad">Late since {formatDate(t.dueOn)}</Status> : formatDate(t.dueOn)) },
                { title: 'Where', render: (_, t) => <Link to={t.kind === 'tell' ? announce : t.to}>Open</Link> }, { title: 'Done', render: (_, t) => <Checkbox checked={Boolean(t.doneAt)} disabled={!may || !c.open || busy} aria-label={`Done: ${t.title}`} onChange={(e) => void save(`${root}/tasks/${t.id}/done`, 'POST', { done: e.target.checked }, e.target.checked ? 'Task done' : 'Task opened again')}>{t.doneBy ?? ''}</Checkbox> },
              ]} /> : <Nothing title="No tasks" />}
            </Section>
            {c.profiles.length > 0 && <Fold title="Plans and counties">{c.profiles.map((p) => <div key={p.key}><Link to={`/console/plan-profiles/${p.key}`}>{p.name}</Link></div>)}</Fold>}
          </Columns>
          {open === 'edit' && <ChangeDrawer id={c.id} again={Boolean(c.confirmedAt)} onClose={close} start={{ title: c.title, what: c.what, was: c.was, becomes: c.becomes, publisher: c.publisher, source_title: c.sourceTitle, source_link: c.sourceLink, effective_on: c.effectiveOn, effective_note: c.effectiveNote, certainty: c.certainty, review: c.review, programs: c.programs, plans: c.plans, counties: c.counties }} />}
          {open === 'people' && <PeopleModal c={c} root={root} onClose={close} />}{open === 'checked' && <CheckedModal c={c} root={root} onClose={close} />}{open === 'not' && <NotModal root={root} onClose={close} />}
          {open && typeof open === 'object' && <TaskDrawer c={c} task={open.task} root={root} onClose={close} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

function PeopleModal({ c, root, onClose }: { c: Detail; root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const pick = <Select allowClear showSearch={searchBox(c.people.length)} options={c.people} placeholder="Select" />;
  return <Modal open title="Who works on it" okText="Save people" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} />
    <Form form={form} layout="vertical" initialValues={{ owner_id: c.ownerId, reviewer_id: c.reviewerId }} onFinish={async (v) => { if (await save(`${root}/people`, 'POST', v, 'People saved')) onClose(); }}><Form.Item name="owner_id" label="Checks it">{pick}</Form.Item><Form.Item name="reviewer_id" label={c.review === 'clinical' ? 'Clinical reviewer' : 'Reviewer'} extra="Only this person can confirm it">{pick}</Form.Item></Form></Modal>;
}
function CheckedModal({ c, root, onClose }: { c: Detail; root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="I read the source" okText="Save as read" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} />{c.sourceLink && <p><a href={c.sourceLink} target="_blank" rel="noopener noreferrer">Open the source</a></p>}
    <Form form={form} layout="vertical" initialValues={{ source_title: c.sourceTitle, source_link: c.sourceLink, effective_on: c.effectiveOn, effective_note: c.effectiveNote }} onFinish={async (v) => { if (await save(`${root}/checked`, 'POST', v, 'Source read')) onClose(); }}>
      <Form.Item name="source_title" label="Document" rules={need('Document')}><Input maxLength={300} /></Form.Item><Form.Item name="source_link" label="Link" rules={[{ type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item><Form.Item name="effective_on" label="Takes effect"><DayInput /></Form.Item>
      <Form.Item name="effective_note" label="Note on the date" dependencies={['effective_on']} rules={[({ getFieldValue }) => ({ validator: (_, v) => (v || getFieldValue('effective_on') ? Promise.resolve() : Promise.reject(new Error('Enter the date, or a note why there is none.'))) })]}><Input maxLength={500} /></Form.Item></Form></Modal>;
}
function NotModal({ root, onClose }: { root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return <Modal open title="Not for us" okText="Close change" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} /><Form form={form} layout="vertical" onFinish={async (v) => { if (await save(`${root}/not-for-us`, 'POST', v, 'Change closed')) onClose(); }}><Form.Item name="reason" label="Reason" rules={need('Reason')}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form></Modal>;
}
function TaskDrawer({ c, task, root, onClose }: { c: Detail; task: Task | null; root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return (
    <Drawer open size={640} className="ss-form-drawer" title={task ? 'Edit task' : 'Add a task'} onClose={onClose} extra={task && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(`${root}/tasks/${task.id}`, 'DELETE', undefined, 'Task removed')) onClose(); }}>Remove</Button>} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button data-saves type="primary" loading={busy} onClick={() => form.submit()}>Save task</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={task ? { kind: task.kind, title: task.title, owner_id: task.ownerId, due_on: task.dueOn } : { due_on: c.effectiveOn && c.effectiveOn >= c.today ? c.effectiveOn : null }} onFinish={async (v) => { if (await save(task ? `${root}/tasks/${task.id}` : `${root}/tasks`, task ? 'PUT' : 'POST', v, 'Task saved')) onClose(); }}>
        <Form.Item name="kind" label="Type" rules={need('Type')}><Choose options={c.kinds} /></Form.Item><Form.Item name="title" label="Task" rules={need('Task')}><Input maxLength={200} /></Form.Item>
        <div className="pc-two"><Form.Item name="owner_id" label="Owner"><Select allowClear showSearch={searchBox(c.people.length)} options={c.people} placeholder="Select" /></Form.Item><Form.Item name="due_on" label="Due"><DayInput /></Form.Item></div>
      </Form>
    </Drawer>
  );
}
