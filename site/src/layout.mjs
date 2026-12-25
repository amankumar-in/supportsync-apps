// The frame of every page: head, menu and footer.
import { settings as s } from '../settings.mjs'

export const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export const PRODUCT = [
  ['/product/crm/', 'handshake', 'CRM'],
  ['/product/referrals-and-intake/', 'inbox', 'Referrals and intake'],
  ['/product/eligibility-and-authorizations/', 'shield-check', 'Eligibility and authorizations'],
  ['/product/ehr/', 'stethoscope', 'EHR'],
  ['/product/scheduling-and-tasks/', 'calendar-days', 'Scheduling and tasks'],
  ['/product/member-website/', 'smartphone', 'Member website'],
  ['/product/billing-and-claims/', 'receipt-text', 'Billing and claims'],
  ['/product/reporting/', 'chart-column', 'Reporting'],
  ['/product/ai-assistant/', 'sparkles', 'AI assistant'],
]
export const PROGRAMS = [
  ['/programs/enhanced-care-management/', 'heart-handshake', 'Enhanced Care Management'],
  ['/programs/community-supports/', 'house', 'Community Supports'],
  ['/programs/community-health-workers/', 'users', 'Community health workers'],
  ['/programs/doulas/', 'baby', 'Doulas'],
  ['/programs/justice-involved-services/', 'scale', 'Justice-involved services'],
  ['/programs/foster-care/', 'house-heart', 'Foster care'],
]
export const COMPANY = [
  ['/about/', 'building-2', 'About us'],
  ['/getting-started/', 'route', 'Getting started'],
  ['/security/', 'lock', 'Security and privacy'],
  ['/help/', 'circle-help', 'Help'],
  ['/contact/', 'mail', 'Contact us'],
]
const LOGIN = s.LOGIN_URL ? esc(s.LOGIN_URL) : '/help/'

const mark = (first, second) =>
  `<svg viewBox="2 6 93 72" aria-hidden="true"><circle cx="34" cy="20.5" r="12.5" fill="${first}"/><path d="M4 76C6.5 53 21 39 41 38 51.5 37.5 59 40.5 63.5 46.5 50 46 37 53.5 31 76Z" fill="${first}"/><circle cx="74.5" cy="30" r="10.5" fill="${second}"/><path d="M33 76C46 75 54 68.5 60.5 58 64.5 51 69.5 44.5 78.5 44.5 87.5 44.5 93 51.5 93 61.5L93 76Z" fill="${second}"/></svg>`
const logo = `<a class="logo" href="/" aria-label="SupportSync home">${mark('#fff', '#ef6a53')}<span>SupportSync</span></a>`

const links = (list, here, icons) => list.map(([href, icon, name]) => `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${icons ? `{{i:${icon}}}` : ''}${name}</a>`).join('\n          ')
const drop = (name, list, here, wide) => `<details class="menu" name="top">
        <summary${list.some(([href]) => href === here) ? ' class="here"' : ''}>${name} {{i:chevron-down}}</summary>
        <div class="menu-panel${wide ? ' menu-wide' : ''}">
          ${links(list, here, true)}
        </div>
      </details>`

export function layout({ path, title, description, body, script, index = true }) {
  const url = s.SITE_URL && index ? `<link rel="canonical" href="${esc(s.SITE_URL + path)}">\n<meta property="og:url" content="${esc(s.SITE_URL + path)}">\n<meta property="og:image" content="${esc(s.SITE_URL)}/img/caregiver-laughing-1440.webp">` : ''
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${index ? '' : '<meta name="robots" content="noindex">'}
<meta property="og:type" content="website">
<meta property="og:site_name" content="SupportSync">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
${url}
<meta name="theme-color" content="#0b1f3a">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/hanken-grotesk-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>

<header class="top">
  <div class="wrap top-row">
    ${logo}
    <nav class="top-nav" aria-label="Main">
      ${drop('Product', PRODUCT, path, true)}
      ${drop('Who we serve', PROGRAMS, path)}
      ${drop('Company', COMPANY, path)}
    </nav>
    <div class="top-end">
      <a class="top-login" href="/learning/">Learning</a>
      <a class="top-login" href="${LOGIN}">Log in</a>
      <a class="btn btn-solid btn-small" href="/book-a-demo/">Book a demo</a>
      <details class="menu burger">
        <summary aria-label="Menu"><span class="when-shut">{{i:menu}}</span><span class="when-open">{{i:x}}</span></summary>
        <div class="menu-panel">
          <a href="/learning/">Learning</a>
          <p>Product</p>
          ${links(PRODUCT, path)}
          <p>Who we serve</p>
          ${links(PROGRAMS, path)}
          <p>Company</p>
          ${links(COMPANY, path)}
          <a class="burger-login" href="${LOGIN}">Log in</a>
        </div>
      </details>
    </div>
  </div>
</header>

<main id="main">
${body}
</main>

<footer class="foot">
  <div class="wrap">
    <div class="foot-row">
      ${logo}
      <nav aria-label="Product"><h2>Product</h2>${links(PRODUCT, path)}</nav>
      <nav aria-label="Who we serve"><h2>Who we serve</h2>${links(PROGRAMS, path)}</nav>
      <nav aria-label="Company"><h2>Company</h2>${links(COMPANY, path)}<a href="/book-a-demo/">Book a demo</a><a href="${LOGIN}">Log in</a></nav>
    </div>
    <nav class="foot-legal" aria-label="Legal">${links([['/privacy/', '', 'Privacy policy'], ['/terms/', '', 'Terms of use'], ['/accessibility/', '', 'Accessibility']], path)}</nav>
    <div class="foot-end"><p>SupportSync is not affiliated with or endorsed by CenCal Health. Screens show fictional people.</p><p>© 2026 ${esc(s.COMPANY_NAME || 'SupportSync')}. All rights reserved.</p></div>
  </div>
</footer>
<script src="/site.js" defer></script>${script ? `<script src="${script}" type="module"></script>` : ''}
</body>
</html>
`
}
