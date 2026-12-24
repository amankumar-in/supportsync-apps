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
import type { Letterhead } from '../documents/letterhead.js';

// Earlier logos stay, so that an earlier state of the profile can be put back.
registerDdl(`create table if not exists agency_image (agency_id uuid not null references agency(id) on delete cascade, sha256 text not null, mime text not null, bytes bytea not null, width int not null, height int not null, created_at timestamptz not null, primary key (agency_id, sha256))`,
  `create index if not exists agency_image_sha on agency_image (sha256)`);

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
  await query(`insert into agency_image (agency_id, sha256, mime, bytes, width, height, created_at) values ($1, $2, $7, $3, $4, $5, $6) on conflict do nothing`, [agencyId, sha, data, out.width, out.height, now(), `image/${type}`]);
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
export const headLine = (a: Named): string => { const c = contactOf(a); const own = (a.branding as Branding).printHeader?.trim(); return own || [addressLine(c.mailing?.street ? c.mailing : a.address), a.phone && `Phone ${phoneText(a.phone)}`, c.fax && `Fax ${phoneText(c.fax)}`].filter(Boolean).join(' · '); };
/** What stands at the head and the foot of every letter, statement and copy the agency makes. */
export async function letterheadOf(a: Named): Promise<Letterhead> {
  const b = (a.branding ?? {}) as Branding; return { name: a.name, line: headLine(a), footer: b.printFooter?.trim() || null, color: secondOf(b) ?? b.primaryColor ?? null, logo: b.printLogo === false ? null : await logoOf(a.id, b.logoUrl), named: b.logoNamed === true, words: await agencyWords(a.id) };
}
