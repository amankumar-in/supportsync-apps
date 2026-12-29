import { StoppedPage } from './platform/Stopped';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HOME, places } from './lib/sign-in';
import { RouteBoundary } from './shell/ErrorBoundary';
import { OpenLink } from './platform/OpenLink';
import { App as AntApp, ConfigProvider, Spin, type ConfigProviderProps } from 'antd';
import enUS from 'antd/locale/en_US';
import { Icon } from './ui/Icon';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { nameOf, setPageTitle } from './lib/title';
import { DarkContext } from './lib/appearance';
import { api, ApiError, activeAgency } from './lib/api';
import type { Meta } from './lib/types';
import { isCompany, MetaProvider, useMetaQuery } from './lib/meta';
import { inSales, SALES_PAGE } from './lib/sales-home';
import { SalesHome, ToSales } from './console/SalesHome';
import { startWords } from './lib/own-words';
import { BrandContext, setPageIcon } from './lib/brand';
import { buildTheme } from './theme';
import { useSize } from './ui/size';
import { people, sweep, useAlone } from './lib/offline';
import './console/staff';
import './portal/staff';
import './modules/assistant';
import './modules/guidance';

import { OWN_ADDRESS } from './config';
import { OwnHome } from './portal/OwnHome';
import { NOTICES } from './ui/Notices';
import { ScreenLock } from './shell/ScreenLock';
import { ClosedPage, Updating } from './shell/Service';
const shell = () => import('./shell/AppShell');
const AppShell = lazy(() => shell().then((m) => ({ default: m.AppShell })));
const SignInPage = lazy(() => import('./pages/SignInPage').then((m) => ({ default: m.SignInPage })));
const SecurityPage = lazy(() => import('./pages/SecurityPage').then((m) => ({ default: m.SecurityPage })));
const PublicLeadFormPage = lazy(() => import('./pages/PublicLeadFormPage').then((m) => ({ default: m.PublicLeadFormPage })));
const SignIdentityReturn = lazy(() => import('./modules/documents/sign/PublicSignPage').then((m) => ({ default: m.SignIdentityReturn })));
const PublicSignPage = lazy(() => import('./modules/documents/sign/PublicSignPage').then((m) => ({ default: m.PublicSignPage })));
const SharedAddress = lazy(() => import('./pages/SharedAddress').then((m) => ({ default: m.SharedAddress })));
const UploadRequestPage = lazy(() => import('./modules/documents/public/UploadRequestPage').then((m) => ({ default: m.UploadRequestPage })));
const AfterHoursPage = lazy(() => import('./pages/AfterHoursPage').then((m) => ({ default: m.AfterHoursPage })));
const AcceptInvitePage = lazy(() => import('./pages/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage })));
const BookingPublicPage = lazy(() => import('./modules/calendar/public/BookingPublicPage').then((m) => ({ default: m.BookingPublicPage })));
const VisitJoinPage = lazy(() => import('./modules/visits/JoinPage').then((m) => ({ default: m.VisitJoinPage })));
const AppointmentPublicPage = lazy(() => import('./modules/calendar/public/AppointmentPublicPage').then((m) => ({ default: m.AppointmentPublicPage })));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const SignInSsoPage = lazy(() => import('./pages/SignInSsoPage').then((m) => ({ default: m.SignInSsoPage })));
const SignInConfirmPage = lazy(() => import('./pages/SignInConfirmPage').then((m) => ({ default: m.SignInConfirmPage })));
const SignInVerifyPage = lazy(() => import('./pages/SignInVerifyPage').then((m) => ({ default: m.SignInVerifyPage })));
const ChoosePage = lazy(() => import('./pages/ChoosePage').then((m) => ({ default: m.ChoosePage })));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })));
const OpenFormPage = lazy(() => import('./modules/clinical/forms/OpenFormPage').then((m) => ({ default: m.OpenFormPage })));
const PublicFormPage = lazy(() => import('./modules/clinical/forms/PublicFormPage').then((m) => ({ default: m.PublicFormPage })));
const OfferPublicPage = lazy(() => import('./modules/calendar/public/OfferPublicPage').then((m) => ({ default: m.OfferPublicPage })));
const CheckInPublicPage = lazy(() => import('./modules/calendar/public/CheckInPublicPage').then((m) => ({ default: m.CheckInPublicPage })));
const ReferralStatusPublicPage = lazy(() => import('./modules/intake/public/ReferralStatusPage').then((m) => ({ default: m.ReferralStatusPage })));
const RsvpPublicPage = lazy(() => import('./modules/calendar/public/RsvpPublicPage').then((m) => ({ default: m.RsvpPublicPage })));
const FeedbackPublicPage = lazy(() => import('./modules/calendar/public/FeedbackPublicPage').then((m) => ({ default: m.FeedbackPublicPage })));
const ConnectPage = lazy(() => import('./pages/ConnectPage').then((m) => ({ default: m.ConnectPage })));
const SharedRecordPage = lazy(() => import('./pages/SharedRecordPage').then((m) => ({ default: m.SharedRecordPage })));
const ReferralLinkPage = lazy(() => import('./modules/partners/public/PartnerPages').then((m) => ({ default: m.ReferralLinkPage })));
const PartnerSitePage = lazy(() => import('./modules/partners/public/PartnerPages').then((m) => ({ default: m.PartnerSitePage })));
const SecureEmailPage = lazy(() => import('./modules/messaging/public/SecureEmailPage').then((m) => ({ default: m.SecureEmailPage })));
const PayPage = lazy(() => import('./modules/billing/public/PayPage').then((m) => ({ default: m.PayPage })));
const ClassInvitePublicPage = lazy(() => import('./modules/calendar/public/ClassInvitePublicPage').then((m) => ({ default: m.ClassInvitePublicPage })));
const OnboardingPublicPage = lazy(() => import('./onboarding/OnboardingPublicPage').then((m) => ({ default: m.OnboardingPublicPage })));
const StatusPage = lazy(() => import('./modules/status/StatusPage').then((m) => ({ default: m.StatusPage })));
const AccessibilityPage = lazy(() => import('./modules/accessibility/AccessibilityPage').then((m) => ({ default: m.AccessibilityPage })));
const ExportFormatPage = lazy(() => import('./modules/export/FormatPage').then((m) => ({ default: m.FormatPage })));
const QuestionnairePublicPage = lazy(() => import('./onboarding/OnboardingPublicPage').then((m) => ({ default: m.QuestionnairePublicPage })));
const PublicSite = lazy(() => import('./public/PublicSite').then((m) => ({ default: m.PublicSite })));
const ConsoleApp = lazy(() => import('./console/ConsoleApp').then((m) => ({ default: m.ConsoleApp })));
const OfflineAlone = lazy(() => import('./modules/offline/OfflinePage').then((m) => ({ default: m.OfflineAlone })));
const PortalApp = lazy(() => import('./portal/PortalApp').then((m) => ({ default: m.PortalApp })));

export type Appearance = 'light' | 'dark' | 'system';

/** Wording and behavior shared by every component: US English, "25 per page", close buttons on the right of drawers. */
const LOCALE: ConfigProviderProps['locale'] = { ...enUS, Pagination: { ...enUS.Pagination, items_per_page: ' per page' } };
const DRAWER: ConfigProviderProps['drawer'] = { closable: { placement: 'end' } };
/** The button of a search box and the one with the tabs that did not fit are pictures: here they get their names (WCAG 4.1.2). */
const SEARCH: ConfigProviderProps['inputSearch'] = { searchIcon: <Icon name="search" label="Search" /> };
const TABS: ConfigProviderProps['tabs'] = { more: { icon: <Icon name="more" label="More tabs" /> } };
const SELECT: ConfigProviderProps['select'] = { menuItemSelectedIcon: <Icon name="check" /> };
/** What may stay empty says so; no stars. One way in every form. */
const FORM: ConfigProviderProps['form'] = { requiredMark: 'optional' };
const APPEARANCE_KEY = 'supportsync.appearance';
const DENSITY_KEY = 'supportsync.compact';

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = (event: MediaQueryListEvent) => setDark(event.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, []);
  return dark;
}

function Loading() {
  return <div className="ss-center-screen"><Spin size="large" /></div>;
}

function CannotLoad({ message, retry }: { message: string; retry: () => void }) {
  return <div className="ss-center-screen"><StoppedPage kind={navigator.onLine ? 'failed' : 'offline'} title={navigator.onLine ? 'SupportSync did not load' : undefined} why={navigator.onLine ? message : undefined} onRetry={retry} /></div>;
}
function Elsewhere({ message, retry, page }: { message: string; retry: () => void; page: string }) {
  const mine = useQuery({ queryKey: ['places'], queryFn: places, retry: false, staleTime: 0 });
  if (mine.isLoading) return <Loading />;
  const other = mine.data?.filter((p) => p !== 'staff') ?? [];
  // A link in an email of our own sales, or an old bookmark: Sales in the console has that page, and the server says there whether this person may open it.
  if (other.includes('console') && SALES_PAGE.test(page)) return <ToSales path={page} />;
  if (other.length) return <Navigate to={other.length === 1 ? HOME[other[0]!] : '/choose'} replace />;
  return <CannotLoad message={message} retry={retry} />;
}

function SignedIn({ appearance, setAppearance, compact, setCompact, onBrand }: { appearance: Appearance; setAppearance: (a: Appearance) => void; compact: boolean; setCompact: (c: boolean) => void; onBrand: (color: string | undefined) => void }) {
  const location = useLocation();
  const { data, error, isLoading, refetch } = useMetaQuery();
  // The app's own file is fetched together with the first question, not after its answer.
  useEffect(() => { void shell().catch(() => undefined); }, []);
  useEffect(() => {
    if (data && isCompany(data) === inSales) { activeAgency.set(data.agency.id); onBrand(data.agency.branding.primaryColor); setPageIcon(data.agency.branding.iconUrl); }
  }, [data, onBrand]);
  // Light or dark and the spacing are kept with the person, so they are the same on every device; this browser keeps a copy for the pages before sign-in.
  const client = useQueryClient(); const look = data?.membership.preferences.look as { appearance?: Appearance; compact?: boolean } | undefined;
  useEffect(() => { if (look?.appearance) setAppearance(look.appearance); if (look?.compact !== undefined) setCompact(look.compact); // eslint-disable-next-line react-hooks/exhaustive-deps -- only what was kept decides; the setters are made anew on every draw.
  }, [look?.appearance, look?.compact]);
  const keepLook = (next: { appearance: Appearance; compact: boolean }) => {
    setAppearance(next.appearance); setCompact(next.compact); client.setQueryData<Meta>(['meta'], (m) => m && { ...m, membership: { ...m.membership, preferences: { ...m.membership.preferences, look: next } } });
    void api('/api/me/preferences', { method: 'PATCH', json: { look: next } }).catch(() => undefined);
  };
  if (isLoading || (data && startWords(data.words))) return <Loading />;
  // An address of our sales from before it stood in the console, or an agency kept in this browser that was our sales: it goes on to its place there.
  if (data && !inSales && isCompany(data)) { activeAgency.clear(); return <ToSales path={location.pathname + location.search} />; }
  if (error instanceof ApiError && error.status === 401 && inSales) return <Loading />; // The page of signing in is on its way (lib/api.ts).
  if (error instanceof ApiError && error.status === 401) return <Navigate to={`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (error instanceof ApiError && error.code === 'forbidden' && !inSales && activeAgency.get()) {
    activeAgency.clear();
    void refetch();
    return <Loading />;
  }
  // Signed in, but this account has no staff side (a member or an Operator who came to a staff address): to where it belongs.
  if (error instanceof ApiError && error.code === 'no_agency') return <Elsewhere message={error.message} retry={() => void refetch()} page={location.pathname + location.search} />;
  // What is on the screen stays there when a later look at the setup finds no server.
  if (!data) return <NotLoaded error={error} again={() => void refetch()} />;
  return (
    <MetaProvider meta={data}>
      <AppShell appearance={appearance} setAppearance={(a) => keepLook({ appearance: a, compact })} compact={compact} setCompact={(c) => keepLook({ appearance, compact: c })} />
    </MetaProvider>
  );
}

/** The app could not be loaded. Without a connection, a device that keeps offline work opens that work. */
function NotLoaded({ error, again }: { error: Error | null; again: () => void }) {
  const away = !error || (error instanceof ApiError && error.status === 0); const alone = useAlone(); const [kept, setKept] = useState<boolean | null>(away ? null : false);
  useEffect(() => { if (away) void people().then((list) => setKept(list.length > 0), () => setKept(false)); }, [away]);
  if (kept || alone) return <OfflineAlone />; if (kept === null) return <Loading />;
  return <div className="ss-center-screen"><StoppedPage kind={away ? 'offline' : 'failed'} title={away ? undefined : 'SupportSync did not load'} why={error instanceof ApiError && !away ? error.message : undefined} onRetry={again} /></div>;
}

export function App() {
  // The member website and the signing page have no appearance setting: they follow the person's device.
  const [appearance, setAppearanceState] = useState<Appearance>(() => (localStorage.getItem(APPEARANCE_KEY) as Appearance) ?? (/^\/(my|sign)(\/|$)/.test(location.pathname) ? 'system' : 'light'));
  const [compact, setCompactState] = useState(() => localStorage.getItem(DENSITY_KEY) === '1');
  const [brand, setBrand] = useState<string | undefined>();
  const systemDark = useSystemDark(); const size = useSize();
  const dark = appearance === 'dark' || (appearance === 'system' && systemDark);
  const setAppearance = (value: Appearance) => { localStorage.setItem(APPEARANCE_KEY, value); setAppearanceState(value); };
  const setCompact = (value: boolean) => { localStorage.setItem(DENSITY_KEY, value ? '1' : '0'); setCompactState(value); };
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    // A phone draws its own bar around the page in the color of the page.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--ss-surface').trim());
  }, [dark]);

  // Pages outside the agency's shell (sign-in, the console, public links) get their name here; the shell and the member website name their own.
  useEffect(() => { void sweep().catch(() => undefined); }, []);
  const { pathname } = useLocation(); useEffect(() => { if (!/^\/(my|sign-in|forgot-password|reset-password|choose|accessibility)(\/|$)/.test(pathname)) { const name = nameOf(pathname); if (name) setPageTitle(name); } }, [pathname]);
  return (
    <ConfigProvider theme={buildTheme(brand, dark, compact, size !== 'web')} locale={LOCALE} drawer={DRAWER} select={SELECT} form={FORM} inputSearch={SEARCH} tabs={TABS}>
      <BrandContext value={setBrand}>
      <DarkContext value={dark}>
      <AntApp className="ss-app" notification={NOTICES}>
        {!inSales && !/^\/(my|console|status)(\/|$)/.test(pathname) && <ClosedPage />}
        <Updating />
        <RouteBoundary whole>
        <Suspense fallback={<Loading />}>
          {inSales ? <><ScreenLock /><SalesHome><SignedIn appearance={appearance} setAppearance={setAppearance} compact={compact} setCompact={setCompact} onBrand={setBrand} /></SalesHome></> : <Routes>
            <Route path="/sign-in" element={OWN_ADDRESS ? <OwnHome /> : <SignInPage />} />
            <Route path="/security" element={<SecurityPage />} />
            <Route path="/status" element={<StatusPage />} />
            <Route path="/accessibility" element={<AccessibilityPage />} />
            <Route path="/accessibility/:key" element={<AccessibilityPage />} />
            <Route path="/export-format" element={<ExportFormatPage />} />
            <Route path="/access-hours" element={<AfterHoursPage />} />
            <Route path="/invite/:token" element={<AcceptInvitePage />} />
            <Route path="/f/:token" element={<PublicLeadFormPage />} />
            <Route path="/n/:to" element={<OpenLink />} />
            <Route path="/sign/identity" element={<SignIdentityReturn />} />
            <Route path="/sign/:token" element={<PublicSignPage />} />
            <Route path="/shared/:token" element={<SharedAddress />} />
            <Route path="/upload/:token" element={<UploadRequestPage />} />
            <Route path="/book/:agency/:slug" element={<BookingPublicPage />} />
            <Route path="/appointment/:token" element={<AppointmentPublicPage />} />
            <Route path="/visit/:room" element={<VisitJoinPage />} />
            <Route path="/check-in/:token" element={<CheckInPublicPage />} />
            <Route path="/referral-status/:token" element={<ReferralStatusPublicPage />} />
            <Route path="/rsvp/:id/:key" element={<RsvpPublicPage />} />
            <Route path="/feedback/:token" element={<FeedbackPublicPage />} />
            <Route path="/offer/:token" element={<OfferPublicPage />} />
            <Route path="/class/:token" element={<ClassInvitePublicPage />} />
            <Route path="/referral/:token" element={<ReferralLinkPage />} />
            <Route path="/partner/:slug" element={<PartnerSitePage />} />
            <Route path="/pay/:token" element={<PayPage />} />
            <Route path="/secure/:token" element={<SecureEmailPage />} />
            <Route path="/onboarding/:token" element={<OnboardingPublicPage />} />
            <Route path="/questionnaire/:token" element={<QuestionnairePublicPage />} />
            <Route path="/connect/:id" element={<ConnectPage />} />
            <Route path="/shared-record/:slug" element={<SharedRecordPage />} />
            <Route path="/web-form/:token" element={<OpenFormPage />} />
            <Route path="/form/:token" element={<PublicFormPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/sign-in/sso" element={<SignInSsoPage />} />
            <Route path="/sign-in/confirm" element={<><ScreenLock /><SignInConfirmPage /></>} />
            <Route path="/sign-in/verify" element={<SignInVerifyPage />} />
            <Route path="/choose" element={<><ScreenLock /><ChoosePage /></>} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/welcome" element={<Navigate to="/demo" replace />} />
            <Route path="/demo/*" element={<PublicSite />} />
            <Route path="/console/*" element={OWN_ADDRESS ? <OwnHome /> : <><ScreenLock /><ConsoleApp /></>} />
            <Route path="/my/*" element={<PortalApp />} />
            <Route path="/*" element={OWN_ADDRESS ? <OwnHome /> : <><ScreenLock /><SignedIn appearance={appearance} setAppearance={setAppearance} compact={compact} setCompact={setCompact} onBrand={setBrand} /></>} />
          </Routes>}
        </Suspense>
        </RouteBoundary>
      </AntApp>
      </DarkContext>
      </BrandContext>
    </ConfigProvider>
  );
}
