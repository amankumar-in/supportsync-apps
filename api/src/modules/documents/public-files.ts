// The two pages a person outside the agency can reach: a shared document, and an upload request. A link is a long random
// code of which only the hash is kept. Nothing on these pages names a member, and an upload page shows no contents.
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { passwordMatches, tokenHash } from './sharing.js';
import { librarySettings } from './library-settings.js';

export interface PublicLink {
  id: string; agency_id: string; kind: 'view' | 'request'; target_type: 'file' | 'folder' | 'member'; target_id: string; title: string | null; member_id: string | null; password_hash: string | null;
  expires_at: string; no_download: boolean; watermark: boolean; created_by: string; agency_name: string; timezone: string; settings: Record<string, unknown> | null;
}

/** A wrong, ended, revoked, or switched-off link all answer the same way. */
export async function openLink(token: string, kind: 'view' | 'request'): Promise<PublicLink> {
  const gone = new HttpError(404, 'link_ended', 'This link is not valid anymore. Ask the person who sent it for a new one.');
  const [link] = await query<PublicLink>(
    `select l.*, a.name as agency_name, a.timezone, a.settings from doc_public_link l join agency a on a.id = l.agency_id where l.token_hash = $1 and l.kind = $2 and l.revoked_at is null and l.expires_at > $3`, [tokenHash(token), kind, now()]);
  if (!link) throw gone;
  enterAgency(link.agency_id);
  const settings = librarySettings(link);
  if (kind === 'view' ? !settings.public_links : !settings.upload_links) throw gone;
  return link;
}

const tries = new Map<string, { n: number; until: number }>();
/** Ten wrong passwords close the link to guessing for fifteen minutes. */
export function checkPassword(link: PublicLink, password: string | undefined): void {
  if (!link.password_hash) return;
  const at = now().getTime();
  const seen = tries.get(link.id);
  if (seen && seen.until > at && seen.n >= 10) throw new HttpError(429, 'too_many', 'Too many wrong passwords. Try again in 15 minutes.');
  if (!password) throw new HttpError(401, 'password_needed', 'Password is required.');
  if (!passwordMatches(password, link.password_hash)) {
    tries.set(link.id, { n: seen && seen.until > at ? seen.n + 1 : 1, until: at + 15 * 60_000 });
    throw new HttpError(401, 'wrong_password', 'That password is not right.');
  }
  tries.delete(link.id);
}

/** The shared document as it may be shown now: still about no member and not sensitive, whatever it was when shared. */
export async function sharedDocument(link: PublicLink) {
  const [doc] = await query<{ id: string; name: string; number: string; mime: string; sha256: string; member_id: string | null; sensitive: boolean | null; linked: boolean }>(
    `select id, name, number, mime, sha256, member_id, sensitive, exists (select 1 from doc_link l where l.document_id = d.id and l.object in ('member','episode','referral','authorization','claim')) as linked
       from o_document d where id = $1 and agency_id = $2 and deleted_at is null`, [link.target_id, link.agency_id]);
  if (!doc || doc.member_id || doc.sensitive || doc.linked) throw new HttpError(404, 'link_ended', 'This link is not valid anymore. Ask the person who sent it for a new one.');
  return doc;
}

export async function recordOpen(link: PublicLink, ip: string) {
  await query(`update doc_public_link set opens = opens + 1, last_used_at = $2 where id = $1`, [link.id, now()]);
  await audit({ agencyId: link.agency_id, userId: null, userName: 'Link for anyone', action: 'view', object: 'document', recordId: link.target_id, summary: 'Opened through a shared link', ip });
}

/** Stamps every page or the picture, so a copy says where it came from. */
export async function watermarked(data: Buffer, mime: string, words: string): Promise<Buffer> {
  const clean = words.replace(/·/g, '-').replace(/[^\x20-\x7e]/g, '?').replace(/[<>&"]/g, ' ');
  if (mime === 'application/pdf') {
    const { PDFDocument, StandardFonts, degrees, rgb } = await import('@cantoo/pdf-lib');
    const pdf = await PDFDocument.load(data, { updateMetadata: false });
    const font = await pdf.embedFont(StandardFonts.HelveticaBold);
    for (const page of pdf.getPages()) {
      const { width, height } = page.getSize();
      for (const at of [0.2, 0.5, 0.8]) page.drawText(clean, { x: width * 0.12, y: height * at, size: 20, font, color: rgb(0.5, 0.5, 0.5), opacity: 0.35, rotate: degrees(30) });
    }
    return Buffer.from(await pdf.save());
  }
  if (mime.startsWith('image/')) {
    const sharp = (await import('sharp')).default;
    const meta = await sharp(data).metadata();
    const w = meta.width ?? 800; const h = meta.height ?? 600;
    const stamp = Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><text x="50%" y="50%" text-anchor="middle" font-size="${Math.max(14, Math.round(w / 28))}" fill="#777" fill-opacity="0.55" transform="rotate(-30 ${w / 2} ${h / 2})">${clean}</text></svg>`); // hex is picture ink, not a screen color
    return sharp(data).composite([{ input: stamp }]).toBuffer();
  }
  throw badRequest('Watermarks are available only for PDFs and images.');
}
