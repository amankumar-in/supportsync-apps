import { useQuery } from '@tanstack/react-query';
import { Segmented } from 'antd';
import { useEffect, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { useBrand } from '../lib/brand';
import { setPageTitle } from '../lib/title';
import { BrandLogo, OwnFace } from '../shell/Brand';
import { AuthArt } from './AuthArt';
import { setSignInLang, useSignInWords, type Lang } from './auth-words';
import { PublicService } from '../shell/Service';

const YEAR = new Date().getFullYear();

/** The agency whose sign-in page this is: named in the address, or the one this browser opened last. It is a name only; it opens nothing. */
const KEY = 'supportsync.signInAgency';
export function useSignInAgency() {
  const asked = useSearchParams()[0].get('agency'); const slug = asked ?? localStorage.getItem(KEY);
  return useQuery({ queryKey: ['sign-in-face', slug], enabled: Boolean(slug), staleTime: Infinity, retry: false, queryFn: async () => { const { agency } = await api<{ agency: { name: string; logo: string | null; logo_named: boolean; color: string | null; icon: string | null; picture: string | null } | null }>(`/api/public/sign-in-face?agency=${encodeURIComponent(slug!)}`); if (agency) localStorage.setItem(KEY, slug!); return agency; } }).data ?? null;
}

/** The shared frame for sign-in and its steps, for staff, members and helpers: the form, and beside it the picture. `title` names the browser tab.
 *  `greet` adds the words for somebody who comes back; a first-time page (a new password) has the picture alone. Precedent: SimplePractice's sign-in page. */
export function AuthLayout({ children, title, greet = false }: { children: ReactNode; title: string; greet?: boolean }) {
  const { lang, w } = useSignInWords();
  const agency = useSignInAgency(); useBrand(agency ? agency.color : null, agency?.icon ?? null);
  useEffect(() => { setPageTitle(title); document.documentElement.lang = lang; return () => { document.documentElement.lang = 'en'; }; }, [title, lang]);
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <div className="ss-auth-top">
          <Link to="/sign-in" className="ss-auth-logo" aria-label="SupportSync"><BrandLogo tone="auto" className="ss-auth-logo-img" /></Link>
          <Segmented<Lang> aria-label={w.language} value={lang} onChange={setSignInLang} options={[{ value: 'en', label: <span lang="en">English</span> }, { value: 'es', label: <span lang="es">Español</span> }]} />
        </div>
        <div className="ss-auth-form-wrap"><PublicService />{agency && <div className="ss-auth-agency"><OwnFace logo={agency.logo} name={agency.name} named={agency.logo_named} /></div>}{children}</div>
        <footer className="ss-auth-footer">
          <nav aria-label="SupportSync" className="ss-auth-links">
            <Link to="/security">{w.security}</Link>
            <Link to="/accessibility">{w.accessibility}</Link>
          </nav>
          <p>© {YEAR} SupportSync. {w.privacy}</p>
        </footer>
      </main>
      <AuthArt greeting={greet ? w.greeting : undefined} lang={lang} own={agency?.picture} />
    </div>
  );
}
