import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import mapUrl from '../assets/brand/central-coast.svg';
import { api } from '../lib/api';
import { useBrand } from '../lib/brand';
import { BrandLogo, OwnFace } from '../shell/Brand';
import { PublicService } from '../shell/Service';

const YEAR = new Date().getFullYear();

/** The agency whose sign-in page this is: named in the address, or the one this browser opened last. It is a name only; it opens nothing. */
const KEY = 'supportsync.signInAgency';
export function useSignInAgency() {
  const asked = useSearchParams()[0].get('agency'); const slug = asked ?? localStorage.getItem(KEY);
  return useQuery({ queryKey: ['sign-in-face', slug], enabled: Boolean(slug), staleTime: Infinity, retry: false, queryFn: async () => { const { agency } = await api<{ agency: { name: string; logo: string | null; logo_named: boolean; color: string | null } | null }>(`/api/public/sign-in-face?agency=${encodeURIComponent(slug!)}`); if (agency) localStorage.setItem(KEY, slug!); return agency; } }).data ?? null;
}

/** The shared frame for sign-in, forgot password and reset password: form on the left, Central Coast map on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  const agency = useSignInAgency(); useBrand(agency ? agency.color : null);
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <Link to="/sign-in" className="ss-auth-logo" aria-label="SupportSync sign in"><BrandLogo tone="auto" className="ss-auth-logo-img" /></Link>
        <div className="ss-auth-form-wrap"><PublicService />{agency && <div className="ss-auth-agency"><OwnFace logo={agency.logo} name={agency.name} named={agency.logo_named} /></div>}{children}</div>
        <footer className="ss-auth-footer">
          <nav aria-label="About SupportSync" className="ss-auth-links">
            <Link to="/security">Security</Link>
          </nav>
          <p>© {YEAR} SupportSync. Authorized users only. Access to protected health information (PHI) is audited.</p>
        </footer>
      </main>

      <aside className="ss-auth-panel" aria-label="About SupportSync">
        <img src={mapUrl} alt="" className="ss-auth-map" />
        <div className="ss-auth-statement">
          <p className="ss-auth-eyebrow">Care management for Medi&#8209;Cal</p>
          <p className="ss-auth-headline">One record for every member you&nbsp;serve.</p>
          <p className="ss-auth-sub">Referral intake, member records, care planning, scheduling and case notes for community-based organizations contracted with Medi&#8209;Cal managed care plans.</p>
        </div>
        <p className="ss-auth-caption">Central Coast, California. Land elevation from USGS 3DEP and SRTM, ocean depth from NOAA ETOPO1, via Mapzen Terrain Tiles.</p>
      </aside>
    </div>
  );
}
