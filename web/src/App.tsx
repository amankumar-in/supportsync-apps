import { App as AntApp, Button, ConfigProvider, Result, Spin } from 'antd';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { ApiError, activeAgency } from './lib/api';
import { MetaProvider, useMetaQuery } from './lib/meta';
import { buildTheme } from './theme';

const AppShell = lazy(() => import('./shell/AppShell').then((m) => ({ default: m.AppShell })));
const SignInPage = lazy(() => import('./pages/SignInPage').then((m) => ({ default: m.SignInPage })));
const PublicLeadFormPage = lazy(() => import('./pages/PublicLeadFormPage').then((m) => ({ default: m.PublicLeadFormPage })));
const AcceptInvitePage = lazy(() => import('./pages/AcceptInvitePage').then((m) => ({ default: m.AcceptInvitePage })));

export type Appearance = 'light' | 'dark' | 'system';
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

function SignedIn({ appearance, setAppearance, compact, setCompact, onBrand }: { appearance: Appearance; setAppearance: (a: Appearance) => void; compact: boolean; setCompact: (c: boolean) => void; onBrand: (color: string | undefined) => void }) {
  const location = useLocation();
  const { data, error, isLoading, refetch } = useMetaQuery();
  useEffect(() => {
    if (data) { activeAgency.set(data.agency.id); onBrand(data.agency.branding.primaryColor); }
  }, [data, onBrand]);
  if (isLoading) return <Loading />;
  if (error instanceof ApiError && error.status === 401) return <Navigate to={`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (error instanceof ApiError && error.code === 'forbidden' && activeAgency.get()) {
    activeAgency.clear();
    void refetch();
    return <Loading />;
  }
  if (error || !data) {
    const message = error instanceof ApiError ? error.message : 'Something went wrong while loading SupportSync.';
    return <div className="ss-center-screen"><Result status="warning" title="We could not load your workspace" subTitle={message} extra={<Button type="primary" onClick={() => void refetch()}>Try again</Button>} /></div>;
  }
  return (
    <MetaProvider meta={data}>
      <AppShell appearance={appearance} setAppearance={setAppearance} compact={compact} setCompact={setCompact} />
    </MetaProvider>
  );
}

export function App() {
  const [appearance, setAppearanceState] = useState<Appearance>(() => (localStorage.getItem(APPEARANCE_KEY) as Appearance) ?? 'light');
  const [compact, setCompactState] = useState(() => localStorage.getItem(DENSITY_KEY) === '1');
  const [brand, setBrand] = useState<string | undefined>();
  const systemDark = useSystemDark();
  const dark = appearance === 'dark' || (appearance === 'system' && systemDark);
  const setAppearance = (value: Appearance) => { localStorage.setItem(APPEARANCE_KEY, value); setAppearanceState(value); };
  const setCompact = (value: boolean) => { localStorage.setItem(DENSITY_KEY, value ? '1' : '0'); setCompactState(value); };
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);

  return (
    <ConfigProvider theme={buildTheme(brand, dark, compact)}>
      <AntApp className="ss-app">
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/sign-in" element={<SignInPage />} />
            <Route path="/invite/:token" element={<AcceptInvitePage />} />
            <Route path="/f/:token" element={<PublicLeadFormPage />} />
            <Route path="/*" element={<SignedIn appearance={appearance} setAppearance={setAppearance} compact={compact} setCompact={setCompact} onBrand={setBrand} />} />
          </Routes>
        </Suspense>
      </AntApp>
    </ConfigProvider>
  );
}
