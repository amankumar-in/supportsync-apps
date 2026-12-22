// The frame of a public booking or appointment page: a plain page with whose page it is on the left and page controls on the right.
import type { ReactNode } from 'react';
import { BrandLogo } from '../../../shell/Brand';
import '../../../styles/calendar-public.css';

export function PublicFrame({ agency, own, tools, embedded, lang, children }: { agency: { name: string; branding?: { logoUrl?: string | null } | null }; /** SupportSync's own page shows our logo. */ own?: boolean; tools?: ReactNode; embedded?: boolean; lang?: string; children: ReactNode }) {
  return (
    <div className={embedded ? 'calb calb-embedded' : 'calb'} lang={lang}>
      <header className="calb-head">
        {!embedded && (own ? <BrandLogo tone="auto" className="calb-logo" /> : agency.branding?.logoUrl ? <span className="calb-logo"><img src={agency.branding.logoUrl} alt={agency.name} /></span> : <strong className="calb-name">{agency.name}</strong>)}
        {tools && <div className="calb-tools">{tools}</div>}
      </header>
      <main>{children}</main>
    </div>
  );
}
