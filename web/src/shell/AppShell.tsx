import { choosePlace, usePlaces } from '../lib/sign-in';
import { useUnsavedNotice } from '../lib/unsaved';
import { PrintedBy } from './PrintedBy';
import { lockScreen } from '../lib/lock';
import { Presence } from '../platform/Presence';
import { RouteBoundary } from './ErrorBoundary';
import { SigningCheck } from '../modules/security/SigningCheck';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App as AntApp, AutoComplete, Avatar, Badge, Button, Dropdown, Empty, Input, List, Popover, Result, Spin, Tooltip, Typography, Watermark } from 'antd';
import { leave, useOffline } from '../lib/offline';
import { OfflineMark, useOfflineStore } from '../modules/offline/InApp';
import '../styles/offline.css';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useLayoutEffect, type ReactNode } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router';
import { nameOf, setPageTitle } from '../lib/title';
import type { Appearance } from '../App';
import { activeAgency, api } from '../lib/api';
import { AppearanceContext } from '../lib/appearance';
import { fromNow, initials } from '../lib/format';
import { useRecent } from '../lib/recent';
import { isCompany, useMeta } from '../lib/meta';
import { LockedPage } from './Locked';
import '../modules';
import { moduleRoutes, areaOf } from '../modules/registry';
import { ClockButton } from '../modules/time/ClockButton';
import { AssistantPanel, Spark, useAssistant } from '../modules/assistant/Panel';
import { useChat } from '../modules/assistant/useChat';
import { HelpButton } from '../modules/help/Help';
import { RecordForm } from '../platform/RecordForm';
import { useRecord } from '../lib/records';
import { useRowOpens } from '../platform/DataTable';
import { Frame, type Menu, type MenuArea } from '../ui/Frame';
import { SupportBar } from '../modules/security/SupportAccess';
import { RestrictedBar } from '../modules/security/RestrictedRecords';
import { RunBar } from '../modules/tasks/run';
import { Icon, type IconName } from '../ui/Icon';
import { Nothing, Page } from '../ui/Page';
import { useSize } from '../ui/size';
import { BrandLogo, BrandMark } from './Brand';
import { buildAdmin, buildAreas, isAdmin, locate, SETTINGS_SECTIONS } from './nav';
import { useMarked } from '../lib/way-back';
import { useCalendarAlerts } from './CalendarAlerts';
import '../styles/nav.css';
import '../styles/supervision.css';

const HomePage = lazy(() => import('../pages/HomePage').then((m) => ({ default: m.HomePage })));
const ObjectRoute = lazy(() => import('../platform/ObjectRoute').then((m) => ({ default: m.ObjectRoute })));
const ReportConcern = lazy(() => import('../modules/compliance/ReportConcern').then((m) => ({ default: m.ReportConcern })));
const RecordPage = lazy(() => import('../platform/RecordPage').then((m) => ({ default: m.RecordPage })));

interface Notice { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

function GlobalSearch() {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [term, setTerm] = useState(''); const [open, setOpen] = useState(false); const recent = useRecent(undefined, open);
  const ref = useRef<{ focus: () => void } | null>(null);
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key === 'k' && (event.metaKey || event.ctrlKey)) || (event.key === '/' && !['INPUT', 'TEXTAREA'].includes((event.target as HTMLElement).tagName) && !(event.target as HTMLElement).isContentEditable)) {
        event.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const { data, isFetching } = useQuery({ queryKey: ['search', term], queryFn: () => api<{ groups: Array<{ object: string; label: string; results: Array<{ id: string; name: string }> }> }>(`/api/search?q=${encodeURIComponent(term)}`), enabled: term.length >= 2 });
  // Before anything is typed: the records this person opened last.
  const options = term.length >= 2 ? (data?.groups ?? []).map((group) => ({ label: group.label, options: group.results.map((r) => ({ value: `${group.object}:${r.id}`, label: r.name as ReactNode })) }))
    : !text && recent.data?.length ? [{ label: 'Recently viewed', options: recent.data.map((r) => ({ value: `${r.object}:${r.id}`, label: <span className="fr-recent"><span>{r.name}</span><small>{r.label}</small></span> as ReactNode })) }] : [];
  return (
    <AutoComplete
      className="ss-global-search"
      value={text}
      options={options}
      onSearch={setText} onOpenChange={setOpen}
      onSelect={(value: string) => { const [object, id] = value.split(':'); setText(''); navigate(`/o/${object}/${id}`); }}
      notFoundContent={term.length >= 2 ? (isFetching ? <Spin size="small" /> : 'No matches') : null}
      popupMatchSelectWidth={360}
    >
      <Input ref={ref as never} prefix={<Icon name="search" />} placeholder="Search" allowClear aria-label="Search" suffix={<kbd className="ss-kbd ss-hide-phone">/</kbd>} />
    </AutoComplete>
  );
}

function Notifications() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const rowOpens = useRowOpens<Notice>();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Notice[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 });
  useCalendarAlerts(data?.items);
  const markAll = async () => { await api('/api/notifications/read', { json: {} }); void client.invalidateQueries({ queryKey: ['notifications'] }); };
  const openItem = async (item: Notice) => {
    if (!item.read_at) { await api('/api/notifications/read', { json: { ids: [item.id] } }); void client.invalidateQueries({ queryKey: ['notifications'] }); }
    if (item.link) { setOpen(false); navigate(item.link); }
  };
  const content = (
    <div className="ss-notifications">
      {!data?.items.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No notifications" /> : (
        <List
          size="small" dataSource={data.items}
          renderItem={(item) => (
            <List.Item {...rowOpens(item, { run: (i) => void openItem(i), to: (i) => i.link })} className={item.read_at ? 'ss-opens' : 'ss-opens ss-notice-unread'}>
              <List.Item.Meta title={item.title} description={<>{item.body && <div>{item.body}</div>}<Typography.Text type="secondary">{fromNow(item.created_at)}</Typography.Text></>} />
            </List.Item>
          )}
        />
      )}
    </div>
  );
  return (
    <Popover trigger="click" placement="bottomRight" open={open} onOpenChange={setOpen} content={content}
      title={<div className="ss-notifications-head"><span>Notifications</span>{data?.unread ? <Button type="link" size="small" icon={<Icon name="check" />} onClick={() => void markAll()}>Mark all read</Button> : null}</div>}>
      <Badge dot={Boolean(data?.unread)} offset={[-9, 9]} className="ss-new-dot"><Button type="text" icon={<Icon name="bell" size={20} />} aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ''}`} /></Badge>
    </Popover>
  );
}

/** An icon that leads somewhere: one link with a name, not a button inside a link. */
function IconLink({ to, label, icon, on }: { to: string; label: string; icon: IconName; on: boolean }) {
  const navigate = useNavigate();
  return <Tooltip title={label}><Button type="text" href={to} icon={<Icon name={icon} size={20} />} aria-label={label} aria-current={on ? 'page' : undefined} className={on ? 'is-active' : undefined} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navigate(to); }} /></Tooltip>;
}

export function AppShell({ appearance, setAppearance, compact, setCompact }: { appearance: Appearance; setAppearance: (a: Appearance) => void; compact: boolean; setCompact: (c: boolean) => void }) {
  useUnsavedNotice(); useOfflineStore(); const kept = useOffline(); const { modal } = AntApp.useApp();
  const { meta, can } = useMeta(); const paper = can('feature.print');
  useEffect(() => { document.documentElement.classList.toggle('no-paper', !paper); }, [paper]);
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const phone = useSize() === 'phone';
  const assistantOn = useAssistant().data?.problem === null; const chat = useChat();
  const [assistant, setAssistant] = useState(() => sessionStorage.getItem('supportsync.assistant.open') === '1');
  const showAssistant = (on: boolean) => { setAssistant(on); sessionStorage.setItem('supportsync.assistant.open', on ? '1' : '0'); };
  const [concern, setConcern] = useState(false);
  const [createObject, setCreateObject] = useState<string | null>(null);
  // Ctrl or Cmd with the full stop opens the assistant and puts the cursor in its question box, from any screen (TELE-183).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '.' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      e.preventDefault(); showAssistant(true);
      let tries = 0; const find = () => { const box = document.querySelector<HTMLTextAreaElement>('[aria-label="Message to the assistant"]'); if (box) box.focus(); else if (++tries < 40) setTimeout(find, 100); }; find();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Q opens a new task from any screen (Asana's quick add). A record on screen is linked to it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.key !== 'q' || e.metaKey || e.ctrlKey || e.altKey || at.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(at.tagName) || at.closest('[role="dialog"], [role="listbox"], [role="menu"]') || !can('task.create')) return;
      e.preventDefault(); setCreateObject('task');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [can]);
  const onScreen = /^\/o\/(member|episode|referral|lead|organization|contact|opportunity)\/([0-9a-f-]{36})/.exec(location.pathname);
  const linked = createObject === 'task' && onScreen ? { key: `${onScreen[1]}_id`, id: onScreen[2]! } : null;
  const linkedRecord = useRecord(linked ? linked.key.replace(/_id$/, '') : 'member', linked?.id).data;
  // A page behind a switch the agency has not turned on is left out of the menu (member billing is off by default).
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const areas = useMemo(() => buildAreas(meta.objects, (p) => (p === 'feature.member_billing' ? memberBilling && (can('billing.post') || can('service_line.view')) : can(p)), isCompany(meta)), [meta, can, memberBilling]);
  // An address of the menu that this role does not have says so, instead of a page whose questions are all refused.
  const closed = useMemo(() => { const paths = (list: typeof areas) => list.flatMap((a) => a.pages.map((p) => p.path.split('?')[0]!)); const mine = new Set(paths(areas)); return new Set(paths(buildAreas(meta.objects, () => true, isCompany(meta))).filter((p) => !mine.has(p))); }, [areas, meta]);
  const adminGroups = useMemo(() => buildAdmin(meta.objects, can), [meta.objects, can]);
  const admin = isAdmin(can);
  const marked = useMarked();
  const where = locate(marked ?? location.pathname, areas, adminGroups, admin);
  // Set before the page's own effects run, so a page that names itself (a record, the inbox) wins.
  const [, kindKey, kindId] = /^\/o\/([^/]+)(?:\/([^/]+))?/.exec(location.pathname) ?? []; const kind = kindKey ? meta.objects.find((o) => o.key === kindKey) : undefined;
  const place = nameOf(location.pathname) ?? (kind ? (kindId ? kind.label : kind.plural) : where.kind === 'settings' ? 'Settings' : where.page?.label ?? where.area?.label ?? where.group?.label ?? null);
  useLayoutEffect(() => { setPageTitle(place); }, [place, location.pathname]);
  // A link to one part of a page (…#authorization) brings that part into view, also when it is drawn after its data arrives.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1)); if (!id) return undefined; let last = -1; let still = 0; const until = Date.now() + 5000; const stop = () => { window.clearInterval(timer); };
    const timer = window.setInterval(() => { const el = document.getElementById(id); if (Date.now() > until) { stop(); return; } if (!el) return; el.scrollIntoView({ block: 'start' }); const top = Math.round(el.getBoundingClientRect().top + window.scrollY); still = top === last ? still + 1 : 0; last = top; if (still > 4) stop(); }, 150);
    window.addEventListener('wheel', stop, { once: true, passive: true }); window.addEventListener('pointerdown', stop, { once: true }); window.addEventListener('keydown', stop, { once: true });
    return () => { stop(); window.removeEventListener('wheel', stop); window.removeEventListener('pointerdown', stop); window.removeEventListener('keydown', stop); };
  }, [location.pathname, location.hash, location.key]);
  const [quickFind, setQuickFind] = useState('');

  // The menu shows the daily areas, or Admin's own menu, or the personal Settings sections, depending on where the person is.
  const home = { label: `Back to ${meta.agency.branding.appName || 'SupportSync'}`, to: '/' };
  const find = quickFind.trim().toLowerCase();
  const found = adminGroups.map((g) => ({ ...g, pages: g.pages.filter((p) => !find || `${p.label} ${g.label} ${p.keywords ?? ''}`.toLowerCase().includes(find)) })).filter((g) => g.pages.length > 0);
  const menu: Menu = where.kind === 'admin' ? {
    label: 'Admin', back: home, groups: true, area: where.group?.key ?? (location.pathname === '/admin' ? 'admin-home' : undefined), page: where.page?.key,
    find: <div className="fr-find"><Input allowClear prefix={<Icon name="search" />} placeholder="Search admin" value={quickFind} onChange={(e) => setQuickFind(e.target.value)} aria-label="Search admin" /></div>,
    empty: find && !found.length ? <p className="fr-none" role="status">No admin pages match “{quickFind.trim()}”.</p> : undefined,
    areas: [...(find ? [] : [{ key: 'admin-home', label: 'Admin home', icon: 'admin', path: '/admin', pages: [] } satisfies MenuArea]), ...found.map((g) => ({ key: g.key, label: g.label, icon: g.icon, path: g.pages[0]!.path, pages: g.pages }))],
  } : where.kind === 'settings' ? {
    label: 'Settings', back: home, area: location.pathname.split('/')[2] ?? 'profile',
    areas: SETTINGS_SECTIONS.map((x) => ({ key: x.key, label: x.label, icon: x.icon, path: `/settings/${x.key}`, pages: [] })),
  } : { label: 'Main', area: where.area?.key ?? (location.pathname === '/' ? 'home' : undefined), page: where.page?.key, areas };

  const quickCreate = ['lead', 'referral', 'member', 'task', 'organization', 'contact', 'opportunity'].map((key) => meta.objects.find((o) => o.key === key)).filter((o) => o && can(`${o.key}.create`)).map((o) => ({ key: o!.key, label: o!.label, onClick: () => setCreateObject(o!.key) }));

  const signOut = async () => {
    await leave(true);
    await api('/api/auth/sign-out', { json: {} }).catch(() => undefined);
    activeAgency.clear();
    client.clear();
    navigate('/sign-in', { replace: true });
  };
  const switchAgency = (id: string) => { activeAgency.set(id); client.clear(); navigate('/'); window.location.reload(); };
  const brandName = meta.agency.branding.appName || 'SupportSync';

  const agencies = meta.agencies.length > 1 ? meta.agencies.map((a) => ({ key: `ag-${a.id}`, label: a.name, icon: a.id === meta.agency.id ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => switchAgency(a.id) })) : null;
  const createMenu = quickCreate.length > 0 && (
    <Dropdown trigger={['click']} menu={{ items: quickCreate }}><Button icon={<Icon name="plus" />}>New</Button></Dropdown>
  );
  const mine = usePlaces();
  const accountMenu = {
    items: [
      { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{meta.user.name}</strong><span>{meta.user.email}</span><span>{meta.role.name}</span></div> },
      { type: 'divider' as const },
      { key: 'appearance', icon: <Icon name="dark" />, label: 'Appearance', children: (['light', 'dark', 'system'] as const).map((value) => ({ key: `a-${value}`, label: value === 'light' ? 'Light' : value === 'dark' ? 'Dark' : 'System', icon: appearance === value ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setAppearance(value) })) },
      { key: 'density', icon: <Icon name="density" />, label: 'Density', children: [{ key: 'd-comfortable', label: 'Comfortable', icon: !compact ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setCompact(false) }, { key: 'd-compact', label: 'Compact', icon: compact ? <Icon name="check" /> : <span className="ss-icon-gap" />, onClick: () => setCompact(true) }] },
      ...(agencies ? [{ key: 'agency', icon: <Icon name="swap" />, label: 'Switch agency', children: agencies }] : []),
      { key: 'profile', icon: <Icon name="person" />, label: <Link to="/settings/profile">Profile</Link> },
      { key: 'settings', icon: <Icon name="settings" />, label: <Link to="/settings/profile">Settings</Link> },
      ...(admin ? [{ key: 'admin', icon: <Icon name="admin" />, label: <Link to="/admin">Admin</Link> }] : []),
      ...(mine.includes('member') ? [{ key: 'member', icon: <Icon name="person" />, label: <Link to="/my" onClick={() => choosePlace('member')}>Member website</Link> }] : []),
      ...(meta.platformOperator ? [{ key: 'console', icon: <Icon name="office" />, label: <Link to="/console">SupportSync console</Link> }] : []),
      { key: 'news', icon: <Icon name="flag" />, label: <Link to="/whats-new">What’s new</Link> },
      { key: 'status', icon: <Icon name="vitals" />, label: <a href="/status" target="_blank" rel="noreferrer">System status</a> },
      { key: 'accessibility', icon: <Icon name="person" />, label: <a href={`/accessibility?from=${encodeURIComponent(location.pathname)}`} target="_blank" rel="noreferrer">Accessibility</a> },
      { type: 'divider' as const },
      ...(isCompany(meta) ? [] : [{ key: 'concern', icon: <Icon name="shield" />, label: 'Report a concern', onClick: () => setConcern(true) }]),
      ...(can('offline.use') || kept.store !== 'off' || kept.toCheck ? [{ key: 'offline', icon: <Icon name="offline" />, label: <Link to="/offline">Offline work</Link> }] : []),
      { key: 'lock', icon: <Icon name="lock" />, label: 'Lock screen', onClick: () => lockScreen() },
      { key: 'out', icon: <Icon name="signout" />, label: 'Sign out', onClick: () => { const n = kept.waiting.length; if (n) modal.confirm({ title: 'Sign out?', content: `${n === 1 ? '1 entry is' : `${n} entries are`} not sent yet. They stay on this device and are sent after you sign in here again.`, okText: 'Sign out', onOk: signOut }); else void signOut(); } },
    ],
  };
  const own = meta.agency.branding;
  const brand = {
    to: '/', label: `${brandName} home`,
    full: own.logoUrl ? <><span className="ss-own-logo"><img src={own.logoUrl} alt={own.appName ? '' : meta.agency.name} /></span>{own.appName && <span>{own.appName}</span>}</> : own.appName ? <span>{own.appName}</span> : <BrandLogo tone="auto" />,
    mark: own.logoUrl ? <span className="ss-own-logo"><img src={own.logoUrl} alt="" /></span> : <BrandMark />,
    place: agencies ? <Dropdown trigger={['click']} menu={{ items: agencies }}><button type="button" aria-label={`${meta.agency.name}, switch agency`}><span>{meta.agency.name}</span><Icon name="down" size={12} /></button></Dropdown> : own.logoUrl && own.logoNamed && !own.appName ? undefined : <div><span>{meta.agency.name}</span></div>,
  };

  return (
    <Frame
      mainId="ss-main" going={<><SupportBar /><RestrictedBar /><RunBar />{meta.notCleared && <Alert type="warning" banner title={meta.notCleared} action={<Link to={`/workforce/staff/${meta.user.id}`}>My requirements</Link>} />}</>} menu={menu} brand={brand} search={<GlobalSearch />} create={createMenu} phone={['home', 'tasks', 'calendar', 'members'].flatMap((key) => areas.find((a) => a.key === key) ?? [])}
      phoneMore={(
        <>
          {createMenu}
          <HelpButton named />
          {admin && where.kind !== 'admin' && <Link to="/admin"><Button icon={<Icon name="admin" />}>Admin</Button></Link>}
          <Link to="/settings/profile"><Button icon={<Icon name="settings" />}>Settings</Button></Link>
        </>
      )}
      tools={(
        <>
          {can('feature.time_clock') && <ClockButton narrow={phone} />}
          {assistantOn && <Tooltip title="Assistant"><Button type="text" icon={<Spark />} aria-label="Assistant" aria-expanded={assistant} className={assistant ? 'is-active' : undefined} onClick={() => showAssistant(!assistant)} /></Tooltip>}
          {!phone && <HelpButton />}
          {!phone && admin && <IconLink to="/admin" label="Admin" icon="admin" on={where.kind === 'admin'} />}
          {!phone && <IconLink to="/settings/profile" label="Settings" icon="settings" on={where.kind === 'settings'} />}
          <OfflineMark />
          <Notifications />
          <Dropdown trigger={['click']} menu={accountMenu}>
            <Tooltip title={meta.user.name} placement="bottomRight"><Button type="text" className="ss-user-button" aria-label="Account"><Presence userId={meta.user.id}><Avatar size={28} className="ss-avatar">{initials(meta.user.name)}</Avatar></Presence></Button></Tooltip>
          </Dropdown>
        </>
      )}
      beside={assistantOn && assistant ? <AssistantPanel chat={chat} onClose={() => showAssistant(false)} /> : undefined}
    >
          <AppearanceContext.Provider value={{ appearance, setAppearance, compact, setCompact }}>
          <PrintedBy />
          {/* A trainee's screens carry their name, so that a picture of one shows whose screen it was (WORK-133). */}
          <TraineeMark name={meta.role.key === 'trainee' ? meta.user.name : null}>
          <RouteBoundary>
          <Suspense fallback={<div className="ss-center-block"><Spin /></div>}>
            {closed.has(location.pathname) && areaOf(location.pathname) && !can(areaOf(location.pathname)!) ? <LockedPage module={areaOf(location.pathname)!.slice('module.'.length)} /> : closed.has(location.pathname) ? <Page><Nothing title="Your role does not include this page" action={<Link to="/"><Button>Go to Home</Button></Link>}>An administrator can change what your role may see.</Nothing></Page> : <Routes>
              <Route index element={<HomePage />} />
              {moduleRoutes().map((route) => { const area = areaOf(`/${route.path.replace(/^\//, '').replace(/\/\*$/, '')}`); return <Route key={route.path} path={route.path} element={area && !can(area) ? <LockedPage module={area.slice('module.'.length)} /> : <route.element />} />; })}
              <Route path="o/:object" element={<ObjectRoute />} />
              <Route path="o/:object/:id" element={<RecordPage />} />
              <Route path="*" element={<Result status="404" title="Page not found" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />} />
            </Routes>}
          </Suspense>
          </RouteBoundary>
          </TraineeMark>
          </AppearanceContext.Provider>
      <SigningCheck />
      {concern && <Suspense fallback={null}><ReportConcern onClose={() => setConcern(false)} /></Suspense>}
      {createObject && (!linked || linkedRecord) && <RecordForm object={createObject} open
        defaults={linked ? { [linked.key]: linked.id, ...(linked.key === 'episode_id' && linkedRecord?.member_id ? { member_id: linkedRecord.member_id } : {}) } : undefined}
        defaultLabels={linked && linkedRecord ? { [linked.key]: String(linkedRecord._name ?? ''), ...(linked.key === 'episode_id' ? { member_id: String((linkedRecord._labels as Record<string, string> | undefined)?.member_id ?? '') } : {}) } : undefined}
        onClose={() => setCreateObject(null)} onSaved={(saved) => navigate(`/o/${createObject}/${saved.id}`)} />}
    </Frame>
  );
}

function TraineeMark({ name, children }: { name: string | null; children: ReactNode }) {
  return name ? <Watermark content={[name, 'Trainee']}>{children}</Watermark> : <>{children}</>;
}
