// The member website (/my): what a member, or someone helping them, sees on their own phone or computer. One calm column,
// large type, English or Spanish, nothing that names a diagnosis in a
// title or a notification. Precedents: MyChart (to-dos first, then visits, messages, documents) and the plan's own
// member portals; the safety behaviors (neutral messages) follow domestic-violence service sites.
import { choosePlace, HOME, usePlaces } from '../lib/sign-in';
import { SupportNow } from '../ui/SupportNow';
import { CheckInPage } from './checkin';
import { clearWaitingForms } from '../modules/clinical/forms/Filling';
import { ClosedPage, PublicService, ServiceLines } from '../shell/Service';
import { RouteBoundary } from '../shell/ErrorBoundary';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, ConfigProvider, Drawer, Result, Select, Skeleton } from 'antd';
import { useBrand } from '../lib/brand';
import enUS from 'antd/locale/en_US';
import esES from 'antd/locale/es_ES';
import { lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FormFillPage } from './forms';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router';
import { Icon, type IconName } from '../ui/Icon';
import { Face } from '../ui/Face';
import { useSize } from '../ui/size';
import { displayTimeZone, formatPhone, setDisplayTimeZone } from '../lib/format';
import { OwnFace } from '../shell/Brand';
import '../styles/portal.css';
import { acting, agencyHint, atPlace, papi, PortalError, setScreenLanguage, type Home, type Me } from './api';
import { dropTyped, holdTyped } from '../lib/typed';
import { IdleGuard } from '../lib/IdleGuard';
import { PortalContext, usePortal } from './context';
import { InEnglish } from './parts';
import { ProveGate } from './prove';
import { InsurancePage } from './insurance';
import { HealthPage } from './health';
import { BookPage } from './booking';
import { forgetPlan } from './offline';
import { FilePage } from './file-view';
import { DocumentPage, DocumentsPage, PrivacyPage, ReleasePage, SendFilePage } from './documents';
import { MessagesPage } from './messages';
import { AppointmentsPage, BillsPage, CarePlanPage, ContactCheck, SettingsPage } from './pages';
import { FormItemPage, HomePage, SignItemPage, TodoPage } from './todos';
import { ProfilePage } from './profile';
import { CantSignInPage, ForgotPage, Frame, NewPasswordPage, SheetPage, SignInPage, StartPage } from './setup';
import { ConnectAppPage } from './sharing';
import { STRINGS, type Lang } from './strings';
import { useSpanish } from '../lib/spanish';

// Kept on the home screen of a phone, the member website opens at its own first page, under its own name.
document.querySelector('link[rel="manifest"]')?.setAttribute('href', '/my.webmanifest');

const PublicSignPage = lazy(() => import('../modules/documents/sign/PublicSignPage').then((m) => ({ default: m.PublicSignPage })));
const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true, staleTime: 15_000 } } });

function Elsewhere({ children }: { children: ReactNode }) {
  const { t } = usePortal(); const navigate = useNavigate(); const queries = useQueryClient();
  const other = usePlaces().find((p) => p !== 'member');
  if (!other) return <>{children}</>;
  // Somebody who works here opened the member website: they are told so, and choose. Nobody is moved to another side without a word.
  const asMember = async () => { await papi('/api/auth/sign-out', { json: {} }).catch(() => undefined); queries.clear(); navigate('/my/sign-in'); };
  return (
    <Frame title={t.staffHere}>
      <p className="ss-auth-lede">{t.staffHereWhy}</p>
      <Button type="primary" size="large" block onClick={() => { choosePlace(other); navigate(HOME[other]); }}>{t.staffSide}</Button>
      <Button size="large" block className="pt-gate-alt" onClick={() => void asMember()}>{t.asMember}</Button>
    </Frame>
  );
}

/** Members are often on a phone and new to websites: every control is a large target and body text is 16 px (inputs do not zoom on focus). */
const LARGE = { token: { controlHeight: 44, controlHeightSM: 44, controlHeightLG: 48, fontSize: 16, fontSizeSM: 14, fontSizeLG: 16 } };

/** `ask`: one question stands in front of every page (contact check, changed terms). The pages are not offered then: a menu that changes nothing looked broken. */
/** The member pages that are redesigned and stand in the new frame: the person's face and name, and on a computer the pages down the side. */
const FRESH = ['/my', '/my/messages', '/my/appointments', '/my/insurance', '/my/settings', '/my/documents'];

function Shell({ me, children, ask = false }: { me: Me; children: ReactNode; ask?: boolean }) {
  const { t, setLang, lang, wanted } = usePortal();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const person = me.acting;
  interface Tab { to: string; label: string; icon: IconName; end?: boolean; show: boolean; count?: number }
  const all: Tab[] = [
    { to: '/my', label: t.home, icon: 'home', end: true, show: true },
    { to: '/my/messages', label: t.messages, icon: 'chat', show: Boolean(person?.scopes.includes('messages')) },
    { to: '/my/appointments', label: t.appointments, icon: 'calendar', show: Boolean(person?.scopes.includes('appointments')) },
    { to: '/my/documents', label: t.tabDocuments, icon: 'file', show: Boolean(person?.scopes.includes('documents')) },
    { to: '/my/care-plan', label: t.tabPlan, icon: 'note', show: Boolean(person?.scopes.includes('care_plan')) },
    { to: '/my/health', label: t.health, icon: 'vitals', show: Boolean(person?.scopes.includes('health')) },
    { to: '/my/insurance', label: t.insurance, icon: 'staff', show: Boolean(person?.scopes.includes('coverage')) },
    { to: '/my/bills', label: t.bills, icon: 'billing', show: Boolean(me.billing && person?.scopes.includes('billing')) },
    { to: '/my/settings', label: t.settings, icon: 'settings', show: true },
  ];
  // The agency's own name for a part stands in place of ours.
  const named: Record<string, string> = { '/my/messages': 'messages', '/my/care-plan': 'care_plan', '/my/health': 'health', '/my/insurance': 'coverage', '/my/bills': 'billing' };
  const home = useQuery({ queryKey: ['portal-home', me.acting?.member_id], queryFn: () => papi<Home>('/api/portal/home'), refetchInterval: 60_000 }).data;
  const waiting: Record<string, number> = { '/my': home ? home.todos.length + home.toSign.length + home.forms.length + (home.visitsToAnswer ? 1 : 0) : 0, '/my/messages': home?.unread ?? 0 };
  const tabs = all.filter((x) => x.show && !ask).map((x) => ({ ...x, label: me.labels?.[named[x.to] ?? ''] ?? x.label, count: waiting[x.to] ?? 0 }));
  const signOut = async () => { dropTyped(); await papi('/api/auth/sign-out', { json: {} }).catch(() => undefined); clearWaitingForms(); void forgetPlan(); acting.set(null); queries.clear(); navigate('/my/sign-in'); };
  useEffect(() => { if (me.typed_key) void holdTyped(me.typed_key, me.acting?.member_id ?? '').catch(() => undefined); }, [me.typed_key, me.acting?.member_id]);
  // The session ended while a page stood open: to signing in, and back to this page afterwards.
  useEffect(() => { const over = () => window.location.assign(signInFor(window.location, 'session_idle')); window.addEventListener('supportsync:my-ended', over); return () => window.removeEventListener('supportsync:my-ended', over); }, []);
  if (me.agency?.timezone !== displayTimeZone()) setDisplayTimeZone(me.agency?.timezone); // the member's days and times are the agency's, wherever the phone is
  useBrand(me.agency?.color, me.agency?.icon); const mine = usePlaces();
  // A page the browser kept in memory and shows again with Back is loaded afresh, so nothing stays readable after signing out.
  useEffect(() => { const back = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload(); }; window.addEventListener('pageshow', back); return () => window.removeEventListener('pageshow', back); }, []); useEffect(() => { agencyHint.set(me.agency?.slug); }, [me.agency?.slug]);
  // A phone has four pages at the bottom and the rest under More, with the language. Signing out stands on
  // every page at every width: on a shared phone it is how nobody else reads on.
  const phone = useSize() === 'phone'; const { pathname } = useLocation(); const [more, setMore] = useState(false);
  useEffect(() => { setMore(false); }, [pathname]);
  // Pages that no tab names. A form, a paper or a to-do is not named here: a tab title stays in the browser's history.
  const pages: Record<string, string> = { '/my/privacy': t.privacyNotice, '/my/profile': t.profile, '/my/bills': t.bills };
  const here = [...tabs].sort((a, b) => b.to.length - a.to.length).find((x) => pathname === x.to || (x.to !== '/my' && pathname.startsWith(`${x.to}/`)))?.label ?? pages[pathname]; useEffect(() => { document.title = here ? `${here} · ${t.appName}` : t.appName; }, [here, t.appName]);
  const first = ['/my', '/my/messages', '/my/appointments', '/my/documents'].flatMap((to) => tabs.find((x) => x.to === to) ?? []); const rest = tabs.filter((x) => !first.includes(x));
  const language = <Select value={wanted} onChange={(value: Lang) => setLang(value)} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Español' }]} aria-label={t.language} className="pt-lang" />;
  // Somebody who also works here, or runs SupportSync, goes back to that side from the same place as signing out.
  const other = mine.find((p) => p !== 'member');
  const out = <>{other && <Button icon={<Icon name="swap" />} onClick={() => { choosePlace(other); navigate(HOME[other]); }}>{t.staffSide}</Button>}<Button icon={<Icon name="signout" />} onClick={() => void signOut()}>{t.signOut}</Button></>;
  const page = (tab: Tab, size: 20 | 24, sign = true) => <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `pt-tab${isActive ? ' is-on' : ''}`}>{({ isActive }) => <>{sign && <Icon name={tab.icon} size={size} on={isActive} />}<span>{tab.label}{Boolean(tab.count) && <b className="pt-count">{tab.count}</b>}</span></>}</NavLink>;
  // Whose account is open stands on every page: the face and name of the person, and whether it is their own or they help (Rover and Remote greet by name on every screen).
  const whose = <div className="pt-whose l-flex l-mid l-g12"><Face name={person?.name ?? me.name} /><span><small>{person && !person.self ? t.youHelp : phone ? me.agency?.name ?? t.yourAccount : t.yourAccount}</small><strong>{person?.name ?? me.name}</strong></span></div>;
  const choices = <>
    {(me.places?.length ?? 0) > 1 && (
      <div className="pt-people">
        <label htmlFor="pt-place">{t.whichPlace}</label>
        <Select id="pt-place" value={me.place} onChange={(id: string) => { atPlace(id); acting.set(null); queries.clear(); void queries.invalidateQueries(); navigate('/my'); }} options={me.places!.map((p) => ({ value: p.id, label: p.name }))} className="pt-person" />
      </div>
    )}
    {me.people.length > 1 && (
      <div className="pt-people">
        <label htmlFor="pt-person">{t.switchPerson}</label>
        <Select id="pt-person" value={person?.member_id} onChange={(id: string) => { acting.set(id); queries.clear(); void queries.invalidateQueries(); navigate('/my'); }} options={me.people.map((p) => ({ value: p.member_id, label: p.self ? `${p.name} (${t.you})` : p.name }))} className="pt-person" />
      </div>
    )}
  </>;
  // The new frame reaches a page when that page is redesigned (`FRESH`); until then a page keeps the frame it was made for.
  const fresh = !ask && FRESH.some((x) => pathname.replace(/\/+$/, '') === x || (x === '/my/settings' && pathname.startsWith('/my/settings/')));
  return (
    <div className={fresh ? 'pt-app' : 'pt-app is-earlier'}>
      {/* A warning before the automatic sign-out, so nothing typed is lost by surprise (PORT-033). */}
      <IdleGuard words={{ title: t.stillThere, stay: t.stayIn, text: (time) => `${t.stillThereText} ${time}`, soon: t.stillThereText, last: t.stillThereText }}
        keep={() => papi('/api/portal/me')} ended={() => window.location.assign(signInFor(window.location, 'session_idle'))} />
      <ProveGate />
      {/* A computer has the pages down the side, under the agency and the person (Remote, Bonsai); a phone has them at the bottom. */}
      {!phone && fresh && (
        <aside className="pt-side">
          <div className="pt-brandline l-flex l-mid l-g8">{!me.agency?.logo && <span className="pt-mark" aria-hidden><Icon name="home" size={20} /></span>}<OwnFace logo={me.agency?.logo} name={me.agency?.name ?? t.appName} named={me.agency?.logo_named} /></div>
          {whose}{choices}
          <nav className="pt-nav" aria-label={t.appName}>{tabs.map((tab) => page(tab, 20))}</nav>
          <div className="pt-side-foot">{language}{out}</div>
        </aside>
      )}
      <div className="pt-body">
        {me.read_only && <ServiceLines notice={{ read_only: true, maintenance: [], incidents: [] }} lang={lang} plain />}
        {phone && fresh && (
          <header className="pt-head">
            {/* Signing out stands on every page at every width; on a phone the language is under More. */}
            <div className="pt-head-in">{whose}<Button type="text" shape="circle" size="large" icon={<Icon name="signout" />} aria-label={t.signOut} title={t.signOut} onClick={() => void signOut()} /></div>
            {choices}
          </header>
        )}
        {!fresh && (
          <header className="pt-head">
            <div className="pt-head-in">
              <OwnFace logo={me.agency?.logo} name={me.agency?.name ?? t.appName} named={me.agency?.logo_named} /><div className="pt-brand">{person && !person.self && <span className="pt-helping">{t.helping(person.name)}</span>}</div>
              <div className="pt-head-actions">{!phone && language}{phone ? <Button icon={<Icon name="signout" />} onClick={() => void signOut()}>{t.signOut}</Button> : out}</div>
            </div>
            {choices}
            {!phone && <nav className="pt-tabs" aria-label={t.appName}>{tabs.map((tab) => page(tab, 20, false))}</nav>}
          </header>
        )}
        <main className="pt-main">{wanted === 'es' && lang === 'en' && <InEnglish />}<RouteBoundary>{children}</RouteBoundary></main>
        <footer className="pt-foot">{/* Home already offers the call beside the care team. */}{fresh && pathname.replace(/\/+$/, '') === '/my' ? null : me.agency?.phone ? <a href={`tel:${me.agency.phone}`}>{t.callUs(formatPhone(me.agency.phone))}</a> : t.callUs(null)}<a href="/accessibility?for=member">{t.accessibility}</a></footer>
      </div>
      {phone && (
        <nav className="pt-bottom" aria-label={t.appName}>
          {first.map((tab) => page(tab, 24))}
          <button type="button" className={`pt-tab${rest.some((x) => pathname.startsWith(x.to)) ? ' is-on' : ''}`} aria-expanded={more} onClick={() => setMore(true)}><Icon name="menu" size={24} /><span>{t.more}</span></button>
        </nav>
      )}
      <Drawer placement="bottom" size="auto" open={more} onClose={() => setMore(false)} title={t.more} className="pt-sheet">
        <nav aria-label={t.more}>{rest.map((tab) => page(tab, 20))}</nav>
        <nav aria-label={t.recordsPart} onClick={() => setMore(false)}><Link to="/my/settings/records" className="pt-link">{t.records}</Link><Link to="/my/settings/grievance" className="pt-link">{t.grievancePart}</Link></nav>
        <div className="pt-sheet-own">{language}{out}</div>
        <div className="pt-sheet-foot">{me.agency?.phone ? <a href={`tel:${me.agency.phone}`}>{t.callUs(formatPhone(me.agency.phone))}</a> : null}<a href="/accessibility?for=member">{t.accessibility}</a></div>
      </Drawer>
    </div>
  );
}

/** The sign-in page, told where the person was headed. Only a path of the member website is kept. */
const signInFor = (at: { pathname: string; search: string }, reason?: string) => {
  const ask = new URLSearchParams(); if (at.pathname !== '/my') ask.set('next', `${at.pathname}${at.search}`); if (reason) ask.set('reason', reason);
  const agency = new URLSearchParams(at.search).get('agency'); if (agency) ask.set('agency', agency);
  return `/my/sign-in${ask.size ? `?${ask}` : ''}`;
};

/** The terms changed since this person accepted them: they read the notice and agree before going on. */
function TermsPage({ notice, onDone }: { notice?: string | null; onDone: () => void }) {
  const { t } = usePortal(); const [agreed, setAgreed] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const accept = async () => { setBusy(true); setProblem(null); try { await papi('/api/portal/terms', { json: {} }); onDone(); } catch (e) { setProblem((e as PortalError).message || t.problem); } finally { setBusy(false); } };
  return (
    <>
      <h1 className="pt-hello">{t.termsChanged}</h1>
      {problem && <Alert type="error" showIcon title={problem} role="alert" />}
      {notice && <Card><p className="pt-notice">{notice}</p></Card>}
      <Card><p><Checkbox checked={agreed} onChange={(e) => setAgreed(e.target.checked)}>{t.terms}</Checkbox></p><div className="pt-actions"><Button type="primary" size="large" disabled={!agreed} loading={busy} onClick={() => void accept()}>{t.termsContinue}</Button></div></Card>
    </>
  );
}

function SignedIn() {
  const { t, setLang } = usePortal();
  const me = useQuery({ queryKey: ['portal-me', acting.get()], queryFn: () => papi<Me>('/api/portal/me') });
  useEffect(() => { if (me.data?.lang && !localStorage.getItem('ss-portal-lang')) setLang(me.data.lang); }, [me.data?.lang, setLang]);
  if (me.isLoading) return <main className="pt-center"><Skeleton active paragraph={{ rows: 6 }} /></main>;
  if (me.error) {
    const error = me.error as PortalError;
    // Signing in comes back to the page the link was for (PORT-029).
    if (error.status === 401) return <Navigate to={signInFor(window.location)} replace />;
    // Signed in, but with nothing on the member website (staff, an Operator): to where the account belongs.
    if (error.code === 'no_portal_account') return <Elsewhere><main className="pt-center"><Result status="info" title={t.notSetUp} extra={<Link to="/my/sign-in"><Button>{t.signIn}</Button></Link>} /></main></Elsewhere>;
    return <main className="pt-center"><Result status="info" title={error.message || t.problem} extra={<Link to="/my/sign-in"><Button>{t.signIn}</Button></Link>} /></main>;
  }
  const data = me.data!;
  if (data.nothing) return <main className="pt-center"><Result status="info" title={data.waiting ? t.accessWaiting : t.nothing} extra={<Button onClick={() => void papi('/api/auth/sign-out', { json: {} }).then(() => window.location.assign('/my/sign-in'))}>{t.signOut}</Button>} /></main>;
  if (data.confirm_contact) return <Shell me={data} ask><ContactCheck onDone={() => void me.refetch()} /></Shell>;
  if (data.terms_due) return <Shell me={data} ask><TermsPage notice={data.privacy_notice} onDone={() => void me.refetch()} /></Shell>;
  return (
    <Shell me={data}>
      <Routes>
        <Route index element={<HomePage me={data} />} />
        <Route path="todo/:id" element={<TodoPage me={data} />} />
        <Route path="sign-item/:id" element={<SignItemPage me={data} />} />
        <Route path="form/:id" element={<FormItemPage me={data} />} />
        <Route path="messages" element={<MessagesPage me={data} />} />
        <Route path="appointments" element={<AppointmentsPage />} />
        <Route path="appointments/:id/check-in" element={<CheckInPage />} />
        <Route path="appointments/book" element={<BookPage />} />
        <Route path="documents" element={<DocumentsPage self={Boolean(data.acting?.self)} />} />
        <Route path="documents/send" element={<SendFilePage />} />
        {data.acting?.self && <Route path="documents/release" element={<ReleasePage />} />}
        <Route path="documents/:id" element={<DocumentPage />} />
        <Route path="file/:kind/:id" element={<FilePage />} />
        <Route path="privacy" element={<PrivacyPage me={data} />} />
        {data.acting?.self && <Route path="consents" element={<Navigate to="/my/documents#consents" replace />} />}
        {data.acting?.self && <Route path="profile" element={<ProfilePage />} />}
        <Route path="care-plan" element={<CarePlanPage />} />
        <Route path="health" element={<HealthPage refills={data.refills !== false} />} />
        <Route path="insurance" element={<InsurancePage />} />
        <Route path="bills" element={<BillsPage me={data} />} />
        <Route path="settings/:part?" element={<SettingsPage me={data} />} />
        <Route path="forms/:id" element={<FormFillPage />} />
        <Route path="*" element={<Navigate to="/my" replace />} />
      </Routes>
    </Shell>
  );
}

export function PortalApp() {
  const [wanted, setLangState] = useState<Lang>(() => {
    const first: Lang = (localStorage.getItem('ss-portal-lang') === 'es' || (!localStorage.getItem('ss-portal-lang') && navigator.language.toLowerCase().startsWith('es'))) ? 'es' : 'en';
    setScreenLanguage(first);
    return first;
  });
  const lang = useSpanish('site', wanted); useEffect(() => { setScreenLanguage(lang); }, [lang]);
  const value = useMemo(() => ({ lang, wanted, t: STRINGS[lang], setLang: (next: Lang) => { localStorage.setItem('ss-portal-lang', next); setScreenLanguage(next); setLangState(next); void client.invalidateQueries(); } }), [lang, wanted]);
  useEffect(() => { document.documentElement.lang = lang; return () => { document.documentElement.lang = 'en'; }; }, [lang]);
  return (
    <QueryClientProvider client={client}>
      <PortalContext.Provider value={value}>
        <ConfigProvider locale={lang === 'es' ? esES : enUS} theme={LARGE}>
        {/* Its own App, so that questions and short messages are as large as the pages and speak their language. */}
        <App component={false}>
        <ClosedPage />
        <SupportNow lang={lang} />
        <PublicService lang={lang} />
        <Routes>
          <Route path="start" element={<SheetPage />} />
          <Route path="start/:token" element={<StartPage />} />
          <Route path="sign-in" element={<SignInPage />} />
          <Route path="forgot-password" element={<ForgotPage />} />
          <Route path="cant-sign-in" element={<CantSignInPage />} />
          <Route path="new-password" element={<NewPasswordPage />} />
          <Route path="connect/:id" element={<><ProveGate /><ConnectAppPage /></>} />
          <Route path="sign/:token" element={<PublicSignPage />} />
          <Route path="*" element={<SignedIn />} />
        </Routes>
        </App>
        </ConfigProvider>
      </PortalContext.Provider>
    </QueryClientProvider>
  );
}

export function PortalProblem({ error }: { error: unknown }) {
  const { t } = usePortal();
  const e = error as PortalError;
  return <Alert type="info" showIcon title={e?.status === 0 ? t.offline : e?.message || t.problem} />;
}
