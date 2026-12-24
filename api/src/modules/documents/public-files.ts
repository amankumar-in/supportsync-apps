// The two pages a person outside the agency can reach: a shared document, and an upload request. A link is a long random
// code of which only the hash is kept. Nothing on these pages names a member, and an upload page shows no contents.
import { mailIn, small } from '../messaging/mail.js';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { randomBytes, randomInt } from 'node:crypto';
import { badRequest, HttpError, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { queueOutbox } from '../scheduling/tables.js';
import { tellWatchers } from './folder-watch.js';
import { hashPassword, passwordMatches, tokenHash } from './sharing.js';
import { librarySettings, mayInvite } from './library-settings.js';

export interface PublicLink {
  id: string; agency_id: string; kind: 'view' | 'request'; target_type: 'file' | 'folder' | 'member'; target_id: string; title: string | null; member_id: string | null; password_hash: string | null;
  expires_at: string; no_download: boolean; watermark: boolean; audience: 'anyone' | 'invited'; todo_id: string | null; created_by: string; agency_name: string; timezone: string; settings: Record<string, unknown> | null;
}

/** A wrong, ended, revoked, or switched-off link all answer the same way. */
export async function openLink(token: string, kind: 'view' | 'request'): Promise<PublicLink> {
  const gone = new HttpError(404, 'link_ended', 'This link is not valid anymore. Ask the person who sent it for a new one.');
  const [link] = await query<PublicLink>(
    `select l.*, a.name as agency_name, a.timezone, a.settings from doc_public_link l join agency a on a.id = l.agency_id where l.token_hash = $1 and l.kind = $2 and l.revoked_at is null and l.expires_at > $3`, [tokenHash(token), kind, now()]);
  if (!link) throw gone;
  enterAgency(link.agency_id);
  const settings = librarySettings(link);
  // The agency's rule of today counts, not the one from the day the link was made.
  if (kind === 'view' ? (link.audience === 'invited' ? !settings.guest_links : !settings.public_links || settings.share_domains.length > 0) : !settings.upload_links) throw gone;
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

// ---------- Invited people ----------

interface Guest { id: string; email: string; code_hash: string | null; code_until: string | null; code_sent_at: string | null; tries: number }
const CODE_MINUTES = 15;
const SESSION_HOURS = 12;

/** Emails a code to an invited address. The answer is the same for every address, so the page tells nobody who was invited. */
export async function sendGuestCode(link: PublicLink, address: string): Promise<{ sent: true }> {
  const email = address.trim().toLowerCase();
  const [guest] = await query<Guest>(`select id, email, code_hash, code_until, code_sent_at, tries from doc_link_guest where link_id = $1 and agency_id = $2 and email = $3`, [link.id, link.agency_id, email]);
  if (!guest || link.audience !== 'invited' || !mayInvite(librarySettings(link), email)) return { sent: true };
  // A new code at most once a minute.
  if (guest.code_sent_at && now().getTime() - new Date(guest.code_sent_at).getTime() < 60_000) return { sent: true };
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await query(`update doc_link_guest set code_hash = $2, code_until = $3, code_sent_at = $4, tries = 0 where id = $1`, [guest.id, hashPassword(code), new Date(now().getTime() + CODE_MINUTES * 60_000), now()]);
  await queueOutbox({ agencyId: link.agency_id, channel: 'email', to: email, subject: 'Your code', kind: 'document_code', at: now(), meta: { secret: true }, body: mailIn('en', 'Your code', `Enter this code to open the document from ${link.agency_name}.`, { kind: 'code', code }, small(`The code works for ${CODE_MINUTES} minutes. If you didn’t ask for it, you can ignore this email.`)) });
  return { sent: true };
}

/** The right code opens the document in this browser for some hours. */
export async function checkGuestCode(link: PublicLink, address: string, code: string): Promise<{ guest: string }> {
  const wrong = new HttpError(401, 'wrong_code', 'That code is not right or has run out. Ask for a new one.');
  // Counted before it is compared, so that tries made at the same time count too.
  const [guest] = await query<Guest>(`update doc_link_guest set tries = tries + 1 where link_id = $1 and agency_id = $2 and email = $3 and code_hash is not null and code_until > $4 and tries < 5 returning id, email, code_hash, code_until, code_sent_at, tries`, [link.id, link.agency_id, address.trim().toLowerCase(), now()]);
  if (!guest?.code_hash || !passwordMatches(code.trim(), guest.code_hash)) throw wrong;
  const session = randomBytes(24).toString('base64url');
  await query(`update doc_link_guest set code_hash = null, session_hash = $2, session_until = $3 where id = $1`, [guest.id, tokenHash(session), new Date(now().getTime() + SESSION_HOURS * 3600_000)]);
  return { guest: session };
}

/** Who opens an invited link, or a refusal. A link for anyone has nobody to name. */
export async function checkGuest(link: PublicLink, session: string | undefined): Promise<{ id: string; email: string } | null> {
  if (link.audience !== 'invited') return null;
  const [guest] = session ? await query<{ id: string; email: string }>(`select id, email from doc_link_guest where link_id = $1 and agency_id = $2 and session_hash = $3 and session_until > $4`, [link.id, link.agency_id, tokenHash(session), now()]) : [];
  if (!guest || !mayInvite(librarySettings(link), guest.email)) throw new HttpError(401, 'email_needed', 'Confirm your email address to open this document.');
  return guest;
}

/** The shared document as it may be shown now: still about no member and not sensitive, whatever it was when shared. */
export async function sharedDocument(link: PublicLink) {
  const [doc] = await query<{ id: string; name: string; number: string; mime: string; sha256: string; member_id: string | null; sensitive: boolean | null; linked: boolean }>(
    `select id, name, number, mime, sha256, member_id, sensitive, exists (select 1 from doc_link l where l.document_id = d.id and l.object in ('member','episode','referral','authorization','claim')) as linked
       from o_document d where id = $1 and agency_id = $2 and deleted_at is null`, [link.target_id, link.agency_id]);
  if (!doc || doc.member_id || doc.sensitive || doc.linked) throw new HttpError(404, 'link_ended', 'This link is not valid anymore. Ask the person who sent it for a new one.');
  return doc;
}

export async function recordOpen(link: PublicLink, ip: string, guest: { id: string; email: string } | null = null) {
  await query(`update doc_public_link set opens = opens + 1, last_used_at = $2 where id = $1`, [link.id, now()]);
  await audit({ agencyId: link.agency_id, userId: null, userName: guest?.email ?? 'Link for anyone', action: 'view', object: 'document', recordId: link.target_id, summary: 'Opened through a shared link', ip });
  if (guest) await query(`update doc_link_guest set opens = opens + 1, last_opened_at = $2 where id = $1`, [guest.id, now()]);
  await tellWatchers(link.agency_id, link.target_id, 'view', null).catch(logFailure('Folder notices'));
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
