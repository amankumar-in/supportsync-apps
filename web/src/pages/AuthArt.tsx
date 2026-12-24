// The picture side of the sign-in pages, on its own so that the artwork can be exchanged without touching the forms.
import coastTall from '../assets/brand/coast-tall.webp';
import coastWide from '../assets/brand/coast-wide.webp';
import type { Lang } from './auth-words';

export function AuthArt({ greeting, lang }: { greeting?: string; lang: Lang }) {
  return (
    <div className="ss-auth-panel">
      <picture>
        <source media="(max-width: 900px)" srcSet={coastWide} />
        <img src={coastTall} alt="" className="ss-auth-art" />
      </picture>
      {greeting && <p className="ss-auth-greeting" lang={lang}>{greeting}</p>}
    </div>
  );
}
