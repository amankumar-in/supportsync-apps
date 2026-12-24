// The page "Agency profile": the facts of the agency, its logo and color, the head of its paper, and what they look like before they are saved.
// Precedent: Salesforce Setup, "Company Information", with the letterhead of Docusign and the contrast check of theme builders.
import { z } from 'zod';
import { agencyRegion, DATE_WAYS, NUMBER_WAYS } from '../../platform/region.js';
import { now as clock } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldErrors } from '../../lib/errors.js';
import { phoneText } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, normalizePhone, validNpi } from '../../platform/engine.js';
import { latestNumber, refuseStale } from '../../platform/setup-history.js';
import { textToPdf } from '../documents/pdf.js';
import { emailHtml } from '../messaging/email-html.js';
import { composeOutside } from '../messaging/rules.js';
import { messagingSettings } from '../messaging/settings.js';
import { memberLink } from '../portal/links.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { type Address, type Branding, checkColor, contactOf, DEFAULT_BRAND, headLine, letterheadOf, NEEDED, uploaded } from './brand.js';
import { applyAgency } from './organization.js';

const PERMISSION = ['setup.agency'];
const text = (max: number, what: string) => z.string().trim().max(max, `Use ${max} characters or fewer.`).nullable().optional().describe(what);
const address = (what: string) => z.object({ street: text(200, 'Street'), unit: text(60, 'Suite or unit'), city: text(80, 'City'), state: text(2, 'State, two letters'), zip: text(10, 'ZIP code') }).nullable().optional().describe(what);
const profile = z.object({
  name: text(120, 'Agency name, as people know it'), legal_name: text(200, 'Legal name, when it differs'), npi: text(10, 'Organization NPI, 10 digits'), tax_id: text(11, 'Tax ID (EIN), 9 digits'), timezone: text(60, 'Time zone, such as America/Los_Angeles'),
  phone: text(30, 'Main phone'), fax: text(30, 'Fax'), website: text(200, 'Website'), address: address('Street address'), mailing: address('Mailing address, when it differs from the street address'),
  app_name: text(40, 'Name shown in the staff menu'), logo_url: text(500, 'Address of the uploaded logo'), color: text(7, 'Brand color, such as #2a62d6'), logo_named: z.boolean().optional().describe('Whether the logo already holds the agency’s name, so that the name is not written beside it'), print_logo: z.boolean().optional().describe('Whether the logo stands on letters and copies'), print_line: text(200, 'Letterhead line under the agency name. Leave blank to show address, phone, and fax.'), print_footer: text(300, 'Text at the foot of every page'),
  second_color: text(7, 'Second color, for lines and bands; empty for the brand color'), icon_url: text(500, 'Address of the uploaded browser icon'), sign_in_url: text(500, 'Address of the uploaded picture beside the sign-in form'),
  email_header: text(120, 'Line under the name at the head of every email'),
  date_format: z.enum(DATE_WAYS).optional().describe('How dates are written for staff who chose no way of their own: month (Dec 22, 2026), numeric (12/22/2026), day (22 Dec 2026) or iso (2026-12-22)'), number_format: z.enum(NUMBER_WAYS).optional().describe('How numbers are written: comma (1,234.56), dot (1.234,56) or space (1 234,56)'), time_format: z.enum(['12h', '24h']).optional().describe('Clock for staff who chose none'),
}).describe('The parts to change; the rest stays');
type Profile = z.infer<typeof profile>;

const now = (ctx: Ctx) => { const a = ctx.agency; const b = (a.branding ?? {}) as Branding; const c = contactOf(a); return {
  name: a.name, legal_name: a.legal_name, npi: a.npi, tax_id: a.tax_id, timezone: a.timezone, phone: a.phone, fax: c.fax ?? null, website: c.website ?? null, address: (a.address ?? {}) as Address, mailing: c.mailing ?? null,
  app_name: b.appName || null, logo_url: b.logoUrl || null, logo_named: b.logoNamed === true, color: b.primaryColor ?? DEFAULT_BRAND, print_logo: b.printLogo !== false, print_line: b.printHeader || null, print_footer: b.printFooter || null,
  second_color: b.secondColor || null, icon_url: b.iconUrl || null, sign_in_url: b.signInUrl || null, email_header: b.emailHeader || null, ...(({ week_start: _week, ...r }) => r)(agencyRegion(a)) }; };

/** What was entered, checked and in the form in which it is kept. Every problem is named at its own field. A preview leaves out what is wrong and shows the rest; it shows any color. */
async function read(ctx: Ctx, given: Profile, preview = false): Promise<Profile> {
  const out: Profile = { ...given }; const live = now(ctx); const wrong: Array<{ path: string; message: string }> = []; const say = (path: string, message: string) => { wrong.push({ path, message }); };
  const states = new Set(((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'us_state')?.options ?? []).map((o) => o.value));
  if (given.name !== undefined && (given.name ?? '').length < 2) say('name', 'Agency name is required.');
  if (given.npi) { const npi = given.npi.replace(/\D/g, ''); if (npi !== live.npi && !validNpi(npi)) say('npi', 'This is not a valid NPI. Check the 10 digits.'); out.npi = npi; }
  if (given.tax_id) { const ein = given.tax_id.replace(/[\s-]/g, ''); if (!/^\d{9}$/.test(ein)) say('tax_id', 'Enter the 9 digits of the tax ID.'); out.tax_id = ein; }
  if (given.timezone !== undefined) { try { new Intl.DateTimeFormat('en-US', { timeZone: given.timezone ?? 'none' }); } catch { say('timezone', given.timezone ? 'Choose a valid time zone.' : 'Time zone is required.'); } }
  for (const [key, label] of [['phone', 'phone'], ['fax', 'fax']] as const) if (given[key]) { const n = normalizePhone(given[key]!); if (!n) say(key, `Enter a 10-digit ${label} number.`); else out[key] = phoneText(n); }
  if (given.website) { const site = /^https?:\/\//i.test(given.website) ? given.website : `https://${given.website}`; if (!URL.canParse(site) || !new URL(site).hostname.includes('.')) say('website', 'Enter a web address, such as www.agency.org.'); else out.website = site; }
  for (const [key, label] of [['address', 'street'], ['mailing', 'mailing']] as const) {
    const a = given[key]; if (!a) continue; const filled = Object.fromEntries(Object.entries(a).filter(([, v]) => v)) as Address; if (filled.state) filled.state = filled.state.toUpperCase(); out[key] = Object.keys(filled).length ? filled : null; if (!Object.keys(filled).length) continue;
    if (filled.state && states.size && !states.has(filled.state)) say(`${key}.state`, 'Choose a state.'); if (filled.zip && !/^\d{5}(-\d{4})?$/.test(filled.zip)) say(`${key}.zip`, 'Enter a 5-digit or 9-digit ZIP code.');
    if (key === 'mailing') for (const part of ['street', 'city', 'state', 'zip'] as const) if (!filled[part]) say(`mailing.${part}`, `${{ street: 'Street', city: 'City', state: 'State', zip: 'ZIP code' }[part]} is required in a ${label} address.`);
  }
  if (given.color) { if (!/^#[0-9a-f]{6}$/i.test(given.color)) say('color', 'Enter a color, such as #2a62d6.'); else if (given.color.toLowerCase() !== live.color.toLowerCase()) { const c = checkColor(given.color); if (!c.passes) say('color', `White text on this color is hard to read (${c.ratio} to 1, needed ${NEEDED} to 1). The nearest color that works is ${c.nearest}.`); } }
  if (given.logo_url && given.logo_url !== live.logo_url && !uploaded(given.logo_url)) say('logo_url', 'Upload the logo as a file.');
  if (given.second_color && !/^#[0-9a-f]{6}$/i.test(given.second_color)) say('second_color', 'Enter a color, such as #2a62d6.');
  for (const key of ['icon_url', 'sign_in_url'] as const) if (given[key] && given[key] !== live[key] && !uploaded(given[key])) say(key, 'Upload the picture as a file.');
  if (preview) { for (const { path } of wrong) { const key = path.split('.')[0] as keyof Profile; if (key !== 'color' || !/^#[0-9a-f]{6}$/i.test(given.color ?? '')) delete out[key]; } return out; }
  if (wrong.length) throw fieldErrors(wrong.length === 1 ? wrong[0]!.message : 'Correct the marked fields.', wrong); return out;
}
const state = (ctx: Ctx, p: Profile) => {
  const has = (k: keyof Profile) => p[k] !== undefined; const b = (ctx.agency.branding ?? {}) as Branding; const c = contactOf(ctx.agency);
  const look = { ...(has('app_name') ? { appName: p.app_name ?? '' } : {}), ...(has('logo_url') ? { logoUrl: p.logo_url ?? '' } : {}), ...(has('color') ? { primaryColor: p.color ?? DEFAULT_BRAND } : {}), ...(has('logo_named') ? { logoNamed: p.logo_named } : {}), ...(has('print_logo') ? { printLogo: p.print_logo } : {}), ...(has('print_line') ? { printHeader: p.print_line ?? '' } : {}), ...(has('print_footer') ? { printFooter: p.print_footer ?? '' } : {}),
    ...(has('second_color') ? { secondColor: p.second_color ?? '' } : {}), ...(has('icon_url') ? { iconUrl: p.icon_url ?? '' } : {}), ...(has('sign_in_url') ? { signInUrl: p.sign_in_url ?? '' } : {}), ...(has('email_header') ? { emailHeader: p.email_header ?? '' } : {}) };
  const region = Object.fromEntries((['date_format', 'number_format', 'time_format'] as const).filter(has).map((k) => [k, p[k]]));
  const reach = { ...(has('fax') ? { fax: p.fax } : {}), ...(has('website') ? { website: p.website } : {}), ...(has('mailing') ? { mailing: p.mailing } : {}) };
  return { ...Object.fromEntries((['name', 'legal_name', 'npi', 'tax_id', 'timezone', 'phone', 'address'] as const).filter(has).map((k) => [k, p[k] || null])), ...(Object.keys(look).length ? { branding: { ...b, ...look } } : {}), ...(Object.keys(reach).length || Object.keys(region).length ? { settings: { ...(Object.keys(reach).length ? { contact: { ...c, ...reach } } : {}), ...(Object.keys(region).length ? { region: { ...(ctx.agency.settings.region as object | undefined), ...region } } : {}) } } : {}) } as Record<string, unknown>;
};
/** The agency as it would be with these values. */
const asIf = (ctx: Ctx, p: Profile) => { const s = state(ctx, p) as { settings?: Record<string, unknown> }; return { ...ctx.agency, ...s, settings: { ...ctx.agency.settings, ...(s.settings ?? {}) } } as Ctx['agency']; };

defineAction({
  name: 'get_agency_profile', title: 'Agency profile', description: 'The agency’s name, numbers, addresses, logo, color and letterhead.', effect: 'read', permission: PERMISSION, input: z.object({}),
  run: async (ctx) => { const m = messagingSettings(ctx.agency); return { version: (await latestNumber(ctx.agency.id, 'agency', 'profile')).number, profile: now(ctx), default_color: DEFAULT_BRAND, color: checkColor(now(ctx).color), logo_on_paper: uploaded((ctx.agency.branding as Branding).logoUrl), print_line: headLine({ ...ctx.agency, branding: { ...ctx.agency.branding, printHeader: '' } as Branding }), sender: m.displayName, sign_in: `${publicBaseUrl()}/sign-in?agency=${ctx.agency.slug}`, member_site: memberLink(ctx.agency) }; },
});
defineAction({
  name: 'save_agency_profile', title: 'Change the agency profile', description: 'Changes the agency’s name, numbers, time zone, addresses, logo, colors, pictures, letterhead or the head of its emails. New letters, copies and emails show the change; those already made stay as they are.', effect: 'final', permission: PERMISSION,
  input: z.object({ version: z.number().int().optional().describe('The version the change starts from, from get_agency_profile'), profile }),
  run: async (ctx, input) => { await refuseStale(ctx.agency.id, 'agency', 'profile', input.version); const p = await read(ctx, input.profile); if (!Object.keys(p).length) throw badRequest('Nothing to change.'); await applyAgency(ctx, 'profile', state(ctx, p), { source: 'change' }); return { ok: true }; },
});
defineAction({
  name: 'check_brand_color', title: 'Check a brand color', description: 'Whether white text on a color, and text in that color, can be read, and the nearest shade that can.', effect: 'read', permission: PERMISSION,
  input: z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Enter a color, such as #2a62d6.').describe('The color, such as #2a62d6') }), run: async (_ctx, input) => ({ ...checkColor(input.color), needed: NEEDED }),
});
defineAction({
  name: 'preview_agency_email', title: 'Preview an email', description: 'An example email with the agency’s logo and color, with values that are not saved yet.', effect: 'read', permission: PERMISSION, input: z.object({ profile }),
  run: async (ctx, input) => { const a = asIf(ctx, await read(ctx, input.profile, true)); const m = messagingSettings(a); const mail = composeOutside('email', 'secure_prompt', '', { agencyName: m.displayName, link: memberLink(a, '/messages'), notice: m.emailNotice }); return { from: m.displayName, subject: mail.subject, html: emailHtml(a, mail.body, '') }; },
});
defineAction({
  name: 'preview_agency_letter', title: 'Preview a letter', description: 'A sample letter on the agency’s paper as a PDF (base64), with values that are not saved yet.', effect: 'read', permission: PERMISSION, input: z.object({ profile }),
  run: async (ctx, input) => {
    const a = asIf(ctx, await read(ctx, input.profile, true)); const day = new Intl.DateTimeFormat('en-US', { timeZone: a.timezone, dateStyle: 'long' }).format(clock());
    const body = `${day}\n\nZZTEST Rosa Sample\n100 Example Street\nSanta Maria, CA 93454\n\n**Your appointment**\n\nDear Rosa,\n\nThis is a sample letter. It shows how the logo, the address and the footer look on paper.\n\nLetters, statements and copies of records all begin this way.\n\nSincerely,\n\n${ctx.user.name}\n${a.name}`;
    return { pdf: Buffer.from(await textToPdf({ title: 'Sample letter', agencyName: a.name, letterhead: await letterheadOf(a), footer: 'Sample letter', body })).toString('base64') };
  },
});
