import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import coastTall from '../assets/brand/coast-tall.webp';
import coastWide from '../assets/brand/coast-wide.webp';
import { api } from '../lib/api';
import { useBrand } from '../lib/brand';
import { BrandLogo, OwnFace } from '../shell/Brand';
import { GREETING, signInLang } from './auth-words';

const YEAR = new Date().getFullYear();

/** The agency whose sign-in page this is: named in the address, or the one this browser opened last. It is a name only; it opens nothing. */
const KEY = 'supportsync.signInAgency';
export function useSignInAgency() {
  const asked = useSearchParams()[0].get('agency'); const slug = asked ?? localStorage.getItem(KEY);
  return useQuery({ queryKey: ['sign-in-face', slug], enabled: Boolean(slug), staleTime: Infinity, retry: false, queryFn: async () => { const { agency } = await api<{ agency: { name: string; logo: string | null; logo_named: boolean; color: string | null } | null }>(`/api/public/sign-in-face?agency=${encodeURIComponent(slug!)}`); if (agency) localStorage.setItem(KEY, slug!); return agency; } }).data ?? null;
}

/** The shared frame for sign-in and its steps: the form, and beside it the coast picture of the website. `greet` adds the words for somebody who
 *  comes back; a first-time page (an invitation, a new password) has the picture alone. Precedent: SimplePractice's sign-in page. */
export function AuthLayout({ children, greet = false }: { children: ReactNode; greet?: boolean }) {
  const lang = signInLang();
  const agency = useSignInAgency(); useBrand(agency ? agency.color : null);
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <Link to="/sign-in" className="ss-auth-logo" aria-label="SupportSync sign in"><BrandLogo tone="auto" className="ss-auth-logo-img" /></Link>
        <div className="ss-auth-form-wrap">{agency && <div className="ss-auth-agency"><OwnFace logo={agency.logo} name={agency.name} named={agency.logo_named} /></div>}{children}</div>
        <footer className="ss-auth-footer">
          <nav aria-label="About SupportSync" className="ss-auth-links">
            <Link to="/security">Security</Link>
          </nav>
          <p>© {YEAR} SupportSync. Authorized users only. Access to protected health information (PHI) is audited.</p>
        </footer>
      </main>

      <div className="ss-auth-panel">
        <picture>
          <source media="(max-width: 900px)" srcSet={coastWide} />
          <img src={coastTall} alt="" className="ss-auth-art" />
        </picture>
        {greet && <p className="ss-auth-greeting" lang={lang}>{GREETING[lang]}</p>}
      </div>
    </div>
  );
}
