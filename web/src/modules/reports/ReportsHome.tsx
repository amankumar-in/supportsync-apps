// Reports: everything the agency can run, with search, folders, favorites and what was opened last. Precedent: Salesforce Reports home and Looker's folders.
import { Button, Input, Select, Skeleton } from 'antd';
import { FilterFold, States } from '../../platform/Views';
import { ReportsFrame, Sheet } from './Frame';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Count, Head, MoreActions, Nothing, Page, Status } from '../../ui/Page';
import { useReportsHome, useWidgetRun, type DashboardSummary, type ReportSummary } from './api';
import { formatMeasure, isHidden, NOT_SHOWN } from './format';
import { FoldersDialog, LibraryDialog, NewBoardDialog, OutsideDialog, SettingsDialog, UsualDialog } from './HomeDialogs';
import { pathOf, useShelf, type ShelfItem } from './shelf';
import { AskAdmin } from '../../platform/denied';

type Item = ShelfItem & { description: string | null; object: string | null; folder: string | null; mine: boolean; opened: string | null; used: string | null; usual: number | null; owner: string | null; outside: boolean; roles: string[]; /** The report it is a view of. */ viewOf: string | null; also: string | null; /** A report with a page of its own: it opens there, and has nothing to file, share or archive. */ to?: string };
const open = (i: Item) => i.to ?? pathOf(i);
/** The two reports that are drawn by the product itself stand in the library like every other report. */
const fixed = (to: string, name: string, description: string, object: string | null): Item => ({ kind: 'report', id: to, to, name, description, object, viewOf: null, also: null, folder: null, mine: false, favorite: false, opened: null, used: null, usual: null, owner: null, outside: false, library: true, archived: false, official: false, shared: true, canChange: false, roles: [] });
const fromReport = (r: ReportSummary, me: string, build: boolean): Item => ({ kind: r.kind, id: r.id, name: r.view_of ? r.full_name : r.name, viewOf: r.view_of, also: r.also, filtersOnly: r.filters_only, description: r.description, object: r.object, folder: r.folder_id, mine: r.owner_id === me, favorite: r.favorite, opened: r.opened_at, used: r.last_used_at, usual: r.usual, owner: r.owner_name, outside: r.outside_sharing, library: Boolean(r.library_key), archived: Boolean(r.archived_at), official: Boolean(r.official_at), shared: r.visibility === 'shared', canChange: (build || r.filters_only) && (r.owner_id === me || (build && r.visibility === 'shared' && r.folder_level !== 'view')), roles: [] });
const fromBoard = (d: DashboardSummary, me: string, build: boolean): Item => ({ kind: 'dashboard', id: d.id, name: d.name, viewOf: null, also: null, description: d.description, object: null, folder: d.folder_id, mine: d.owner_id === me, favorite: d.favorite, opened: d.opened_at, used: d.last_used_at, usual: null, owner: d.owner_name, outside: false, library: Boolean(d.library_key), archived: Boolean(d.archived_at), official: Boolean(d.official_at), shared: d.visibility === 'shared', canChange: build && (d.owner_id === me || (d.visibility === 'shared' && d.folder_level !== 'view')), isHome: d.is_home, roles: d.default_roles });

const EMPTY: Record<string, string> = { reports: 'No reports', dashboards: 'No dashboards', packs: 'No report packs', archived: 'Nothing archived' };

/** The figure of a report as it stands now, so that the question is answered before the report is opened. */
function FigureNow({ id, name }: { id: string; name: string }) {
  const run = useWidgetRun({ id: `h-${id}`.slice(0, 40), kind: 'metric', reportId: id, x: 0, y: 0, w: 1, h: 1 }, null, { filters: {}, compare: 'none' });
  const answer = run.data; const result = answer?.result;
  if (run.isLoading) return <Skeleton.Button active size="small" />;
  if (!result || result.missing) return null;
  const index = Math.max(0, result.measures.findIndex((m) => m.id === answer.definition.chart.measure)); const measure = result.measures[index]; const cell = result.rows.find((r) => r.total)?.cells.total;
  if (!measure) return null;
  if (isHidden(cell, index)) return <small>{NOT_SHOWN}</small>;
  const value = cell?.v[index] ?? (measure.base ? null : 0);
  // Money is given in whole dollars here: the cents stand in the report.
  const words = value === null ? '–' : formatMeasure(value, measure.format === 'currency' ? { ...measure, decimals: 0 } : measure).replace(/\.00$/, '');
  const of = value === 1 ? measure.label.replace(/(?<=[^su])s$/, '') : measure.label;
  return <><strong className={value === 0 ? 'is-zero' : words.length > 7 ? 'is-long' : undefined}>{words}</strong>{of.toLowerCase() !== name.toLowerCase() && <small>{of}</small>}</>;
}

/** A few reports by name, for the page people open first. `figures`: each with its figure in front of it. */
const Rows = ({ items, figures }: { items: Item[]; figures?: boolean }) => <ul className={`rp-rows${figures ? '' : ' is-plain'}`}>{items.map((i) => <li key={`${i.kind}:${i.id}`}><Link to={open(i)}>
  {figures && <span className="rp-fig">{i.kind === 'report' && !i.to && <FigureNow id={i.id} name={i.name} />}</span>}
  <span><b>{i.name}</b>{figures && i.description && <small>{i.description}</small>}</span><Icon name="right" size={16} /></Link></li>)}</ul>;

export function ReportsHomePage() {
  const { object: getObject, can, meta } = useMeta(); const navigate = useNavigate(); const home = useReportsHome(); const shelf = useShelf();
  const phone = useSize() === 'phone';
  const [params, setParams] = useSearchParams(); const [q, setQ] = useState('');
  const [dialog, setDialog] = useState<'settings' | 'outside' | 'library' | 'folders' | 'dashboard' | 'pack' | null>(null);
  const [usualOf, setUsual] = useState<ReportSummary | null>(null);
  const build = can('reports.build'); const me = meta.user.id; const data = home.data;
  const items = useMemo(() => [...(data?.reports ?? []).map((r) => fromReport(r, me, build)), ...(data?.dashboards ?? []).map((d) => fromBoard(d, me, build)),
    ...(can('episode.view') ? [fixed('/reports/ecm-summary', 'ECM provider summary', 'The agency’s own check of a period before a plan’s return file', 'episode')] : []), ...(can('calendar_event.view') ? [fixed('/reports/booked-time', 'Booked and available time', 'Hours to book and hours booked, by staff member', 'calendar_event')] : []),
    ...(can('messaging.members&conversation.view') ? [fixed('/messages/figures', 'Messaging metrics', 'Response time, opt-outs and blocked texts of member messages', 'conversation')] : [])], [data, me, build, can]);
  const live = items.filter((i) => !i.archived);
  const groups: Record<string, Item[]> = {
    // A view is found on the page of its report and by searching, so the list stays short.
    reports: live.filter((i) => i.kind === 'report' && !i.viewOf), dashboards: live.filter((i) => i.kind === 'dashboard'), packs: live.filter((i) => i.kind === 'pack'), archived: items.filter((i) => i.archived),
  };
  // What this person is likely to have come for: their favorites, what they opened last, and what people in their role usually read.
  const favorites = live.filter((i) => i.favorite); const recent = live.filter((i) => i.opened && !i.favorite).sort((a, b) => b.opened!.localeCompare(a.opened!)).slice(0, 5); const usual = live.filter((i) => i.usual !== null).sort((a, b) => a.usual! - b.usual!);
  const tab = params.get('tab') && groups[params.get('tab')!] ? params.get('tab')! : params.get('folder') ? 'reports' : 'you'; const inFolder = tab === 'dashboards' ? 'dashboards' : 'reports'; const folder = params.get('folder'); const mine = params.get('by') === 'me';
  const set = (patch: Record<string, string | null>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); setParams(next, { replace: true }); };
  if (!can('reports.view')) return <Page open className="rp-page"><Head title="Reports" /><Nothing title="Your role cannot open reports"><AskAdmin /></Nothing></Page>;
  if (!data) return <ReportsFrame>{home.error ? <Nothing title="Could not load the reports" action={<Button onClick={() => void home.refetch()}>Try again</Button>}>{(home.error as Error).message}</Nothing> : <Skeleton active paragraph={{ rows: 10 }} />}</ReportsFrame>;

  const folders = data.folders.map((f) => ({ value: f.id, label: `${f.name} (${groups[inFolder]!.filter((i) => i.folder === f.id).length})`, name: f.name })); const unfiled = groups[inFolder]!.filter((i) => !i.folder).length;
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean); const filed = tab === 'reports' || tab === 'dashboards'; const you = tab === 'you';
  const pool = you ? live : filed && (words.length > 0 || mine) ? live.filter((i) => (i.kind === 'dashboard') === (tab === 'dashboards') && i.kind !== 'pack') : groups[tab]!; const nameOf = new Map(items.map((i) => [i.id, i.name]));
  const shown = pool.filter((i) => (!filed || !folder || (folder === 'none' ? !i.folder : i.folder === folder)) && (!filed || !mine || i.mine) && words.every((w) => `${i.name} ${i.also ?? ''} ${i.description ?? ''} ${getObject(i.object ?? '')?.plural ?? ''} ${data.folders.find((f) => f.id === i.folder)?.name ?? ''}`.toLowerCase().includes(w)));
  const mixed = you || tab === 'archived'; const roleName = (key: string) => data.roles.find((r) => r.key === key)?.name ?? key;
  const kindName = (i: Item) => (i.kind === 'dashboard' ? 'Dashboard' : i.kind === 'pack' ? 'Report pack' : 'Report');
  const status = (i: Item) => (i.official ? <Status tone="good">Official</Status> : i.outside ? <Status tone="warn">For outside readers</Status> : !i.shared ? <Status tone="none">Private</Status> : null);
  const own = (i: Item) => [
    ...(i.kind === 'report' && i.canChange && !i.filtersOnly ? [{ key: 'edit', label: 'Edit', onClick: () => navigate(`/reports/${i.id}/edit`) }] : []),
    ...(i.kind === 'report' && data.can.customize && i.shared && !i.filtersOnly ? [{ key: 'usual', label: 'Default for roles', onClick: () => setUsual(data.reports.find((r) => r.id === i.id) ?? null) }] : []),
    ...(i.canChange && !i.viewOf && data.folders.length ? [{ key: 'move', label: 'Move to folder', children: [...data.folders.filter((f) => f.level !== 'view' && (!f.private || !i.shared)).map((f) => ({ id: f.id as string | null, name: f.name })), { id: null, name: 'No folder' }].filter((f) => f.id !== i.folder).map((f) => ({ key: `move:${f.id}`, label: f.name, onClick: () => void shelf.run(() => api(`/api/${i.kind === 'dashboard' ? 'dashboards' : 'reports'}/${i.id}`, { method: 'PATCH', json: { folderId: f.id } }), i.kind === 'dashboard' ? 'Dashboard moved' : 'Report moved') })) }] : []),
  ];

  // The front page: the reports this person comes for, each answered, then what was opened last and where everything else is.
  const own2 = [...favorites, ...usual.filter((i) => !i.favorite)]; const led = own2.length ? own2 : recent;
  const byFolder = [...data.folders.map((f) => ({ id: f.id, name: f.name })), { id: 'none', name: 'No folder' }].map((f) => ({ ...f, n: groups.reports!.filter((i) => (f.id === 'none' ? !i.folder : i.folder === f.id)).length })).filter((f) => f.n);
  const front = (
    <div className={led.length ? 'rp-home' : 'rp-home is-alone'}>
      {led.length > 0 && <div><Sheet title={own2.length ? (usual.length ? 'Your reports' : 'Favorites') : 'Opened recently'}><Rows items={led} figures /></Sheet></div>}
      <div>
        {own2.length > 0 && recent.length > 0 && <Sheet title="Opened recently"><Rows items={recent} /></Sheet>}
        <Sheet title="All reports"><ul className="rp-rows is-plain">{byFolder.map((f) => <li key={f.id}><Link to={`/reports?tab=reports&folder=${f.id}`}><span><b>{f.name}</b></span><Count n={f.n} /></Link></li>)}</ul></Sheet>
      </div>
    </div>
  );

  return (
    <ReportsFrame actions={<>
        <MoreActions items={[
          ...(build ? [{ key: 'pack', label: 'New report pack', onClick: () => setDialog('pack') }, { key: 'folders', label: 'Folders', onClick: () => setDialog('folders') }, { type: 'divider' as const }] : []),
          ...(build ? [{ key: 'library', label: 'Ready-made reports', onClick: () => setDialog('library') }] : []),
          ...(data.can.approve ? [{ key: 'outside', label: 'Sharing outside the agency', onClick: () => setDialog('outside') }] : []),
          ...(data.can.customize ? [{ key: 'settings', label: 'Report settings', onClick: () => setDialog('settings') }] : []),
        ]}>
          {data.pendingApprovals > 0 && data.can.approve && <Button onClick={() => navigate('/tasks?view=releases')}>{data.pendingApprovals} to approve</Button>}
          {build && phone && <Button icon={<Icon name="plus" />} onClick={() => navigate('/reports/new')}>New report</Button>}
          {build && <Button onClick={() => setDialog('dashboard')}>New dashboard</Button>}
        </MoreActions>
        {build && !phone && <Button type="primary" icon={<Icon name="plus" />} onClick={() => navigate(`/reports/new${folder && folder !== 'none' ? `?folder=${folder}` : ''}`)}>New report</Button>}
      </>}>
      <div className="ss-list-toolbar rp-tools l-mb12">
        <States value={tab} go={(key) => { setQ(''); set({ tab: key === 'you' ? null : key, folder: null, by: null }); }} options={[
          { value: 'you', label: 'For you' }, { value: 'reports', label: phone ? 'All' : 'All reports', count: groups.reports!.length }, { value: 'dashboards', label: 'Dashboards', count: groups.dashboards!.length }, { value: 'packs', label: phone ? 'Packs' : 'Report packs', count: groups.packs!.length },
          (groups.archived!.length > 0 || tab === 'archived') && { value: 'archived', label: 'Archived', count: groups.archived!.length },
        ]} />
        {phone ? <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder="Search" aria-label="Search by name, description or record type" value={q} onChange={(e) => setQ(e.target.value)} /> : <Input.Search className="ss-list-search" allowClear placeholder="Search" aria-label="Search by name, description or record type" value={q} onChange={(e) => setQ(e.target.value)} />}
        {filed && <FilterFold active={(folder ? 1 : 0) + (mine ? 1 : 0)}>{folders.length > 0 && <Select className="rp-folder" allowClear placeholder="Folder" aria-label="Folder" value={folder ?? undefined} onChange={(v?: string) => set({ folder: v ?? null })} showSearch={searchBox(folders.length)} options={[...folders, ...(unfiled ? [{ value: 'none', label: `No folder (${unfiled})` }] : [])]} />}
        <Select className="rp-by" aria-label="Created by" value={mine ? 'me' : 'all'} onChange={(v) => set({ by: v === 'me' ? 'me' : null })} options={[{ value: 'all', label: 'Everyone’s' }, { value: 'me', label: 'Created by me' }]} />
        </FilterFold>}
        <span className="ls-sort-slot" />
      </div>
      {you && !words.length ? front : <Sheet><DataTable<Item> key={tab} showHeader={!phone} opens={{ to: open }} rowKey={(i) => `${i.kind}:${i.id}`} dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={[mixed ? 'Type' : tab === 'dashboards' ? 'Home page for' : 'Folder', 'Last used']}
        locale={{ emptyText: words.length || folder || mine ? 'No results' : EMPTY[tab] }}
        columns={[
          { title: 'Name', key: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, i) => <div className="rp-name"><Link to={open(i)} className="ss-row-link">{i.name}</Link>{status(i)}{i.viewOf && !i.filtersOnly ? <small>View of {nameOf.get(i.viewOf)}</small> : i.description && <small>{i.description}</small>}</div> },
          ...(mixed ? [{ title: 'Type', key: 'kind', width: 130, render: (_: unknown, i: Item) => kindName(i) }] : []),
          ...(!phone && (filed || mixed) && pool.some((i) => i.folder) ? [{ title: 'Folder', key: 'folder', width: 180, render: (_: unknown, i: Item) => data.folders.find((f) => f.id === i.folder)?.name ?? '' }] : []),
          ...(!phone && tab === 'reports' ? [{ title: 'Records', key: 'object', width: 170, render: (_: unknown, i: Item) => getObject(i.object ?? '')?.plural ?? (i.object === 'audit_entry' ? 'Audit log' : '') }] : []),
          ...(tab === 'dashboards' ? [{ title: 'Home page for', key: 'roles', width: 260, render: (_: unknown, i: Item) => i.roles.map(roleName).join(', ') }] : []),
          ...(!mixed && new Set(shown.map((i) => i.owner ?? (i.library ? 'SupportSync' : ''))).size > 1 ? [{ title: 'Owner', key: 'owner', width: 160, render: (_: unknown, i: Item) => i.owner ?? (i.library ? 'SupportSync' : '') }] : []),
          ...(shown.filter((i) => i.used).length * 10 > shown.length ? [{ title: 'Last used', key: 'used', width: 130, sorter: (a: Item, b: Item) => String(a.used ?? '').localeCompare(String(b.used ?? '')), render: (_: unknown, i: Item) => (i.used ? formatDate(i.used) : '') }] : []),
          { title: '', key: 'actions', width: 56, align: 'right', render: (_, i) => (i.to ? null : <MoreActions label={`More actions for ${i.name}`} items={shelf.items(i, own(i))} />) },
        ]} /></Sheet>}
      <SettingsDialog open={dialog === 'settings'} home={data} onClose={() => setDialog(null)} />
      <OutsideDialog open={dialog === 'outside'} home={data} onClose={() => setDialog(null)} />
      <LibraryDialog open={dialog === 'library'} onClose={() => setDialog(null)} />
      <UsualDialog report={usualOf} home={data} onClose={() => setUsual(null)} />
      <FoldersDialog open={dialog === 'folders'} home={data} onClose={() => setDialog(null)} />
      <NewBoardDialog kind={dialog === 'dashboard' || dialog === 'pack' ? dialog : null} folderId={folder && folder !== 'none' ? folder : null} onClose={() => setDialog(null)} />
    </ReportsFrame>
  );
}
