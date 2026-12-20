import type { ReactNode } from 'react';
import { Link } from 'react-router';
import mapUrl from '../assets/brand/central-coast.svg';
import { BrandLogo } from '../shell/Brand';

const YEAR = new Date().getFullYear();

/** The shared frame for sign-in, forgot password and reset password: form on the left, Central Coast map on the right. */
export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="ss-auth">
      <main className="ss-auth-main">
        <Link to="/sign-in" className="ss-auth-logo" aria-label="SupportSync sign in"><BrandLogo tone="auto" className="ss-auth-logo-img" /></Link>
        <div className="ss-auth-form-wrap">{children}</div>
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
          <p className="ss-auth-eyebrow">Care management and claims for Medi&#8209;Cal</p>
          <p className="ss-auth-headline">One record for every member you&nbsp;serve.</p>
          <p className="ss-auth-sub">Referral intake, care planning, scheduling, eligibility verification (X12 270/271) and claims (837/835) for community-based organizations contracted with Medi&#8209;Cal managed care plans.</p>
        </div>
        <p className="ss-auth-caption">Central Coast, California. Land elevation from USGS 3DEP and SRTM, ocean depth from NOAA ETOPO1, via Mapzen Terrain Tiles.</p>
      </aside>
    </div>
  );
}
