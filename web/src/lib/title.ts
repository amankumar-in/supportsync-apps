// The browser tab names the page. Never a person: tab titles are kept in the browser's history.
export const APP_NAME = 'SupportSync';
export const pageTitle = (page?: string | null) => (page && page !== APP_NAME ? `${page} · ${APP_NAME}` : APP_NAME);
export function setPageTitle(page?: string | null) { document.title = pageTitle(page); }

/** Pages that no menu item names. The most exact comes first. */
const NAMES: Array<[RegExp, string]> = [
  [/^\/$/, 'Home'], [/^\/admin$/, 'Admin'],
  [/^\/care-plans\/start/, 'Start care plan'], [/^\/care-plans\/library/, 'Care plan library'], [/^\/care-plans\/templates\//, 'Care plan template'], [/^\/care-plans\/[^/]+\/print/, 'Print care plan'], [/^\/care-plans\/./, 'Care plan'],
  [/^\/plan-forms\/for/, 'Plan forms'], [/^\/plan-forms\/./, 'Plan form'], [/^\/closing\/./, 'Close case'],
  [/^\/notes\/groups/, 'Group note'], [/^\/notes\/new/, 'New note'], [/^\/notes\/[^/]+\/print/, 'Print note'], [/^\/notes\/./, 'Note'],
  [/^\/forms\/responses\/[^/]+\/print/, 'Print form'], [/^\/forms\/responses\/./, 'Form response'], [/^\/setup\/forms\/./, 'Form builder'],
  [/^\/billing\/fixes/, 'Claims to fix'], [/^\/billing\/batches\/./, 'Batch'], [/^\/billing\/claims\/print/, 'Print claims'], [/^\/billing\/claims\/./, 'Claim'], [/^\/billing\/follow-up\/[^/]+\/letter/, 'Letter and packet'], [/^\/billing\/playbook/, 'Playbook'], [/^\/billing\/balances/, 'Open balances'], [/^\/billing\/overpayments\/./, 'Overpayment'], [/^\/billing\/overpayments/, 'Overpayments'], [/^\/billing\/follow-up\/./, 'Follow-up'], [/^\/billing\/member-accounts\/print/, 'Print statements'], [/^\/billing\/remittances\/./, 'Remittance'],
  [/^\/calendar\/reminders/, 'Appointment reminders'], [/^\/calendar\/requests/, 'Appointment requests'], [/^\/calendar\/settings/, 'Calendar settings'], [/^\/clinical\/pregnancies$/, 'Pregnancies'],
  [/^\/compliance\/grievances/, 'Grievances'], [/^\/compliance\/appeals/, 'Appeals'], [/^\/compliance\/incidents/, 'Incident reports'], [/^\/compliance\/privacy/, 'Privacy incidents'], [/^\/compliance\/records/, 'Records requests'], [/^\/compliance\/policies/, 'Policies'], [/^\/compliance\/duties/, 'Compliance duties'], [/^\/compliance\/holds/, 'Legal holds'],
  [/^\/documents\/guidance\/./, 'Guidance document'], [/^\/documents\/signing\/./, 'Signature request'], [/^\/funding\/flags/, 'Funding flags'], [/^\/funding\/settings/, 'Funding settings'], [/^\/funding\/grants\/./, 'Grant'],
  [/^\/medications\/stored\/./, 'Stored medication'], [/^\/member-groups\/./, 'Group'], [/^\/referrals\/./, 'Referral'],
  [/^\/reports\/approvals/, 'Report approvals'], [/^\/reports\/new/, 'New report'], [/^\/reports\/required\/./, 'Required report'], [/^\/reports\/(?!required|build|dashboards)[0-9a-f-]{36}/, 'Report'], [/^\/workforce\/staff\/./, 'Staff profile'],
  [/^\/settings\/profile/, 'My profile'], [/^\/settings\/security/, 'My security settings'], [/^\/settings\/calendar/, 'My calendar settings'], [/^\/settings\/notifications/, 'My notifications'], [/^\/settings\/signature/, 'My signature'], [/^\/settings\/phrases/, 'My text phrases'], [/^\/settings\/region/, 'Language and region'], [/^\/settings\/appearance/, 'Appearance'], [/^\/settings\/accounts/, 'Connected accounts'],
  // Outside the agency's menu: the console, the public pages, the member website (which never says more than whose page it is).
  [/^\/console\/agencies\/new/, 'New agency'], [/^\/console\/agencies\/./, 'Agency'], [/^\/console\/requests/, 'Requests'], [/^\/console\/onboarding/, 'Onboarding'], [/^\/console\/readiness/, 'Go-live'], [/^\/console\/migrations/, 'Migrations'], [/^\/console\/guidance/, 'Guidance'], [/^\/console\/packages/, 'Packages'], [/^\/console\/setup\/onboarding/, 'Onboarding template'], [/^\/console\/setup\/readiness/, 'Readiness setup'], [/^\/console\/controls/, 'Controls'], [/^\/console\/operators/, 'Operators'], [/^\/console\/audit/, 'Audit trail'], [/^\/console/, 'Agencies'],
  [/^\/sign-in/, 'Sign in'], [/^\/forgot-password/, 'Reset password'], [/^\/reset-password/, 'New password'], [/^\/security$/, 'Security'], [/^\/access-hours/, 'Outside working hours'], [/^\/demo/, 'Book a demo'], [/^\/invite\//, 'Join your agency'], [/^\/sign\//, 'Sign a document'], [/^\/book\//, 'Book a visit'], [/^\/appointment\//, 'Your appointment'], [/^\/visit\//, 'Video visit'], [/^\/check-in\//, 'Check in'], [/^\/feedback\//, 'Feedback'], [/^\/offer\//, 'Open time'], [/^\/class\//, 'Group session'], [/^\/pay\//, 'Pay'], [/^\/onboarding\//, 'Onboarding'], [/^\/questionnaire\//, 'Questionnaire'], [/^\/connect\//, 'Connect an app'], [/^\/form\//, 'Form'], [/^\/f\//, 'Contact us'],
];
export const nameOf = (path: string): string | null => NAMES.find(([p]) => p.test(path))?.[1] ?? null;
