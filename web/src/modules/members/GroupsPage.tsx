// Member groups: named lists of members, picked or by rules, and what to do with a whole group.
// Precedent: Salesforce list views and campaigns; the reporting workbench of Epic.
import { DownOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Radio, Select, Switch, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, download } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Filter, RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { FilterBuilder, filterIsComplete } from '../../platform/FilterBuilder';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import '../../styles/members.css';
import { Back } from '../../ui/Page';

export interface Group { id: string; name: string; description: string | null; kind: 'picked' | 'rules'; shared: boolean; owner: string | null; mine: boolean; members: number; updated_at: string }
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
export const useGroups = (enabled = true) => useQuery({ queryKey: ['member-groups'], enabled, queryFn: () => act<{ groups: Group[] }>('list_member_groups', {}).then((r) => r.groups) });

export function GroupsPage() {
  const { data, isLoading, error, refetch } = useGroups(); const go = useNavigate(); const [making, setMaking] = useState(false);
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Member groups</Typography.Title><Button type="primary" icon={<PlusOutlined />} onClick={() => setMaking(true)}>New group</Button></header>
      <DataTable<Group> rowKey="id" loading={isLoading} dataSource={data ?? []} opens={{ to: (g) => `/member-groups/${g.id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No member groups' }} columns={[
        { title: 'Name', render: (_, g) => <strong>{g.name}</strong> }, { title: 'Members', align: 'right', dataIndex: 'members', width: 110 }, { title: 'Type', render: (_, g) => (g.kind === 'rules' ? 'Rules' : 'Picked members') },
        { title: 'Shared', render: (_, g) => (g.shared ? 'All staff' : 'Only you') }, { title: 'Owner', render: (_, g) => (g.mine ? 'You' : g.owner) }, { title: 'Updated', render: (_, g) => formatDate(g.updated_at) },
      ]} />
      {making && <GroupDialog onClose={() => setMaking(false)} onSaved={(id) => go(`/member-groups/${id}`)} />}
    </div>
  );
}

export function GroupDialog({ group, memberIds, onClose, onSaved }: { group?: RecordRow; memberIds?: string[]; onClose: () => void; onSaved: (id: string) => void }) {
  const [form] = Form.useForm(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const kind = (Form.useWatch('kind', form) as string | undefined) ?? String(group?.kind ?? 'picked');
  const [filters, setFilters] = useState<Filter[]>((group?.filters as Filter[] | null) ?? []); const [match, setMatch] = useState<'and' | 'or'>((group?.match as 'and' | 'or' | null) ?? 'and');
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null);
    try { const r = await act<{ group: { id: string } }>('save_member_group', { ...(group ? { group_id: group.id } : {}), name: v.name, description: v.description || null, kind: v.kind ?? kind, shared: v.shared === true, match, ...(kind === 'rules' ? { filters: filters.filter(filterIsComplete) } : {}), ...(memberIds ? { member_ids: memberIds } : {}) }); void client.invalidateQueries({ queryKey: ['member-groups'] }); onSaved(r.group.id); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  };
  return (
    <Modal open title={group ? 'Edit group' : 'New group'} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={kind === 'rules' ? 760 : 480} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ name: group?.name, description: group?.description, kind, shared: group?.shared === true }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        {!group && !memberIds && <Form.Item name="kind" label="Members"><Radio.Group optionType="button" options={[{ value: 'picked', label: 'Pick members' }, { value: 'rules', label: 'Use rules' }]} /></Form.Item>}
        {kind === 'rules' && <Form.Item label="Rules"><div className="ss-filters-inline"><FilterBuilder object="member" filters={filters} match={match} onChange={(f, m) => { setFilters(f); setMatch(m); }} /></div></Form.Item>}
        <Form.Item name="description" label="Description"><Input.TextArea rows={2} maxLength={500} /></Form.Item>
        <Form.Item name="shared" label="Shared with all staff" valuePropName="checked"><Switch /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Adds members chosen elsewhere (the member list, a quality measure) to a group, or starts one with them. */
export function AddToGroup({ ids, onClose }: { ids: string[]; onClose: (done: boolean) => void }) {
  const { data } = useGroups(); const { message } = App.useApp(); const client = useQueryClient(); const [picked, setPicked] = useState<string>(); const [making, setMaking] = useState(false); const [busy, setBusy] = useState(false);
  if (making) return <GroupDialog memberIds={ids} onClose={() => onClose(false)} onSaved={() => { void message.success('Group saved'); onClose(true); }} />;
  const save = async () => { if (!picked) return; setBusy(true); try { const r = await act<{ added: number }>('change_group_members', { group_id: picked, add: ids }); void message.success(`${r.added} added`); void client.invalidateQueries({ queryKey: ['member-groups'] }); onClose(true); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title={`Add ${ids.length} ${ids.length === 1 ? 'member' : 'members'} to a group`} okText="Add" okButtonProps={{ loading: busy, disabled: !picked }} onOk={() => void save()} onCancel={() => onClose(false)} width={440} destroyOnHidden>
      <Form layout="vertical"><Form.Item label="Group"><Select showSearch={{ optionFilterProp: 'label' }} value={picked} onChange={setPicked} options={(data ?? []).filter((g) => g.kind === 'picked').map((g) => ({ value: g.id, label: g.name }))} notFoundContent="No member groups" /></Form.Item><Button icon={<PlusOutlined />} onClick={() => setMaking(true)}>New group</Button></Form>
    </Modal>
  );
}

export function GroupPage() {
  const { id = '' } = useParams(); const { can, meta, personName, option } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const go = useNavigate(); const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 1); const [selected, setSelected] = useState<string[]>([]); const [open, setOpen] = useState<'edit' | 'add' | 'tasks' | 'letters' | 'copy' | null>(null);
  const group = useQuery({ queryKey: ['member-groups', id], queryFn: () => api<RecordRow>(`/api/o/member_group/${id}`) });
  const filter = [{ field: 'member_group', op: 'in', value: [id] }]; const sort = [{ field: 'last_name', dir: 'asc' }];
  const members = useQuery({ queryKey: ['member-groups', id, 'members', page], queryFn: () => api<{ records: RecordRow[]; total: number }>('/api/o/member/query', { json: { filters: filter, sort, page, pageSize: 25 } }) });
  if (group.error) return <LoadError page error={group.error} onRetry={() => void group.refetch()} />;
  const g = group.data; if (!g) return <div className="ss-page" aria-busy="true" />;
  const mine = g.created_by === meta.user.id || can('setup.customize'); const picked = g.kind === 'picked';
  const refresh = () => { setOpen(null); setSelected([]); void client.invalidateQueries({ queryKey: ['member-groups'] }); };
  const run = async (work: () => Promise<unknown>, done?: string) => { try { await work(); if (done) void message.success(done); refresh(); } catch (e) { void message.error(errorText(e)); } };
  const items = [
    ...(can('task.create') ? [{ key: 'tasks', label: 'Create tasks', onClick: () => setOpen('tasks') }] : []), ...(can('document.create') ? [{ key: 'letters', label: 'Create letters', onClick: () => setOpen('letters') }] : []),
    ...(can('broadcast.create') ? [{ key: 'message', label: 'Send a message', onClick: () => go(`/messages/broadcasts?group=${id}`) }] : []),
    ...(can('data.export') ? [{ key: 'export', label: 'Export CSV', onClick: () => void download('/api/o/member/export', { filters: filter, sort }).catch((e: unknown) => message.error(errorText(e))) }] : []),
    { type: 'divider' as const }, { key: 'copy', label: 'Copy', onClick: () => setOpen('copy') },
    ...(mine ? [{ key: 'delete', label: 'Delete', danger: true, onClick: () => modal.confirm({ title: `Delete ${String(g.name)}?`, content: 'The members stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await act('delete_member_group', { group_id: id }); void client.invalidateQueries({ queryKey: ['member-groups'] }); go('/member-groups'); } }) }] : []),
  ];
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Back to="/member-groups" label="Member groups" /><Typography.Title level={3} className="ss-page-title">{String(g.name)}</Typography.Title>{Boolean(g.description) && <Typography.Text type="secondary">{String(g.description)}</Typography.Text>}</div>
        <div className="ss-record-actions"><Dropdown trigger={['click']} menu={{ items }}><Button>More <DownOutlined /></Button></Dropdown>{mine && <Button onClick={() => setOpen('edit')}>{picked ? 'Edit' : 'Edit rules'}</Button>}{mine && picked && <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen('add')}>Add members</Button>}</div>
      </header>
      {selected.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected members"><strong>{selected.length} selected</strong><Button size="small" onClick={() => void run(() => act('change_group_members', { group_id: id, remove: selected }), 'Removed from the group')}>Remove from group</Button></div>}
      <DataTable<RecordRow> rowKey="id" loading={members.isLoading} dataSource={members.data?.records ?? []} opens={{ to: (m) => `/o/member/${m.id}` }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No members' }}
        rowSelection={mine && picked ? { selectedRowKeys: selected, onChange: (keys) => setSelected(keys as string[]), preserveSelectedRowKeys: true } : undefined}
        pagination={{ current: page, pageSize: 25, total: members.data?.total ?? 0, showSizeChanger: false, hideOnSinglePage: true, onChange: (n) => setParams(n > 1 ? { page: String(n) } : {}) }} columns={[
          { title: 'Member', render: (_, m) => <strong>{String(m._name ?? '')}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Date of birth', render: (_, m) => formatDate(m.date_of_birth) }, { title: 'Status', render: (_, m) => { const o = option('member_status', m.status); return <Tag color={o?.color === 'default' ? undefined : o?.color}>{o?.label ?? String(m.status)}</Tag>; } }, { title: 'Lead care manager', render: (_, m) => (m.care_manager_id ? personName(m.care_manager_id) : '') },
        ]} />
      {open === 'edit' && <GroupDialog group={g} onClose={() => setOpen(null)} onSaved={refresh} />}
      {open === 'add' && <PickMembers id={id} onClose={() => setOpen(null)} onDone={refresh} />}
      {open === 'copy' && <CopyDialog group={g} onClose={() => setOpen(null)} onSaved={(to) => { refresh(); go(`/member-groups/${to}`); }} />}
      {open === 'tasks' && <TasksDialog id={id} total={members.data?.total ?? 0} onClose={() => setOpen(null)} />}
      {open === 'letters' && <LettersDialog id={id} total={members.data?.total ?? 0} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PickMembers({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp(); const [q, setQ] = useState(''); const [picked, setPicked] = useState<Array<{ value: string; label: string }>>([]); const [busy, setBusy] = useState(false);
  const { data, isFetching } = useQuery({ queryKey: ['member-search', q], queryFn: () => api<{ records: RecordRow[] }>('/api/o/member/query', { json: { q: q || undefined, pageSize: 20, sort: [{ field: 'last_name', dir: 'asc' }] } }) });
  const save = async () => { setBusy(true); try { await act('change_group_members', { group_id: id, add: picked.map((p) => p.value) }); onDone(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title="Add members" okText="Add" okButtonProps={{ loading: busy, disabled: !picked.length }} onOk={() => void save()} onCancel={onClose} width={520} destroyOnHidden>
      <Form layout="vertical"><Form.Item label="Members"><Select mode="multiple" labelInValue autoFocus value={picked} onChange={(v) => setPicked(v)} showSearch={{ filterOption: false, onSearch: setQ }} loading={isFetching} options={(data?.records ?? []).map((m) => ({ value: m.id, label: `${String(m._name)}, ${String(m.number)}` }))} notFoundContent="No members" /></Form.Item></Form>
    </Modal>
  );
}
function CopyDialog({ group, onClose, onSaved }: { group: RecordRow; onClose: () => void; onSaved: (id: string) => void }) {
  const { message } = App.useApp(); const [name, setName] = useState(`${String(group.name)} copy`);
  return <Modal open title="Copy group" okText="Copy" okButtonProps={{ disabled: !name.trim() }} onOk={() => void act<{ group: { id: string } }>('copy_member_group', { group_id: group.id, name }).then((r) => onSaved(r.group.id), (e: unknown) => message.error(errorText(e)))} onCancel={onClose} width={440}><Form layout="vertical"><Form.Item label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Form.Item></Form></Modal>;
}
function TasksDialog({ id, total, onClose }: { id: string; total: number; onClose: () => void }) {
  const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const who = Form.useWatch('who', form);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { const r = await act<{ tasks: number; assigned_to_you: number }>('create_group_tasks', { group_id: id, subject: v.subject, due_date: v.due_date ?? null, assign_to: v.who === 'person' ? v.person : 'care_manager', ...(v.description ? { description: v.description } : {}) }); void message.success(`${r.tasks} tasks created${r.assigned_to_you ? `. ${r.assigned_to_you} without a care manager went to you` : ''}`); onClose(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title={`Create ${total} ${total === 1 ? 'task' : 'tasks'}`} okText="Create" okButtonProps={{ loading: busy, disabled: !total }} onOk={() => void save()} onCancel={onClose} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ who: 'care_manager' }}>
        <Form.Item name="subject" label="Subject" rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}><Input maxLength={200} autoFocus /></Form.Item>
        <Form.Item name="who" label="Assign to"><Radio.Group optionType="button" options={[{ value: 'care_manager', label: 'Lead care manager' }, { value: 'person', label: 'One person' }]} /></Form.Item>
        {who === 'person' && <Form.Item name="person" label="Person" rules={[{ required: true, message: 'Person is required.' }]}><UserInput /></Form.Item>}
        <Form.Item name="due_date" label="Due date"><DateInput /></Form.Item><Form.Item name="description" label="Description"><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
      </Form>
    </Modal>
  );
}
interface Letter { member_id: string; name: string; document_id: string | null; missing: string[]; problem: string | null }
function LettersDialog({ id, total, onClose }: { id: string; total: number; onClose: () => void }) {
  const { message } = App.useApp(); const [template, setTemplate] = useState<string>(); const [busy, setBusy] = useState(false); const [made, setMade] = useState<Letter[] | null>(null);
  const run = async () => { if (made) { onClose(); return; } setBusy(true); try { setMade((await act<{ letters: Letter[] }>('create_group_letters', { group_id: id, template_id: template })).letters); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title={made ? 'Letters' : `Create ${total} ${total === 1 ? 'letter' : 'letters'}`} okText={made ? 'Done' : 'Create'} okButtonProps={{ loading: busy, disabled: !made && (!template || !total) }} cancelButtonProps={{ hidden: Boolean(made) }} onOk={() => void run()} onCancel={onClose} width={made ? 720 : 440} destroyOnHidden>
      {!made ? <Form layout="vertical"><Form.Item label="Letter template"><LookupInput object="document_template" value={template} onChange={(v) => setTemplate((v as string | null) ?? undefined)} filters={[{ field: 'kind', op: 'ne', value: 'pdf_form' }]} /></Form.Item></Form>
        : <DataTable<Letter> size="small" rowKey="member_id" dataSource={made} opens={{ to: (l) => (l.document_id ? `/documents?doc=${l.document_id}` : `/o/member/${l.member_id}`) }} pagination={{ pageSize: 10, hideOnSinglePage: true }} columns={[{ title: 'Member', render: (_, l) => <strong>{l.name}</strong> }, { title: 'Letter', render: (_, l) => (l.problem ? <Tag color="red">Not created</Tag> : l.missing.length ? <Tag color="gold">Has blanks</Tag> : <Tag color="green">Created</Tag>) }, { title: 'Details', render: (_, l) => l.problem ?? l.missing.join(', ') }]} />}
    </Modal>
  );
}
