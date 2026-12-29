// SupportSync's own administration: the agencies it serves, their onboarding and go-live, packages and Operators.
// Separate from an agency's app, as Shopify Partners and Stripe Connect separate the platform from its accounts.
import { FileBar } from '../shell/BulkBar';
import { StoppedPage } from '../platform/Stopped';
import { usePlacesMenu } from '../shell/places-menu';
import { Alert, App } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { setDisplayTimeZone } from '../lib/format';
import { Frame } from '../ui/Frame';
import { Icon } from '../ui/Icon';
import { areasOf, roleOf, standsIn } from './areas';
import { ConsoleFoot, consoleBrand } from './shell-parts';
import { capi, setReferenceAsker, useConsole, useOperator } from './api';
import { askReference } from './askReference';
import { LoadError, Loading } from './bits';
import { ConsoleSearch } from './Search';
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

/** Sales is loaded as a page of its own (lib/sales-home.ts). Whoever comes here by a step of the router loads it. */
function ToSales() { useEffect(() => { window.location.reload(); }, []); return <Loading />; }

export function ConsoleApp() {
  const me = useOperator();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation(); const { modal } = App.useApp(); const places = usePlacesMenu('console', (to) => { client.clear(); window.location.assign(to); });
  useEffect(() => { setReferenceAsker(() => askReference(modal)); return () => setReferenceAsker(null); }, [modal]);
  // Times are SupportSync's own (Pacific) and say so; one agency's pages show that agency's time.
  if (!/^\/console\/agencies\/(?!new)[^/]+/.test(pathname)) setDisplayTimeZone('America/Los_Angeles', true);
  const fresh = useConsole<{ fresh: number }>(['today-count'], '/api/console/today/count', { enabled: Boolean(me.data && !me.data.twoStep.missing), staleTime: 60_000, refetchInterval: 5 * 60_000 }).data?.fresh ?? 0;
  if (me.isLoading) return <Loading />;
  if (me.error || !me.data) return <div className="ss-center-screen"><LoadError error={me.error} /></div>;
  const operator = me.data;
  const areas = areasOf(operator, fresh); const { area, page } = standsIn(areas, pathname);
  const signOut = async () => { await capi('/api/auth/sign-out', { json: {} }).catch(() => undefined); client.clear(); navigate('/sign-in?reason=out'); };
  // What this sign-in still lacks is asked for on the page made for it, which goes on by itself afterwards (pages/SignInConfirmPage.tsx).
  if (operator.twoStep.missing) return <Navigate to={`/sign-in/confirm?next=${encodeURIComponent(pathname)}`} replace />;
  return (
    <Frame going={<FileBar />} className="is-console" strip="SupportSync console"
      mainId="pc-main"
      menu={{ label: 'Console', area: area?.key, page: page?.path, areas }}
      brand={consoleBrand}
      phone={areas.slice(0, 4)}
      foot={() => <ConsoleFoot name={operator.user.name} role={roleOf(operator)} menu={{ items: [
        { key: 'who', disabled: true, label: <div className="ss-user-menu-head"><strong>{operator.user.name}</strong><span>{operator.user.email}</span></div> },
        { type: 'divider' }, ...places, { key: 'out', icon: <Icon name="signout" />, label: 'Sign out', onClick: () => void signOut() },
      ] }} />}
      tools={<ConsoleSearch pages={areas.flatMap((a) => a.pages.map((p) => ({ label: p.label, under: a.label, path: p.path, words: (p as { words?: string }).words ?? '' })))} />}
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
              <Route path="sales/*" element={<ToSales />} />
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
              <Route path="*" element={<StoppedPage kind="missing" why="The address may be wrong, or the page has moved." to={{ path: '/console', label: 'Home' }} />} />
            </Routes>
          </Suspense>
    </Frame>
  );
}
