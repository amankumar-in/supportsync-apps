// The dialogs of the Reports page: settings, sharing outside, ready-made reports, folders, a new dashboard or pack.
import { App, Button, Drawer, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Status } from '../../ui/Page';
import { useFilterOptions, type Folder, type FolderLevel, type ReportSummary, type ReportsHome } from './api';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const stepsOf = (text: string) => text.split(/[\s,;]+/).filter(Boolean).map(Number);

/** Saves, says so and closes; a refusal leaves the dialog open with what was typed. */
function useSave(onClose: () => void) {
  const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false);
  const save = async (work: () => Promise<unknown>, done: string) => { setBusy(true); try { await work(); void message.success(done); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  return { busy, save };
}

export function SettingsDialog({ open, home, onClose }: { open: boolean; home: ReportsHome; onClose: () => void }) {
  const [form] = Form.useForm(); const { busy, save } = useSave(onClose); const s = home.settings;
  return (
    <Modal open={open} title="Report settings" width={480} onCancel={onClose} onOk={() => form.submit()} okText="Save settings" confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ ...s, agingDays: s.agingDays.join(', ') }} onFinish={(v: { fiscalStart: number; suppressThreshold: number; agingDays: string }) => void save(() => api('/api/reports/settings', { method: 'PUT', json: { fiscalStart: v.fiscalStart, suppressThreshold: v.suppressThreshold, agingDays: stepsOf(v.agingDays) } }), 'Report settings saved')}>
        <Form.Item name="fiscalStart" label="Fiscal year starts in" rules={[{ required: true, message: 'Fiscal year start is required.' }]}><Select showSearch={searchBox(12)} options={MONTHS.map((label, i) => ({ value: i + 1, label }))} /></Form.Item>
        <Form.Item name="suppressThreshold" label="Smallest number shown to people outside the case team" rules={[{ required: true, message: 'Smallest number is required.' }]} extra={`At least ${s.minSuppressThreshold}. Source: ${s.thresholdSource}.`}><InputNumber min={s.minSuppressThreshold} max={1000} precision={0} /></Form.Item>
        <Form.Item name="agingDays" label="Aging ranges end after (days)" rules={[{ required: true, message: 'Aging ranges are required.' }, { validator: async (_, v: string) => { const d = stepsOf(v ?? ''); if (v && (d.length > 8 || d.some((x, k) => !Number.isInteger(x) || x <= (d[k - 1] ?? 0) || x > 3650))) throw new Error('Enter up to eight whole numbers from the smallest to the largest, such as 30, 60, 90, 120.'); } }]}><Input /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Which roles see a report on their short list. */
export function UsualDialog({ report, home, onClose }: { report: ReportSummary | null; home: ReportsHome; onClose: () => void }) {
  const [form] = Form.useForm(); const { busy, save } = useSave(onClose); const roles = home.roles.map((r) => ({ value: r.key, label: r.name }));
  return (
    <Modal open={Boolean(report)} title={report?.name} width={480} onCancel={onClose} onOk={() => form.submit()} okText="Save roles" confirmLoading={busy} destroyOnHidden>
      {report && <Form form={form} layout="vertical" initialValues={{ roles: report.usual_roles.filter((r) => roles.some((x) => x.value === r)) }} onFinish={(v: { roles?: string[] }) => void save(() => act('set_report_usual_roles', { id: report.id, roles: v.roles ?? [] }), 'Roles saved')}>
        <Form.Item name="roles" label="Usual for roles"><Select mode="multiple" options={roles} showSearch={searchBox(roles.length)} placeholder="No role" /></Form.Item>
      </Form>}
    </Modal>
  );
}

const METHODS = [
  { value: 'small_numbers', label: 'Small numbers left out', note: 'State guidelines for public totals' },
  { value: 'expert', label: 'Expert determination', note: '45 CFR 164.514(b)(1)' },
  { value: 'safe_harbor', label: 'Identifiers removed', note: '45 CFR 164.514(b)(2)' },
];
export function OutsideDialog({ open, home, onClose }: { open: boolean; home: ReportsHome; onClose: () => void }) {
  const [form] = Form.useForm(); const { busy, save } = useSave(onClose); const { modal } = App.useApp(); const now = home.settings.outside;
  const record = (v: { approved_by: string; approved_on: string; method: string; note?: string }) => save(() => act('record_outside_sharing_approval', { approved_by: v.approved_by, approved_on: v.approved_on, method: v.method, note: v.note ?? '' }), 'Approval recorded');
  return (
    <Modal open={open} title="Sharing outside the agency" width={640} onCancel={onClose} destroyOnHidden footer={<div className="rp-foot">{now ? <Button danger type="text" onClick={() => void modal.confirm({ title: 'Take back the approval?', content: 'No report can be released outside until a new one is recorded. Copies already released stay on file.', okText: 'Take back approval', okButtonProps: { danger: true }, onOk: () => save(() => act('record_outside_sharing_approval', { approved_by: '', approved_on: null, method: now.method, note: '' }), 'Approval taken back') })}>Take back approval</Button> : <span />}<Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save approval</Button></div>}>
      <p className="rp-means">A report leaves the agency only under a written approval by the agency.{now && <> Recorded by {now.recorded_by} on {formatDate(now.recorded_at)}.</>}</p>
      <Form form={form} layout="vertical" initialValues={now ? { ...now } : { method: 'small_numbers' }} onFinish={(v) => void record(v)}>
        <Form.Item name="approved_by" label="Signed by" rules={[{ required: true, whitespace: true, message: 'Signed by is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="approved_on" label="Approval date" rules={[{ required: true, message: 'Approval date is required.' }]}><DateInput disabledDate={(d) => d.format('YYYY-MM-DD') > agencyToday()} /></Form.Item>
        <Form.Item name="method" label="How people are protected" rules={[{ required: true, message: 'How people are protected is required.' }]}><Choose options={METHODS} /></Form.Item>
        <Form.Item name="note" label="Where the signed document is kept"><Input maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}

interface LibraryRow { key: string; name: string; description: string; folder?: string; installed: boolean; available?: boolean; views?: string[] }
export function LibraryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const library = useQuery({ queryKey: ['reports', 'library'], queryFn: () => api<{ reports: LibraryRow[]; packs: LibraryRow[]; dashboards: LibraryRow[] }>('/api/reports/library'), enabled: open });
  const all = [...(library.data?.reports ?? []).map((r) => ({ ...r, group: r.folder! })), ...(library.data?.dashboards ?? []).map((r) => ({ ...r, group: 'Dashboards' })), ...(library.data?.packs ?? []).map((r) => ({ ...r, group: 'Report packs' }))];
  const missing = all.filter((r) => !r.installed);
  const add = async (keys?: string[]) => { setBusy(true); try { await api('/api/reports/library/install', { json: { keys } }); void message.success(keys ? 'Added' : 'Missing reports added'); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { void message.error((error as Error).message); } finally { setBusy(false); } };
  return (
    <Modal open={open} title="Ready-made reports" width={960} onCancel={onClose} destroyOnHidden footer={<><Button onClick={onClose}>Close</Button>{missing.length > 1 && <Button type="primary" loading={busy} onClick={() => void add()}>Add {missing.length} missing</Button>}</>}>
      <div className="ss-list-toolbar"><Input.Search className="ss-list-search" allowClear placeholder="Search" aria-label="Search ready-made reports" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <DataTable opens={null} rowKey="key" size="small" loading={library.isLoading} dataSource={all.filter((r) => `${r.name} ${r.group} ${r.description} ${('views' in r && r.views ? r.views : []).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))} pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }} locale={{ emptyText: 'No results' }}
        columns={[
          { title: 'Name', key: 'n', render: (_, r) => <div className="rp-name"><b>{r.name}</b><small>{r.description}</small></div> },
          { title: 'Folder', dataIndex: 'group', width: 180 },
          { title: '', key: 's', width: 140, align: 'right', render: (_, r) => (r.installed ? (r.available === false ? <Status tone="none">Area is off</Status> : <Status tone="none">In use</Status>) : <Button size="small" loading={busy} onClick={() => void add([r.key])}>Add</Button>) },
        ]} />
    </Modal>
  );
}

export function FoldersDialog({ open, home, onClose }: { open: boolean; home: ReportsHome; onClose: () => void }) {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [fresh, setFresh] = useState(''); const [access, setAccess] = useState<Folder | null>(null);
  const run = async (work: () => Promise<unknown>, done: string) => { try { await work(); void message.success(done); await client.invalidateQueries({ queryKey: ['reports'] }); return true; } catch (error) { void message.error((error as Error).message); return false; } };
  const holds = (id: string) => home.reports.filter((r) => r.folder_id === id).length + home.dashboards.filter((d) => d.folder_id === id).length;
  const rename = (id: string, was: string, name: string) => { if (name.trim() && name.trim() !== was) void run(() => api(`/api/reports/folders/${id}`, { method: 'PATCH', json: { name: name.trim() } }), 'Folder renamed'); };
  const add = async () => { if (fresh.trim() && await run(() => api('/api/reports/folders', { json: { name: fresh.trim() } }), 'Folder added')) setFresh(''); };
  return (
    <><Modal open={open && !access} title="Folders" width={640} onCancel={onClose} destroyOnHidden footer={<Button onClick={onClose}>Close</Button>}>
      <ul className="rp-folders">
        {home.folders.filter((f) => !f.private).map((f) => (
          <li key={`${f.id}:${f.name}`}>
            <Input defaultValue={f.name} maxLength={80} disabled={f.level !== 'manage'} aria-label={`Name of folder ${f.name}`} onBlur={(e) => rename(f.id, f.name, e.target.value)} onPressEnter={(e) => e.currentTarget.blur()} />
            <span>{holds(f.id)}</span>
            <Button disabled={f.level !== 'manage'} aria-label={`Access to ${f.name}`} onClick={() => setAccess(f)}>{f.limited ? 'Limited' : 'Everyone'}</Button>
            <Button type="text" icon={<Icon name="trash" />} disabled={f.level !== 'manage'} aria-label={`Delete folder ${f.name}`} onClick={() => void modal.confirm({ title: `Delete folder “${f.name}”?`, content: holds(f.id) ? 'What is in it stays, without a folder.' : undefined, okText: 'Delete folder', okButtonProps: { danger: true }, onOk: () => run(() => api(`/api/reports/folders/${f.id}`, { method: 'DELETE' }), 'Folder deleted') })} />
          </li>
        ))}
        <li><Input value={fresh} maxLength={80} placeholder="New folder" aria-label="New folder" onChange={(e) => setFresh(e.target.value)} onPressEnter={() => void add()} /><Button disabled={!fresh.trim()} onClick={() => void add()}>Add</Button></li>
      </ul>
    </Modal>
    <AccessDrawer key={access?.id ?? 'none'} folder={access} home={home} onClose={() => setAccess(null)} /></>
  );
}

const LEVELS: Array<{ value: FolderLevel; label: string }> = [{ value: 'view', label: 'View' }, { value: 'edit', label: 'Edit' }, { value: 'manage', label: 'Manage' }];
type Who = 'roles' | 'teams' | 'users';
/** Who gets into a folder. Precedent: Looker's "Manage access" and the sharing dialog of Google Drive. */
function AccessDrawer({ folder, home, onClose }: { folder: Folder | null; home: ReportsHome; onClose: () => void }) {
  const { busy, save } = useSave(onClose); const options = useFilterOptions(Boolean(folder)); const [some, setSome] = useState(Boolean(folder?.access));
  const [rows, setRows] = useState<Array<{ of: Who; id: string; level: FolderLevel }>>(() => (['roles', 'teams', 'users'] as const).flatMap((of) => Object.entries(folder?.access?.[of] ?? {}).map(([id, level]) => ({ of, id, level }))));
  const lists: Record<Who, Array<{ id: string; name: string }>> = { roles: home.roles.map((r) => ({ id: r.key, name: r.name })), teams: options.data?.teams ?? [], users: options.data?.people ?? [] };
  const nameOf = (r: { of: Who; id: string }) => lists[r.of].find((x) => x.id === r.id)?.name ?? 'No longer here'; const choices = ([['roles', 'Roles'], ['teams', 'Teams'], ['users', 'People']] as const).map(([of, label]) => ({ label, options: lists[of].filter((x) => !rows.some((r) => r.of === of && r.id === x.id)).map((x) => ({ value: `${of}:${x.id}`, label: x.name })) })).filter((g) => g.options.length);
  const named = (of: Who) => rows.filter((r) => r.of === of).map(({ id, level }) => ({ id, level }));
  return (
    <Drawer open={Boolean(folder)} size={640} className="ss-form-drawer" title={folder ? `Access to ${folder.name}` : ''} onClose={onClose} footer={<div className="rp-foot"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={some && !rows.length} onClick={() => void save(() => act('set_report_folder_access', { id: folder!.id, open: !some, roles: named('roles'), teams: named('teams'), users: named('users') }), 'Access saved')}>Save access</Button></div>}>
      <Choose label="Who gets in" value={some ? 'some' : 'all'} onChange={(v) => setSome(v === 'some')} options={[{ value: 'all', label: 'Everyone who opens reports' }, { value: 'some', label: 'Only the roles, teams and people below', note: 'People who manage roles always get in.' }]} />
      {some && (
        <>
          <Select className="ss-full ss-gap-top" value={null} placeholder="Add role, team or person" aria-label="Add role, team or person" showSearch={{ optionFilterProp: 'label' }} options={choices} onChange={(v: string | null) => { if (!v) return; const at = v.indexOf(':'); setRows((r) => [...r, { of: v.slice(0, at) as Who, id: v.slice(at + 1), level: 'view' }]); }} />
          <ul className="rp-folders">
            {rows.map((r, i) => (
              <li key={`${r.of}:${r.id}`}><span className="rp-who"><b>{nameOf(r)}</b><small>{r.of === 'roles' ? 'Role' : r.of === 'teams' ? 'Team' : 'Person'}</small></span>
                <Select className="rp-level" value={r.level} aria-label={`Level for ${nameOf(r)}`} options={LEVELS} onChange={(level) => setRows((all) => all.map((x, k) => (k === i ? { ...x, level } : x)))} />
                <Button type="text" icon={<Icon name="close" />} aria-label={`Remove ${nameOf(r)}`} onClick={() => setRows((all) => all.filter((_, k) => k !== i))} /></li>
            ))}
          </ul>
        </>
      )}
    </Drawer>
  );
}

export function NewBoardDialog({ kind, folderId, onClose }: { kind: 'dashboard' | 'pack' | null; folderId: string | null; onClose: () => void }) {
  const [form] = Form.useForm(); const navigate = useNavigate(); const { busy, save } = useSave(onClose); const pack = kind === 'pack';
  const create = (v: { name: string; description?: string }) => save(async () => {
    const made = pack ? await api<{ id: string }>('/api/reports', { json: { name: v.name, description: v.description || null, kind: 'pack', definition: { object: 'pack', period: 'last_month', items: [] }, folderId } })
      : await api<{ id: string }>('/api/dashboards', { json: { name: v.name, description: v.description || null, definition: { widgets: [], filters: { date: 'this_month' } } } });
    navigate(pack ? `/reports/${made.id}` : `/dashboards/${made.id}`);
  }, pack ? 'Report pack created' : 'Dashboard created');
  return (
    <Modal open={Boolean(kind)} title={pack ? 'New report pack' : 'New dashboard'} width={480} okText={pack ? 'Create report pack' : 'Create dashboard'} onCancel={onClose} onOk={() => form.submit()} confirmLoading={busy} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void create(v)}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus /></Form.Item>
        <Form.Item name="description" label="Description"><Input maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}
