// The same email with the agency's logo and color. The words are the plain text's own: nothing is added to them but the address and phone under the agency's name.
// Mail programs know only old HTML: tables and styles on each element. The plain text always goes along.
import type { AgencyRow } from '../../lib/context.js';
import { DEFAULT_BRAND, headLine, type Branding, uploaded } from '../setup/brand.js';
import { messagingSettings } from './settings.js';

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** Addresses of web pages become links. A full stop or bracket after one is not part of it. */
const linked = (text: string, color: string) => text.split(/(https?:\/\/[^\s<>"]+)/).map((part, i) => { if (i % 2 === 0) return esc(part); const end = /[.,;:!?)]+$/.exec(part)?.[0] ?? ''; const url = esc(part.slice(0, part.length - end.length)); return `<a href="${url}" style="color:${color};word-break:break-all">${url}</a>${esc(end)}`; }).join('');

export function emailHtml(agency: Pick<AgencyRow, 'id' | 'name' | 'phone' | 'address' | 'branding' | 'settings'>, body: string, base: string): string {
  // An agency may send under a neutral name, so that an email gives nothing away on a shared screen. Then neither its logo nor its address may.
  const own = messagingSettings(agency).displayName === agency.name; const b = (agency.branding ?? {}) as Branding; const color = own && /^#[0-9a-f]{6}$/i.test(b.primaryColor ?? '') ? b.primaryColor! : DEFAULT_BRAND;
  const at = body.lastIndexOf('\n\n--\n'); const [words, foot] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 5)];
  const paragraphs = words.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px">${p.split('\n').map((l) => linked(l, color)).join('<br>')}</p>`).join('');
  const logo = own && b.logoUrl ? (uploaded(b.logoUrl) ? `${base}${b.logoUrl}` : /^https:\/\//.test(b.logoUrl) ? b.logoUrl : null) : null;
  const head = logo ? `<img src="${esc(logo)}" alt="${esc(agency.name)}" height="40" style="display:block;height:40px;max-width:240px;border:0;color:#0b1f3a;font-size:18px;font-weight:600">` : `<span style="font-size:18px;font-weight:600;color:#0b1f3a">${esc(messagingSettings(agency).displayName)}</span>`;
  const line = own && foot ? headLine(agency) : ''; const small = [...foot.split('\n').slice(0, 1), line, ...foot.split('\n').slice(1)].filter((l) => l.trim());
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:#ffffff">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;${FONT};font-size:16px;line-height:1.5;color:#1c2a3d;text-align:left">`
    + `<tr><td style="padding:0 0 16px;border-bottom:2px solid ${color}">${head}</td></tr><tr><td style="padding:24px 0 8px">${paragraphs}</td></tr>`
    + `${small.length ? `<tr><td style="padding:16px 0 0;border-top:1px solid #e3e8ef;font-size:13px;color:#4f5d73">${small.map((l) => linked(l, color)).join('<br>')}</td></tr>` : ''}</table></td></tr></table></body></html>`;
}
