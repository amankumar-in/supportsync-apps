// The picture side of the sign-in pages, on its own so that the artwork can be exchanged without touching the forms.
import coastTall from '../assets/brand/coast-tall.webp';
import coastWide from '../assets/brand/coast-wide.webp';
import type { Lang } from './auth-words';

/** `own` is the agency's picture. No words stand on it, because nobody knows whether they could be read there. */
export function AuthArt({ greeting, lang, own }: { greeting?: string; lang: Lang; own?: string | null }) {
  if (own) return <aside aria-label="SupportSync" className="ss-auth-panel"><img src={own} alt="" className="ss-auth-art" data-own /></aside>;
  return (
    <aside aria-label="SupportSync" className="ss-auth-panel">
      <picture>
        <source media="(max-width: 900px)" srcSet={coastWide} />
        <img src={coastTall} alt="" className="ss-auth-art" />
      </picture>
      {greeting && <p className="ss-auth-greeting" lang={lang}>{greeting}</p>}
    </aside>
  );
}
