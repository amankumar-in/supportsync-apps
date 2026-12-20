/** SupportSync logo. The artwork lives in public/brand so it can be replaced without code changes. */
export function BrandMark({ className }: { className?: string }) {
  return <img src="/brand/mark-reversed.svg" alt="" className={className} />;
}

export function BrandLogo({ tone, className }: { tone: 'default' | 'reversed'; className?: string }) {
  return <img src={tone === 'reversed' ? '/brand/logo-reversed.svg' : '/brand/logo.svg'} alt="SupportSync" className={className} />;
}
