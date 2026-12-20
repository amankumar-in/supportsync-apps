/** SupportSync logo. The artwork lives in public/brand so it can be replaced without code changes. */
export function BrandMark({ className }: { className?: string }) {
  return <img src="/brand/mark-reversed.svg" alt="" className={className} />;
}

/** tone "auto" follows light and dark mode: the navy logo on light pages, the white one on dark. The hidden one is display:none, so screen readers announce only the visible one. */
export function BrandLogo({ tone, className }: { tone: 'default' | 'reversed' | 'auto'; className?: string }) {
  if (tone === 'auto') {
    return (
      <span className={['ss-logo-auto', className].filter(Boolean).join(' ')}>
        <img src="/brand/logo.svg" alt="SupportSync" className="ss-logo-on-light" />
        <img src="/brand/logo-reversed.svg" alt="SupportSync" className="ss-logo-on-dark" />
      </span>
    );
  }
  return <img src={tone === 'reversed' ? '/brand/logo-reversed.svg' : '/brand/logo.svg'} alt="SupportSync" className={className} />;
}
