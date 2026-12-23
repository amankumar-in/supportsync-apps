// Groups: named lists of members, contacts, leads or organizations, picked or by rules, and what to do with a whole group.
// Precedent: Salesforce list views and campaigns; the reporting workbench of Epic.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { api, ApiError, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { SYSTEM_FIELDS, useMeta } from '../../lib/meta';
import type { FieldDef, Filter, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { FieldValue, recordPath } from '../../platform/FieldValue';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Notice, Page, Status } from '../../ui/Page';
import '../../styles/members.css';

/** What a group can be of. */
export const GROUPED = ['member', 'contact', 'lead', 'organization']; type Of = string;
export interface Group { id: string; name: string; description: string | null; of: Of; kind: 'picked' | 'rules'; shared: boolean; owner: string | null; mine: boolean; members: number; updated_at: string }
const errorText = (e: unknown) => (e instanceof ApiError ? e.fields[0]?.message ?? e.message : 'Something went wrong. Try again.');
export const useGroups = (of?: Of) => useQuery({ queryKey: ['member-groups', 'list', of ?? ''], queryFn: () => act<{ groups: Group[] }>('list_member_groups', of ? { of } : {}).then((r) => r.groups) });
/** The words for what a group is of, in small letters: "3 contacts". */
const useWords = () => { const { object } = useMeta(); return (of: Of, n = 2) => { const d = object(of); return ((n === 1 ? d?.label : d?.plural) ?? 'records').toLowerCase(); }; };

export function GroupsPage() {
  const { can, option, object } = useMeta(); const { data, isLoading, refetch } = useGroups(); const go = useNavigate(); const [making, setMaking] = useState(false); const many = GROUPED.filter((o) => can(`${o}.view`)).length > 1;
  const create = <Button type="primary" icon={<Icon name="plus" />} onClick={() => setMaking(true)}>New group</Button>;
  return (
    <Page>
      <Head title="Groups" actions={data && data.length > 0 && create} />
      {isLoading ? <Skeleton active /> : !data ? <Nothing title="Groups could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : data.length === 0 ? <Nothing title="No groups" action={create} /> : (
        <DataTable<Group> rowKey="id" dataSource={data} opens={{ to: (g) => `/member-groups/${g.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} columns={[
          { title: 'Name', key: 'name', render: (_, g) => <b>{g.name}</b> }, ...(many ? [{ title: 'Of', key: 'of', render: (_: unknown, g: Group) => object(g.of)?.plural, filters: GROUPED.filter((o) => data.some((g) => g.of === o)).map((o) => ({ text: object(o)?.plural ?? o, value: o })), onFilter: (v: unknown, g: Group) => g.of === v }] : []),
          { title: 'Size', key: 'members', align: 'right', render: (_, g) => g.members.toLocaleString('en-US') }, { title: 'Type', key: 'kind', render: (_, g) => option('member_group_kind', g.kind)?.label },
          { title: 'Shared', key: 'shared', render: (_, g) => (g.shared ? 'All staff' : 'Only you') }, { title: 'Owner', key: 'owner', render: (_, g) => (g.mine ? 'You' : g.owner) }, { title: 'Last changed', key: 'updated_at', render: (_, g) => formatDate(g.updated_at) },
        ]} />
      )}
      {making && <GroupDialog onClose={() => setMaking(false)} onSaved={(id) => go(`/member-groups/${id}`)} />}
    </Page>
  );
}

export function GroupDialog({ group, of: given, memberIds, onClose, onSaved }: { group?: RecordRow; /** Set when the records are already chosen. */ of?: Of; memberIds?: string[]; onClose: () => void; onSaved: (id: string) => void }) {
  const { can, object } = useMeta(); const mine = GROUPED.filter((o) => can(`${o}.view`)); const start = String(group?.of_object ?? given ?? mine[0] ?? 'member');
  const [form] = Form.useForm(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const kind = (Form.useWatch('kind', form) as string | undefined) ?? String(group?.kind ?? 'picked'); const of = (Form.useWatch('of', form) as string | undefined) ?? start;
  const [filters, setFilters] = useState<Filter[]>((group?.filters as Filter[] | null) ?? []); const [match, setMatch] = useState<'and' | 'or'>((group?.match as 'and' | 'or' | null) ?? 'and');
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { const r = await act<{ group: { id: string } }>('save_member_group', { ...(group ? { group_id: group.id } : { of }), name: v.name, description: v.description || null, kind: v.kind ?? kind, shared: v.shared === true, match, ...(kind === 'rules' ? { filters: filters.filter(filterIsComplete) } : {}), ...(memberIds ? { member_ids: memberIds } : {}) }); void client.invalidateQueries({ queryKey: ['member-groups'] }); onSaved(r.group.id); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title={group ? 'Edit group' : 'New group'} okText="Save group" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={kind === 'rules' ? 640 : 480} destroyOnHidden>
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Form form={form} layout="vertical" initialValues={{ name: group?.name, description: group?.description, of: start, kind, shared: group?.shared === true }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        {!group && !given && mine.length > 1 && <Form.Item name="of" label="Group of" required><Select options={mine.map((o) => ({ value: o, label: object(o)?.plural }))} onChange={() => setFilters([])} /></Form.Item>}
        {!group && !memberIds && <Form.Item name="kind" label="Type" required><Choose options={[{ value: 'picked', label: 'Picked by hand' }, { value: 'rules', label: 'Rules' }]} /></Form.Item>}
        {kind === 'rules' && <Form.Item label="Rules" required><div className="ss-filters-inline"><FilterBuilder key={of} object={of} filters={filters} match={match} onChange={(f, m) => { setFilters(f); setMatch(m); }} /></div></Form.Item>}
        <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
        <Form.Item name="shared" label="Shared with all staff" valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Adds records chosen elsewhere (a list, a quality measure) to a group, or starts one with them. */
export function AddToGroup({ ids, of = 'member', onClose }: { ids: string[]; of?: Of; onClose: (done: boolean) => void }) {
  const words = useWords(); const { data } = useGroups(of); const { message } = App.useApp(); const client = useQueryClient(); const [picked, setPicked] = useState<string>(); const [making, setMaking] = useState(false); const [busy, setBusy] = useState(false);
  if (making) return <GroupDialog of={of} memberIds={ids} onClose={() => onClose(false)} onSaved={() => { void message.success('Group saved'); onClose(true); }} />;
  const save = async () => { if (!picked) return; setBusy(true); try { const r = await act<{ added: number }>('change_group_members', { group_id: picked, add: ids }); void message.success(`${r.added} added`); void client.invalidateQueries({ queryKey: ['member-groups'] }); onClose(true); } catch (e) { void message.error(errorText(e)); setBusy(false); } }; const mine = (data ?? []).filter((g) => g.kind === 'picked');
  return (
    <Modal open title={`Add ${ids.length} ${words(of, ids.length)} to a group`} okText="Add to group" okButtonProps={{ loading: busy, disabled: !picked }} onOk={() => void save()} onCancel={() => onClose(false)} width={480} destroyOnHidden>
      <Form layout="vertical"><Form.Item label="Group" required><Select showSearch={searchBox(mine.length)} value={picked} onChange={setPicked} options={mine.map((g) => ({ value: g.id, label: g.name }))} notFoundContent="No groups" /></Form.Item><Button icon={<Icon name="plus" />} onClick={() => setMaking(true)}>New group</Button></Form>
    </Modal>
  );
}

const SORT: Record<string, string> = { organization: 'name' };
export function GroupPage() {
  const { id = '' } = useParams(); const { can, meta, object } = useMeta(); const words = useWords(); const { message, modal } = App.useApp(); const client = useQueryClient(); const go = useNavigate(); const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1); const [selected, setSelected] = useState<string[]>([]); const [open, setOpen] = useState<'edit' | 'add' | 'tasks' | 'letters' | 'copy' | null>(null);
  const group = useQuery({ queryKey: ['member-groups', id], queryFn: () => api<RecordRow>(`/api/o/member_group/${id}`) }); const g = group.data; const of = String(g?.of_object ?? 'member'); const def = object(of);
  const filter = [{ field: 'member_group', op: 'in', value: [id] }]; const sort = [{ field: SORT[of] ?? 'last_name', dir: 'asc' }];
  const members = useQuery({ queryKey: ['member-groups', id, 'members', page], enabled: Boolean(g), queryFn: () => api<{ records: RecordRow[]; total: number }>(`/api/o/${of}/query`, { json: { filters: filter, sort, page, pageSize: 25 } }) });
  if (group.error) return <Page><Nothing title={group.error instanceof ApiError && group.error.status === 404 ? 'This group was deleted or is not shared with you' : 'The group could not load'} action={<Button onClick={() => void group.refetch()}>Try again</Button>} /></Page>;
  if (!g || !def) return <Page><Skeleton active /></Page>;
  const mine = g.created_by === meta.user.id || can('setup.customize'); const picked = g.kind === 'picked'; const total = members.data?.total ?? 0; const people = of === 'member';
  const refresh = () => { setOpen(null); setSelected([]); void client.invalidateQueries({ queryKey: ['member-groups'] }); };
  const run = async (work: () => Promise<unknown>, done?: string) => { try { await work(); if (done) void message.success(done); refresh(); } catch (e) { void message.error(errorText(e)); } };
  const items = [
    ...(people && can('task.create') ? [{ key: 'tasks', label: 'Create tasks', onClick: () => setOpen('tasks') }] : []), ...(people && can('document.create') ? [{ key: 'letters', label: 'Create letters', onClick: () => setOpen('letters') }] : []),
    ...(people && can('broadcast.create') ? [{ key: 'message', label: 'Send a message', onClick: () => go(`/messages/broadcasts?group=${id}`) }] : []),
    ...(can('data.export') ? [{ key: 'export', label: 'Export CSV', onClick: () => void download(`/api/o/${of}/export`, { filters: filter, sort }).catch((e: unknown) => message.error(errorText(e))) }] : []),
    { key: 'copy', label: 'Copy', onClick: () => setOpen('copy') },
    ...(mine ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: `Delete ${String(g.name)}?`, content: `The ${words(of)} stay.`, okText: 'Delete group', okButtonProps: { danger: true }, onOk: async () => { await act('delete_member_group', { group_id: id }); void client.invalidateQueries({ queryKey: ['member-groups'] }); go('/member-groups'); } }) }] : []),
  ];
  const shown = def.listColumns.filter((k) => k !== def.nameField && !(def.nameTemplate ?? '').includes(`{${k}}`)).map((k) => def.fields.find((f) => f.key === k) ?? SYSTEM_FIELDS[k]).filter((f): f is FieldDef => Boolean(f)).slice(0, 5);
  const add = mine && picked && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('add')}>{`Add ${words(of)}`}</Button>;
  return (
    <Page>
      <Head title={String(g.name)} status={g.shared === true && <Status tone="none">Shared</Status>} about={g.description ? String(g.description) : undefined} back={{ to: '/member-groups', label: 'Groups' }} actions={<><MoreActions items={items}>{mine && <Button onClick={() => setOpen('edit')}>{picked ? 'Edit' : 'Edit rules'}</Button>}</MoreActions>{total > 0 && add}</>} />
      {selected.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected records"><b>{selected.length} selected</b><Button size="small" onClick={() => void run(() => act('change_group_members', { group_id: id, remove: selected }), 'Removed from the group')}>Remove from group</Button><span className="ss-toolbar-spacer" /><Button size="small" type="text" onClick={() => setSelected([])}>Clear</Button></div>}
      {members.isLoading ? <Skeleton active /> : !members.data ? <Nothing title={errorText(members.error)} action={<Button onClick={() => void members.refetch()}>Try again</Button>} /> : total === 0 ? <Nothing title={`No ${words(of)} in this group`} action={add || undefined} /> : (
        <DataTable<RecordRow> rowKey="id" dataSource={members.data.records} opens={{ to: (r) => recordPath(of, r.id) }} scroll={{ x: 'max-content' }}
          rowSelection={mine && picked ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), preserveSelectedRowKeys: true, getCheckboxProps: (r) => ({ 'aria-label': `Select ${String(r._name ?? '')}` }) as object } : undefined}
          pagination={{ current: page, pageSize: 25, total, showSizeChanger: false, hideOnSinglePage: true, onChange: (n) => setParams(n > 1 ? { page: String(n) } : {}) }}
          columns={[{ title: def.label, key: 'name', render: (_, r) => <b>{String(r._name ?? '')}</b> }, ...shown.map((f) => ({ title: f.label, key: f.key, render: (_: unknown, r: RecordRow) => <FieldValue field={f} record={r} compact /> }))]} />
      )}
      {open === 'edit' && <GroupDialog group={g} onClose={() => setOpen(null)} onSaved={refresh} />}
      {open === 'add' && <PickRecords id={id} of={of} onClose={() => setOpen(null)} onDone={refresh} />}
      {open === 'copy' && <CopyDialog group={g} onClose={() => setOpen(null)} onSaved={(to) => { refresh(); go(`/member-groups/${to}`); }} />}
      {open === 'tasks' && <TasksDialog id={id} total={total} onClose={() => setOpen(null)} />}
      {open === 'letters' && <LettersDialog id={id} total={total} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function PickRecords({ id, of, onClose, onDone }: { id: string; of: Of; onClose: () => void; onDone: () => void }) {
  const words = useWords(); const { object } = useMeta(); const { message } = App.useApp(); const [q, setQ] = useState(''); const [picked, setPicked] = useState<Array<{ value: string; label: string }>>([]); const [busy, setBusy] = useState(false);
  const { data, isFetching } = useQuery({ queryKey: ['group-search', of, q], queryFn: () => api<{ records: RecordRow[] }>(`/api/o/${of}/query`, { json: { q: q || undefined, pageSize: 20, sort: [{ field: SORT[of] ?? 'last_name', dir: 'asc' }] } }) });
  const save = async () => { setBusy(true); try { await act('change_group_members', { group_id: id, add: picked.map((p) => p.value) }); onDone(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title={`Add ${words(of)}`} okText="Add to group" okButtonProps={{ loading: busy, disabled: !picked.length }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Form layout="vertical"><Form.Item label={object(of)?.plural} required><Select mode="multiple" labelInValue autoFocus value={picked} onChange={(v) => setPicked(v)} showSearch={{ filterOption: false, onSearch: setQ }} loading={isFetching} options={(data?.records ?? []).map((m) => ({ value: m.id, label: [m._name, m.number].filter(Boolean).join(', ') }))} notFoundContent={isFetching ? 'Searching…' : 'No matches'} /></Form.Item></Form>
    </Modal>
  );
}
function CopyDialog({ group, onClose, onSaved }: { group: RecordRow; onClose: () => void; onSaved: (id: string) => void }) {
  const { message } = App.useApp(); const [name, setName] = useState(`${String(group.name)} copy`);
  return <Modal open title="Copy group" okText="Copy group" okButtonProps={{ disabled: !name.trim() }} onOk={() => void act<{ group: { id: string } }>('copy_member_group', { group_id: group.id, name }).then((r) => onSaved(r.group.id), (e: unknown) => message.error(errorText(e)))} onCancel={onClose} width={480}><Form layout="vertical"><Form.Item label="Name" required><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Form.Item></Form></Modal>;
}
function TasksDialog({ id, total, onClose }: { id: string; total: number; onClose: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const who = Form.useWatch('who', form);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { const r = await act<{ tasks: number; assigned_to_you: number }>('create_group_tasks', { group_id: id, subject: v.subject, due_date: v.due_date ?? null, assign_to: v.who === 'person' ? v.person : 'care_manager', ...(v.description ? { description: v.description } : {}) }); void message.success(`${r.tasks} tasks created${r.assigned_to_you ? `. ${r.assigned_to_you} without a care manager went to you` : ''}`); onClose(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title={`Create ${total} ${total === 1 ? 'task' : 'tasks'}`} okText={total === 1 ? 'Create task' : 'Create tasks'} okButtonProps={{ loading: busy, disabled: !total }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ who: 'care_manager' }}>
        <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}><Input maxLength={200} autoFocus /></Form.Item>
        <Form.Item name="who" label="Assign to" required><Choose options={[{ value: 'care_manager', label: 'Lead care manager' }, { value: 'person', label: 'One person' }]} /></Form.Item>
        {who === 'person' && <Form.Item name="person" label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>}
        <Form.Item name="due_date" label="Due date"><DateInput /></Form.Item><Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}
interface Letter { member_id: string; name: string; document_id: string | null; missing: string[]; problem: string | null }
function LettersDialog({ id, total, onClose }: { id: string; total: number; onClose: () => void }) {
  const { message } = App.useApp(); const [template, setTemplate] = useState<string>(); const [busy, setBusy] = useState(false); const [made, setMade] = useState<Letter[] | null>(null);
  const run = async () => { if (made) { onClose(); return; } setBusy(true); try { setMade((await act<{ letters: Letter[] }>('create_group_letters', { group_id: id, template_id: template })).letters); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={made ? 'Letters' : `Create ${total} ${total === 1 ? 'letter' : 'letters'}`} okText={made ? 'Close' : total === 1 ? 'Create letter' : 'Create letters'} okButtonProps={{ loading: busy, disabled: !made && (!template || !total) }} cancelButtonProps={{ hidden: Boolean(made) }} onOk={() => void run()} onCancel={onClose} width={made ? 640 : 480} destroyOnHidden>
      {!made ? <Form layout="vertical"><Form.Item label="Letter template" required><LookupInput object="document_template" value={template} onChange={(v) => setTemplate((v as string | null) ?? undefined)} filters={[{ field: 'kind', op: 'ne', value: 'pdf_form' }]} /></Form.Item></Form>
        : <DataTable<Letter> size="small" rowKey="member_id" dataSource={made} opens={{ to: (l) => (l.document_id ? `/documents?doc=${l.document_id}` : `/o/member/${l.member_id}`) }} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Member', render: (_, l) => <b>{l.name}</b> }, { title: 'Letter', render: (_, l) => (l.problem ? <Status tone="bad">Not created</Status> : l.missing.length ? <Status tone="warn">Has blanks</Status> : <Status tone="good">Created</Status>) }, { title: 'Details', render: (_, l) => l.problem ?? l.missing.join(', ') }]} />}
    </Modal>
  );
}
