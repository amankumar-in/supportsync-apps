// SupportSync's own administration: the agencies it serves, their onboarding and go-live, packages and Operators.
// Separate from an agency's app, as Shopify Partners and Stripe Connect separate the platform from its accounts.
import { AuditOutlined, BankOutlined, GiftOutlined, InboxOutlined, LogoutOutlined, MenuOutlined, ProfileOutlined, RocketOutlined, SafetyCertificateOutlined, SettingOutlined, ShopOutlined, TeamOutlined, ReadOutlined, SwapOutlined, ControlOutlined, DollarOutlined, AppstoreOutlined, HeartOutlined, AlertOutlined, NotificationOutlined } from '@ant-design/icons';
import { Button, Drawer, Dropdown, Grid, Layout, Menu, Result, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { activeAgency } from '../lib/api';
import { setDisplayTimeZone } from '../lib/format';
import { BrandLogo } from '../shell/Brand';
import { capi, useOperator } from './api';
import { LoadError, Loading } from './bits';
import { useSave } from './useSave';
import '../styles/onboarding.css';
import '../styles/console.css';

const page = <K extends string>(load: () => Promise<Record<K, () => ReactNode>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })));
const AgenciesPage = page(() => import('./pages/AgenciesPage'), 'AgenciesPage');
const NewAgencyPage = page(() => import('./pages/NewAgencyPage'), 'NewAgencyPage');
const AgencyPage = page(() => import('./pages/AgencyPage'), 'AgencyPage');
const RequestsPage = page(() => import('./pages/RequestsPage'), 'RequestsPage');
const OnboardingPage = page(() => import('./pages/OnboardingPage'), 'OnboardingPage');
const TemplatePage = page(() => import('./pages/TemplatePage'), 'TemplatePage');
const ReadinessPage = page(() => import('./pages/ReadinessPage'), 'ReadinessPage');
const GuidancePage = page(() => import('./pages/GuidancePage'), 'GuidancePage');
const ReadinessSetupPage = page(() => import('./pages/ReadinessSetupPage'), 'ReadinessSetupPage');
const PackagesPage = page(() => import('./pages/PackagesPage'), 'PackagesPage');
const HealthPage = page(() => import('./pages/HealthPage'), 'HealthPage');
const IncidentsPage = page(() => import('./pages/IncidentsPage'), 'IncidentsPage');
const ReleaseNotesPage = page(() => import('./pages/ReleaseNotesPage'), 'ReleaseNotesPage');
const PacksPage = page(() => import('./pages/PacksPage'), 'PacksPage');
const PricesPage = page(() => import('./pages/PricesPage'), 'PricesPage');
const OperatorsPage = page(() => import('./pages/OperatorsPage'), 'OperatorsPage');
const MigrationsPage = page(() => import('./pages/MigrationsPage'), 'MigrationsPage');
const ControlsPage = page(() => import('./pages/ControlsPage'), 'ControlsPage');
const AuditPage = page(() => import('./pages/AuditPage'), 'AuditPage');

const MENU: Array<{ path: string; label: string; icon: ReactNode; needs?: string }> = [
  { path: '/console/agencies', label: 'Agencies', icon: <BankOutlined /> },
  { path: '/console/requests', label: 'Requests', icon: <InboxOutlined />, needs: 'tenants.manage' },
  { path: '/console/onboarding', label: 'Onboarding', icon: <RocketOutlined /> },
  { path: '/console/readiness', label: 'Go-live', icon: <SafetyCertificateOutlined /> },
  { path: '/console/migrations', label: 'Migrations', icon: <SwapOutlined />, needs: 'imports.manage' },
  { path: '/console/guidance', label: 'Guidance', icon: <ReadOutlined /> },
  { path: '/console/packages', label: 'Packages', icon: <GiftOutlined /> },
  { path: '/console/packs', label: 'Setup packs', icon: <AppstoreOutlined />, needs: 'packs.manage' },
  { path: '/console/prices', label: 'Price book', icon: <DollarOutlined />, needs: 'entitlements.edit' },
  { path: '/console/setup/onboarding', label: 'Onboarding template', icon: <ProfileOutlined />, needs: 'readiness.manage' },
  { path: '/console/setup/readiness', label: 'Readiness setup', icon: <SettingOutlined />, needs: 'readiness.manage' },
  { path: '/console/health', label: 'System health', icon: <HeartOutlined /> },
  { path: '/console/incidents', label: 'Incidents', icon: <AlertOutlined /> },
  { path: '/console/release-notes', label: 'Release notes', icon: <NotificationOutlined /> },
  { path: '/console/controls', label: 'Controls', icon: <ControlOutlined /> },
  { path: '/console/operators', label: 'Operators', icon: <TeamOutlined />, needs: 'operators.manage' },
  { path: '/console/audit', label: 'Audit trail', icon: <AuditOutlined />, needs: 'audit.view' },
];

export function ConsoleApp() {
  const me = useOperator();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Times are SupportSync's own (Pacific) and say so; one agency's pages show that agency's time.
  if (!/^\/console\/agencies\/(?!new)[^/]+/.test(pathname)) setDisplayTimeZone('America/Los_Angeles', true);
  const [drawer, setDrawer] = useState(false);
  const mobile = Grid.useBreakpoint().lg === false;
  const { save, busy, problem } = useSave();
  if (me.isLoading) return <Loading />;
  if (me.error || !me.data) return <div className="ss-center-screen"><LoadError error={me.error} /></div>;
  const operator = me.data;
  const can = (key?: string) => !key || operator.keys.includes(key);
  const items = MENU.filter((m) => can(m.needs));
  const current = [...items].sort((a, b) => b.path.length - a.path.length).find((m) => pathname.startsWith(m.path));
  const openSales = async () => {
    const company = operator.company ?? await save<{ id: string }>('/api/console/company', 'POST', {}, '');
    if (!company) return;
    activeAgency.set(company.id);
    client.removeQueries({ queryKey: ['meta'] });
    navigate('/o/opportunity');
  };
  const signOut = async () => { await capi('/api/auth/sign-out', { json: {} }).catch(() => undefined); client.clear(); navigate('/sign-in?next=%2Fconsole'); };
  const menu = (
    <Menu theme="dark" mode="inline" className="ss-nav-menu" selectedKeys={current ? [current.path] : []} onClick={() => setDrawer(false)}
      items={items.map((m) => ({ key: m.path, icon: m.icon, label: <Link to={m.path}>{m.label}</Link> }))} />
  );
  const brand = <Link to="/console" className="ss-brand"><span className="ss-brand-text"><BrandLogo tone="reversed" className="ss-brand-wordmark" /><span className="ss-brand-agency">Console</span></span></Link>;
  return (
    <Layout className="ss-shell">
      <a href="#pc-main" className="ss-skip-link">Skip to main content</a>
      {!mobile && <Layout.Sider width={232} className="ss-sider" theme="dark">{brand}<nav aria-label="Console" className="ss-nav-scroll">{menu}</nav></Layout.Sider>}
      <Drawer placement="left" open={mobile && drawer} onClose={() => setDrawer(false)} size={280} className="ss-nav-drawer" title={brand}><nav aria-label="Console">{menu}</nav></Drawer>
      <Layout>
        <Layout.Header className="ss-header">
          {mobile && <Button type="text" icon={<MenuOutlined />} aria-label="Open menu" onClick={() => setDrawer(true)} />}
          <span className="ss-toolbar-spacer" />
          {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
          {(operator.company || can('sales.settings')) && <Button icon={<ShopOutlined />} loading={busy} onClick={() => void openSales()}>{operator.company ? 'Sales workspace' : 'Create sales workspace'}</Button>}
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{operator.user.name}</strong><span>{operator.user.email}</span></div> },
            { type: 'divider' }, { key: 'app', label: <Link to="/">Agency app</Link> }, { key: 'out', icon: <LogoutOutlined />, label: 'Sign out', onClick: () => void signOut() },
          ] }}><Button type="text">{operator.user.name}</Button></Dropdown>
        </Layout.Header>
        <Layout.Content id="pc-main" className="ss-content" tabIndex={-1}>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route index element={<Navigate to="/console/agencies" replace />} />
              <Route path="agencies" element={<AgenciesPage />} />
              <Route path="agencies/new" element={<NewAgencyPage />} />
              <Route path="agencies/:id" element={<AgencyPage />} />
              <Route path="requests" element={<RequestsPage />} />
              <Route path="onboarding" element={<OnboardingPage />} />
              <Route path="readiness" element={<ReadinessPage />} />
              <Route path="migrations" element={<MigrationsPage />} />
              <Route path="guidance" element={<GuidancePage />} />
              <Route path="health" element={<HealthPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="release-notes" element={<ReleaseNotesPage />} />
              <Route path="packs" element={<PacksPage />} />
              <Route path="prices" element={<PricesPage />} />
              <Route path="packages" element={<PackagesPage />} />
              <Route path="setup/onboarding" element={<TemplatePage />} />
              <Route path="setup/readiness" element={<ReadinessSetupPage />} />
              <Route path="controls" element={<ControlsPage />} />
              <Route path="operators" element={<OperatorsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="*" element={<Result status="404" title="Page not found" extra={<Link to="/console"><Button type="primary">Agencies</Button></Link>} />} />
            </Routes>
          </Suspense>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}
