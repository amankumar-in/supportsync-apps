// Reports home: folders, search, favorites, recently opened, dashboards, packs and the ready-made library.
import {
  AppstoreAddOutlined, BarChartOutlined, ClockCircleOutlined, DashboardOutlined, DeleteOutlined, EditOutlined, FileTextOutlined, FolderAddOutlined, FolderOutlined, HomeOutlined, MoreOutlined, PlusOutlined, SafetyCertificateOutlined,
  SettingOutlined, StarFilled, StarOutlined, TableOutlined,
} from '@ant-design/icons';
import { Alert, App, Badge, Button, Dropdown, Empty, Form, Grid, Input, InputNumber, List, Menu, Modal, Result, Select, Skeleton, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useReportsHome, type DashboardSummary, type ReportSummary } from './api';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
type Item = { kind: 'report' | 'pack' | 'dashboard'; id: string; name: string; description: string | null; object: string | null; visibility: string; owner: string | null; updated: string; favorite: boolean; opened: string | null; folder: string | null; outside: boolean; library: boolean; chart: string | null; isHome?: boolean; roles?: string[] };

const toItem = (r: ReportSummary): Item => ({ kind: r.kind, id: r.id, name: r.name, description: r.description, object: r.object, visibility: r.visibility, owner: r.owner_name, updated: r.updated_at, favorite: r.favorite, opened: r.opened_at, folder: r.folder_id, outside: r.outside_sharing, library: Boolean(r.library_key), chart: r.chart_type });
const boardItem = (d: DashboardSummary): Item => ({ kind: 'dashboard', id: d.id, name: d.name, description: d.description, object: null, visibility: d.visibility, owner: d.owner_name, updated: d.updated_at, favorite: d.favorite, opened: d.opened_at, folder: null, outside: false, library: Boolean(d.library_key), chart: null, isHome: d.is_home, roles: d.default_roles });
const pathOf = (item: Item) => (item.kind === 'dashboard' ? `/dashboards/${item.id}` : `/reports/${item.id}`);

function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const home = useReportsHome();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const settings = home.data?.settings;
  if (!settings) return null;
  const save = async (values: { fiscalStart: number; suppressThreshold: number }) => {
    setSaving(true);
    try { await api('/api/reports/settings', { method: 'PUT', json: values }); message.success('Report settings saved'); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  return (
    <Modal open={open} title="Report settings" onCancel={onClose} onOk={() => form.submit()} okText="Save settings" confirmLoading={saving} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={settings} onFinish={(v) => void save(v)}>
        <Form.Item name="fiscalStart" label="The fiscal year starts in" help="Quarters and years in every report, dashboard and schedule follow this month.">
          <Select options={MONTHS.map((label, i) => ({ value: i + 1, label }))} />
        </Form.Item>
        <Form.Item name="suppressThreshold" label="Small cell suppression threshold for external release reports" help={`Can be raised but not set below ${settings.minSuppressThreshold}.`}>
          <InputNumber min={settings.minSuppressThreshold} max={1000} />
        </Form.Item>
        {!settings.thresholdConfirmed && <Alert type="warning" showIcon title="Not confirmed" description={`${settings.minSuppressThreshold} is the product’s starting value. Check with your privacy officer or counsel that it meets your contracts before sharing reports outside the agency.`} />}
      </Form>
    </Modal>
  );
}

function LibraryDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const library = useQuery({ queryKey: ['reports', 'library'], queryFn: () => api<{ reports: Array<{ key: string; name: string; folder: string; description: string; installed: boolean; available: boolean }>; packs: Array<{ key: string; name: string; description: string; installed: boolean }>; dashboards: Array<{ key: string; name: string; description: string; installed: boolean }> }>('/api/reports/library'), enabled: open });
  const [busy, setBusy] = useState(false);
  const all = [...(library.data?.dashboards ?? []).map((d) => ({ ...d, group: 'Dashboards', available: true })), ...(library.data?.packs ?? []).map((p) => ({ ...p, group: 'Agency summary packs', available: true })), ...(library.data?.reports ?? []).map((r) => ({ ...r, group: r.folder }))];
  const missing = all.filter((item) => !item.installed);
  const restore = async (keys?: string[]) => {
    setBusy(true);
    try { const done = await api<{ reports: number; dashboards: number }>('/api/reports/library/install', { json: { keys } }); message.success(done.reports + done.dashboards ? `Added ${done.reports + done.dashboards} ready-made ${done.reports + done.dashboards === 1 ? 'item' : 'items'}` : 'Everything is already there'); await client.invalidateQueries({ queryKey: ['reports'] }); } catch (error) { message.error((error as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Ready-made reports and dashboards" onCancel={onClose} width={760} footer={<Space><Button onClick={onClose}>Close</Button><Button type="primary" loading={busy} disabled={!missing.length} onClick={() => void restore()}>{missing.length ? `Bring back the ${missing.length} missing` : 'All are installed'}</Button></Space>}>
      <Typography.Paragraph type="secondary">These come with SupportSync. Once installed they are yours: change, copy or delete them. Bringing one back never overwrites your changes to the others.</Typography.Paragraph>
      {library.isLoading ? <Skeleton active /> : (
        <List
          size="small" className="ss-library-list" dataSource={all}
          renderItem={(item) => (
            <List.Item actions={[item.installed ? <Tag key="s" color="green">Installed</Tag> : <Button key="a" size="small" loading={busy} onClick={() => void restore([item.key])}>Bring back</Button>]}>
              <List.Item.Meta title={<Space wrap size={6}>{item.name}<Tag>{item.group}</Tag>{!item.available && <Tag color="gold">Waiting for its module</Tag>}</Space>} description={item.description} />
            </List.Item>
          )}
        />
      )}
    </Modal>
  );
}

export function ReportsHomePage() {
  const { message, modal } = App.useApp();
  const { object: getObject, can } = useMeta();
  const navigate = useNavigate();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const home = useReportsHome();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'all';
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<'settings' | 'library' | 'folder' | 'dashboard' | 'pack' | null>(null);
  const [folderEdit, setFolderEdit] = useState<{ id: string; name: string } | null>(null);
  const [form] = Form.useForm();

  const items = useMemo(() => [...(home.data?.dashboards ?? []).map(boardItem), ...(home.data?.reports ?? []).map(toItem)], [home.data]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = items;
    if (view === 'favorites') list = list.filter((i) => i.favorite);
    else if (view === 'recent') list = list.filter((i) => i.opened).sort((a, b) => String(b.opened).localeCompare(String(a.opened))).slice(0, 25);
    else if (view === 'dashboards') list = list.filter((i) => i.kind === 'dashboard');
    else if (view === 'packs') list = list.filter((i) => i.kind === 'pack');
    else if (view === 'mine') list = list.filter((i) => i.visibility === 'private');
    else if (view === 'none') list = list.filter((i) => i.kind !== 'dashboard' && !i.folder);
    else if (view !== 'all') list = list.filter((i) => i.folder === view);
    if (q) list = list.filter((i) => `${i.name} ${i.description ?? ''} ${getObject(i.object ?? '')?.plural ?? ''}`.toLowerCase().includes(q));
    return list;
  }, [items, view, search, getObject]);

  if (!can('reports.view')) return <div className="ss-page"><Result status="403" title="Your role does not include reports" subTitle="Ask an administrator if you need them." /></div>;
  if (home.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (home.error || !home.data) return <div className="ss-page"><Result status="error" title="Reports could not be loaded" subTitle={(home.error as Error)?.message} extra={<Button onClick={() => void home.refetch()}>Try again</Button>} /></div>;
  const data = home.data;
  const refresh = () => client.invalidateQueries({ queryKey: ['reports'] });
  const call = async (run: () => Promise<unknown>, done?: string) => { try { await run(); if (done) message.success(done); await refresh(); } catch (error) { message.error((error as Error).message); } };
  const star = (item: Item) => call(() => api(`/api/${item.kind === 'dashboard' ? 'dashboards' : 'reports'}/${item.id}/favorite`, { json: { on: !item.favorite } }));
  const remove = (item: Item) => modal.confirm({ title: `Delete “${item.name}”?`, content: 'Schedules that send it stop too.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => call(() => api(`/api/${item.kind === 'dashboard' ? 'dashboards' : 'reports'}/${item.id}`, { method: 'DELETE' }), 'Deleted') });
  const duplicate = (item: Item) => call(async () => { const copy = await api<{ id: string }>(`/api/${item.kind === 'dashboard' ? 'dashboards' : 'reports'}/${item.id}/duplicate`, { json: {} }); navigate(pathOf({ ...item, id: copy.id })); }, 'Copy made. It is private to you.');
  const count = (test: (i: Item) => boolean) => items.filter(test).length;
  const folderName = (id: string | null) => data.folders.find((f) => f.id === id)?.name;
  const setView = (next: string) => setParams(next === 'all' ? {} : { view: next });

  const viewItems = [
    { key: 'all', icon: <BarChartOutlined />, label: `Everything (${items.length})` },
    { key: 'favorites', icon: <StarOutlined />, label: `Favorites (${count((i) => i.favorite)})` },
    { key: 'recent', icon: <ClockCircleOutlined />, label: 'Recently opened' },
    { key: 'mine', icon: <FileTextOutlined />, label: `Only mine (${count((i) => i.visibility === 'private')})` },
    { key: 'dashboards', icon: <DashboardOutlined />, label: `Dashboards (${count((i) => i.kind === 'dashboard')})` },
    { key: 'packs', icon: <AppstoreAddOutlined />, label: `Report packs (${count((i) => i.kind === 'pack')})` },
    { type: 'divider' as const },
    ...data.folders.map((f) => ({ key: f.id, icon: <FolderOutlined />, label: `${f.name} (${count((i) => i.folder === f.id)})` })),
    { key: 'none', icon: <FolderOutlined />, label: `No folder (${count((i) => i.kind !== 'dashboard' && !i.folder)})` },
  ];
  const currentFolder = data.folders.find((f) => f.id === view);
  const icon = (item: Item) => (item.kind === 'dashboard' ? <DashboardOutlined /> : item.kind === 'pack' ? <AppstoreAddOutlined /> : item.chart && !['table', 'pivot'].includes(item.chart) ? <BarChartOutlined /> : <TableOutlined />);
  const kindName = (item: Item) => (item.kind === 'dashboard' ? 'Dashboard' : item.kind === 'pack' ? 'Report pack' : 'Report');
  const actions = (item: Item) => (
    <Dropdown trigger={['click']} menu={{ items: [
      { key: 'open', label: 'Open', onClick: () => navigate(pathOf(item)) },
      ...(data.can.build && item.kind === 'report' ? [{ key: 'edit', label: 'Edit', icon: <EditOutlined />, onClick: () => navigate(`/reports/${item.id}/edit`) }] : []),
      ...(data.can.build ? [{ key: 'copy', label: 'Make a copy', onClick: () => void duplicate(item) }] : []),
      ...(data.can.build && item.kind !== 'dashboard' ? [{ key: 'move', label: 'Move to folder', children: [{ key: 'move:none', label: 'No folder', onClick: () => void call(() => api(`/api/reports/${item.id}`, { method: 'PATCH', json: { folderId: null } })) }, ...data.folders.map((f) => ({ key: `move:${f.id}`, label: f.name, onClick: () => void call(() => api(`/api/reports/${item.id}`, { method: 'PATCH', json: { folderId: f.id } })) }))] }] : []),
      ...(item.kind === 'dashboard' ? [{ key: 'home', label: item.isHome ? 'Stop using as my home page' : 'Use as my home page', icon: <HomeOutlined />, onClick: () => void call(() => api('/api/dashboards/home', { json: { dashboardId: item.isHome ? null : item.id } }), item.isHome ? 'Your home page follows your role again' : 'This is now your home page') }] : []),
      ...(data.can.build ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, icon: <DeleteOutlined />, onClick: () => remove(item) }] : []),
    ] }}>
      <Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Actions for ${item.name}`} />
    </Dropdown>
  );
  const starButton = (item: Item) => <Button type="text" size="small" icon={item.favorite ? <StarFilled className="ss-star-on" /> : <StarOutlined />} onClick={() => void star(item)} aria-label={item.favorite ? `Remove ${item.name} from favorites` : `Add ${item.name} to favorites`} aria-pressed={item.favorite} />;
  const tags = (item: Item) => (
    <>
      {item.outside && <Tag color="gold" icon={<SafetyCertificateOutlined />}>External release</Tag>}
      {item.isHome && <Tag color="blue" icon={<HomeOutlined />}>My home page</Tag>}
      {(item.roles ?? []).map((role) => <Tag key={role}>Home for {data.roles.find((r) => r.key === role)?.name ?? role}</Tag>)}
    </>
  );

  const saveFolder = async (values: { name: string }) => {
    await call(() => (folderEdit ? api(`/api/reports/folders/${folderEdit.id}`, { method: 'PATCH', json: values }) : api('/api/reports/folders', { json: values })), folderEdit ? 'Folder renamed' : 'Folder added');
    setDialog(null); setFolderEdit(null);
  };
  const createNamed = async (values: { name: string; description?: string }) => {
    try {
      const created = dialog === 'dashboard'
        ? await api<{ id: string }>('/api/dashboards', { json: { name: values.name, description: values.description || null, definition: { widgets: [], filters: { date: 'this_month' } } } })
        : await api<{ id: string }>('/api/reports', { json: { name: values.name, description: values.description || null, kind: 'pack', definition: { object: 'pack', period: 'last_month', items: [] }, folderId: currentFolder?.id ?? null } });
      await refresh();
      setDialog(null);
      navigate(dialog === 'dashboard' ? `/dashboards/${created.id}` : `/reports/${created.id}`);
    } catch (error) { message.error((error as Error).message); }
  };

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Reports and dashboards</Typography.Title>
          <Typography.Text type="secondary">Every report shows only the records your role lets you see.</Typography.Text>
        </div>
        <Space wrap>
          <Dropdown menu={{ items: [
            { key: 'schedules', label: 'Scheduled reports', icon: <ClockCircleOutlined />, onClick: () => navigate('/reports/schedules') },
            { key: 'approvals', label: <span>Release approvals {data.pendingApprovals > 0 && <Badge count={data.pendingApprovals} size="small" />}</span>, icon: <SafetyCertificateOutlined />, onClick: () => navigate('/approvals?tab=releases') },
            { key: 'ecm', label: 'ECM provider summary', icon: <FileTextOutlined />, onClick: () => navigate('/reports/ecm-summary') },
            { type: 'divider' },
            { key: 'library', label: 'Ready-made reports', icon: <AppstoreAddOutlined />, onClick: () => setDialog('library') },
            ...(data.can.customize ? [{ key: 'settings', label: 'Report settings', icon: <SettingOutlined />, onClick: () => setDialog('settings') }] : []),
          ] }}>
            <Button icon={<MoreOutlined />}>More {data.pendingApprovals > 0 && <Badge dot />}</Button>
          </Dropdown>
          {data.can.build && (
            <Dropdown.Button type="primary" icon={<PlusOutlined />} onClick={() => navigate(`/reports/new${currentFolder ? `?folder=${currentFolder.id}` : ''}`)} menu={{ items: [
              { key: 'dashboard', label: 'New dashboard', icon: <DashboardOutlined />, onClick: () => { form.resetFields(); setDialog('dashboard'); } },
              { key: 'pack', label: 'New report pack', icon: <AppstoreAddOutlined />, onClick: () => { form.resetFields(); setDialog('pack'); } },
              { key: 'folder', label: 'New folder', icon: <FolderAddOutlined />, onClick: () => { form.resetFields(); setFolderEdit(null); setDialog('folder'); } },
            ] }}>
              New report
            </Dropdown.Button>
          )}
        </Space>
      </header>
      <div className="ss-reports-layout">
        {screens.lg
          ? <nav className="ss-reports-nav" aria-label="Folders"><Menu mode="inline" selectedKeys={[view]} onClick={({ key }) => setView(key)} items={viewItems} /></nav>
          : <Select className="ss-full ss-gap-bottom" value={view} onChange={setView} aria-label="Folder" options={viewItems.filter((v) => 'key' in v).map((v) => ({ value: (v as { key: string }).key, label: (v as { label: string }).label }))} />}
        <div className="ss-reports-main">
          <div className="ss-list-toolbar">
            <Input.Search className="ss-list-search" allowClear placeholder="Search reports and dashboards" aria-label="Search reports and dashboards" value={search} onChange={(e) => setSearch(e.target.value)} />
            <span className="ss-toolbar-spacer" />
            {currentFolder && data.can.build && (
              <Space>
                <Button size="small" icon={<EditOutlined />} onClick={() => { setFolderEdit(currentFolder); form.setFieldsValue({ name: currentFolder.name }); setDialog('folder'); }}>Rename folder</Button>
                <Button size="small" danger icon={<DeleteOutlined />} onClick={() => modal.confirm({ title: `Delete the folder “${currentFolder.name}”?`, content: 'The reports in it are kept and move to “No folder”.', okText: 'Delete folder', okButtonProps: { danger: true }, onOk: async () => { await call(() => api(`/api/reports/folders/${currentFolder.id}`, { method: 'DELETE' }), 'Folder deleted'); setView('all'); } })}>Delete folder</Button>
              </Space>
            )}
          </div>
          {!shown.length ? (
            <Empty className="ss-dash-empty" description={search ? 'Nothing matches your search.' : view === 'favorites' ? 'Star a report or dashboard to keep it here.' : view === 'recent' ? 'Reports you open will show here.' : 'Nothing here yet.'}>
              {data.can.build && !search && <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/reports/new')}>New report</Button>}
            </Empty>
          ) : screens.md ? (
            <div className="ss-list">
              <Table<Item>
                size="middle" rowKey={(item) => `${item.kind}:${item.id}`} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true }}
                columns={[
                  { key: 'star', width: 44, render: (_, item) => starButton(item) },
                  { title: 'Name', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, item) => (
                    <div className="ss-report-name">
                      <span className="ss-report-icon" aria-hidden>{icon(item)}</span>
                      <div><Link to={pathOf(item)} className="ss-row-link">{item.name}</Link> {tags(item)}{item.description && <div className="ss-report-desc">{item.description}</div>}</div>
                    </div>
                  ) },
                  { title: 'Kind', key: 'kind', width: 130, render: (_, item) => kindName(item), responsive: ['lg'] },
                  { title: 'About', key: 'object', width: 170, render: (_, item) => (item.kind === 'report' ? getObject(item.object ?? '')?.plural ?? <Tooltip title="Its module is not switched on yet"><Tag color="gold">Waiting for its module</Tag></Tooltip> : ''), responsive: ['lg'] },
                  { title: 'Folder', key: 'folder', width: 170, render: (_, item) => folderName(item.folder) ?? '', responsive: ['xl'] },
                  { title: 'Shared', key: 'visibility', width: 110, render: (_, item) => (item.visibility === 'shared' ? 'Shared' : <Tag>Only me</Tag>) },
                  { title: 'Changed', key: 'updated', width: 130, sorter: (a, b) => a.updated.localeCompare(b.updated), render: (_, item) => fromNow(item.updated), responsive: ['lg'] },
                  { key: 'actions', width: 48, render: (_, item) => actions(item) },
                ]}
              />
            </div>
          ) : (
            <List
              className="ss-reports-cards" dataSource={shown}
              renderItem={(item) => (
                <List.Item actions={[starButton(item), actions(item)]}>
                  <List.Item.Meta avatar={<span className="ss-report-icon" aria-hidden>{icon(item)}</span>} title={<Link to={pathOf(item)}>{item.name}</Link>} description={<>{kindName(item)}{item.object && getObject(item.object) ? ` · ${getObject(item.object)!.plural}` : ''} {tags(item)}</>} />
                </List.Item>
              )}
            />
          )}
        </div>
      </div>
      <SettingsDialog open={dialog === 'settings'} onClose={() => setDialog(null)} />
      <LibraryDialog open={dialog === 'library'} onClose={() => setDialog(null)} />
      <Modal open={dialog === 'folder'} title={folderEdit ? 'Rename folder' : 'New folder'} okText="Save" onCancel={() => { setDialog(null); setFolderEdit(null); }} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void saveFolder(v)}><Form.Item name="name" label="Folder name" rules={[{ required: true, whitespace: true, message: 'Give the folder a name.' }]}><Input maxLength={80} autoFocus /></Form.Item></Form>
      </Modal>
      <Modal open={dialog === 'dashboard' || dialog === 'pack'} title={dialog === 'dashboard' ? 'New dashboard' : 'New report pack'} okText="Create" onCancel={() => setDialog(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} layout="vertical" onFinish={(v) => void createNamed(v)}>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give it a name.' }]}><Input maxLength={120} autoFocus /></Form.Item>
          <Form.Item name="description" label="Description"><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
          <Typography.Text type="secondary">{dialog === 'dashboard' ? 'It starts private to you. Add widgets next, then share it when it is ready.' : 'A report pack puts several reports into one PDF with a cover page. Choose the reports next.'}</Typography.Text>
        </Form>
      </Modal>
    </div>
  );
}
