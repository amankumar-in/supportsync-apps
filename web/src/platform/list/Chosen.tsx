// What can be done with the records chosen in a list, on the page or in the whole list. Every dialog says how many and names the first ones before it
// runs, and what could not be done is listed with its reason and stays chosen (precedents: Salesforce mass edit, HubSpot bulk actions).
import { App, Button, Dropdown, Form, Input, Modal, Segmented, Select } from 'antd';
import { formatNumber } from '../../lib/format';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { bulkActionFor } from '../../modules/registry';
import { api, ApiError, download } from '../../lib/api';
import { act as action } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { restore, useUndo } from '../../lib/undo';
import { useInvalidateRecords } from '../../lib/records';
import type { ObjectDef, Sort } from '../../lib/types';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { DataTable } from '../DataTable';
import { DateInput, FieldInput, UserInput } from '../FieldInput';

/** What a group can be of (modules/members/GroupsPage, loaded only when used). */
export const GROUPED = ['member', 'contact', 'lead', 'organization'];
const AddToGroup = lazy(() => import('../../modules/members/GroupsPage').then((m) => ({ default: m.AddToGroup })));
/** Whom a broadcast can go to from a list. A list of members or leads can be narrowed by diagnosis or plan, and nobody is chosen for a broadcast by that. */
const REACHED = ['contact', 'organization'];
/** Up to this many are changed while the person waits. */
const PART = 200;
interface Result { id: string; ok: boolean; message?: string; name?: string }
type Act = 'delete' | 'update';
export interface ChosenProps { def: ObjectDef; ids: string[]; /** The first names, to show before anything runs. */ names: string[]; columns: string[]; sort: Sort[]; canEdit: boolean; canDelete: boolean; onIds: (ids: string[]) => void; /** Said beside the count when chosen rows are not in sight. */ away?: string; /** Choose all of the list, when it holds more than the page. */ all?: { total: number; busy: boolean; run: () => void } }

const errorText = (e: unknown, otherwise: string) => (e instanceof Error ? e.message : otherwise);
export const words = (def: ObjectDef, n: number) => `${formatNumber(n)} ${(n === 1 ? def.label : def.plural).toLowerCase()}`;
/** Whether tasks can be about records of this type. */
const useTaskable = (object: string) => { const { object: get, can } = useMeta(); return can('task.create') && Boolean(get('task')?.fields.some((f) => f.ref === object && f.key === `${object}_id`)); };
export function useMayChoose(def: ObjectDef): boolean { const { can } = useMeta(); const tasks = useTaskable(def.key); return can('data.bulk_edit') || can(`data.export&${def.key}.export`) || tasks || GROUPED.includes(def.key); }

/** The first of the chosen records by name, and how many more. */
function Which({ names, total }: { names: string[]; total: number }) {
  if (!names.length) return null; const more = total - names.length;
  return <p className="ls-which">{names.join('; ')}{more > 0 && ` and ${formatNumber(more)} more`}</p>;
}

function Problems({ def, act, done, failed, onClose }: { def: ObjectDef; act: Act; done: number; failed: Result[]; onClose: () => void }) {
  const did = act === 'delete' ? 'deleted' : 'updated';
  return (
    <Modal open title={`${words(def, failed.length)} not ${did}`} footer={<Button type="primary" onClick={onClose}>Close</Button>} onCancel={onClose} width={640}>
      {done > 0 && <p className="ls-which">{words(def, done)} {did}</p>}
      <DataTable<Result> opens={null} rowKey="id" size="small" dataSource={failed} pagination={failed.length > 10 ? { pageSize: 10 } : false} columns={[{ title: def.label, render: (_, r) => r.name ?? 'Not available' }, { title: 'Reason', render: (_, r) => r.message }]} />
    </Modal>
  );
}

function BulkEdit({ def, ids, names, run, onClose }: { def: ObjectDef; ids: string[]; names: string[]; run: (patch: Record<string, unknown>) => Promise<void>; onClose: () => void }) {
  const [key, setKey] = useState<string>(); const [value, setValue] = useState<unknown>(null); const [clear, setClear] = useState(false);
  const fields = def.fields.filter((f) => !f.readOnly && !f.sensitive && !f.unique && !['autonumber', 'json'].includes(f.type)); const field = fields.find((f) => f.key === key); const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
  return (
    <Modal open title={`Edit ${words(def, ids.length)}`} onCancel={onClose} onOk={() => field && void run({ [field.key]: clear ? null : value })} okText={clear ? 'Clear field' : 'Save'} okButtonProps={{ disabled: !field || (empty && !clear), danger: clear }} width={480} destroyOnHidden>
      <Which names={names} total={ids.length} />
      <Form layout="vertical">
        <Form.Item label="Field" required><Select showSearch={searchBox(fields.length)} value={key} onChange={(k) => { setKey(k); setValue(null); setClear(false); }} options={fields.map((f) => ({ value: f.key, label: f.label }))} placeholder="Select" /></Form.Item>
        {field && !field.required && <Form.Item label="Change" required><Segmented value={clear ? 'clear' : 'set'} onChange={(v) => setClear(v === 'clear')} options={[{ value: 'set', label: 'New value' }, { value: 'clear', label: 'Clear field' }]} /></Form.Item>}
        {field && !clear && <Form.Item label="New value" required><FieldInput field={field} value={value} onChange={setValue} /></Form.Item>}
      </Form>
    </Modal>
  );
}

function OwnerDialog({ def, ids, names, run, onClose }: { def: ObjectDef; ids: string[]; names: string[]; run: (patch: Record<string, unknown>) => Promise<void>; onClose: () => void }) {
  const [owner, setOwner] = useState<string | null>(null);
  return (
    <Modal open title={`Change owner of ${words(def, ids.length)}`} onCancel={onClose} okText="Save" okButtonProps={{ disabled: !owner }} onOk={() => void run({ owner_id: owner })} width={480} destroyOnHidden>
      <Which names={names} total={ids.length} />
      <Form layout="vertical"><Form.Item label="New owner" required><UserInput value={owner ?? undefined} onChange={(v) => setOwner(v as string | null)} /></Form.Item></Form>
    </Modal>
  );
}

/** One task for each of the records: chosen in a list, or in a group (`save` then does it). */
export function TasksDialog({ total, names = [], owner, save, onClose }: { total: number; names?: string[]; /** What the person whose record it is, is called. */ owner: string; save: (v: { subject: string; due_date: string | null; assign_to: string | null; description?: string }) => Promise<{ tasks: number; assigned_to_you: number }>; onClose: (done: boolean) => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const who = Form.useWatch('who', form);
  const run = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { const r = await save({ subject: v.subject, due_date: v.due ?? null, assign_to: v.who === 'person' ? v.person : null, ...(v.description ? { description: v.description } : {}) }); void message.success(`${r.tasks} ${r.tasks === 1 ? 'task' : 'tasks'} created${r.assigned_to_you ? `. ${r.assigned_to_you} without ${/^[aeiou]/i.test(owner) ? 'an' : 'a'} ${owner.toLowerCase()} went to you` : ''}`); onClose(true); }
    catch (e) { const own = e instanceof ApiError ? e.fields.find((f) => f.path === 'assign_to')?.message : undefined; if (own) form.setFields([{ name: 'person', errors: [own] }]); else void message.error(errorText(e, 'Could not create the tasks.')); setBusy(false); }
  };
  return (
    <Modal open title={`Create ${formatNumber(total)} ${total === 1 ? 'task' : 'tasks'}`} okText={total === 1 ? 'Create task' : 'Create tasks'} okButtonProps={{ loading: busy, disabled: !total }} onOk={() => void run()} onCancel={() => onClose(false)} width={480} destroyOnHidden>
      <Which names={names} total={total} />
      <Form form={form} layout="vertical" initialValues={{ who: 'owner' }}>
        <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}><Input maxLength={200} autoFocus /></Form.Item>
        <Form.Item name="who" label="Assign to" required><Choose options={[{ value: 'owner', label: owner }, { value: 'person', label: 'One person' }]} /></Form.Item>
        {who === 'person' && <Form.Item name="person" label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>}
        <Form.Item name="due" label="Due date"><DateInput /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function Chosen({ def, ids, names, columns, sort, canEdit, canDelete, onIds, all, away }: ChosenProps) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const undo = useUndo(); const client = useQueryClient(); const go = useNavigate(); const invalidate = useInvalidateRecords(); const phone = useSize() === 'phone'; const object = def.key; const tasks = useTaskable(object); const bulk = can('data.bulk_edit');
  const [open, setOpen] = useState<'owner' | 'edit' | 'group' | 'tasks' | null>(null); const [failed, setFailed] = useState<{ act: Act; done: number; list: Result[] } | null>(null); const clear = () => onIds([]);

  const run = async (act: Act, patch?: Record<string, unknown>) => {
    setOpen(null);
    // A large change runs on the server, and the bar above the page says how far it is.
    if (ids.length > PART) {
      try { await action('start_bulk_change', { object, ids, action: act, ...(patch ? { patch } : {}) }); await client.invalidateQueries({ queryKey: ['bulk-changes'] }); clear(); }
      catch (e) { void message.error(errorText(e, 'Could not change the records.')); }
      return;
    }
    let results: Result[]; try { results = (await api<{ results: Result[] }>(`/api/o/${object}/bulk`, { json: { ids, action: act, patch } })).results; } catch (e) { void message.error(errorText(e, 'Could not change the records.')); return; }
    const bad = results.filter((r) => !r.ok); const good = results.filter((r) => r.ok).map((r) => r.id); invalidate(object); onIds(bad.map((r) => r.id));
    if (bad.length) setFailed({ act, done: good.length, list: bad }); const said = `${words(def, good.length)} ${act === 'delete' ? 'deleted' : 'updated'}`;
    if (good.length && act === 'delete') undo(said, () => restore(object, good)); else if (good.length && !bad.length) void message.success(said);
  };
  const remove = () => modal.confirm({ title: `Delete ${words(def, ids.length)}?`, content: <><Which names={names} total={ids.length} />An administrator can restore deleted records.</>, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => { void run('delete'); } });
  const exportAs = (format: 'csv' | 'xlsx' | 'pdf') => void download(`/api/o/${object}/export`, { filters: [{ field: 'id', op: 'in', value: ids }], sort, columns, format }).catch((e: unknown) => message.error(errorText(e, 'Could not export.')));
  const makeTasks = async (v: { assign_to: string | null }) => { const sum = { tasks: 0, assigned_to_you: 0 }; for (let i = 0; i < ids.length; i += PART) { const r = await api<typeof sum>('/api/actions/create_record_tasks', { json: { ...v, object, ids: ids.slice(i, i + PART), assign_to: v.assign_to ?? 'owner' } }); sum.tasks += r.tasks; sum.assigned_to_you += r.assigned_to_you; } invalidate('task'); return sum; };

  const own = bulkActionFor(object)?.({ ids, done: clear });
  const items: Array<{ key: string; label: string; icon: ReactNode; danger?: boolean; onClick: () => void } | false> = [
    bulk && canEdit && { key: 'edit', label: 'Edit field', icon: <Icon name="edit" />, onClick: () => setOpen('edit') },
    bulk && canEdit && { key: 'owner', label: 'Change owner', icon: <Icon name="swap" />, onClick: () => setOpen('owner') },
    tasks && { key: 'tasks', label: 'Create tasks', icon: <Icon name="tasks" />, onClick: () => setOpen('tasks') },
    GROUPED.includes(object) && { key: 'group', label: 'Add to group', icon: <Icon name="members" />, onClick: () => setOpen('group') },
    REACHED.includes(object) && can('broadcast.create') && { key: 'message', label: 'Send broadcast', icon: <Icon name="mail" />, onClick: () => void go('/messages/broadcasts?new=1', { state: { people: { object, ids } } }) },
    bulk && canDelete && { key: 'delete', label: 'Delete', icon: <Icon name="trash" />, danger: true, onClick: remove },
  ];
  const shown = items.filter((x) => x !== false); const files = can(`data.export&${def.key}.export`) ? [{ key: 'csv', label: 'Export CSV', onClick: () => exportAs('csv') }, { key: 'xlsx', label: 'Export Excel', onClick: () => exportAs('xlsx') }, { key: 'pdf', label: 'Export PDF', onClick: () => exportAs('pdf') }] : [];
  // One line: the few daily steps in words; the rest, the files and Delete under the dots.
  // On a phone the daily step leads, and what else chooses or changes rows is under the dots.
  const daily = phone ? [...shown.filter((x) => x.key === 'tasks'), ...shown.filter((x) => x.key !== 'tasks')] : shown;
  const front = daily.filter((x) => !x.danger).slice(0, phone ? 2 : 3); const rest = [...(phone && all ? [{ key: 'all', label: `Select all ${formatNumber(all.total)}`, danger: false, icon: <Icon name="check" />, onClick: all.run }] : []), ...daily.filter((x) => !front.includes(x))];
  return (
    <>
      <div className="ss-bulk-bar" role="region" aria-label="Actions for selected records">
        <b aria-live="polite">{formatNumber(ids.length)} selected{away ? <small> {away}</small> : null}</b>
        <Button className="ss-clear" size="small" type="text" onClick={clear}>Clear</Button>
        {!phone && all && <Button size="small" type="link" loading={all.busy} onClick={all.run}>Select all {formatNumber(all.total)}</Button>}
        {front.map((x) => <Button key={x.key} size="small" type="text" icon={x.icon} onClick={x.onClick}>{x.label}</Button>)}
        {!phone && own}
        {(rest.length > 0 || files.length > 0) && <Dropdown classNames={{ root: 'ss-sheet' }} trigger={['click']} menu={{ items: [...rest.filter((x) => !x.danger), ...files, ...rest.filter((x) => x.danger)] }}><Button size="small" type="text" icon={<Icon name="more" />} aria-label="More steps" /></Dropdown>}
      </div>
      {open === 'edit' && <BulkEdit def={def} ids={ids} names={names} run={(patch) => run('update', patch)} onClose={() => setOpen(null)} />}
      {open === 'owner' && <OwnerDialog def={def} ids={ids} names={names} run={(patch) => run('update', patch)} onClose={() => setOpen(null)} />}
      {open === 'group' && <Suspense fallback={null}><AddToGroup of={object} ids={ids} onClose={(done) => { setOpen(null); if (done) clear(); }} /></Suspense>}
      {open === 'tasks' && <TasksDialog total={ids.length} names={names} owner={object === 'member' ? 'Lead care manager' : 'Owner'} save={makeTasks} onClose={(done) => { setOpen(null); if (done) clear(); }} />}
      {failed && <Problems def={def} act={failed.act} done={failed.done} failed={failed.list} onClose={() => setFailed(null)} />}
    </>
  );
}
