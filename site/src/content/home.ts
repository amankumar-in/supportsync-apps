/** Every word of the homepage. To change the wording, change it here. */
export interface Link { label: string; href: string }

export const HERO = {
  title: 'The EHR built for Medi-Cal community providers',
  text: 'SupportSync brings care management, documentation, scheduling and billing together, so your team can spend less time on paperwork and more time with the people you serve.',
  demo: 'Book a demo', see: 'See the product',
};

export const PLATFORM = {
  title: 'Run your whole agency on one platform',
  text: 'Bring your care teams, supervisors and billing staff together around one member record, and give everyone the information they need to do their best work.',
  parts: [
    { key: 'care', tab: 'Care management', title: 'Keep every member’s care on track', text: 'Coordinate care with a complete view of each member, from health history and goals to upcoming visits and open tasks.', link: { label: 'Explore care management', href: '/product/care-management/' } },
    { key: 'notes', tab: 'Documentation', title: 'Spend less time on notes', text: 'Simplify documentation with assessments, progress notes and care plans that fit your programs, on any device.', link: { label: 'Explore clinical documentation', href: '/product/clinical-documentation/' } },
    { key: 'schedule', tab: 'Scheduling', title: 'Make scheduling easy for everyone', text: 'Manage in-person and video visits in one team calendar, and reduce no-shows with automatic appointment reminders.', link: { label: 'Explore scheduling and telehealth', href: '/product/scheduling-telehealth/' } },
    { key: 'billing', tab: 'Billing', title: 'Get paid for the care you provide', text: 'Submit cleaner claims, resolve denials sooner and get a clear view of your agency’s revenue.', link: { label: 'Explore billing and claims', href: '/product/billing-claims/' } },
  ],
} as const;

export const ASSISTANT = {
  title: 'Get more done with AI built for care teams',
  text: 'The SupportSync assistant takes busywork off your team’s plate, so they can focus on the people in front of them.',
  points: [
    { title: 'Finish notes faster', text: 'Enter a few bullets or dictate a summary, and get a draft progress note to review and sign.' },
    { title: 'Be ready for every visit', text: 'Walk in prepared with a summary of the member’s recent care.' },
    { title: 'Find answers right away', text: 'Ask a question in plain language and get answers from your records and Medi-Cal guidance.' },
  ],
  link: { label: 'Meet the assistant', href: '/product/ai/' },
};

export const PROGRAMS_PART = {
  title: 'Built for the programs you run',
  text: 'From Enhanced Care Management to foster care, SupportSync supports the services that Medi-Cal communities rely on.',
  programs: [
    { key: 'ecm', name: 'Enhanced Care Management', title: 'Reach more members and keep them engaged', text: 'Give your care managers the tools to connect with members, coordinate their care and meet health plan requirements.', points: ['Turn more referrals into enrolled members', 'Build person-centered care plans', 'Simplify health plan reporting'], link: { label: 'Explore ECM', href: '/who-we-serve/enhanced-care-management/' } },
    { key: 'supports', name: 'Community Supports', title: 'Deliver more of the services members need', text: 'Connect members with housing, meals and other support, and manage every service from referral to payment.', points: ['Respond to referrals faster', 'Stay on top of authorizations', 'Reduce billing errors'], link: { label: 'Explore Community Supports', href: '/who-we-serve/community-supports/' } },
    { key: 'behavioral', name: 'Behavioral health', title: 'Spend more time in session and less on documentation', text: 'Support your clinicians with assessments, treatment plans and progress notes designed to work together.', points: ['Document individual and group sessions with ease', 'Expand access to care with telehealth', 'Measure progress with built-in screening tools'], link: { label: 'Explore behavioral health', href: '/who-we-serve/behavioral-health/' } },
    { key: 'workers', name: 'Community health workers', title: 'Support your team wherever they work', text: 'Help community health workers stay organized and document visits from the clinic, the office or the neighborhood.', points: ['Schedule and document visits on any device', 'Manage individual and group education', 'Bill Medi-Cal with confidence'], link: { label: 'Explore community health workers', href: '/who-we-serve/community-health-workers/' } },
    { key: 'doula', name: 'Doula services', title: 'Support families from pregnancy through postpartum', text: 'Spend less time on administration and more time with the families who count on you.', points: ['Manage prenatal, birth and postpartum visits', 'Keep client records safe and organized', 'Simplify Medi-Cal billing'], link: { label: 'Explore doula services', href: '/who-we-serve/doula-services/' } },
    { key: 'foster', name: 'Foster care', title: 'Help more children find the right home', text: 'Bring resource families, placements and payments together, so your social workers can focus on children and families.', points: ['Streamline resource family approval', 'Find homes that match each child’s needs', 'Simplify monthly payments'], link: { label: 'Explore foster care', href: '/who-we-serve/foster-care/' } },
  ],
} as const;

export const MEDI_CAL = {
  title: 'Stay ahead of Medi-Cal requirements',
  text: 'Medi-Cal is changing quickly. SupportSync helps California providers keep up with health plan requirements and protect their revenue.',
  points: [
    { icon: 'arrows-clockwise', title: 'Simplify health plan reporting', text: 'Import Member Information Files and prepare Return Transmission Files with less manual work.' },
    { icon: 'umbrella', title: 'Verify coverage with confidence', text: 'Check Medi-Cal eligibility and catch coverage changes before they affect payment.' },
    { icon: 'seal-check', title: 'Keep authorizations current', text: 'Track approvals and renewals to help prevent gaps in care and denied claims.' },
  ],
  link: { label: 'Explore health plan reporting', href: '/product/health-plan-reporting/' },
};

export const PORTAL = {
  title: 'Keep members connected to their care',
  text: 'Give members an easy way to manage appointments, message their care team and sign documents from any device. The portal is available in English and Spanish.',
  link: { label: 'Explore the member portal', href: '/product/member-portal/' },
};

export const SECURITY = {
  title: 'Protect the people you serve',
  text: 'Keep sensitive information safe with multi-factor authentication, role-based access and detailed audit logs, plus added protection for behavioral health and substance use records.',
  link: { label: 'Learn about security', href: '/security/' },
};

export const START = {
  title: 'Get started with SupportSync',
  text: 'Switching systems is easier with the right team behind you. We’ll support you from your first demo to go-live and beyond.',
  steps: [
    { title: 'Discover SupportSync', text: 'See how it can support your programs with a personalized demo.' },
    { title: 'Make it your own', text: 'Our team helps with setup, data migration and training.' },
    { title: 'Go live with confidence', text: 'Get ongoing support as your agency grows.' },
  ],
  link: { label: 'Learn about implementation', href: '/implementation/' },
};

export const QUESTIONS = {
  title: 'Frequently asked questions',
  list: [
    { q: 'Who uses SupportSync?', a: 'SupportSync is designed for California organizations that serve Medi-Cal members, including ECM and Community Supports providers, behavioral health agencies, community health worker and doula programs, and foster family agencies.' },
    { q: 'Can we manage more than one program in SupportSync?', a: 'Yes. SupportSync supports multiple programs in a single system, with forms, workflows and billing for each one.' },
    { q: 'How long does it take to switch from another EHR?', a: 'Timing depends on the size of your agency, the programs you run and the data you want to migrate. After kickoff, we’ll build a project plan with you that covers setup, training and go-live.' },
    { q: 'Does SupportSync work with Medi-Cal managed care plans?', a: 'Yes. SupportSync supports the referrals, authorizations, claims and reporting that Medi-Cal managed care plans require. During setup, we’ll configure it for the plans you work with.' },
  ],
};

export const CLOSING = {
  title: 'See how SupportSync can help your agency',
  text: 'Talk with our team about your programs and get a personalized demo.',
  demo: 'Book a demo', contact: 'Contact us',
};
