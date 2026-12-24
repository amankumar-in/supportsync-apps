// The same email with the agency's logo and color. The words are the plain text's own: nothing is added to them but the address and phone under the agency's name.
// Mail programs know only old HTML: tables and styles on each element. The plain text always goes along, with every address written out.
import { ownAddresses } from '../../lib/own-addresses.js';
import type { AgencyRow } from '../../lib/context.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { type Branding, checkColor, DEFAULT_BRAND, headLine, secondOf, uploaded } from '../setup/brand.js';
import { messagingSettings } from './settings.js';

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const URLS = /https?:\/\/[^\s<>"]+/; const SPANISH = /[¿¡ñáéíóú]|\b(su|para|tiene|cita|abra|usted)\b/i;
/** A full stop or bracket after an address is not part of it. */
const firstAddress = (text: string) => { const m = URLS.exec(text); if (!m) return null; const url = m[0].replace(/[.,;:!?)]+$/, ''); return { before: text.slice(0, m.index), url, after: text.slice(m.index + url.length) }; };
/** What a reader sees of an address: its name, never the long tail with codes. */
const shownAs = (url: string) => { const u = new URL(url); const short = `${u.host.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`; return u.search || short.length > 40 ? u.host.replace(/^www\./, '') : short; };
const anchor = (url: string, words: string, color: string) => `<a href="${esc(url)}" style="color:${color}">${esc(words)}</a>`;
function linked(text: string, color: string): string { const f = firstAddress(text); return f && URL.canParse(f.url) ? esc(f.before) + anchor(f.url, shownAs(f.url), color) + linked(f.after, color) : esc(text); }

/** The words before the colon become the button: "To confirm or cancel, open this link:" is the button "Confirm or cancel". A sentence too long for a button stays above one that says "Open". */
export function buttonWords(before: string): { text: string; label: string } {
  const line = before.trimEnd(); const open = SPANISH.test(line) ? 'Abrir' : 'Open'; if (!line) return { text: '', label: open };
  const start = Math.max(...['. ', '? ', '! ', '\n'].map((s) => { const i = line.lastIndexOf(s); return i < 0 ? 0 : i + s.length; })); const lead = line.slice(start); const rest = line.slice(0, start).trimEnd();
  const words = lead.replace(/\s*:$/, '').replace(/,? (open this link|abra este enlace)$/i, '').replace(/^(To|Para) (?=\p{L})/u, '').trim(); const label = words.charAt(0).toUpperCase() + words.slice(1);
  if (!lead.endsWith(':') || label.length > 36 || /^(you have|you can|tiene|puede)\b|[,“”]/i.test(words)) return { text: line.replace(/\s*:$/, '.'), label: open };
  return { text: rest, label };
}
const button = (url: string, label: string, color: string, spanish: boolean) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td bgcolor="${color}" style="border-radius:6px;background:${color}"><a class="ss-btn" href="${esc(url)}" style="display:inline-block;padding:12px 24px;color:#ffffff;font-weight:600;text-decoration:none">${esc(label)}</a></td></tr></table>`
  // The address itself stands under the button, for a reader whose program shows no buttons or who wants to see where it goes.
  + `<p class="ss-quiet" style="margin:0 0 16px;font-size:13px;color:#4f5d73">${spanish ? 'O copie esta dirección:' : 'Or copy this address:'}<br><a href="${esc(url)}" style="color:${color};word-break:break-all">${esc(url)}</a></p>`;

/** What the agency put at the head and the foot of every email, added at the last door, so that whoever wrote the email or its template can neither forget nor remove it (CUST-155). Words that already stand there are not said twice. */
export function withNotice(agency: Pick<AgencyRow, 'name' | 'phone' | 'settings'>, body: string): string {
  const m = messagingSettings(agency); const notice = m.emailNotice?.trim(); if (!notice || body.includes(notice)) return body;
  return body.includes('\n\n--\n') ? `${body}\n${notice}` : `${body}\n\n--\n${m.displayName}\n${notice}`;
}
/** The plain text beside the email with the logo: the same line stands at its head. */
export const withHeader = (agency: Pick<AgencyRow, 'name' | 'phone' | 'branding' | 'settings'>, body: string): string => { const line = (agency.branding as Branding | null)?.emailHeader?.trim(); return line && messagingSettings(agency).displayName === agency.name ? `${agency.name}\n${line}\n\n${body}` : body; };

export function emailHtml(agency: Pick<AgencyRow, 'id' | 'name' | 'phone' | 'address' | 'branding' | 'settings'>, body: string, base: string, /** An email about SupportSync itself, such as a staff sign-in: its own logo and name. */ product = false): string {
  // An agency may send under a neutral name, so that an email gives nothing away on a shared screen. Then neither its logo nor its address may.
  const own = !product && messagingSettings(agency).displayName === agency.name; const b = (agency.branding ?? {}) as Branding; const color = own && /^#[0-9a-f]{6}$/i.test(b.primaryColor ?? '') ? checkColor(b.primaryColor!).nearest : DEFAULT_BRAND;
  const at = body.lastIndexOf('\n\n--\n'); const [words, foot] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 5)]; const ours = [base, publicBaseUrl(), ...ownAddresses.all().map((a) => `https://${a.host}`)].filter(Boolean); const mine = (url: string) => ours.some((o) => url.startsWith(`${o}/`));
  const spanish = SPANISH.test(words);
  const p = (text: string) => (text.trim() ? `<p style="margin:0 0 16px">${text.trim().split('\n').map((l) => linked(l, color)).join('<br>')}</p>` : '');
  /** An address of our own pages is a button. Any other stands in its sentence by its name. */
  const block = (text: string): string => { let from = 0; for (;;) { const f = firstAddress(text.slice(from)); if (!f) return p(text); if (!mine(f.url)) { from += f.before.length + f.url.length; continue; } const w = buttonWords(text.slice(0, from) + f.before); return `${p(w.text)}${button(f.url, w.label, color, spanish)}${block(f.after.replace(/^[.,;:!?)]+(?=\s|$)/, ''))}`; } };
  const paragraphs = words.trim().split(/\n{2,}/).map(block).join('');
  const logo = own && b.logoUrl ? (uploaded(b.logoUrl) ? `${base}${b.logoUrl}` : /^https:\/\//.test(b.logoUrl) ? b.logoUrl : null) : null; const name = `<span class="ss-ink" style="font-size:18px;font-weight:600;color:#0b1f3a">${esc(product ? 'SupportSync' : messagingSettings(agency).displayName)}</span>`;
  const mark = product ? `${publicBaseUrl()}/brand/apple-touch-icon.png` : logo; const named = !product && b.logoNamed; const picture = mark && `<img src="${esc(mark)}" alt="${named ? esc(agency.name) : ''}" height="40" style="display:block;height:40px;max-width:240px;border:0;color:#0b1f3a;font-size:18px;font-weight:600">`;
  const head = !picture ? name : named ? picture : `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:0 12px 0 0">${picture}</td><td>${name}</td></tr></table>`;
  const under = own && b.emailHeader?.trim() ? `<div class="ss-quiet" style="margin:8px 0 0;font-size:14px;color:#4f5d73">${esc(b.emailHeader.trim())}</div>` : ''; const band = (own && secondOf(b)) || color;
  const line = own && foot ? headLine(agency) : ''; const small = [...foot.split('\n').slice(0, 1), line, ...foot.split('\n').slice(1)].filter((l) => l.trim());
  const tiny = (l: string) => { const f = firstAddress(l); return f && mine(f.url) ? `${esc(f.before)}${anchor(f.url, SPANISH.test(l) ? 'esta página' : 'this page', color)}${esc(f.after)}` : linked(l, color); };
  // Outlook reads only the width written on the table; other programs shrink it on a phone. Programs that follow the reader's dark setting get the dark colors.
  const dark = '<style>@media (prefers-color-scheme: dark){.ss-page{background:#14181f !important}.ss-ink{color:#eef2f8 !important}.ss-quiet{color:#aab6c8 !important}a{color:#8ab4ff !important}.ss-btn{color:#ffffff !important}}</style>';
  return `<!doctype html><html lang="${spanish ? 'es' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">${dark}</head><body class="ss-page" style="margin:0;padding:0;background:#ffffff">`
    + `<table role="presentation" class="ss-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"><tr><td align="center" style="padding:24px 16px"><!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]--><table role="presentation" class="ss-ink" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;${FONT};font-size:16px;line-height:1.5;color:#1c2a3d;text-align:left">`
    + `<tr><td style="padding:0 0 16px;border-bottom:2px solid ${band}">${head}${under}</td></tr><tr><td style="padding:24px 0 8px">${paragraphs}</td></tr>`
    + `${small.length ? `<tr><td class="ss-quiet" style="padding:16px 0 0;border-top:1px solid #e3e8ef;font-size:13px;color:#4f5d73">${small.map(tiny).join('<br>')}</td></tr>` : ''}</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}
