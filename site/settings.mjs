// Everything about the company and its addresses that the pages need. This is the one place for it.
// The repository is public, so the values are never written here: they come from the environment when the site is built.
// `node site/build.mjs` works without them and lists what is missing. `node site/build.mjs --release` refuses to build.
// A line that needs a missing value is left out of the page, so no page ever shows a gap.
// Who receives the forms is a setting of the server, not of the pages: README.md.
const env = (name) => (process.env[name] ?? '').trim()

export const settings = {
  // The company
  COMPANY_NAME: env('COMPANY_NAME'), // legal name, for the terms, the privacy policy and the footer
  COMPANY_ADDRESS: env('COMPANY_ADDRESS'), // may stay empty; one line, with commas
  COMPANY_PHONE: env('COMPANY_PHONE'), // may stay empty
  SALES_EMAIL: env('SALES_EMAIL'), // shown on the contact page
  SUPPORT_EMAIL: env('SUPPORT_EMAIL'), // for agencies that already use SupportSync
  PRIVACY_EMAIL: env('PRIVACY_EMAIL'), // privacy requests and security reports
  LEGAL_DATE: env('LEGAL_DATE'), // the day the privacy policy and the terms take effect, such as "January 15, 2027"
  // Addresses
  SITE_URL: env('SITE_URL').replace(/\/$/, ''), // of this website, for search engines
  LOGIN_URL: env('LOGIN_URL'), // staff sign-in
  MEMBER_URL: env('MEMBER_URL'), // member website sign-in
  DEMO_TIMES: env('DEMO_TIMES'), // "on": "Book a demo" shows the open times of our calendar (the server needs APP_API). Empty: a request form
}

const OPTIONAL = ['COMPANY_ADDRESS', 'COMPANY_PHONE', 'DEMO_TIMES']
export const missing = Object.keys(settings).filter((name) => !settings[name] && !OPTIONAL.includes(name))
