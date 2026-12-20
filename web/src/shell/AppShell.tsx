import { BellOutlined, BulbOutlined, CheckOutlined, HomeOutlined, LogoutOutlined, MenuOutlined, PlusOutlined, SearchOutlined, SwapOutlined, UserOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AutoComplete, Avatar, Badge, Button, Drawer, Dropdown, Empty, Grid, Input, Layout, List, Menu, Popover, Result, Spin, Tooltip, Typography } from 'antd';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { Appearance } from '../App';
import { activeAgency, api } from '../lib/api';
import { fromNow, initials } from '../lib/format';
import { useMeta } from '../lib/meta';
import '../modules';
import { moduleRoutes } from '../modules/registry';
import { RecordForm } from '../platform/RecordForm';
import { BrandLogo, BrandMark } from './Brand';
import { buildNav } from './nav';

const HomePage = lazy(() => import('../pages/HomePage').then((m) => ({ default: m.HomePage })));
const ObjectRoute = lazy(() => import('../platform/ObjectRoute').then((m) => ({ default: m.ObjectRoute })));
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
      <Input ref={ref as never} prefix={<SearchOutlined />} placeholder={short ? 'Search' : 'Search members, referrals, organizations…'} allowClear aria-label="Search everything" suffix={short ? undefined : <kbd className="ss-kbd">/</kbd>} />
    </AutoComplete>
  );
}

function Notifications() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Notice[]; unread: number }>('/api/notifications'), refetchInterval: 60_000 });
  const markAll = async () => { await api('/api/notifications/read', { json: {} }); void client.invalidateQueries({ queryKey: ['notifications'] }); };
  const openItem = async (item: Notice) => {
    if (!item.read_at) { await api('/api/notifications/read', { json: { ids: [item.id] } }); void client.invalidateQueries({ queryKey: ['notifications'] }); }
    if (item.link) { setOpen(false); navigate(item.link); }
  };
  const content = (
    <div className="ss-notifications">
      {!data?.items.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="You are all caught up" /> : (
        <List
          size="small" dataSource={data.items}
          renderItem={(item) => (
            <List.Item className={item.read_at ? 'ss-notice' : 'ss-notice ss-notice-unread'} onClick={() => void openItem(item)}>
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
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('supportsync.nav') === 'collapsed');
  const [drawer, setDrawer] = useState(false);
  const [createObject, setCreateObject] = useState<string | null>(null);
  const groups = useMemo(() => buildNav(meta.objects, can), [meta.objects, can]);
  useEffect(() => { setDrawer(false); }, [location.pathname]);

  const entries = groups.flatMap((g) => g.items);
  const selected = [...entries].sort((a, b) => b.path.length - a.path.length).find((e) => location.pathname === e.path || location.pathname.startsWith(`${e.path}/`))?.key ?? (location.pathname === '/' ? 'home' : '');
  const openGroup = groups.find((g) => g.items.some((i) => i.key === selected))?.key;
  const [openKeys, setOpenKeys] = useState<string[]>(openGroup ? [openGroup] : ['work', 'care']);
  useEffect(() => { if (openGroup) setOpenKeys((keys) => (keys.includes(openGroup) ? keys : [...keys, openGroup])); }, [openGroup]);

  const menu = (
    <Menu
      mode="inline"
      theme="dark"
      className="ss-nav-menu"
      selectedKeys={[selected]}
      openKeys={collapsed && !mobile ? undefined : openKeys}
      onOpenChange={setOpenKeys}
      items={[
        { key: 'home', icon: <HomeOutlined />, label: <Link to="/">Home</Link> },
        ...groups.map((group) => ({ key: group.key, icon: group.icon, label: group.label, children: group.items.map((item) => ({ key: item.key, label: <Link to={item.path}>{item.label}</Link> })) })),
      ]}
    />
  );

  const quickCreate = ['lead', 'referral', 'member', 'task', 'organization', 'contact', 'opportunity'].map((key) => meta.objects.find((o) => o.key === key)).filter((o) => o && can(`${o.key}.create`)).map((o) => ({ key: o!.key, label: o!.label, onClick: () => setCreateObject(o!.key) }));

  const signOut = async () => {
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
    <Layout className="ss-shell">
      <a href="#ss-main" className="ss-skip-link">Skip to main content</a>
      {!mobile && (
        <Layout.Sider width={248} collapsedWidth={64} collapsed={collapsed} className="ss-sider" theme="dark">
          {brand}
          <nav aria-label="Main" className="ss-nav-scroll">{menu}</nav>
        </Layout.Sider>
      )}
      <Drawer placement="left" open={mobile && drawer} onClose={() => setDrawer(false)} size={290} className="ss-nav-drawer" title={brand} closable>
        <nav aria-label="Main">{menu}</nav>
      </Drawer>
      <Layout>
        <Layout.Header className="ss-header">
          <Button type="text" icon={<MenuOutlined />} aria-label={mobile ? 'Open menu' : collapsed ? 'Expand menu' : 'Collapse menu'} onClick={() => (mobile ? setDrawer(true) : toggleCollapsed())} />
          <GlobalSearch short={mobile} />
          <span className="ss-toolbar-spacer" />
          {quickCreate.length > 0 && (
            <Dropdown trigger={['click']} menu={{ items: quickCreate }}>
              <Button type="primary" icon={<PlusOutlined />} aria-label="Create new">{!mobile && 'New'}</Button>
            </Dropdown>
          )}
          <Notifications />
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{meta.user.name}</strong><span>{meta.user.email}</span><span>{meta.role.name}</span></div> },
                { type: 'divider' },
                { key: 'appearance', icon: <BulbOutlined />, label: 'Appearance', children: (['light', 'dark', 'system'] as const).map((value) => ({ key: `a-${value}`, label: value === 'light' ? 'Light' : value === 'dark' ? 'Dark' : 'Match my device', icon: appearance === value ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setAppearance(value) })) },
                { key: 'density', icon: <MenuOutlined />, label: 'Spacing', children: [{ key: 'd-comfortable', label: 'Comfortable', icon: !compact ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setCompact(false) }, { key: 'd-compact', label: 'Compact', icon: compact ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => setCompact(true) }] },
                ...(meta.agencies.length > 1 ? [{ key: 'agency', icon: <SwapOutlined />, label: 'Switch agency', children: meta.agencies.map((a) => ({ key: `ag-${a.id}`, label: a.name, icon: a.id === meta.agency.id ? <CheckOutlined /> : <span className="ss-icon-gap" />, onClick: () => switchAgency(a.id) })) }] : []),
                { key: 'profile', icon: <UserOutlined />, label: <Link to="/account">My account</Link> },
                { type: 'divider' },
                { key: 'out', icon: <LogoutOutlined />, label: 'Sign out', onClick: () => void signOut() },
              ],
            }}
          >
            <Tooltip title={meta.user.name} placement="bottomRight"><Button type="text" className="ss-user-button" aria-label="Your account"><Avatar size={28} className="ss-avatar">{initials(meta.user.name)}</Avatar></Button></Tooltip>
          </Dropdown>
        </Layout.Header>
        <Layout.Content id="ss-main" className="ss-content" tabIndex={-1}>
          <Suspense fallback={<div className="ss-center-block"><Spin /></div>}>
            <Routes>
              <Route index element={<HomePage />} />
              {moduleRoutes().map((route) => <Route key={route.path} path={route.path} element={<route.element />} />)}
              <Route path="o/:object" element={<ObjectRoute />} />
              <Route path="o/:object/:id" element={<RecordPage />} />
              <Route path="*" element={<Result status="404" title="Page not found" subTitle="The page may have moved, or the address may be wrong." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />} />
            </Routes>
          </Suspense>
        </Layout.Content>
      </Layout>
      {createObject && <RecordForm object={createObject} open onClose={() => setCreateObject(null)} onSaved={(saved) => navigate(`/o/${createObject}/${saved.id}`)} />}
    </Layout>
  );
}
