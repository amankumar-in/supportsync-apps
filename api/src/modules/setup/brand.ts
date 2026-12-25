// What people see of an agency outside the app: its logo, its color, the head of its paper and the head of its emails. The page is Admin > Agency profile.
// Precedent: Docusign and Salesforce letterheads (logo, address block and footer once for every document) and the contrast check of theme builders.
import { agencyWords } from '../../platform/engine.js';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { phoneText } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { keepFile } from '../../platform/kept-files.js';
import type { Letterhead } from '../documents/letterhead.js';

// Earlier logos stay, so that an earlier state of the profile can be put back.
registerDdl(`create table if not exists agency_image (agency_id uuid not null references agency(id) on delete cascade, sha256 text not null, mime text not null, bytes text not null, width int not null, height int not null, created_at timestamptz not null, primary key (agency_id, sha256))`,
  `create index if not exists agency_image_sha on agency_image (sha256)`,
  `create table if not exists place_letterhead (agency_id uuid not null references agency(id) on delete cascade, place text not null check (place in ('site', 'program')), place_id uuid not null, name text, logo_url text, line text, footer text, site_id uuid, updated_at timestamptz not null, primary key (agency_id, place, place_id))`);

export interface Address { street?: string; unit?: string; city?: string; state?: string; zip?: string }
export interface Contact { fax?: string | null; website?: string | null; mailing?: Address | null }
export interface Branding { primaryColor?: string; logoUrl?: string; appName?: string; /** The logo already holds the agency's name, so the name is not written beside it. */ logoNamed?: boolean; printLogo?: boolean; printHeader?: string; printFooter?: string; /** A second color for lines and bands; no words stand on it or in it. */ secondColor?: string; /** A square picture for the browser tab. */ iconUrl?: string; /** The picture beside the sign-in form. */ signInUrl?: string; /** Words under the name at the head of every email. The words at its foot are `emailNotice` of the messaging settings. */ emailHeader?: string }
export const DEFAULT_BRAND = '#2a62d6';
export const contactOf = (agency: Pick<AgencyRow, 'settings'>): Contact => ((agency.settings ?? {}).contact ?? {}) as Contact;
/** "120 Main St, Santa Maria, CA 93454", without the commas of the parts that are missing. */
export const addressLine = (a: Address | Record<string, string> | null | undefined): string => { const t = (k: keyof Address) => String((a as Address | null)?.[k] ?? '').trim(); return [[t('street'), t('unit')].filter(Boolean).join(' '), t('city'), [t('state'), t('zip')].filter(Boolean).join(' ')].filter(Boolean).join(', '); };

// ---------- Color ----------
const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (hex: string) => { const [r, g, b] = parts(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
export const contrast = (a: string, b: string): number => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** White words stand on the color (buttons) and words in the color stand on white (links): WCAG 2.2, 1.4.3 asks for 4.5 to 1. */
export const NEEDED = 4.5;
/** Whether a color can be read, and the nearest darker shade that can. On dark pages the app lifts the color by itself (web/src/theme.ts). */
export function checkColor(color: string): { color: string; ratio: number; passes: boolean; nearest: string } {
  const ratio = contrast(color, '#ffffff'); let nearest = color.toLowerCase();
  for (let step = 1; contrast(nearest, '#ffffff') < NEEDED && step <= 100; step += 1) nearest = `#${parts(color).map((v) => Math.round(v * (1 - step / 100)).toString(16).padStart(2, '0')).join('')}`;
  return { color, ratio: Math.floor(ratio * 10) / 10, passes: ratio >= NEEDED, nearest };
}

// ---------- Logo ----------
const PATH = /^\/api\/public\/brand\/([0-9a-f]{64})\.(?:png|webp)$/;
export type PictureUse = 'logo' | 'icon' | 'sign_in';
/** Reads the picture, takes out everything that is not the picture and keeps it at a size that is sharp on screen and on paper. The icon becomes a square; the picture of the sign-in page fills its side. */
export async function keepLogo(agencyId: string, file: Buffer, use: PictureUse = 'logo'): Promise<{ url: string; width: number; height: number }> {
  const picture = sharp(file, { limitInputPixels: 40_000_000 }); const info = await picture.metadata().catch(() => null);
  if (!info || !['png', 'jpeg', 'webp'].includes(info.format ?? '')) throw badRequest('Choose a PNG, JPG or WebP picture.');
  if ((info.width ?? 0) < 64 || (info.height ?? 0) < 16) throw badRequest('This picture is too small. Choose one at least 64 pixels wide.');
  if (use === 'icon' && Math.abs((info.width ?? 0) / (info.height ?? 1) - 1) > 0.05) throw badRequest('Choose a square picture for the browser icon.');
  if (use === 'sign_in' && ((info.width ?? 0) < 800 || (info.height ?? 0) < 600)) throw badRequest('This picture is too small. Choose one of at least 800 by 600 pixels.');
  const type = use === 'sign_in' ? 'webp' : 'png'; const turned = picture.rotate();
  const sized = use === 'logo' ? turned.trim({ threshold: 2 }).resize(1200, 480, { fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }) : use === 'icon' ? turned.resize(180, 180, { fit: 'cover' }).png({ compressionLevel: 9 }) : turned.resize(1600, 1800, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 });
  const { data, info: out } = await sized.toBuffer({ resolveWithObject: true }).catch(() => { throw badRequest('This picture could not be read. Save it again as a PNG file.'); });
  const sha = createHash('sha256').update(data).digest('hex');
  await query(`insert into agency_image (agency_id, sha256, mime, bytes, width, height, created_at) values ($1, $2, $7, $3, $4, $5, $6) on conflict do nothing`, [agencyId, sha, await keepFile(agencyId, data), out.width, out.height, now(), `image/${type}`]);
  return { url: `/api/public/brand/${sha}.${type}`, width: out.width, height: out.height };
}
export const brandPicture = async (sha: string): Promise<{ bytes: Buffer; mime: string } | null> => (await queryAs<{ bytes: Buffer; mime: string }>('public', `select bytes, mime from agency_image where sha256 = $1 limit 1`, [sha]))[0] ?? null;
/** The uploaded logo itself. A logo that is only a link is not fetched. */
export async function logoOf(agencyId: string, url: string | null | undefined): Promise<Buffer | null> {
  const sha = PATH.exec(url ?? '')?.[1]; return sha ? (await query<{ bytes: Buffer }>(`select bytes from agency_image where agency_id = $1 and sha256 = $2`, [agencyId, sha]))[0]?.bytes ?? null : null;
}
export const uploaded = (url: string | null | undefined) => PATH.test(url ?? '');

/** The color of lines and bands: the second color, when the agency has one. */
export const secondOf = (b: Branding): string | null => (/^#[0-9a-f]{6}$/i.test(b.secondColor ?? '') ? b.secondColor! : null);

// ---------- Paper ----------
type Named = Pick<AgencyRow, 'id' | 'name' | 'phone' | 'address' | 'branding' | 'settings'>;
/** The line under the name: the agency's own words, or its address, phone and fax. */
export const headLine = (a: Named, spanish = false): string => { const c = contactOf(a); const own = (a.branding as Branding).printHeader?.trim(); return own || [addressLine(c.mailing?.street ? c.mailing : a.address), a.phone && `${spanish ? 'Teléfono' : 'Phone'} ${phoneText(a.phone)}`, c.fax && `Fax ${phoneText(c.fax)}`].filter(Boolean).join(' · '); };
/** The kinds of documents whose address an agency can choose (CUST-162). */
export const PAPERS = { letter: 'Letters', statement: 'Statements and receipts', records: 'Copies of records', form: 'Forms to sign', order: 'Lab and clinical orders' } as const;
export type Paper = keyof typeof PAPERS;
export type PaperAddress = 'place' | 'street' | 'mailing';
export const paperAddresses = (a: Pick<AgencyRow, 'settings'>): Partial<Record<Paper, PaperAddress>> => ((a.settings ?? {}).paper ?? {}) as Partial<Record<Paper, PaperAddress>>;
/** What a site or a program has of its own on paper. What is empty comes from the next one: program, site, agency. */
export interface PlaceHead { place: 'site' | 'program'; place_id: string; name: string | null; logo_url: string | null; line: string | null; footer: string | null; /** For a program: the site whose address it prints. */ site_id: string | null }
export const headOfPlace = async (agencyId: string, place: 'site' | 'program', id: string): Promise<PlaceHead | null> => (await query<PlaceHead>(`select place, place_id, name, logo_url, line, footer, site_id from place_letterhead where agency_id = $1 and place = $2 and place_id = $3`, [agencyId, place, id]))[0] ?? null;
/** What a document is about, so that the letterhead of its program or site is found. */
export interface PaperAbout { paper?: Paper; memberId?: string | null; episodeId?: string | null; siteId?: string | null; programId?: string | null; /** Values that are not saved yet, for a preview. */ head?: PlaceHead }

/** The letterheads that count for a document, the most specific first. A program with a tag never shows on paper, and a case that is closed to this question gives none. */
async function headsFor(agencyId: string, o: PaperAbout): Promise<PlaceHead[]> {
  if (o.head) return [o.head]; let { siteId, programId } = o;
  if (o.episodeId && !(siteId && programId)) { const [e] = await query<{ site_id: string | null; program_id: string | null }>(`select site_id, program_id from o_episode where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, o.episodeId]); siteId ??= e?.site_id; programId ??= e?.program_id; }
  if (o.memberId && !siteId) siteId = (await query<{ site_id: string | null }>(`select site_id from o_member where agency_id = $1 and id = $2`, [agencyId, o.memberId]))[0]?.site_id;
  if (programId && !(await query(`select 1 from o_program where agency_id = $1 and id = $2 and record_tag is null`, [agencyId, programId])).length) programId = null;
  return (await Promise.all([programId ? headOfPlace(agencyId, 'program', programId) : null, siteId ? headOfPlace(agencyId, 'site', siteId) : null])).filter((h) => h !== null);
}
const reachLine = (address: string, phone: string | null | undefined, fax: string | null | undefined) => [address, phone && `Phone ${phoneText(phone)}`, fax && `Fax ${phoneText(fax)}`].filter(Boolean).join(' · ');
/** The line of a place: its own words, or the address, phone and fax of its site. */
async function placeLine(agencyId: string, h: PlaceHead): Promise<string | null> {
  if (h.line?.trim()) return h.line.trim(); const site = h.place === 'site' ? h.place_id : h.site_id; if (!site) return null;
  const [s] = await query<Address & { phone: string | null; fax: string | null }>(`select street, unit, city, state, zip, phone, fax from o_site where agency_id = $1 and id = $2`, [agencyId, site]); return (s && addressLine(s) && reachLine(addressLine(s), s.phone, s.fax)) || null;
}

/** What stands at the head and the foot of every letter, statement and copy the agency makes. */
export async function letterheadOf(a: Named, about: PaperAbout = {}): Promise<Letterhead> {
  const b = (a.branding ?? {}) as Branding; const heads = await headsFor(a.id, about); const c = contactOf(a); const own = <K extends 'name' | 'logo_url' | 'footer'>(k: K) => heads.find((h) => h[k]?.trim())?.[k]?.trim();
  const chosen = (about.paper && paperAddresses(a)[about.paper]) || 'place'; let line: string | null = null;
  if (chosen === 'street') line = reachLine(addressLine(a.address), a.phone, c.fax); else if (chosen === 'mailing' && c.mailing?.street) line = reachLine(addressLine(c.mailing), a.phone, c.fax);
  else for (const h of heads) { line = await placeLine(a.id, h); if (line) break; }
  const name = own('name'); const logo = own('logo_url'); /** An agency may keep its logo off copies of notes and other records, and still show it on letters. */ const plain = about.paper === 'records' && (a.settings?.paper as { records_logo?: boolean } | undefined)?.records_logo === false;
  const picture = plain || (b.printLogo === false && !logo) ? null : await logoOf(a.id, logo ?? b.logoUrl);
  // The agency's logo that already holds its name does not say the name of a site or a program.
  return { name: name ?? a.name, line: line || headLine(a), footer: own('footer') ?? (b.printFooter?.trim() || null), color: secondOf(b) ?? b.primaryColor ?? null, logo: picture, named: !logo && !name && b.logoNamed === true, words: await agencyWords(a.id) };
}
