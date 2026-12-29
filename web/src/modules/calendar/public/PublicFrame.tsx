// The frame of a public booking or appointment page: a plain page with whose page it is on the left and page controls on the right.
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { SupportNow } from '../../../ui/SupportNow';
import { BrandLogo, OwnFace } from '../../../shell/Brand';
import '../../../styles/calendar-public.css';

export function PublicFrame({ agency, own, tools, embedded, lang, sheet, children }: { agency: { name: string; branding?: { logoUrl?: string | null; logoNamed?: boolean } | null }; /** SupportSync's own page shows our logo. */ own?: boolean; tools?: ReactNode; embedded?: boolean; lang?: string; /** The page's work stands on one white sheet (booking a time); `narrow` for a page of a few lines or a short form. */ sheet?: boolean | 'narrow'; children: ReactNode }) {
  return (
    <div className={embedded ? 'calb calb-embedded' : sheet === 'narrow' ? 'calb calb-sheet calb-narrow' : sheet ? 'calb calb-sheet' : 'calb'} lang={lang}>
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
