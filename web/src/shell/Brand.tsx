import logoUrl from '../assets/brand/logo.svg';
import logoReversedUrl from '../assets/brand/logo-reversed.svg';
import markUrl from '../assets/brand/mark.svg';
import markReversedUrl from '../assets/brand/mark-reversed.svg';

/** SupportSync logo. Imported through the build so each version gets its own hashed file name and no cache can show an old one. */
/** The mark alone, for the menu rail and the phone's top bar. It follows light and dark mode. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={['ss-logo-auto', className].filter(Boolean).join(' ')}>
      <img src={markUrl} alt="" className="ss-logo-on-light" />
      <img src={markReversedUrl} alt="" className="ss-logo-on-dark" />
    </span>
  );
}

/** tone "auto" follows light and dark mode: the navy logo on light pages, the white one on dark. The hidden one is display:none, so screen readers announce only the visible one. */
export function BrandLogo({ tone, className }: { tone: 'default' | 'reversed' | 'auto'; className?: string }) {
  if (tone === 'auto') {
    return (
      <span className={['ss-logo-auto', className].filter(Boolean).join(' ')}>
        <img src={logoUrl} alt="SupportSync" className="ss-logo-on-light" />
        <img src={logoReversedUrl} alt="SupportSync" className="ss-logo-on-dark" />
      </span>
    );
  }
  return <img src={tone === 'reversed' ? logoReversedUrl : logoUrl} alt="SupportSync" className={className} />;
}
