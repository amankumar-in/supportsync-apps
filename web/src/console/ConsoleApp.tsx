// SupportSync's own administration: the agencies it serves, their onboarding and go-live, packages and Operators.
// Separate from an agency's app, as Shopify Partners and Stripe Connect separate the platform from its accounts.
import { Avatar, Button, Dropdown, Result, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { activeAgency } from '../lib/api';
import { initials } from '../lib/format';
import { Frame } from '../ui/Frame';
import { Icon, type IconName } from '../ui/Icon';
import { BrandLogo, BrandMark } from '../shell/Brand';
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
const OperatorsPage = page(() => import('./pages/OperatorsPage'), 'OperatorsPage');
const MigrationsPage = page(() => import('./pages/MigrationsPage'), 'MigrationsPage');
const ControlsPage = page(() => import('./pages/ControlsPage'), 'ControlsPage');
const AuditPage = page(() => import('./pages/AuditPage'), 'AuditPage');

const MENU: Array<{ path: string; label: string; icon: IconName; needs?: string }> = [
  { path: '/console/agencies', label: 'Agencies', icon: 'office' },
  { path: '/console/requests', label: 'Requests', icon: 'inbox', needs: 'tenants.manage' },
  { path: '/console/onboarding', label: 'Onboarding', icon: 'flag' },
  { path: '/console/readiness', label: 'Go-live', icon: 'ok' },
  { path: '/console/migrations', label: 'Migrations', icon: 'swap', needs: 'imports.manage' },
  { path: '/console/guidance', label: 'Guidance', icon: 'note' },
  { path: '/console/packages', label: 'Packages', icon: 'tag' },
  { path: '/console/setup/onboarding', label: 'Onboarding template', icon: 'assessment', needs: 'readiness.manage' },
  { path: '/console/setup/readiness', label: 'Readiness setup', icon: 'settings', needs: 'readiness.manage' },
  { path: '/console/controls', label: 'Controls', icon: 'admin' },
  { path: '/console/operators', label: 'Operators', icon: 'members', needs: 'operators.manage' },
  { path: '/console/audit', label: 'Audit trail', icon: 'history', needs: 'audit.view' },
];

export function ConsoleApp() {
  const me = useOperator();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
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
  const areas = items.map((m) => ({ key: m.path, label: m.label, icon: m.icon, path: m.path, pages: [] }));
  const sales = (operator.company || can('sales.settings')) && <Button icon={<Icon name="shop" />} loading={busy} onClick={() => void openSales()}>{operator.company ? 'Sales workspace' : 'Create sales workspace'}</Button>;
  return (
    <Frame
      mainId="pc-main"
      menu={{ label: 'Console', area: current?.path, areas }}
      brand={{ to: '/console', label: 'Console home', full: <BrandLogo tone="auto" />, mark: <BrandMark />, place: <div><span>Console</span></div> }}
      phone={areas.slice(0, 4)} phoneMore={sales} create={sales}
      tools={(
        <>
          {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{operator.user.name}</strong><span>{operator.user.email}</span></div> },
            { type: 'divider' }, { key: 'app', label: <Link to="/">Agency app</Link> }, { key: 'out', icon: <Icon name="signout" />, label: 'Sign out', onClick: () => void signOut() },
          ] }}><Button type="text" className="ss-user-button" aria-label="Account"><Avatar size={28} className="ss-avatar">{initials(operator.user.name)}</Avatar></Button></Dropdown>
        </>
      )}
    >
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
              <Route path="packages" element={<PackagesPage />} />
              <Route path="setup/onboarding" element={<TemplatePage />} />
              <Route path="setup/readiness" element={<ReadinessSetupPage />} />
              <Route path="controls" element={<ControlsPage />} />
              <Route path="operators" element={<OperatorsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="*" element={<Result status="404" title="Page not found" extra={<Link to="/console"><Button type="primary">Agencies</Button></Link>} />} />
            </Routes>
          </Suspense>
    </Frame>
  );
}
