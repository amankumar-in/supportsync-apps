// The frame of every email and the parts it is made of: page and plain text say the same, whose name and mark stands where, and what never appears.
import { describe, expect, it } from 'vitest';
import { env } from '../../src/env.js';
import { emailHtml } from '../../src/modules/messaging/email-html.js';
import { cleanDoc, docHtml } from '../../src/modules/messaging/rich-text.js';
import { button, calendarLinks, eachWord, hello, type Mail, mailIn, mailText, small, text, withNumber } from '../../src/modules/messaging/mail.js';

const base = 'https://api.example.test';
const agency = (over: Record<string, unknown> = {}) => ({ name: 'ZZTEST Harbor Care', phone: null, address: null, branding: {}, settings: {}, ...over }) as any;
const seen = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const foot = (html: string) => seen(html.slice(html.lastIndexOf('ss-quiet ss-pad')));
const visit: Mail = { lang: 'en', title: 'Appointment reminder', preview: 'Tomorrow at 10:00 AM', blocks: [
  hello('Zztest'), text('This is a reminder of your appointment.'),
  { kind: 'day', start: '2026-12-28T18:00:00Z', end: '2026-12-28T18:30:00Z', zone: 'America/Los_Angeles', facts: [{ label: 'With', value: 'Zztest Nurse' }] },
  button('Confirm', `${base}/appointment/abc`), { kind: 'link', before: 'Need a different time?', label: 'Reschedule or cancel', url: `${base}/appointment/abc/change` }, small('See you soon.')] };

describe('emails made of parts', () => {
  it('says the same in the plain text and on the page', () => {
    const plain = mailText(visit); const page = seen(emailHtml(agency(), plain, base, { mail: visit }));
    for (const words of ['Hi Zztest,', 'This is a reminder of your appointment.', 'Monday, December 28', 'Zztest Nurse', 'Reschedule or cancel', 'See you soon.']) { expect(plain).toContain(words); expect(page).toContain(words); }
    expect(plain).toMatch(/10:00\s?(AM)? – 10:30\s?AM/); expect(plain).toContain(`Confirm: ${base}/appointment/abc`); expect(page).toContain('Appointment reminder'); expect(plain).not.toContain('undefined');
  });
  it('shows the words that are sent when they are no longer those of the parts', () => {
    const page = seen(emailHtml(agency(), 'You have a message. Please call us.', base, { mail: visit })); expect(page).toContain('Please call us.'); expect(page).not.toContain('Zztest Nurse'); expect(page).not.toContain('Appointment reminder');
  });
  it('speaks Spanish throughout', () => {
    const es: Mail = { lang: 'es', blocks: [hello('Zztest', 'es'), { kind: 'day', start: '2026-12-28T18:00:00Z', end: null, zone: 'America/Los_Angeles' }, button('Confirmar', `${base}/a`, true)] };
    const html = emailHtml(agency(), mailText(es), base, { mail: es }); expect(html).toContain('lang="es"'); expect(seen(html)).toMatch(/Hola, Zztest:.*Lunes, 28 de diciembre.*Confirmar.*Copie esta dirección.*Con tecnología de +SupportSync/);
  });
  it('writes words as words, and an address inside them never as code', () => {
    const page = emailHtml(agency({ name: 'ZZTEST <b>A&B' }), 'Hello <script>x</script>', base); expect(page).not.toContain('<script'); expect(page).not.toContain('<b>A');
  });
  it('keeps the formatting that staff gave a letter, inside the same page', () => {
    const doc = cleanDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bold words', marks: [{ type: 'bold' }] }] }] })!;
    const html = emailHtml(agency({ phone: '+18055550123' }), 'Bold words\n\n--\nZZTEST Harbor Care', base, { inner: docHtml(doc, null) }); expect(html).toContain('<strong>Bold words</strong>'); expect(html.match(/<!doctype/g)).toHaveLength(1); expect(foot(html)).toMatch(/805.*Powered by/);
  });
  it('takes an agency’s own names for things in sentences and labels, never in values', async () => {
    const m = await eachWord(mailIn('en', 'For your member', 'Hello member', { kind: 'facts', facts: [{ label: 'member', value: 'member 7' }] }, false, button('Open member', `${base}/member`)), async (w) => w.replace('member', 'client'));
    expect(m.title).toBe('For your client'); expect(mailText(m)).toBe(`Hello client\n\nclient: member 7\n\nOpen client: ${base}/member`);
  });
  it('writes the agency’s phone line in the language of the email', () => {
    const a = agency({ phone: '+18055550123' }); const of = (lang: 'en' | 'es') => { const m = mailIn(lang, 'Hola', 'Hola'); return foot(emailHtml(a, mailText(m), base, { mail: m })); };
    expect(of('es')).toContain('Teléfono (805)'); expect(of('en')).toContain('Phone (805)');
  });
  it('tells the number once beside “call us”, in both languages, and not where it stands already', () => {
    const of = (m: Mail) => mailText(withNumber(m, '(805) 555-0123'));
    expect(of(mailIn('en', 'x', 'Questions? Please call us.', small('Or call us later.')))).toBe('Questions? Please call us at (805) 555-0123.\n\nOr call us later.');
    expect(of(mailIn('es', 'x', 'Si no fue usted, llámenos lo antes posible.'))).toBe('Si no fue usted, llámenos al (805) 555-0123 lo antes posible.');
    for (const said of ['Please call us at (805) 555-0123.', 'Call us at our office.', 'Nothing to do.']) expect(of(mailIn('en', 'x', said))).toBe(said);
    expect(mailText(withNumber(mailIn('en', 'x', 'Please call us.'), null))).toBe('Please call us.');
  });
  it('puts two calendars on offer without details of the visit', () => {
    const cal = calendarLinks({ title: 'Appointment', start: new Date('2026-12-28T18:00:00Z'), end: new Date('2026-12-28T18:30:00Z'), file: null }); const links = JSON.stringify(cal); expect(links).toContain('calendar.google.com'); expect(links).toContain('outlook'); expect(links).toContain('Appointment');
  });
});

describe('whose name stands on an email', () => {
  it('ends an agency’s email with what is on file and our mark, never with a name alone', () => {
    const bare = emailHtml(agency(), 'Hello', base); expect(foot(bare)).toMatch(/Powered by +SupportSync/); expect(foot(bare)).not.toContain('ZZTEST Harbor Care'); expect(bare).toContain('/brand/email-mark.png');
    const full = foot(emailHtml(agency({ phone: '+18055550123' }), 'Hello', base)); expect(full).toMatch(/ZZTEST Harbor Care.*805.*Powered by/);
  });
  it('gives nothing away for an agency that sends under a neutral name', () => {
    const html = emailHtml(agency({ phone: '+18055550123', settings: { messaging: { displayName: 'ZZTEST Office' } } }), 'You have a new message.', base);
    for (const w of ['Harbor', '805', 'Powered by', 'SupportSync', 'email-mark']) expect(html).not.toContain(w);
  });
  it('carries our own logo, website and address when it is about SupportSync itself', () => {
    const was = { url: env.PUBLIC_SITE_URL, email: env.PUBLIC_SITE_EMAIL };
    try {
      env.PUBLIC_SITE_URL = 'https://www.example.test'; env.PUBLIC_SITE_EMAIL = 'hello@example.test'; const html = emailHtml(agency(), 'Hello', base, { product: true });
      expect(html).toContain('/brand/email-logo.png'); expect(html).toContain('href="mailto:hello@example.test"'); expect(foot(html)).toMatch(/SupportSync.*example\.test.*hello@example\.test/); expect(html).not.toContain('Harbor'); expect(html).not.toContain('Powered by');
      env.PUBLIC_SITE_URL = undefined; env.PUBLIC_SITE_EMAIL = undefined; const none = emailHtml(agency(), 'Hello', base, { product: true }); expect(none).not.toContain('ss-quiet ss-pad');
    } finally { env.PUBLIC_SITE_URL = was.url; env.PUBLIC_SITE_EMAIL = was.email; }
  });
  it('never says that nobody reads a reply', () => { for (const product of [true, false]) expect(seen(emailHtml(agency(), 'Hello', base, { product }))).not.toMatch(/nobody|not monitored|no one reads/i); });
});
