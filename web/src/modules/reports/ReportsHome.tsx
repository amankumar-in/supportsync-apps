// Reports: everything the agency can run, with search, folders, favorites and what was opened last. Precedent: Salesforce Reports home and Looker's folders.
import { Button, Input, Select, Skeleton, Tabs } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { useReportsHome, type DashboardSummary, type ReportSummary } from './api';
import { FoldersDialog, LibraryDialog, NewBoardDialog, OutsideDialog, SettingsDialog } from './HomeDialogs';
import { pathOf, useShelf, type ShelfItem } from './shelf';

type Item = ShelfItem & { description: string | null; object: string | null; folder: string | null; mine: boolean; opened: string | null; used: string | null; people: number; outside: boolean; roles: string[] };
const fromReport = (r: ReportSummary, me: string, build: boolean): Item => ({ kind: r.kind, id: r.id, name: r.name, description: r.description, object: r.object, folder: r.folder_id, mine: r.owner_id === me, favorite: r.favorite, opened: r.opened_at, used: r.last_used_at, people: r.people_90, outside: r.outside_sharing, library: Boolean(r.library_key), archived: Boolean(r.archived_at), official: Boolean(r.official_at), shared: r.visibility === 'shared', canChange: build && (r.owner_id === me || r.visibility === 'shared'), roles: [] });
const fromBoard = (d: DashboardSummary, me: string, build: boolean): Item => ({ kind: 'dashboard', id: d.id, name: d.name, description: d.description, object: null, folder: null, mine: d.owner_id === me, favorite: d.favorite, opened: d.opened_at, used: d.last_used_at, people: d.people_90, outside: false, library: Boolean(d.library_key), archived: Boolean(d.archived_at), official: Boolean(d.official_at), shared: d.visibility === 'shared', canChange: build && (d.owner_id === me || d.visibility === 'shared'), isHome: d.is_home, roles: d.default_roles });

const EMPTY: Record<string, string> = { reports: 'No reports', dashboards: 'No dashboards', packs: 'No report packs', favorites: 'No favorites', recent: 'Nothing opened yet', archived: 'Nothing archived' };

export function ReportsHomePage() {
  const { object: getObject, can, meta } = useMeta(); const navigate = useNavigate(); const home = useReportsHome(); const shelf = useShelf();
  const [params, setParams] = useSearchParams(); const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<'settings' | 'outside' | 'library' | 'folders' | 'dashboard' | 'pack' | null>(null);
  const build = can('reports.build'); const me = meta.user.id; const data = home.data;
  const items = useMemo(() => [...(data?.reports ?? []).map((r) => fromReport(r, me, build)), ...(data?.dashboards ?? []).map((d) => fromBoard(d, me, build))], [data, me, build]);
  const live = items.filter((i) => !i.archived);
  const groups: Record<string, Item[]> = {
    reports: live.filter((i) => i.kind === 'report'), dashboards: live.filter((i) => i.kind === 'dashboard'), packs: live.filter((i) => i.kind === 'pack'), favorites: live.filter((i) => i.favorite),
    recent: live.filter((i) => i.opened).sort((a, b) => b.opened!.localeCompare(a.opened!)).slice(0, 20), archived: items.filter((i) => i.archived),
  };
  const tab = params.get('tab') && groups[params.get('tab')!] ? params.get('tab')! : 'reports'; const folder = params.get('folder'); const mine = params.get('by') === 'me';
  const set = (patch: Record<string, string | null>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); setParams(next, { replace: true }); };
  if (!can('reports.view')) return <Page><Head title="Reports" /><Nothing title="Your role cannot open reports">An administrator can change this under Roles.</Nothing></Page>;
  if (!data) return <Page><Head title="Reports" />{home.error ? <Nothing title="Could not load the reports" action={<Button onClick={() => void home.refetch()}>Try again</Button>}>{(home.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 10 }} />}</Page>;

  const folders = data.folders.map((f) => ({ value: f.id, label: `${f.name} (${groups.reports!.filter((i) => i.folder === f.id).length})`, name: f.name })); const unfiled = groups.reports!.filter((i) => !i.folder).length;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean); const filed = tab === 'reports';
  const shown = groups[tab]!.filter((i) => (!filed || !folder || (folder === 'none' ? !i.folder : i.folder === folder)) && (!filed || !mine || i.mine) && words.every((w) => `${i.name} ${i.description ?? ''} ${getObject(i.object ?? '')?.plural ?? ''} ${data.folders.find((f) => f.id === i.folder)?.name ?? ''}`.toLowerCase().includes(w)));
  const mixed = ['favorites', 'recent', 'archived'].includes(tab); const roleName = (key: string) => data.roles.find((r) => r.key === key)?.name ?? key;
  const kindName = (i: Item) => (i.kind === 'dashboard' ? 'Dashboard' : i.kind === 'pack' ? 'Report pack' : 'Report');
  const status = (i: Item) => (i.official ? <Status tone="good">Official</Status> : i.outside ? <Status tone="warn">For outside readers</Status> : !i.shared ? <Status tone="none">Private</Status> : null);
  const own = (i: Item) => [
    ...(i.kind === 'report' && i.canChange ? [{ key: 'edit', label: 'Edit', onClick: () => navigate(`/reports/${i.id}/edit`) }] : []),
    ...(i.kind !== 'dashboard' && i.canChange && data.folders.length ? [{ key: 'move', label: 'Move to folder', children: [...data.folders.map((f) => ({ id: f.id as string | null, name: f.name })), { id: null, name: 'No folder' }].filter((f) => f.id !== i.folder).map((f) => ({ key: `move:${f.id}`, label: f.name, onClick: () => void shelf.run(() => api(`/api/reports/${i.id}`, { method: 'PATCH', json: { folderId: f.id } }), 'Report moved') })) }] : []),
  ];

  return (
    <Page>
      <Head title="Reports" tab="Reports" actions={<>
        <MoreActions items={[
          ...(build ? [{ key: 'pack', label: 'New report pack', onClick: () => setDialog('pack') }, { key: 'folders', label: 'Folders', onClick: () => setDialog('folders') }, { type: 'divider' as const }] : []),
          { key: 'metrics', label: 'Metric definitions', onClick: () => navigate('/reports/metrics') },
          ...(build ? [{ key: 'library', label: 'Ready-made reports', onClick: () => setDialog('library') }] : []),
          ...(data.can.approve ? [{ key: 'outside', label: 'Sharing outside the agency', onClick: () => setDialog('outside') }] : []),
          ...(data.can.customize ? [{ key: 'settings', label: 'Report settings', onClick: () => setDialog('settings') }] : []),
        ]}>
          {data.pendingApprovals > 0 && data.can.approve && <Button onClick={() => navigate('/approvals?tab=releases')}>{data.pendingApprovals} to approve</Button>}
          {build && <Button onClick={() => setDialog('dashboard')}>New dashboard</Button>}
        </MoreActions>
        {build && <Button type="primary" icon={<Icon name="plus" />} onClick={() => navigate(`/reports/new${folder && folder !== 'none' ? `?folder=${folder}` : ''}`)}>New report</Button>}
      </>} />
      <Tabs activeKey={tab} onChange={(key) => { setQ(''); set({ tab: key === 'reports' ? null : key, folder: null, by: null }); }} items={[
        { key: 'reports', label: `Reports (${groups.reports!.length})` }, { key: 'dashboards', label: `Dashboards (${groups.dashboards!.length})` }, { key: 'packs', label: `Report packs (${groups.packs!.length})` },
        { key: 'favorites', label: `Favorites (${groups.favorites!.length})` }, { key: 'recent', label: 'Recent' }, ...(groups.archived!.length || tab === 'archived' ? [{ key: 'archived', label: `Archived (${groups.archived!.length})` }] : []),
      ]} />
      <div className="ss-list-toolbar rp-tools">
        <Input.Search className="ss-list-search" allowClear placeholder="Search" aria-label="Search by name, description or record type" value={q} onChange={(e) => setQ(e.target.value)} />
        {filed && folders.length > 0 && <Select className="rp-folder" allowClear placeholder="Folder" aria-label="Folder" value={folder ?? undefined} onChange={(v?: string) => set({ folder: v ?? null })} showSearch={searchBox(folders.length)} options={[...folders, ...(unfiled ? [{ value: 'none', label: `No folder (${unfiled})` }] : [])]} />}
        {filed && <Select className="rp-by" aria-label="Created by" value={mine ? 'me' : 'all'} onChange={(v) => set({ by: v === 'me' ? 'me' : null })} options={[{ value: 'all', label: 'Everyone’s' }, { value: 'me', label: 'Created by me' }]} />}
      </div>
      <DataTable<Item> key={tab} opens={{ to: pathOf }} rowKey={(i) => `${i.kind}:${i.id}`} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={[mixed ? 'Type' : tab === 'dashboards' ? 'Home page of' : 'Folder', 'Last used']}
        locale={{ emptyText: words.length || folder || mine ? 'No results' : EMPTY[tab] }}
        columns={[
          { title: 'Name', key: 'name', sorter: tab === 'recent' ? undefined : (a, b) => a.name.localeCompare(b.name), render: (_, i) => <div className="rp-name"><Link to={pathOf(i)} className="ss-row-link">{i.name}</Link>{status(i)}{i.description && <small>{i.description}</small>}</div> },
          ...(mixed ? [{ title: 'Type', key: 'kind', width: 130, render: (_: unknown, i: Item) => kindName(i) }] : []),
          ...(filed || mixed ? [{ title: 'Folder', key: 'folder', width: 180, render: (_: unknown, i: Item) => data.folders.find((f) => f.id === i.folder)?.name ?? '' }] : []),
          ...(filed ? [{ title: 'Records', key: 'object', width: 170, render: (_: unknown, i: Item) => getObject(i.object ?? '')?.plural ?? (i.object === 'audit_entry' ? 'Audit log' : '') }] : []),
          ...(tab === 'dashboards' ? [{ title: 'Home page of', key: 'roles', width: 260, render: (_: unknown, i: Item) => i.roles.map(roleName).join(', ') }] : []),
          { title: 'Last used', key: 'used', width: 130, sorter: tab === 'recent' ? undefined : (a, b) => String(a.used ?? '').localeCompare(String(b.used ?? '')), render: (_, i) => (i.used ? formatDate(i.used) : 'Never') },
          { title: 'Users, 90 days', key: 'people', width: 130, align: 'right', sorter: tab === 'recent' ? undefined : (a, b) => a.people - b.people, render: (_, i) => i.people },
          { title: '', key: 'actions', width: 56, align: 'right', render: (_, i) => <MoreActions label={`More actions for ${i.name}`} items={shelf.items(i, own(i))} /> },
        ]} />
      <SettingsDialog open={dialog === 'settings'} home={data} onClose={() => setDialog(null)} />
      <OutsideDialog open={dialog === 'outside'} home={data} onClose={() => setDialog(null)} />
      <LibraryDialog open={dialog === 'library'} onClose={() => setDialog(null)} />
      <FoldersDialog open={dialog === 'folders'} home={data} onClose={() => setDialog(null)} />
      <NewBoardDialog kind={dialog === 'dashboard' || dialog === 'pack' ? dialog : null} folderId={folder && folder !== 'none' ? folder : null} onClose={() => setDialog(null)} />
    </Page>
  );
}
