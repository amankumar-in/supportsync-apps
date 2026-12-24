// The page of every email that leaves the product, around the parts of mail.ts. Two senders: SupportSync itself (its navy band, its coral) and an agency (its logo, its color, its name;
// an agency without a logo gets its initials in its color). Mail programs know only old HTML: tables, styles on each element, and no picture that must be seen to understand the email.
// Outlook on Windows ignores rounded corners and the widths of phones; Apple Mail and Outlook on the web follow the dark setting through the styles in the head, Gmail turns the colors by itself.
import { env } from '../../env.js';
import { isOurPage } from '../portal/links.js';
import type { AgencyRow } from '../../lib/context.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { type Branding, checkColor, DEFAULT_BRAND, headLine, secondOf, uploaded } from '../setup/brand.js';
import { calendarWords, copyWords, dayWords, type Fact, firstAddress, isSpanish, type Mail, mailOf, type MailBlock, mailText } from './mail.js';
import { messagingSettings } from './settings.js';

export { buttonWords } from './mail.js';
type Sender = Pick<AgencyRow, 'id' | 'name' | 'phone' | 'address' | 'branding' | 'settings'>;
export const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const NAVY = '#0b1f3a'; const CORAL = '#c93d25'; const TEXT = '#33435c'; const QUIET = '#5b6b82'; const LINE = '#e1e7f0'; const SOFT = '#f4f7fb'; const PAGE = '#edf1f7';

/** What a reader sees of an address: its name, never the long tail with codes. */
const shownAs = (url: string) => { const u = new URL(url); const short = `${u.host.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`; return u.search || short.length > 40 ? u.host.replace(/^www\./, '') : short; };
const anchor = (url: string, words: string, color: string) => `<a class="ss-link" href="${esc(url)}" style="color:${color};text-decoration:underline">${esc(words)}</a>`;
/** A phone number opens the phone. */
const phones = (t: string, color: string) => esc(t).replace(/\(\d{3}\) \d{3}-\d{4}/g, (n) => `<a class="ss-link" href="tel:+1${n.replace(/\D/g, '')}" style="color:${color};text-decoration:none;white-space:nowrap">${n}</a>`);
function linked(t: string, color: string): string { const f = firstAddress(t); return f && URL.canParse(f.url) ? phones(f.before, color) + anchor(f.url, shownAs(f.url), color) + linked(f.after, color) : phones(t, color); }
const lines = (t: string, color: string) => t.split('\n').map((l) => linked(l, color)).join('<br>');
const table = (inside: string, more = '', style = '') => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${more}${style ? ` style="${style}"` : ''}>${inside}</table>`;
const FULL = ' width="100%"';

function factRows(facts: Fact[], color: string, off = false): string {
  return facts.map((f) => `<tr><td class="ss-quiet" valign="top" style="padding:6px 16px 6px 0;font-size:14px;line-height:22px;color:${QUIET};white-space:nowrap">${esc(f.label)}</td><td class="ss-ink" valign="top" width="99%" style="padding:6px 0;font-size:15px;line-height:22px;color:${NAVY}${off ? ';text-decoration:line-through' : ''}">${f.url ? anchor(f.url, f.value, color) : lines(f.value, color)}</td></tr>`).join('');
}
function draw(b: MailBlock, m: Mail, c: { color: string; fill: string; round: number }): string {
  switch (b.kind) {
    case 'text': return `<p style="margin:0 0 16px">${lines(b.text, c.color)}</p>`;
    case 'small': return `<p class="ss-quiet" style="margin:0 0 12px;font-size:14px;line-height:21px;color:${QUIET}">${lines(b.text, c.color)}</p>`;
    case 'heading': return `<p class="ss-ink" style="margin:24px 0 4px;font-size:18px;line-height:26px;font-weight:700;color:${NAVY}">${esc(b.text)}</p>`;
    case 'code': return table(`<tr><td class="ss-box ss-ink ss-code" align="center" bgcolor="${SOFT}" style="padding:22px 12px 22px 20px;border-radius:12px;background:${SOFT};font-size:38px;line-height:46px;font-weight:700;letter-spacing:8px;color:${NAVY};-webkit-user-select:all;user-select:all">${esc(b.code)}</td></tr>`, FULL, 'margin:8px 0 24px');
    case 'button': return table(`<tr><td class="ss-fill" align="center" bgcolor="${c.fill}" style="border-radius:${c.round}px;background:${c.fill};mso-padding-alt:14px 28px"><a class="ss-btn" href="${esc(b.url)}" style="display:inline-block;padding:14px 28px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${esc(b.label)}</a></td></tr>`, ' class="ss-wide"', 'margin:8px 0 24px');
    case 'link': return `<p class="ss-quiet" style="margin:0 0 16px;font-size:14px;line-height:22px;color:${QUIET}">${b.before ? `${esc(b.before)} ` : ''}${anchor(b.url, b.label, c.color)}</p>`;
    case 'calendar': return `<p class="ss-quiet" style="margin:0 0 20px;font-size:14px;line-height:22px;color:${QUIET}">${calendarWords(m.lang)}: &nbsp;${[['Google', b.google], ['Outlook', b.outlook], ...(b.file ? [['Apple', b.file]] : [])].map(([n, u]) => anchor(u!, n!, c.color)).join(' &nbsp;·&nbsp; ')}</p>`;
    case 'amount': return table(`<tr><td class="ss-box" bgcolor="${SOFT}" style="padding:20px 24px;border-radius:12px;background:${SOFT}"><div class="ss-quiet" style="font-size:14px;line-height:20px;color:${QUIET}">${esc(b.label)}</div><div class="ss-ink" style="font-size:32px;line-height:40px;font-weight:700;color:${NAVY}">${esc(b.amount)}</div></td></tr>`, FULL, 'margin:8px 0 16px');
    case 'facts': return table(factRows(b.facts, c.color), FULL, 'margin:4px 0 20px');
    case 'list': return table(b.items.map((i, n) => `<tr><td class="ss-ink ss-line" valign="top" style="padding:12px 20px 12px 0;${n ? `border-top:1px solid ${LINE};` : ''}font-size:15px;line-height:22px;font-weight:600;color:${NAVY};white-space:nowrap">${esc(i.side)}</td><td class="ss-line" valign="top" width="99%" style="padding:12px 0;${n ? `border-top:1px solid ${LINE};` : ''}font-size:15px;line-height:22px">${i.url ? anchor(i.url, i.text, c.color) : esc(i.text)}</td></tr>`).join(''), FULL, 'margin:4px 0 24px');
    case 'day': {
      const w = dayWords(b, m.lang); const top = b.off ? QUIET : c.fill; const gone = b.off ? ';text-decoration:line-through' : '';
      const leaf = table(`<tr><td class="ss-leaf" align="center" bgcolor="${top}" style="padding:4px 0;border-radius:8px 8px 0 0;background:${top};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1px;color:#ffffff;text-transform:uppercase">${esc(w.month)}</td></tr><tr><td class="ss-card ss-line" align="center" bgcolor="#ffffff" style="padding:6px 0 8px;border:1px solid ${LINE};border-top:0;border-radius:0 0 8px 8px;background:#ffffff"><div class="ss-ink" style="font-size:26px;line-height:30px;font-weight:700;color:${NAVY}">${esc(w.number)}</div><div class="ss-quiet" style="font-size:12px;line-height:14px;color:${QUIET}">${esc(w.weekday)}</div></td></tr>`, ' width="64"', 'width:64px');
      const rows = b.facts?.length ? `<tr><td colspan="2" class="ss-line" style="padding:12px 0 0;font-size:0;line-height:0;border-bottom:1px solid ${LINE}">&nbsp;</td></tr><tr><td colspan="2" style="padding:10px 0 0">${table(factRows(b.facts, c.color, b.off), FULL)}</td></tr>` : '';
      return table(`<tr><td class="ss-box" bgcolor="${SOFT}" style="padding:20px;border-radius:12px;background:${SOFT}">${table(`<tr><td valign="middle" width="64" style="padding:0 18px 0 0">${leaf}</td><td valign="middle"><div class="ss-ink" style="font-size:18px;line-height:26px;font-weight:700;color:${NAVY}${gone}">${esc(w.day)}</div><div style="font-size:16px;line-height:24px${gone}">${esc(w.time)}</div></td></tr>${rows}`, FULL)}</td></tr>`, FULL, 'margin:8px 0 24px');
    }
  }
}

/** What the agency put at the head and the foot of every email, added at the last door, so that whoever wrote the email or its template can neither forget nor remove it (CUST-155). Words that already stand there are not said twice. */
export function withNotice(agency: Pick<AgencyRow, 'name' | 'phone' | 'settings'>, body: string): string {
  const m = messagingSettings(agency); const notice = m.emailNotice?.trim(); if (!notice || body.includes(notice)) return body;
  return body.includes('\n\n--\n') ? `${body}\n${notice}` : `${body}\n\n--\n${m.displayName}\n${notice}`;
}
/** The plain text beside the email with the logo: the same line stands at its head. */
export const withHeader = (agency: Pick<AgencyRow, 'name' | 'phone' | 'branding' | 'settings'>, body: string): string => { const line = (agency.branding as Branding | null)?.emailHeader?.trim(); return line && messagingSettings(agency).displayName === agency.name ? `${agency.name}\n${line}\n\n${body}` : body; };

/** One or two letters for an agency that has no logo: "Harbor Care" is HC. */
const initials = (name: string) => { const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w && !/^(the|of|and|for|inc|llc)$/i.test(w)); return (words.length > 1 ? words[0]![0]! + words[1]![0]! : (words[0] ?? '?').slice(0, 1)).toUpperCase(); };
export interface Look { /** About SupportSync itself, such as a staff sign-in or a demo: its own logo and look. */ product?: boolean; /** The parts of the email, when it was made of them. Used only while they say what the text says. */ mail?: Mail | null; /** Stands over an email that was written as plain text. */ title?: string | null; /** Words with formatting that somebody wrote: they stand in the page as they are. */ inner?: string }

export function emailHtml(agency: Sender, body: string, base: string, o: Look = {}): string {
  const product = o.product === true;
  // An agency may send under a neutral name, so that an email gives nothing away on a shared screen. Then neither its logo nor its address may.
  const shown = product ? 'SupportSync' : messagingSettings(agency).displayName; const own = !product && shown === agency.name; const b = (agency.branding ?? {}) as Branding;
  const color = product ? CORAL : own && /^#[0-9a-f]{6}$/i.test(b.primaryColor ?? '') ? checkColor(b.primaryColor!).nearest : DEFAULT_BRAND; const band = (own && secondOf(b)) || color;
  const at = body.lastIndexOf('\n\n--\n'); const [words, foot] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 5)]; const mine = (url: string) => isOurPage(url) || (base !== '' && url.startsWith(`${base}/`));
  const mail = o.mail && mailText(o.mail).trim() === words.trim() ? o.mail : { ...mailOf(words, mine), ...(o.title ? { title: o.title } : {}) }; const spanish = mail.lang === 'es' || (!o.mail && isSpanish(words));
  const c = { color: product ? '#2a5bd7' : color, fill: color, round: product ? 24 : 8 };
  const copies = mail.blocks.flatMap((x) => (x.kind === 'button' && x.copy ? [x.url] : []));
  const drawn = o.inner ?? mail.blocks.map((x) => draw(x, mail, c)).join('');
  // The address itself stands at the end, for a reader whose program shows no buttons or who wants to see where it goes.
  const copy = o.inner || !copies.length ? '' : `<p class="ss-quiet ss-line" style="margin:8px 0 0;padding:16px 0 0;border-top:1px solid ${LINE};font-size:13px;line-height:20px;color:${QUIET}">${copyWords(spanish ? 'es' : 'en')}<br>${copies.map((u) => `<a class="ss-link" href="${esc(u)}" style="color:${c.color};word-break:break-all">${esc(u)}</a>`).join('<br>')}</p>`;

  const logo = own && b.logoUrl ? (uploaded(b.logoUrl) ? `${base}${b.logoUrl}` : /^https:\/\//.test(b.logoUrl) ? b.logoUrl : null) : null; const named = Boolean(logo && b.logoNamed);
  const name = `<span class="ss-ink" style="font-size:19px;line-height:26px;font-weight:700;color:${NAVY}">${esc(shown)}</span>`;
  const picture = logo && `<img src="${esc(logo)}" alt="${named ? esc(agency.name) : ''}" height="44" style="display:block;height:44px;max-width:240px;border:0;color:${NAVY};font-size:19px;font-weight:700">`;
  // On a dark page the logo stands on white: most logos are made for paper.
  const tile = picture ? `<td class="ss-logo" valign="middle">${picture}</td>` : `<td class="ss-leaf" align="center" valign="middle" width="44" height="44" bgcolor="${color}" style="width:44px;height:44px;border-radius:10px;background:${color};font-size:17px;line-height:44px;font-weight:700;color:#ffffff">${esc(initials(shown))}</td>`;
  const slogan = own && b.emailHeader?.trim() ? `<div class="ss-quiet" style="font-size:14px;line-height:20px;color:${QUIET}">${esc(b.emailHeader.trim())}</div>` : '';
  const head = product
    ? `<tr><td class="ss-band ss-pad" bgcolor="${NAVY}" style="padding:22px 40px;border-radius:15px 15px 0 0;background:${NAVY}"><img src="${esc(publicBaseUrl())}/brand/email-logo.png" alt="SupportSync" width="168" height="36" style="display:block;width:168px;height:36px;border:0;color:#ffffff;font-size:22px;line-height:36px;font-weight:700"></td></tr>`
    : `<tr><td bgcolor="${band}" height="6" style="height:6px;border-radius:15px 15px 0 0;background:${band};font-size:0;line-height:0">&nbsp;</td></tr><tr><td class="ss-pad" style="padding:26px 40px 0">${table(`<tr>${tile}${named ? '' : `<td valign="middle" style="padding:0 0 0 14px">${name}${slogan}</td>`}</tr>`)}${named && slogan ? `<div style="padding:8px 0 0">${slogan}</div>` : ''}</td></tr>`;

  const line = own ? headLine(agency, spanish) : ''; const footLines = foot ? foot.split('\n') : [shown]; const rest = [line, ...footLines.slice(1)].filter((l) => l.trim());
  // Our own name with our website and address, and never a name alone: it is at the head already.
  const site = product ? [env.PUBLIC_SITE_URL && anchor(env.PUBLIC_SITE_URL, new URL(env.PUBLIC_SITE_URL).host.replace(/^www\./, ''), QUIET), env.PUBLIC_SITE_EMAIL && anchor(`mailto:${env.PUBLIC_SITE_EMAIL}`, env.PUBLIC_SITE_EMAIL, QUIET)].filter(Boolean).join(' &nbsp;·&nbsp; ') : '';
  const tiny = (l: string) => { const f = firstAddress(l); const t = f && mine(f.url) ? `${esc(f.before)}${anchor(f.url, isSpanish(l) ? 'esta página' : 'this page', QUIET)}${esc(f.after)}` : linked(l, QUIET); return t; };
  const under = [...(rest.length || site ? [`<strong>${esc(footLines[0]!.trim() || shown)}</strong>`] : []), ...(site ? [site] : []), ...rest.map(tiny)].join('<br>');
  // Our own small mark under the agency's name. Words and not a picture of words, so that they follow the dark setting. An agency that hides its name shows no other name either.
  const powered = !own ? '' : table(`<tr><td valign="middle" style="padding:0 7px 0 0;font-size:12px;line-height:22px;color:${QUIET}" class="ss-quiet">${spanish ? 'Con tecnología de' : 'Powered by'}</td><td valign="middle" style="padding:0 6px 0 0"><img src="${esc(publicBaseUrl())}/brand/email-mark.png" alt="" width="22" height="22" style="display:block;width:22px;height:22px;border:0"></td><td valign="middle" class="ss-ink" style="font-size:13px;line-height:22px;font-weight:700;color:${NAVY}">SupportSync</td></tr>`, '', `margin:${under ? 14 : 0}px 0 0;${FONT}`);
  const heading = mail.title && !o.inner ? `<h1 class="ss-ink ss-title" style="margin:0 0 16px;font-size:26px;line-height:33px;font-weight:700;letter-spacing:-.3px;color:${NAVY}">${esc(mail.title)}</h1>` : '';
  // The line beside the subject in the list of emails. The blanks after it keep the program from filling up with the first words of the page.
  const preview = mail.preview && !o.inner ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(mail.preview)}${'&#8199;&#65279;&#847; '.repeat(60)}</div>` : '';
  const DARK = (p: string) => [['.ss-page', 'background:#0e141d'], ['.ss-card', 'background:#18212e;border-color:#2b3647'], ['.ss-box', 'background:#212c3b'], ['.ss-body', 'color:#cbd5e3'], ['.ss-ink', 'color:#f3f6fb'], ['.ss-quiet', 'color:#a4b1c4'], ['.ss-line', 'border-color:#2f3b4d'], ['.ss-link', 'color:#8ab4ff'], ['.ss-logo', 'background:#ffffff;padding:6px;border-radius:8px']]
    .map(([s, r]) => `${p}${s}{${r!.split(';').map((x) => `${x} !important`).join(';')}}`).join('');
  const css = `<style>a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important}@media (max-width:560px){.ss-pad{padding-left:24px !important;padding-right:24px !important}.ss-outer{padding:0 !important}.ss-title{font-size:24px !important;line-height:30px !important}.ss-wide{width:100% !important}.ss-btn{display:block !important}.ss-code{font-size:34px !important;letter-spacing:6px !important}}@media (prefers-color-scheme:dark){${DARK('')}}${DARK('[data-ogsc] ')}${DARK('[data-ogsb] ')}</style>`;
  return `<!doctype html><html lang="${spanish ? 'es' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="format-detection" content="telephone=no,date=no,address=no,email=no"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(mail.title ?? shown)}</title>${css}</head><body class="ss-page" style="margin:0;padding:0;background:${PAGE};-webkit-text-size-adjust:100%">${preview}`
    + `<table role="presentation" class="ss-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}"><tr><td class="ss-outer" align="center" style="padding:32px 16px"><!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]--><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;${FONT};text-align:left">`
    + `<tr><td class="ss-card" bgcolor="#ffffff" style="border:1px solid ${LINE};border-radius:16px;background:#ffffff">${table(`${head}<tr><td class="ss-pad ss-body" style="padding:${product ? 36 : 28}px 40px 32px;${FONT};font-size:16px;line-height:25px;color:${TEXT}">${heading}${drawn}${copy}</td></tr>`, FULL, FONT)}</td></tr>`
    + `${under || powered ? `<tr><td class="ss-quiet ss-pad" style="padding:20px 40px 24px;${FONT};font-size:13px;line-height:20px;color:${QUIET}">${under}${powered}</td></tr>` : ''}</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}
