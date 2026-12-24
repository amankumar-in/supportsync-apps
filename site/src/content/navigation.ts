/** The pages of the site, for the menu, the phone menu and the footer. */
export interface Page { label: string; href: string; about?: string }
export interface Group { label: string; href: string; pages: Page[] }

export const PRODUCT: Group = { label: 'Product', href: '/product/', pages: [
  { label: 'Care management', href: '/product/care-management/', about: 'Member records, cases and care plans' },
  { label: 'Clinical documentation', href: '/product/clinical-documentation/', about: 'Notes, assessments and e-signature' },
  { label: 'Scheduling and telehealth', href: '/product/scheduling-telehealth/', about: 'Team calendar and video visits' },
  { label: 'Billing and claims', href: '/product/billing-claims/', about: 'Eligibility, claims and remittances' },
  { label: 'Health plan reporting', href: '/product/health-plan-reporting/', about: 'Member Information Files, RTFs and plan forms' },
  { label: 'CRM and referrals', href: '/product/crm-referrals/', about: 'Referrals, partners and outreach' },
  { label: 'Member portal', href: '/product/member-portal/', about: 'Appointments, messages and documents' },
  { label: 'Reports', href: '/product/reports/', about: 'Dashboards and required reports' },
  { label: 'AI assistant', href: '/product/ai/', about: 'Note drafts and record summaries' },
] };

export const PROGRAMS: Group = { label: 'Who we serve', href: '/who-we-serve/', pages: [
  { label: 'Enhanced Care Management', href: '/who-we-serve/enhanced-care-management/' },
  { label: 'Community Supports', href: '/who-we-serve/community-supports/' },
  { label: 'Behavioral health', href: '/who-we-serve/behavioral-health/' },
  { label: 'Community health workers', href: '/who-we-serve/community-health-workers/' },
  { label: 'Doula services', href: '/who-we-serve/doula-services/' },
  { label: 'Foster care', href: '/who-we-serve/foster-care/' },
] };

export const PLAIN: Page[] = [{ label: 'Implementation', href: '/implementation/' }, { label: 'Security', href: '/security/' }, { label: 'Help', href: '/help/' }];
export const COMPANY: Page[] = [{ label: 'About', href: '/about/' }, { label: 'Contact', href: '/contact/' }, { label: 'Help', href: '/help/' }, { label: 'Implementation', href: '/implementation/' }, { label: 'Security', href: '/security/' }];
export const LEGAL: Page[] = [{ label: 'Privacy', href: '/privacy/' }, { label: 'Terms', href: '/terms/' }, { label: 'Accessibility', href: '/accessibility/' }];
export const DEMO = '/demo/';
