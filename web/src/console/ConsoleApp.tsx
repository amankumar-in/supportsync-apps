// SupportSync's own administration: the agencies it serves, their onboarding and go-live, packages and Operators.
// Separate from an agency's app, as Shopify Partners and Stripe Connect separate the platform from its accounts.
import { FileBar } from '../shell/BulkBar';
import { StoppedPage } from '../platform/Stopped';
import { usePlaces } from '../lib/sign-in';
import { Alert, App, Avatar, Button, Dropdown, Space, Typography } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { activeAgency } from '../lib/api';
import { initials, setDisplayTimeZone } from '../lib/format';
import { PasskeysCard } from '../modules/setup/PasskeysCard';
import { TwoStepCard } from '../modules/setup/TwoStepCard';
import { Frame } from '../ui/Frame';
import { Icon, type IconName } from '../ui/Icon';
import { BrandLogo, BrandMark } from '../shell/Brand';
import { capi, setReferenceAsker, useConsole, useOperator } from './api';
import { askReference } from './askReference';
import { LoadError, Loading } from './bits';
import { ConsoleSearch } from './Search';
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
const PlanFileLayoutsPage = page(() => import('./pages/PlanFileLayoutsPage'), 'PlanFileLayoutsPage');
const PlanFormsPage = page(() => import('./pages/PlanFormsPage'), 'PlanFormsPage');
const PlanFormMapPage = page(() => import('./pages/PlanFormMapPage'), 'PlanFormMapPage');
const ReadinessSetupPage = page(() => import('./pages/ReadinessSetupPage'), 'ReadinessSetupPage');
const PackagesPage = page(() => import('./pages/PackagesPage'), 'PackagesPage');
const OperatorsPage = page(() => import('./pages/OperatorsPage'), 'OperatorsPage');
const MigrationsPage = page(() => import('./pages/MigrationsPage'), 'MigrationsPage');
const ControlsPage = page(() => import('./pages/ControlsPage'), 'ControlsPage');
const HealthPage = page(() => import('./pages/HealthPage'), 'HealthPage');
const UpkeepPage = page(() => import('./pages/Upkeep'), 'UpkeepPage');
const BarriersPage = page(() => import('./pages/BarriersPage'), 'BarriersPage');
const IncidentsPage = page(() => import('./pages/IncidentsPage'), 'IncidentsPage');
const WordingPage = page(() => import('./pages/WordingPage'), 'WordingPage');
const WordingPartPage = page(() => import('./pages/WordingPage'), 'WordingPartPage');
const ReleaseNotesPage = page(() => import('./pages/ReleaseNotesPage'), 'ReleaseNotesPage');
const PacksPage = page(() => import('./pages/PacksPage'), 'PacksPage');
const ServicesPage = page(() => import('./pages/ServicesPage'), 'ServicesPage');
const PricesPage = page(() => import('./pages/PricesPage'), 'PricesPage');
const SupportAccessPage = page(() => import('./pages/SupportAccessPage'), 'SupportAccessPage');
const DeletionsPage = page(() => import('./pages/DeletionsPage'), 'DeletionsPage');
const DeletionPage = page(() => import('./pages/DeletionPage'), 'DeletionPage');
const DemosPage = page(() => import('./pages/DemosPage'), 'DemosPage');
const DemoHoursPage = page(() => import('./pages/DemoHoursPage'), 'DemoHoursPage');
const AuditPage = page(() => import('./pages/AuditPage'), 'AuditPage');
const TodayPage = page(() => import('./pages/TodayPage'), 'TodayPage');
const ApprovalsPage = page(() => import('./pages/ApprovalsPage'), 'ApprovalsPage');
const PlaybooksPage = page(() => import('./pages/PlaybooksPage'), 'PlaybooksPage');
const GuidedSetupPage = page(() => import('./pages/GuidedSetupPage'), 'GuidedSetupPage');
const PeoplePage = page(() => import('./pages/PeoplePage'), 'PeoplePage');
const SignalsPage = page(() => import('./pages/SignalsPage'), 'SignalsPage');
const PlanProfilesPage = page(() => import('./pages/PlanProfilesPage'), 'PlanProfilesPage');
const RuleChangesPage = page(() => import('./pages/RuleChangesPage'), 'RuleChangesPage');
const StarterSetsPage = page(() => import('./pages/StarterSetsPage'), 'StarterSetsPage');
const DriftPage = page(() => import('./pages/DriftPage'), 'DriftPage');
const StuckWorkPage = page(() => import('./pages/StuckWorkPage'), 'StuckWorkPage');
const AnnouncementsPage = page(() => import('./pages/AnnouncementsPage'), 'AnnouncementsPage');
const ProofPage = page(() => import('./pages/ProofPage'), 'ProofPage');
const TeamPage = page(() => import('./pages/TeamPage'), 'TeamPage');
const PlanProfilePage = page(() => import('./pages/PlanProfilePage'), 'PlanProfilePage');
const StatesPage = page(() => import('./pages/StatesPage'), 'StatesPage');
const StatePage = page(() => import('./pages/StatePage'), 'StatePage');
const RuleChangePage = page(() => import('./pages/RuleChangePage'), 'RuleChangePage');
const PackEditPage = page(() => import('./pages/PackEditPage'), 'PackEditPage');
const PlaybookRunPage = page(() => import('./pages/PlaybookRunPage'), 'PlaybookRunPage');

type Item = { path: string; label: string; needs?: string; /** Not for an Operator of one agency. */ every?: true; /** What people also call it, for the search. */ words?: string };
/** Five areas of work, so that a page is found by what it is for: what waits for you, serving agencies, what they can buy, keeping it running, and SupportSync's own setup. */
const AREAS: Array<{ key: string; label: string; icon: IconName; pages: Item[] }> = [
  { key: 'home', label: 'Home', icon: 'home', pages: [
    { path: '/console/today', label: 'Today', words: 'inbox to do brief' }, { path: '/console/approvals', label: 'Approvals' }, { path: '/console/playbooks', label: 'Playbooks' },
  ] },
  { key: 'agencies', label: 'Agencies', icon: 'office', pages: [
    { path: '/console/agencies', label: 'All agencies' }, { path: '/console/demos', label: 'Demos', needs: 'sales.work' }, { path: '/console/demo-hours', label: 'Demo hours', needs: 'sales.settings' }, { path: '/console/requests', label: 'Requests', needs: 'tenants.manage|entitlements.edit|readiness.manage' }, { path: '/console/deletions', label: 'Deleted agencies', needs: 'tenants.manage' }, { path: '/console/support-access', label: 'Support access', needs: 'support.request' }, { path: '/console/onboarding', label: 'Onboarding' }, { path: '/console/readiness', label: 'Go-live' }, { path: '/console/migrations', label: 'Migrations', needs: 'imports.manage' },
    { path: '/console/people', label: 'Find a person', needs: 'tenants.manage|operations.manage' }, { path: '/console/signals', label: 'Agency signals' },
  ] },
  { key: 'catalog', label: 'Catalog', icon: 'tag', pages: [
    { path: '/console/packages', label: 'Packages' }, { path: '/console/packs', label: 'Setup packs', needs: 'packs.manage' }, { path: '/console/prices', label: 'Price book', needs: 'entitlements.edit' }, { path: '/console/guidance', label: 'Guidance' }, { path: '/console/plan-forms', label: 'Plan forms' }, { path: '/console/plan-file-layouts', label: 'Plan file layouts' },
    { path: '/console/plan-profiles', label: 'Plans and counties' }, { path: '/console/rule-changes', label: 'Rule changes' }, { path: '/console/starter-sets', label: 'Starter sets', needs: 'packs.manage' }, { path: '/console/drift', label: 'Differences', needs: 'packs.manage' },
    { path: '/console/states', label: 'States', every: true, words: 'expansion lookout opportunity' },
  ] },
  { key: 'operations', label: 'Operations', icon: 'vitals', pages: [
    { path: '/console/health', label: 'System health' }, { path: '/console/upkeep', label: 'Upkeep', needs: 'operations.manage' }, { path: '/console/incidents', label: 'Incidents' }, { path: '/console/accessibility', label: 'Accessibility reports' }, { path: '/console/controls', label: 'Controls' }, { path: '/console/services', label: 'Outside services' }, { path: '/console/release-notes', label: 'Release notes' }, { path: '/console/wording', label: 'Spanish wording' },
    { path: '/console/stuck-work', label: 'Stuck work', needs: 'operations.manage' }, { path: '/console/announcements', label: 'Announcements', needs: 'operations.manage' }, { path: '/console/proof', label: 'Proof and answers' },
  ] },
  { key: 'setup', label: 'Setup', icon: 'settings', pages: [
    { path: '/console/setup/onboarding', label: 'Onboarding template', needs: 'readiness.manage' }, { path: '/console/setup/readiness', label: 'Readiness setup', needs: 'readiness.manage' }, { path: '/console/operators', label: 'Operators', needs: 'operators.manage' }, { path: '/console/audit', label: 'Audit trail', needs: 'audit.view' },
    { path: '/console/team', label: 'Roles and cover', every: true, words: 'away vacation permissions risks' },
  ] },
];

export function ConsoleApp() {
  const me = useOperator();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation(); const { modal } = App.useApp(); const mine = usePlaces();
  useEffect(() => { setReferenceAsker(() => askReference(modal)); return () => setReferenceAsker(null); }, [modal]);
  // Times are SupportSync's own (Pacific) and say so; one agency's pages show that agency's time.
  if (!/^\/console\/agencies\/(?!new)[^/]+/.test(pathname)) setDisplayTimeZone('America/Los_Angeles', true);
  const { save, busy, problem } = useSave();
  const fresh = useConsole<{ fresh: number }>(['today-count'], '/api/console/today/count', { enabled: Boolean(me.data && !me.data.twoStep.missing), staleTime: 60_000, refetchInterval: 5 * 60_000 }).data?.fresh ?? 0;
  if (me.isLoading) return <Loading />;
  if (me.error || !me.data) return <div className="ss-center-screen"><LoadError error={me.error} /></div>;
  const operator = me.data;
  const can = (key?: string) => !key || key.split('|').some((k) => operator.keys.includes(k));
  const areas = AREAS.map((a) => ({ ...a, pages: a.pages.filter((p) => can(p.needs) && !(p.every && operator.scopeAgencyId)).map((p) => ({ key: p.path, label: p.label, path: p.path, words: p.words ?? '' })) })).filter((a) => a.pages.length).map((a) => ({ ...a, path: a.pages[0]!.path, ...(a.key === 'home' ? { fresh } : {}) }));
  const area = areas.find((a) => a.pages.some((p) => pathname.startsWith(p.path))); const page = area?.pages.find((p) => pathname.startsWith(p.path));
  const openSales = async () => {
    const company = operator.company ?? await save<{ id: string }>('/api/console/company', 'POST', {}, '');
    if (!company) return;
    activeAgency.set(company.id);
    client.removeQueries({ queryKey: ['meta'] });
    navigate('/o/opportunity');
  };
  const signOut = async () => { await capi('/api/auth/sign-out', { json: {} }).catch(() => undefined); client.clear(); navigate('/sign-in?next=%2Fconsole'); };
  if (operator.twoStep.missing) return (
    <div className="ss-center-screen"><div>
      <Alert type="warning" showIcon className="ss-gap-bottom" title={operator.twoStep.missing} />
      {operator.twoStep.passkeys && <PasskeysCard />}
      <TwoStepCard />
      <Space className="ss-gap-top"><Button type="primary" onClick={() => void me.refetch()}>Continue to the console</Button><Button onClick={() => void signOut()}>Sign out</Button></Space>
    </div></div>
  );
  const sales = (operator.company || can('sales.settings')) && <Button icon={<Icon name="shop" />} loading={busy} onClick={() => void openSales()}>{operator.company ? 'Sales workspace' : 'Create sales workspace'}</Button>;
  return (
    <Frame going={<FileBar />}
      mainId="pc-main"
      menu={{ label: 'Console', area: area?.key, page: page?.path, areas }}
      brand={{ to: '/console', label: 'Console home', full: <BrandLogo tone="auto" />, mark: <BrandMark />, place: <div><span>Console</span></div> }}
      phone={areas.slice(0, 4)} phoneMore={sales} create={sales}
      tools={(
        <>
          {problem && <Typography.Text type="danger">{problem}</Typography.Text>}
          <ConsoleSearch pages={areas.flatMap((a) => a.pages.map((p) => ({ label: p.label, under: a.label, path: p.path, words: p.words })))} />
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{operator.user.name}</strong><span>{operator.user.email}</span></div> },
            { type: 'divider' }, ...(mine.includes('staff') ? [{ key: 'app', label: <Link to="/">Agency app</Link> }] : []), ...(mine.includes('member') ? [{ key: 'member', label: <Link to="/my">Member website</Link> }] : []), { key: 'out', icon: <Icon name="signout" />, label: 'Sign out', onClick: () => void signOut() },
          ] }}><Button type="text" className="ss-user-button" aria-label={`Account ${initials(operator.user.name)}`}><Avatar size={28} className="ss-avatar">{initials(operator.user.name)}</Avatar></Button></Dropdown>
        </>
      )}
    >
          {operator.twoStep.off && <Alert type="error" banner showIcon className="ss-gap-bottom" title="Two-step verification is not required on this console" description="The server lets Operators in without it. A console that holds a real agency cannot be run this way." />}
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route index element={<Navigate to="/console/today" replace />} />
              <Route path="today" element={<TodayPage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="playbooks" element={<PlaybooksPage />} />
              <Route path="agencies/setup" element={<GuidedSetupPage />} />
              <Route path="people" element={<PeoplePage />} />
              <Route path="signals" element={<SignalsPage />} />
              <Route path="plan-profiles" element={<PlanProfilesPage />} />
              <Route path="rule-changes" element={<RuleChangesPage />} />
              <Route path="starter-sets" element={<StarterSetsPage />} />
              <Route path="drift" element={<DriftPage />} />
              <Route path="stuck-work" element={<StuckWorkPage />} />
              <Route path="announcements" element={<AnnouncementsPage />} />
              <Route path="proof" element={<ProofPage />} />
              <Route path="team" element={<TeamPage />} />
              <Route path="plan-profiles/:key" element={<PlanProfilePage />} />
              <Route path="rule-changes/:id" element={<RuleChangePage />} />
              <Route path="states" element={<StatesPage />} />
              <Route path="states/:id" element={<StatePage />} />
              <Route path="packs/:id/edit" element={<PackEditPage />} />
              <Route path="playbooks/runs/:id" element={<PlaybookRunPage />} />
              <Route path="agencies" element={<AgenciesPage />} />
              <Route path="agencies/new" element={<NewAgencyPage />} />
              <Route path="agencies/:id" element={<AgencyPage />} />
              <Route path="deletions" element={<DeletionsPage />} />
              <Route path="deletions/:id" element={<DeletionPage />} />
              <Route path="demos" element={<DemosPage />} />
              <Route path="demo-hours" element={<DemoHoursPage />} />
              <Route path="requests" element={<RequestsPage />} />
              <Route path="support-access" element={<SupportAccessPage />} />
              <Route path="onboarding" element={<OnboardingPage />} />
              <Route path="readiness" element={<ReadinessPage />} />
              <Route path="migrations" element={<MigrationsPage />} />
              <Route path="guidance" element={<GuidancePage />} />
              <Route path="plan-file-layouts" element={<PlanFileLayoutsPage />} />
              <Route path="plan-forms" element={<PlanFormsPage />} />
              <Route path="plan-forms/:id" element={<PlanFormMapPage />} />
              <Route path="packages" element={<PackagesPage />} />
              <Route path="setup/onboarding" element={<TemplatePage />} />
              <Route path="setup/readiness" element={<ReadinessSetupPage />} />
              <Route path="health" element={<HealthPage />} />
              <Route path="upkeep" element={<UpkeepPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="accessibility" element={<BarriersPage />} />
              <Route path="wording" element={<WordingPage />} />
              <Route path="wording/:part" element={<WordingPartPage />} />
              <Route path="release-notes" element={<ReleaseNotesPage />} />
              <Route path="packs" element={<PacksPage />} />
              <Route path="prices" element={<PricesPage />} />
              <Route path="services" element={<ServicesPage />} />
              <Route path="controls" element={<ControlsPage />} />
              <Route path="operators" element={<OperatorsPage />} />
              <Route path="audit" element={<AuditPage />} />
              <Route path="*" element={<StoppedPage kind="missing" why="The address may be wrong, or the page has moved." to={{ path: '/console', label: 'Agencies' }} />} />
            </Routes>
          </Suspense>
    </Frame>
  );
}
