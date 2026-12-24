// The company pages: security, getting started, about us, contact, book a demo, help, and the legal texts.
import { esc } from '../layout.mjs'
import { settings as s } from '../../settings.mjs'
import { bed, card, caps, deep, dot, faq, i, last, p, photo, related, rows, tag, text, ul } from '../parts.mjs'
import { productLink } from './product.mjs'

const NAME = esc(s.COMPANY_NAME || 'SupportSync')
const WE = NAME === 'SupportSync' ? 'SupportSync (“we,” “us”)' : `${NAME} (“SupportSync,” “we,” “us”)`
const mail = (address) => `<a href="mailto:${esc(address)}">${esc(address)}</a>`
const phone = (number) => `<a href="tel:${esc(number.replace(/[^+\d]/g, ''))}">${esc(number)}</a>`
const reach = (address) => (address ? `email ${mail(address)}` : 'use our <a href="/contact/">contact form</a>')
const from = s.LEGAL_DATE ? `Effective ${esc(s.LEGAL_DATE)}` : ''

const plainHero = ({ kicker, h1, lead, art, actions = '' }) => `<section class="ph ph-white"><div class="wrap ph-row${art ? '' : ' ph-one'}"><div class="ph-text">${kicker ? `<p class="kicker">${kicker}</p>` : ''}<h1>${h1}</h1><p class="lead">${lead}</p>${actions}</div>${art ? `<div class="ph-art">${art}</div>` : ''}</div></section>`

const field = (name, label, { type = 'text', needed = false, complete = '', half = true } = {}) =>
  `<p class="${half ? 'half' : ''}"><label for="f-${name}">${label}${needed ? '' : ' <small>(optional)</small>'}</label><input id="f-${name}" name="${name}" type="${type}" data-name="${label}" maxlength="200"${needed ? ' required' : ''}${complete ? ` autocomplete="${complete}"` : ''}></p>`
const choices = (name, legend, options) => `<fieldset class="picks"><legend>${legend} <small>(optional)</small></legend>${options.map((o) => `<label><input type="checkbox" name="${name}" value="${o}"><span>${o}</span></label>`).join('')}</fieldset>`
/** The server emails the answers (server/forms.mjs), which knows the same names. */
const form = ({ kind, button, message, thanks, more = '' }) => `<div class="form-box">
  <form data-contact${s.SALES_EMAIL ? ` data-email="${esc(s.SALES_EMAIL)}"` : ''} method="post" action="/send">
    <input type="hidden" name="kind" value="${kind}">
    ${field('first_name', 'First name', { needed: true, complete: 'given-name' })}
    ${field('last_name', 'Last name', { needed: true, complete: 'family-name' })}
    ${field('email', 'Work email', { type: 'email', needed: true, complete: 'email' })}
    ${field('phone', 'Phone', { type: 'tel', complete: 'tel' })}
    ${field('company', 'Agency or company', { needed: true, complete: 'organization' })}
    ${field('job_title', 'Job title', { complete: 'organization-title' })}
    <p><label for="f-need">${message}</label><textarea id="f-need" name="need" rows="5" maxlength="4000" data-name="${message}" required></textarea></p>${more}
    <p class="trap" aria-hidden="true"><label for="f-website">Website</label><input id="f-website" name="website" tabindex="-1" autocomplete="off"></p>
    <p class="agree"><input id="f-consent" name="consent" type="checkbox" data-name="Your agreement" required><label for="f-consent">SupportSync may contact me about this request. See our <a href="/privacy/">privacy policy</a>.</label></p>
    <p class="form-problem" role="alert" hidden></p>
    <p><button class="btn btn-solid" type="submit">${button}</button></p>
    <p class="form-note">Please don’t include health information about a member or patient.</p>
  </form>
  <div id="sent" class="sent" tabindex="-1" hidden>${i('circle-check')}<h2>Thank you</h2><p>${thanks}</p></div>
</div>`

const security = {
  path: '/security/', title: 'Security and privacy | SupportSync',
  description: 'How SupportSync protects member information: role-based permissions, two-step verification, audit logs, encryption, and restricted records.',
  body: [
    plainHero({
      kicker: 'Security and privacy', h1: 'Protect member information in every program',
      lead: 'SupportSync gives your agency control over who can open, change, sign, and export records, and keeps a log of what they do.',
      art: '{{> roles}}', actions: `<div class="actions"><a class="btn btn-solid" href="/book-a-demo/">Book a demo</a><a class="btn btn-dark" href="/contact/">Ask a security question</a></div>`,
    }),
    caps('Security features included for every agency', [
      ['user-round-check', 'Role-based permissions', 'Choose what each role can view, create, edit, sign, delete, and export. Limit staff to their own caseload or team.'],
      ['key-round', 'Secure sign-in', 'Require two-step verification, set password rules, and limit sign-in to the hours your staff work.'],
      ['scroll-text', 'Audit logs', 'See who viewed or changed a record, what was changed, and when it happened.'],
      ['lock', 'Encryption', 'Sensitive records and files are encrypted in the database, and connections to SupportSync are encrypted.'],
      ['bell', 'Privacy alerts', 'Your privacy officer is alerted to unusual activity, such as a large number of records opened or exported.'],
      ['database', 'Separate agency data', 'Each agency’s records are kept apart in the database, and each user works only in their own agency.'],
    ]),
    deep({
      h2: 'Extra protection for sensitive records', tone: 'navy',
      text: 'Mark substance use treatment, HIV, and other sensitive records as restricted. Only approved staff can open them, and they have to give a reason each time.',
      list: ['Support for 42 CFR Part 2 requirements', 'Program names hidden from staff without access', 'Emergency access for 24 hours, reviewed by your privacy officer'],
      art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Restricted record</h4>${i('lock')}</div><p>You are approved to open this record. Give a reason to continue.</p><div class="ff"><p class="wide"><small>Reason</small><b>Preparing for the member’s visit today</b></p></div><div class="rec-actions"><span class="ui-btn ui-btn-main">Open record</span><span class="ui-btn">Cancel</span></div><div class="pc-foot">${i('scroll-text')}<small>Your name, the time, and the reason are saved in the audit log.</small></div></div>`,
    }),
    deep({
      h2: 'Answer questions from auditors and members', flip: true,
      text: 'Keep a record of every disclosure, respond to members who ask for their records, and manage privacy incidents from the first report to the final decision.',
      list: ['Disclosure logs and consent checks', 'Records requests with due dates', 'Privacy incidents and risk assessments'],
      art: bed('blush', 'tr', card('Audit log', 'Rosa Medina', rows([
        [dot('eye'), 'Care plan opened', 'Priya Nair, care manager', '<small>9:14 AM</small>'],
        [dot('pen-line'), 'Phone number changed', 'Ana Solis, care manager', '<small>9:32 AM</small>'],
        [dot('download'), 'Visit notes exported', 'Joel Kim, supervisor', '<small>10:05 AM</small>'],
        [dot('lock', 'warm'), 'Restricted record not opened', 'Approval needed', '<small>10:21 AM</small>'],
      ]))),
    }),
    faq([
      ['Do you sign a Business Associate Agreement?', 'Yes. We sign a Business Associate Agreement with your agency before you add real member information.'],
      ['Who owns our data?', 'Your agency does. You can export your records, and an export of all data needs the approval of a second person at your agency.'],
      ['What happens to our data if we leave SupportSync?', 'You can export your records before your account is closed. The services agreement sets out how long we keep data and when it is deleted.'],
      ['How do we report a security concern?', `If you think you have found a problem, ${reach(s.PRIVACY_EMAIL)}. Please don’t include member information in your message.`],
    ]),
    last('Talk to us about security', 'Send us your security questionnaire, or bring your compliance team to a demo.'),
  ].join('\n'),
}

const start = {
  path: '/getting-started/', title: 'Getting started | SupportSync',
  description: 'How we set up SupportSync for your agency: planning, configuration, data import, staff training, and going live.',
  body: [
    `<section class="ph ph-blush"><div class="wrap ph-row"><div class="ph-text"><p class="kicker">Getting started</p><h1>We help you move to SupportSync</h1><p class="lead">Our team sets up your programs, imports your data, and trains your staff, so your agency is ready before you switch.</p><div class="actions"><a class="btn btn-solid" href="/book-a-demo/">Book a demo</a><a class="btn btn-dark" href="/contact/">Contact us</a></div></div><div class="ph-art"><div class="ph-photo ph-photo-start">${photo('planning-meeting', 'Two people discussing a plan in an office', 866, '(max-width: 900px) 100vw, 660px', 'fetchpriority="high"')}</div></div></div></section>`,
    `<section class="tl"><div class="wrap"><h2>What to expect</h2><ol>${[
      ['Demo and quote', 'Tell us about your programs, health plans, and current systems. We show you SupportSync with examples from your work and prepare a quote.'],
      ['Planning', 'Together we choose a start date, agree on what to import, and decide who will be responsible for each part.'],
      ['Setup', 'We configure your programs, forms, care plan templates, roles, and billing rules, and start enrollment with your payers.'],
      ['Data import', 'We import your records into a test copy first. Your team checks the results and approves them before the final import.'],
      ['Training', 'Staff learn the parts of SupportSync they will use and practice with sample records.'],
      ['Go live', 'Your team starts working in SupportSync. We stay in contact during the first weeks to answer questions and make changes.'],
    ].map(([n, t]) => `<li><h3>${n}</h3><p>${t}</p></li>`).join('')}</ol></div></section>`,
    deep({
      h2: 'Bring your records with you', tone: 'mist',
      text: 'We can import members, cases, notes, documents, authorizations, appointments, and open claims. Before you switch, you compare the totals from your current system with the totals in SupportSync.',
      list: ['A trial import before the final one', 'Records with missing information listed for review', 'Signed notes kept as they were'],
      art: `<div class="pc pc-big ui" aria-hidden="true"><div class="ui-row pc-head"><h4>Import check</h4>${tag('blue', 'Trial import')}</div><div class="cl cl-3"><div class="th"><span>Records</span><span>Current system</span><span>SupportSync</span></div><div><b>Members</b><span>1,284</span><b>1,284 ${i('check')}</b></div><div><b>Notes</b><span>18,630</span><b>18,630 ${i('check')}</b></div><div><b>Documents</b><span>6,412</span><b>6,412 ${i('check')}</b></div><div><b>Authorizations</b><span>946</span><b class="off">941 ${i('triangle-alert')}</b></div></div><div class="pc-foot"><b>5 authorizations to review</b><small>End date is missing</small></div></div>`,
    }),
    faq([
      ['How long does it take to get started?', 'It depends on the number of programs, health plans, and records you have. We’ll give you a schedule after we’ve seen what you need.'],
      ['Can we start with one program?', 'Yes. You can start with one program and add others when your team is ready.'],
      ['Which systems can you import from?', 'We import spreadsheets and data exports from other systems. Tell us what you use today, and we’ll look at what can be exported.'],
      ['Who from our agency needs to be involved?', 'Usually a project lead, someone who knows each program, your billing lead, and your privacy officer.'],
    ]),
    last('Plan your move to SupportSync', 'Tell us what you use today, and we’ll go through the steps for your agency.'),
  ].join('\n'),
}

const about = {
  path: '/about/', title: 'About us | SupportSync',
  description: 'SupportSync is EHR, CRM, and billing software for California agencies that provide community care to Medi-Cal members.',
  body: [
    `<section class="ph ph-navy ph-about"><div class="wrap"><p class="kicker">About us</p><h1>We build software for California’s community care agencies</h1></div></section>`,
    `<section class="abt"><div class="wrap split"><div>${photo('home-visit', 'Two women laughing together at home with a laptop', 985)}</div><div class="split-text"><h2>Community care needs its own software</h2><p class="body">Many agencies that serve Medi-Cal members use spreadsheets, a clinic EHR, a separate billing system, and a different website for every health plan. The same information is entered several times, and it is hard to see the whole picture.</p><p class="body">SupportSync brings that work into one system. It is made for care managers, community health workers, doulas, clinicians, billing teams, and the people who run the agency.</p></div></div></section>`,
    caps('How we work', [
      ['users', 'We design for the people who use it', 'Care managers work from cars, homes, and shared offices. We keep screens simple and ask for information once.'],
      ['map-pin', 'We focus on California', 'Medi-Cal programs, health plan forms, and state reporting are part of the product. You don’t have to adapt software made for another state.'],
      ['lock', 'We protect private information', 'Members trust your agency with sensitive information. Your agency decides who can see it, and every access is logged.'],
    ]),
    related('What you can do with SupportSync', ['ehr', 'crm', 'billing'].map(productLink)),
    last('See if SupportSync is right for your agency', 'Book a demo or send us a message. We’re happy to answer your questions.'),
  ].join('\n'),
}

const channels = [
  ['Book a demo', 'See SupportSync with someone from our team.', `<a href="/book-a-demo/">${s.BOOK_URL ? 'Choose a time' : 'Request a demo'}</a>`],
  s.SALES_EMAIL && ['Email', 'Questions about SupportSync and pricing.', mail(s.SALES_EMAIL)],
  s.COMPANY_PHONE && ['Phone', 'Call us during business hours.', phone(s.COMPANY_PHONE)],
  ['Customer support', 'For agencies that use SupportSync.', s.SUPPORT_EMAIL ? mail(s.SUPPORT_EMAIL) : '<a href="/help/">Get help</a>'],
  s.COMPANY_ADDRESS && ['Address', NAME, esc(s.COMPANY_ADDRESS)],
].filter(Boolean)
const contact = {
  path: '/contact/', title: 'Contact us | SupportSync', description: 'Contact SupportSync with questions about our software for California community care agencies.',
  body: `<section class="cta-page"><div class="wrap cta-row"><div><h1>Contact us</h1><p class="lead">Ask us about SupportSync, pricing, or moving from your current system.</p><dl class="ways">${channels.map(([n, t, a]) => `<div><dt>${n}</dt><dd>${t}<br>${a}</dd></div>`).join('')}</dl><p class="aside">If you receive services from an agency and have a question about your care, please contact your agency directly.</p></div>${form({ kind: 'contact', button: 'Send message', message: 'How can we help?', thanks: 'We received your message and will get back to you.' })}</div></section>`,
}

const demo = {
  path: '/book-a-demo/', title: 'Book a demo | SupportSync', description: 'See how SupportSync works for your programs, health plans, and billing. Request a demo with our team.',
  body: `<section class="cta-page cta-demo"><div class="wrap cta-row"><div><h1>Book a demo</h1><p class="lead">See how SupportSync would work for your agency. We’ll use examples from the programs you run and leave time for your questions.</p><ul class="ticks">${['Referrals, member records, and care plans', 'Scheduling and visit notes', 'Authorizations, claims, and reports', 'Moving from your current system', 'Pricing for your agency'].map((t) => `<li>${i('check')}${t}</li>`).join('')}</ul><p class="aside">You’re welcome to invite people from your programs, billing, and compliance teams.</p></div>${s.BOOK_URL
    ? `<div class="book"><iframe src="${esc(s.BOOK_URL)}${s.BOOK_URL.includes('?') ? '&amp;' : '?'}embed=1" title="Choose a time for your demo"></iframe><p>Can’t find a time that works? <a href="/contact/">Contact us</a>.</p></div>`
    : form({ kind: 'demo', button: 'Request a demo', message: 'Which programs do you run?', more: `\n    ${choices('days', 'Which days work best?', ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])}\n    ${choices('times', 'What time of day? (Pacific time)', ['Morning', 'Afternoon'])}`, thanks: 'We received your request and will contact you to choose a time.' })}</div></section>`,
}

const LOGIN = s.LOGIN_URL && `<a href="${esc(s.LOGIN_URL)}">Log in to SupportSync</a>`
const help = {
  path: '/help/', title: 'Help | SupportSync', description: 'Help for agencies and members who use SupportSync, and answers to common questions about signing in.',
  body: [
    plainHero({ h1: 'How can we help?', lead: 'Find help with signing in, using SupportSync at your agency, or using the member website.' }),
    `<section class="hlp"><div class="wrap hlp-row">
      <div>${i('laptop')}<h2>I work at an agency</h2><p>After you sign in, select Help to find step-by-step instructions for the page you’re on. Your SupportSync administrator can help with your account and permissions.</p><p>If you still need help, ${s.SUPPORT_EMAIL ? reach(s.SUPPORT_EMAIL) : '<a href="/contact/">contact us</a>'}.</p>${LOGIN ? `<p>${LOGIN}</p>` : ''}</div>
      <div>${i('smartphone')}<h2>I receive services</h2><p>Your agency manages your appointments, records, and access to the member website. Contact your care manager or your agency’s office for help.</p><p>If you have a medical emergency, call 911. In a mental health crisis, call or text 988.</p>${s.MEMBER_URL ? `<p><a href="${esc(s.MEMBER_URL)}">Go to the member website</a></p>` : ''}</div>
      <div>${i('calendar-days')}<h2>I’m interested in SupportSync</h2><p>We can answer questions about the product, pricing, security, and moving from your current system.</p><p><a href="/book-a-demo/">Book a demo</a> or <a href="/contact/">contact us</a>.</p></div>
    </div></section>`,
    faq([
      ['I forgot my password. What should I do?', 'Select Forgot password on the sign-in page and enter your email address. We’ll send you a link to choose a new password.'],
      ['Why is my account locked?', 'Sign-in is locked for a short time after several incorrect passwords. Wait and try again, reset your password, or ask your administrator to unlock your account.'],
      ['I have a new phone and can’t get my verification code.', 'Use one of the backup codes you saved when you set up two-step verification. If you don’t have them, ask your administrator for help.'],
      ['How do I get an account?', 'If you work at an agency that uses SupportSync, ask your administrator to invite you. If you’re a member, ask your agency for an invitation to the member website.'],
      ['Which browsers can I use?', 'Use a current version of Chrome, Edge, Firefox, or Safari on a computer, tablet, or phone.'],
    ], 'Common questions'),
  ].join('\n'),
}

const contactLine = [(s.COMPANY_ADDRESS || s.COMPANY_PHONE) && NAME, s.COMPANY_ADDRESS && esc(s.COMPANY_ADDRESS), s.COMPANY_PHONE && phone(s.COMPANY_PHONE)].filter(Boolean).join('<br>')
const privacy = {
  path: '/privacy/', title: 'Privacy policy | SupportSync', description: 'What information the SupportSync website collects, how we use it, and the choices you have.',
  body: text({
    h1: 'Privacy policy', lead: from,
    parts: [
      ['What this policy covers', p(`This policy explains how ${WE} handles information about people who visit this website, contact us, or book a demo.`, 'It does not cover the health information that agencies keep in the SupportSync software. We handle that information for the agency under our agreement with them, including a Business Associate Agreement. If you receive services from an agency that uses SupportSync, read the agency’s Notice of Privacy Practices, or contact the agency about your records.')],
      ['Information you give us', p('When you contact us or book a demo, we collect the information you enter. This can include:') + ul('Your name, job title, and the name of your agency or company', 'Your email address and phone number', 'What you tell us about your programs, your questions, and the time you choose for a demo') + p('Please don’t send us health information about yourself or another person through this website.')],
      ['Information collected automatically', p('Like most websites, our web server records basic technical information, such as your IP address, browser type, the pages you open, and the time of your visit. We use it to keep the website working and secure.', 'This website does not use advertising cookies or tracking tools from other companies.' + (s.BOOK_URL ? ' The page for booking a demo may store information on your device that it needs to work.' : ''))],
      ['How we use information', ul('To answer your questions and prepare demos and quotes', 'To contact you about SupportSync when you have asked us to', 'To keep records of our communication with your agency or company', 'To protect the website and prevent misuse', 'To meet our legal obligations')],
      ['When we share information', p('We do not sell your personal information, and we do not share it for targeted advertising. We may share it with:') + ul('Companies that provide services to us, such as website hosting and email, and that may use it only for that purpose', 'Government authorities or others when the law requires it or when it is needed to protect people’s rights and safety', 'Another company if our business is sold or merged, under the terms of this policy')],
      ['How long we keep information', p('We keep contact information for as long as we need it for the purposes described here, and then delete it unless the law requires us to keep it longer.')],
      ['Your choices and rights', p('You can ask us to show you the personal information we have about you, correct it, or delete it. You can also ask us to stop contacting you at any time. We will not treat you differently because you made a request.', `To make a request, ${reach(s.PRIVACY_EMAIL)}. We may need to confirm who you are before we respond.`)],
      ['Security', p('We use technical and organizational measures to protect personal information. No website or system is completely secure, so we can’t guarantee absolute security.')],
      ['Children', p('This website is for people who work at agencies and other organizations. We don’t knowingly collect personal information from children under 13 through this website.')],
      ['Changes to this policy', p('We may update this policy. When we do, we will change the date on this page. If a change is significant, we will describe it here before it takes effect.')],
      ['Contact us', p(`If you have questions about this policy, ${reach(s.PRIVACY_EMAIL)}.`) + (contactLine ? p(contactLine) : '')],
    ],
  }),
}

const terms = {
  path: '/terms/', title: 'Terms of use | SupportSync', description: 'The terms that apply when you use the SupportSync website.',
  body: text({
    h1: 'Terms of use', lead: from,
    parts: [
      ['About these terms', p(`These terms apply when you use this website, which is provided by ${WE}. By using the website, you agree to them.`, 'If your agency uses the SupportSync software, the services agreement between your agency and SupportSync applies to that use. If these terms and the services agreement differ, the services agreement applies.')],
      ['Using the website', p('You may use this website to learn about SupportSync and to contact us. You agree not to:') + ul('Use the website in a way that breaks the law or violates another person’s rights', 'Try to gain access to systems, accounts, or information that you are not allowed to access', 'Interfere with the website or put an unreasonable load on it', 'Send us health information about another person through the website')],
      ['Information on the website', p('The information on this website is general. It is not legal, billing, or medical advice. Medi-Cal and health plan requirements change, and you are responsible for checking the requirements that apply to your agency.', 'Product screens and examples show fictional people and organizations. Features can depend on your setup, your health plans, and the modules you choose.')],
      ['Our content', p('The text, design, and other content of this website belong to SupportSync or its licensors. You may view and print pages for your own use or your agency’s use. You may not copy or publish the content for another purpose without our written permission.')],
      ['Names and trademarks', p('SupportSync is our name. Names of health plans, government programs, and other companies belong to their owners. Mentioning them does not mean that they are affiliated with us or endorse SupportSync.')],
      ['Links to other websites', p('This website may link to websites that we do not control. We are not responsible for their content or privacy practices.')],
      ['Disclaimer', p('We provide this website “as is” and “as available.” To the extent the law allows, we make no warranties about the website, including warranties of merchantability, fitness for a particular purpose, and non-infringement.')],
      ['Limitation of liability', p('To the extent the law allows, SupportSync is not liable for indirect, incidental, special, or consequential damages that result from your use of this website. This does not limit liability that cannot be limited by law.')],
      ['Changes to these terms', p('We may change these terms. When we do, we will change the date on this page. The new terms apply when you use the website after that date.')],
      ['Contact us', p(`If you have questions about these terms, ${reach(s.SALES_EMAIL)}.`) + (contactLine ? p(contactLine) : '')],
    ],
  }),
}

const accessibility = {
  path: '/accessibility/', title: 'Accessibility | SupportSync', description: 'How we work to make the SupportSync website accessible to everyone, and how to tell us about a problem.',
  body: text({
    h1: 'Accessibility', lead: 'We want everyone to be able to use this website, including people with disabilities.',
    parts: [
      ['Our goal', p('We are working to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. These guidelines describe how to make web content easier to use for people with disabilities.')],
      ['What we do', ul('Use headings, labels, and landmarks that work with screen readers', 'Make menus, links, and forms available from the keyboard', 'Choose text and background colors with enough contrast', 'Describe photos in text', 'Support larger text and small screens')],
      ['Examples of product screens', p('Many pages show small pictures of the product. They illustrate the text beside them and are hidden from screen readers. The text on the page describes the same features.')],
      ['Tell us about a problem', p(`If something on this website doesn’t work for you, or if you need information in another format, ${reach(s.SALES_EMAIL)}${s.COMPANY_PHONE ? ` or call ${phone(s.COMPANY_PHONE)}` : ''}. Tell us which page you were on and what happened, and we’ll do our best to help.`)],
      ['The member website', p('If you have a problem with your agency’s member website, contact your agency. They can help you with your appointments, documents, and messages in another way.')],
    ],
  }),
}

/** Where a form leads in a browser that did not load site.js. */
const sent = {
  path: '/sent/', index: false, title: 'Thank you | SupportSync', description: 'We received your message.',
  body: `<section class="lost"><div class="wrap"><h1>Thank you</h1><p class="lead">We received your message and will get back to you.</p><div class="actions"><a class="btn btn-solid" href="/">Go to the homepage</a></div></div></section>`,
}
const notSent = {
  path: '/not-sent/', index: false, title: 'Your message was not sent | SupportSync', description: 'Your message could not be sent.',
  body: `<section class="lost"><div class="wrap"><h1>Your message was not sent</h1><p class="lead">Go back to the form, check your answers, and try again.${s.SALES_EMAIL ? ` You can also email ${mail(s.SALES_EMAIL)}.` : ''}</p><div class="actions"><a class="btn btn-solid" href="/contact/">Go to the form</a></div></div></section>`,
}

const notFound = {
  path: '/404.html', index: false, title: 'Page not found | SupportSync', description: 'This page does not exist or has moved.',
  body: `<section class="lost"><div class="wrap"><h1>We can’t find that page</h1><p class="lead">The page may have moved, or the address may be incorrect.</p><div class="actions"><a class="btn btn-solid" href="/">Go to the homepage</a><a class="btn btn-dark" href="/contact/">Contact us</a></div><p class="lost-links"><a href="/product/ehr/">EHR</a><a href="/product/crm/">CRM</a><a href="/product/billing-and-claims/">Billing and claims</a><a href="/programs/enhanced-care-management/">Enhanced Care Management</a><a href="/help/">Help</a></p></div></section>`,
}

export default [security, start, about, contact, demo, help, privacy, terms, accessibility, sent, notSent, notFound]
