// The frame of a public booking or appointment page: a plain page with whose page it is on the left and page controls on the right.
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { SupportNow } from '../../../ui/SupportNow';
import { BrandLogo, OwnFace } from '../../../shell/Brand';
import '../../../styles/calendar-public.css';

export function PublicFrame({ agency, own, tools, embedded, lang, children }: { agency: { name: string; branding?: { logoUrl?: string | null; logoNamed?: boolean } | null }; /** SupportSync's own page shows our logo. */ own?: boolean; tools?: ReactNode; embedded?: boolean; lang?: string; children: ReactNode }) {
  return (
    <div className={embedded ? 'calb calb-embedded' : 'calb'} lang={lang}>
      <header className="calb-head">
        {!embedded && (own ? <BrandLogo tone="auto" className="calb-logo l-fixed" /> : <OwnFace className="calb-logo l-fixed" logo={agency.branding?.logoUrl} name={agency.name} named={agency.branding?.logoNamed} />)}
        {tools && <div className="calb-tools">{tools}</div>}
      </header>
      <main>{children}</main>
      <SupportNow lang={lang === 'es' ? 'es' : 'en'} />
    </div>
  );
}

/** The other language, named in that language. */
export function LanguageSwitch({ lang, setLang }: { lang: 'en' | 'es'; setLang: (lang: 'en' | 'es') => void }) {
  const other = lang === 'en' ? 'es' : 'en'; const name = other === 'es' ? 'Español' : 'English';
  return <Button type="text" className="calb-lang" lang={other} aria-label={name} onClick={() => setLang(other)}><span>{name}</span><abbr>{other.toUpperCase()}</abbr></Button>;
}
