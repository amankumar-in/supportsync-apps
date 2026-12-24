import { useQuery } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../lib/api';
import { useBrand } from '../lib/brand';
import { setPageTitle } from '../lib/title';
import { BrandLogo, OwnFace } from '../shell/Brand';
import { AuthLanguage, AuthShell } from './AuthShell';
import { setSignInLang, useSignInWords } from './auth-words';
import { PublicService } from '../shell/Service';

const YEAR = new Date().getFullYear();

/** The agency whose sign-in page this is: named in the address, or the one this browser opened last. It is a name only; it opens nothing. */
const KEY = 'supportsync.signInAgency';
export function useSignInAgency() {
  return useSignInFace().agency;
}
function useSignInFace() {
  const asked = useSearchParams()[0].get('agency'); const slug = asked ?? localStorage.getItem(KEY);
  const face = useQuery({ queryKey: ['sign-in-face', slug], enabled: Boolean(slug), staleTime: Infinity, retry: false, queryFn: async () => { const { agency } = await api<{ agency: { name: string; logo: string | null; logo_named: boolean; color: string | null; icon: string | null; picture: string | null } | null }>(`/api/public/sign-in-face?agency=${encodeURIComponent(slug!)}`); if (agency) localStorage.setItem(KEY, slug!); return agency; } });
  return { agency: face.data ?? null, loading: Boolean(slug) && face.isLoading };
}

/** The shared frame for sign-in and its steps (AuthShell). `title` names the browser tab. A page that is written in English only sets `oneLanguage`. */
export function AuthLayout({ children, title, oneLanguage = false }: { children: ReactNode; title: string; oneLanguage?: boolean }) {
  const { lang, w } = useSignInWords();
  const { agency, loading } = useSignInFace(); useBrand(agency ? agency.color : null, agency?.icon ?? null);
  useEffect(() => { setPageTitle(title); document.documentElement.lang = lang; return () => { document.documentElement.lang = 'en'; }; }, [title, lang]);
  return (
    <AuthShell
      brand={<Link to="/sign-in" className="ss-auth-logo" aria-label="SupportSync"><BrandLogo tone="auto" className="ss-auth-logo-img" /></Link>}
      tools={!oneLanguage && <AuthLanguage lang={lang} label={w.language} onChange={setSignInLang} />}
      picture={loading ? undefined : agency?.picture ?? null}
      footer={<>
        <p>© {YEAR} SupportSync</p>
        <nav aria-label="SupportSync" className="ss-auth-links">
          <Link to="/security">{w.security}</Link>
          <Link to="/accessibility">{w.accessibility}</Link>
        </nav>
      </>}
    >
      <PublicService />{agency && <div className="ss-auth-agency"><OwnFace logo={agency.logo} name={agency.name} named={agency.logo_named} /></div>}{children}
    </AuthShell>
  );
}
