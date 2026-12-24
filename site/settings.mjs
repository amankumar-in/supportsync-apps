// Everything about the company and its addresses that the pages need. This is the one place for it.
// The repository is public, so the values are never written here: they come from the environment when the site is built.
// `node site/build.mjs` works without them and lists what is missing. `node site/build.mjs --release` refuses to build.
// A line that needs a missing value is left out of the page, so no page ever shows a gap.
const env = (name) => (process.env[name] ?? '').trim()

export const settings = {
  // The company
  COMPANY_NAME: env('COMPANY_NAME'), // legal name, for the terms, the privacy policy and the footer
  COMPANY_ADDRESS: env('COMPANY_ADDRESS'), // one line, with commas
  COMPANY_PHONE: env('COMPANY_PHONE'),
  SALES_EMAIL: env('SALES_EMAIL'), // shown on the contact page
  SUPPORT_EMAIL: env('SUPPORT_EMAIL'), // for agencies that already use SupportSync
  PRIVACY_EMAIL: env('PRIVACY_EMAIL'), // privacy requests and security reports
  LEGAL_DATE: env('LEGAL_DATE'), // the day the privacy policy and the terms take effect, such as "January 15, 2027"
  // Addresses
  SITE_URL: env('SITE_URL').replace(/\/$/, ''), // of this website, for search engines
  LOGIN_URL: env('LOGIN_URL'), // staff sign-in
  MEMBER_URL: env('MEMBER_URL'), // member website sign-in
  BOOK_URL: env('BOOK_URL'), // the app's demo booking page, shown inside "Book a demo"
  // Who receives the contact form: the address of a lead form of our own CRM, <server>/api/public/lead-forms/<token>.
  // The queue or person that gets the messages is chosen on that form. The web server passes /send on to it.
  CONTACT_FORM_URL: env('CONTACT_FORM_URL'),
}

export const missing = Object.keys(settings).filter((name) => !settings[name])
