import { RouteBoundary } from './ErrorBoundary';
import { SigningCheck } from '../modules/security/SigningCheck';
import { BankOutlined, ArrowLeftOutlined, BellOutlined, BulbOutlined, CheckOutlined, ControlOutlined, LogoutOutlined, MenuOutlined, PlusOutlined, SafetyOutlined, SearchOutlined, SettingOutlined, SwapOutlined, UserOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, AutoComplete, Avatar, Badge, Button, Drawer, Dropdown, Empty, Grid, Input, Layout, List, Menu, Popover, Result, Spin, Tabs, Tooltip, Typography } from 'antd';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router';
import { setPageTitle } from '../lib/title';
import type { Appearance } from '../App';
import { activeAgency, api } from '../lib/api';
import { AppearanceContext } from '../lib/appearance';
import { fromNow, initials } from '../lib/format';
import { isCompany, useMeta } from '../lib/meta';
import '../modules';
import { moduleRoutes } from '../modules/registry';
import { ClockButton } from '../modules/time/ClockButton';
import { AssistantPanel, Spark, useAssistant } from '../modules/assistant/Panel';
import { useChat } from '../modules/assistant/useChat';
import { HelpButton } from '../modules/help/Help';
import { confirmSignOut } from '../modules/time/sign-out';
import { RecordForm } from '../platform/RecordForm';
import { useRowOpens } from '../platform/DataTable';
import { BrandLogo, BrandMark } from './Brand';
import { buildAdmin, buildAreas, isAdmin, locate, SETTINGS_SECTIONS } from './nav';
import { useCalendarAlerts } from './CalendarAlerts';
import '../styles/nav.css';

const HomePage = lazy(() => import('../pages/HomePage').then((m) => ({ default: m.HomePage })));
const ObjectRoute = lazy(() => import('../platform/ObjectRoute').then((m) => ({ default: m.ObjectRoute })));
const ReportConcern = lazy(() => import('../modules/compliance/ReportConcern').then((m) => ({ default: m.ReportConcern })));
const RecordPage = lazy(() => import('../platform/RecordPage').then((m) => ({ default: m.RecordPage })));

interface Notice { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }

function GlobalSearch({ short }: { short: boolean }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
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
  const options = (data?.groups ?? []).map((group) => ({ label: group.label, options: group.results.map((r) => ({ value: `${group.object}:${r.id}`, label: r.name })) }));
  return (
    <AutoComplete
      className="ss-global-search"
      value={text}
      options={options}
      onSearch={setText}
      onSelect={(value: string) => { const [object, id] = value.split(':'); setText(''); navigate(`/o/${object}/${id}`); }}
      notFoundContent={term.length >= 2 ? (isFetching ? <Spin size="small" /> : 'No matches') : null}
      popupMatchSelectWidth={420}
    >
      <Input ref={ref as never} prefix={<SearchOutlined />} placeholder={short ? 'Search' : 'Search'} allowClear aria-label="Search" suffix={short ? undefined : <kbd className="ss-kbd">/</kbd>} />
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
      title={<div className="ss-notifications-head"><span>Notifications</span>{data?.unread ? <Button type="link" size="small" icon={<CheckOutlined />} onClick={() => void markAll()}>Mark all read</Button> : null}</div>}>
      <Badge count={data?.unread ?? 0} size="small" offset={[-4, 4]}><Button type="text" icon={<BellOutlined />} aria-label={`Notifications${data?.unread ? `, ${data.unread} unread` : ''}`} /></Badge>
    </Popover>
  );
}

export function AppShell({ appearance, setAppearance, compact, setCompact }: { appearance: Appearance; setAppearance: (a: Appearance) => void; compact: boolean; setCompact: (c: boolean) => void }) {
  const { meta, can } = useMeta();
  const { modal, message } = App.useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('supportsync.nav') === 'collapsed');
  const [drawer, setDrawer] = useState(false);
  const assistantOn = useAssistant().data?.problem === null; const chat = useChat();
  const [assistant, setAssistant] = useState(() => sessionStorage.getItem('supportsync.assistant.open') === '1');
  const showAssistant = (on: boolean) => { setAssistant(on); sessionStorage.setItem('supportsync.assistant.open', on ? '1' : '0'); };
  const [concern, setConcern] = useState(false);
  const [createObject, setCreateObject] = useState<string | null>(null);
  // A page behind a switch the agency has not turned on is left out of the menu (member billing is off by default).
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const areas = useMemo(() => buildAreas(meta.objects, (p) => (p === 'feature.member_billing' ? memberBilling && (can('billing.post') || can('service_line.view')) : can(p)), isCompany(meta)), [meta, can, memberBilling]);
  const adminGroups = useMemo(() => buildAdmin(meta.objects, can), [meta.objects, can]);
  const admin = isAdmin(can);
  const where = locate(location.pathname, areas, adminGroups, admin);
  // Set before the page's own effects run, so a page that names itself (a record, the inbox) wins.
  const place = where.kind === 'settings' ? 'Settings' : where.page?.label ?? where.area?.label ?? where.group?.label ?? (location.pathname === '/admin' ? 'Admin' : 'Home');
  useLayoutEffect(() => { setPageTitle(place); }, [place, location.pathname]);
  const [quickFind, setQuickFind] = useState('');
  useEffect(() => { setDrawer(false); }, [location.pathname]);

  // The sidebar shows the daily areas, or Admin's own menu, or the personal Settings sections, depending on where the person is.
  const appMenu = (
    <Menu
      mode="inline" theme="dark" className="ss-nav-menu"
      selectedKeys={[where.kind === 'app' ? (where.area?.key ?? (location.pathname === '/' ? 'home' : '')) : '']}
      items={areas.map((area) => ({ key: area.key, icon: area.icon, label: <Link to={area.path}>{area.label}</Link> }))}
    />
  );
  const find = quickFind.trim().toLowerCase();
  const adminMenu = (
    <>
      <div className="ss-nav-find"><Input size="small" allowClear prefix={<SearchOutlined />} placeholder="Search admin" value={quickFind} onChange={(e) => setQuickFind(e.target.value)} aria-label="Search admin" /></div>
      <Menu
        mode="inline" theme="dark" className="ss-nav-menu"
        selectedKeys={[where.page?.key ?? (location.pathname === '/admin' ? 'admin-home' : '')]}
        items={[
          { key: 'back', icon: <ArrowLeftOutlined />, label: <Link to="/">Back to {meta.agency.branding.appName || 'SupportSync'}</Link> },
          { key: 'admin-home', icon: <ControlOutlined />, label: <Link to="/admin">Admin home</Link> },
          ...adminGroups.map((g) => ({ g, pages: g.pages.filter((p) => !find || `${p.label} ${g.label} ${p.keywords ?? ''}`.toLowerCase().includes(find)) }))
            .filter(({ pages }) => pages.length > 0)
            .map(({ g, pages }) => ({ type: 'group' as const, key: g.key, label: g.label, children: pages.map((p) => ({ key: p.key, label: <Link to={p.path}>{p.label}</Link> })) })),
        ]}
      />
      {find && !adminGroups.some((g) => g.pages.some((p) => `${p.label} ${g.label} ${p.keywords ?? ''}`.toLowerCase().includes(find))) && <p className="ss-nav-empty" role="status">No admin pages match “{quickFind.trim()}”.</p>}
    </>
  );
  const settingsMenu = (
    <Menu
      mode="inline" theme="dark" className="ss-nav-menu"
      selectedKeys={[location.pathname.split('/')[2] ?? 'profile']}
      items={[
        { key: 'back', icon: <ArrowLeftOutlined />, label: <Link to="/">Back to {meta.agency.branding.appName || 'SupportSync'}</Link> },
        { type: 'group' as const, key: 'settings', label: 'Settings', children: SETTINGS_SECTIONS.map((s) => ({ key: s.key, icon: s.icon, label: <Link to={`/settings/${s.key}`}>{s.label}</Link> })) },
      ]}
    />
  );
  const menu = where.kind === 'admin' ? adminMenu : where.kind === 'settings' ? settingsMenu : appMenu;

  // An area's other screens, as tabs across the top of the page.
  const areaTabs = where.kind === 'app' && where.area && where.area.pages.length > 1 ? (
    <nav className="ss-area-tabs" aria-label={where.area.label}>
      <Tabs activeKey={where.page?.key ?? ''} onChange={(key) => navigate(key)} items={where.area.pages.map((p) => ({ key: p.key, label: <Link to={p.path} className="ss-area-tab-link" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) e.preventDefault(); else e.stopPropagation(); }}>{p.label}</Link> }))} />
    </nav>
  ) : where.kind === 'admin' && where.group ? (
    <nav className="ss-admin-crumb" aria-label="Breadcrumb"><Link to="/admin">Admin</Link><span aria-hidden>/</span><span>{where.group.label}</span>{where.page && <><span aria-hidden>/</span><span aria-current="page">{where.page.label}</span></>}</nav>
  ) : null;

  const quickCreate = ['lead', 'referral', 'member', 'task', 'organization', 'contact', 'opportunity'].map((key) => meta.objects.find((o) => o.key === key)).filter((o) => o && can(`${o.key}.create`)).map((o) => ({ key: o!.key, label: o!.label, onClick: () => setCreateObject(o!.key) }));

  const signOut = async () => {
    if (!(await confirmSignOut(client, modal, (e) => void message.error(e instanceof Error ? e.message : 'Could not clock out.')))) return;
    await api('/api/auth/sign-out', { json: {} }).catch(() => undefined);
    activeAgency.clear();
    client.clear();
    navigate('/sign-in', { replace: true });
  };
  const switchAgency = (id: string) => { activeAgency.set(id); client.clear(); navigate('/'); window.location.reload(); };
  const toggleCollapsed = () => { const next = !collapsed; setCollapsed(next); localStorage.setItem('supportsync.nav', next ? 'collapsed' : 'open'); };
  const brandName = meta.agency.branding.appName || 'SupportSync';

  const brand = (
    <Link to="/" className="ss-brand" aria-label={`${brandName} home`}>
      {meta.agency.branding.logoUrl
        ? <img src={meta.agency.branding.logoUrl} alt="" className="ss-brand-logo ss-brand-logo-custom" />
        : (collapsed && !mobile) && <BrandMark className="ss-brand-logo" />}
      {(!collapsed || mobile) && (
        <span className="ss-brand-text">
          {meta.agency.branding.appName || meta.agency.branding.logoUrl ? <span className="ss-brand-name">{brandName}</span> : <BrandLogo tone="reversed" className="ss-brand-wordmark" />}
          <span className="ss-brand-agency">{meta.agency.name}</span>
        </span>
      )}
    </Link>
  );

  return (
    <Layout className={`ss-shell${assistantOn && assistant ? ' has-assistant' : ''}`}>
      <a href="#ss-main" className="ss-skip-link">Skip to main content</a>
      {!mobile && (
        <Layout.Sider width={248} collapsedWidth={64} collapsed={collapsed} className="ss-sider" theme="dark">
          {brand}
          <nav aria-label={where.kind === 'admin' ? 'Admin' : where.kind === 'settings' ? 'Settings' : 'Main'} className="ss-nav-scroll">{menu}</nav>
        </Layout.Sider>
      )}
      <Drawer placement="left" open={mobile && drawer} onClose={() => setDrawer(false)} size={290} className="ss-nav-drawer" title={brand} closable>
        <nav aria-label={where.kind === 'admin' ? 'Admin' : where.kind === 'settings' ? 'Settings' : 'Main'}>{menu}</nav>
      </Drawer>
      <Layout>
        <Layout.Header className="ss-header">
          <Button type="text" icon={<MenuOutlined />} aria-label={mobile ? 'Open menu' : collapsed ? 'Expand menu' : 'Collapse menu'} onClick={() => (mobile ? setDrawer(true) : toggleCollapsed())} />
          <GlobalSearch short={mobile} />
          <span className="ss-toolbar-spacer" />
          {quickCreate.length > 0 && (
            <Dropdown trigger={['click']} menu={{ items: quickCreate }}>
              <Button type="primary" icon={<PlusOutlined />} aria-label="New">{!mobile && 'New'}</Button>
            </Dropdown>
          )}
          {can('feature.time_clock') && <ClockButton mobile={mobile} />}
          <Notifications />
          {admin && <Tooltip title="Admin"><Link to="/admin"><Button type="text" icon={<ControlOutlined />} aria-label="Admin" className={where.kind === 'admin' ? 'is-active' : undefined} /></Link></Tooltip>}
          {assistantOn && <Tooltip title="Assistant"><Button type="text" icon={<Spark />} aria-label="Assistant" aria-expanded={assistant} className={assistant ? 'is-active' : undefined} onClick={() => showAssistant(!assistant)} /></Tooltip>}
          <HelpButton />
          <Tooltip title="Settings"><Link to="/settings/profile" className="ss-header-settings"><Button type="text" icon={<SettingOutlined />} aria-label="Settings" className={where.kind === 'settings' ? 'is-active' : undefined} /></Link></Tooltip>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{meta.user.name}</strong><span>{meta.user.email}</span><span>{meta.role.name}</span></div> },
                { type: 'divider' },
                { key: 'appearance', icon: <BulbOutlined />, label: 'Appearance', children: (['light', 'dark', 'system'] as const).map((value) => ({ key: `a-${value}`, label: value === 'light' ? 'Light' : value === 'dark' ? 'Dark' : 'System', icon: appearance === value ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setAppearance(value) })) },
                { key: 'density', icon: <MenuOutlined />, label: 'Density', children: [{ key: 'd-comfortable', label: 'Comfortable', icon: !compact ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setCompact(false) }, { key: 'd-compact', label: 'Compact', icon: compact ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setCompact(true) }] },
                ...(meta.agencies.length > 1 ? [{ key: 'agency', icon: <SwapOutlined />, label: 'Switch agency', children: meta.agencies.map((a) => ({ key: `ag-${a.id}`, label: a.name, icon: a.id === meta.agency.id ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => switchAgency(a.id) })) }] : []),
                { key: 'profile', icon: <UserOutlined />, label: <Link to="/settings/profile">Profile</Link> },
                { key: 'settings', icon: <SettingOutlined />, label: <Link to="/settings/profile">Settings</Link> },
                ...(admin ? [{ key: 'admin', icon: <ControlOutlined />, label: <Link to="/admin">Admin</Link> }] : []),
                ...(meta.platformOperator ? [{ key: 'console', icon: <BankOutlined />, label: <Link to="/console">SupportSync console</Link> }] : []),
                { type: 'divider' },
                ...(isCompany(meta) ? [] : [{ key: 'concern', icon: <SafetyOutlined />, label: 'Report a concern', onClick: () => setConcern(true) }]),
                { key: 'out', icon: <LogoutOutlined />, label: 'Sign out', onClick: () => void signOut() },
              ],
            }}
          >
            <Tooltip title={meta.user.name} placement="bottomRight"><Button type="text" className="ss-user-button" aria-label="Account"><Avatar size={28} className="ss-avatar">{initials(meta.user.name)}</Avatar></Button></Tooltip>
          </Dropdown>
        </Layout.Header>
        <Layout.Content id="ss-main" className="ss-content" tabIndex={-1}>
          {areaTabs}
          <AppearanceContext.Provider value={{ appearance, setAppearance, compact, setCompact }}>
          <RouteBoundary>
          <Suspense fallback={<div className="ss-center-block"><Spin /></div>}>
            <Routes>
              <Route index element={<HomePage />} />
              {moduleRoutes().map((route) => <Route key={route.path} path={route.path} element={<route.element />} />)}
              <Route path="o/:object" element={<ObjectRoute />} />
              <Route path="o/:object/:id" element={<RecordPage />} />
              <Route path="*" element={<Result status="404" title="Page not found" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />} />
            </Routes>
          </Suspense>
          </RouteBoundary>
          </AppearanceContext.Provider>
        </Layout.Content>
      </Layout>
      <SigningCheck />
      {assistantOn && assistant && <AssistantPanel chat={chat} onClose={() => showAssistant(false)} />}
      {concern && <Suspense fallback={null}><ReportConcern onClose={() => setConcern(false)} /></Suspense>}
      {createObject && <RecordForm object={createObject} open onClose={() => setCreateObject(null)} onSaved={(saved) => navigate(`/o/${createObject}/${saved.id}`)} />}
    </Layout>
  );
}
