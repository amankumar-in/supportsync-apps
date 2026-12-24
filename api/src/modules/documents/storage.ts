// Where file contents live. Files are stored on disk under UPLOAD_DIR/<agency id>/<first two letters of
// the hash>/<SHA-256 of the content>. The name a person gave a file is never used as a path, the same
// content is stored once per agency, and one agency's files are never in another agency's folder.
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { query } from '../../db/client.js';
import { inAgency, scopeNow } from '../../db/scope.js';
import { isSealedFile, openFile, sealFile } from '../../db/tags.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { clamav } from './clamav.js';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** File types people may upload. The type is decided from the file's ending and checked against its first bytes. */
export const ALLOWED_TYPES: Record<string, { mime: string; label: string; magic?: 'pdf' | 'png' | 'jpg' | 'gif' | 'zip' | 'ole' | 'text' }> = {
  pdf: { mime: 'application/pdf', label: 'PDF', magic: 'pdf' },
  png: { mime: 'image/png', label: 'Picture', magic: 'png' },
  jpg: { mime: 'image/jpeg', label: 'Picture', magic: 'jpg' },
  jpeg: { mime: 'image/jpeg', label: 'Picture', magic: 'jpg' },
  gif: { mime: 'image/gif', label: 'Picture', magic: 'gif' },
  webp: { mime: 'image/webp', label: 'Picture' },
  heic: { mime: 'image/heic', label: 'Picture' },
  tif: { mime: 'image/tiff', label: 'Scan' },
  tiff: { mime: 'image/tiff', label: 'Scan' },
  bmp: { mime: 'image/bmp', label: 'Picture' },
  txt: { mime: 'text/plain', label: 'Text', magic: 'text' },
  vtt: { mime: 'text/vtt', label: 'Captions', magic: 'text' },
  csv: { mime: 'text/csv', label: 'Spreadsheet (CSV)', magic: 'text' },
  rtf: { mime: 'application/rtf', label: 'Document' },
  doc: { mime: 'application/msword', label: 'Word document', magic: 'ole' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word document', magic: 'zip' },
  xls: { mime: 'application/vnd.ms-excel', label: 'Excel workbook', magic: 'ole' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel workbook', magic: 'zip' },
  ppt: { mime: 'application/vnd.ms-powerpoint', label: 'Slides', magic: 'ole' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', label: 'Slides', magic: 'zip' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', label: 'Document', magic: 'zip' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', label: 'Spreadsheet', magic: 'zip' },
  eml: { mime: 'message/rfc822', label: 'Email' },
  msg: { mime: 'application/vnd.ms-outlook', label: 'Email', magic: 'ole' },
  mp3: { mime: 'audio/mpeg', label: 'Audio' },
  m4a: { mime: 'audio/mp4', label: 'Audio' },
  wav: { mime: 'audio/wav', label: 'Audio' },
  mp4: { mime: 'video/mp4', label: 'Video' },
  mov: { mime: 'video/quicktime', label: 'Video' },
};

export const extensionOf = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name.trim())?.[1] ?? '').toLowerCase();

/** A display name that is safe to show and to put in a download header. It is never used as a path. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 200);
  return cleaned || 'Untitled';
}

const startsWith = (head: Buffer, bytes: number[]) => bytes.every((b, i) => head[i] === b);

/** Refuses file types outside the allow-list and files whose first bytes do not match their ending. Returns the type to store. */
export function checkFileType(name: string, head: Buffer): { extension: string; mime: string } {
  const extension = extensionOf(name);
  const type = ALLOWED_TYPES[extension];
  if (!type) throw badRequest(`“${cleanName(name)}” is a kind of file that cannot be uploaded. Allowed: PDF, pictures, Word, Excel, PowerPoint, text, CSV, email, audio and video files.`);
  const mismatch = () => badRequest(`“${cleanName(name)}” does not look like a real ${type.label} file. Check the file and try again.`);
  // Programs are refused whatever they are named.
  if (startsWith(head, [0x4d, 0x5a]) || startsWith(head, [0x7f, 0x45, 0x4c, 0x46]) || startsWith(head, [0x23, 0x21])) throw mismatch();
  switch (type.magic) {
    case 'pdf': if (!head.subarray(0, 1024).includes('%PDF-')) throw mismatch(); break;
    case 'png': if (!startsWith(head, [0x89, 0x50, 0x4e, 0x47])) throw mismatch(); break;
    case 'jpg': if (!startsWith(head, [0xff, 0xd8, 0xff])) throw mismatch(); break;
    case 'gif': if (!startsWith(head, [0x47, 0x49, 0x46, 0x38])) throw mismatch(); break;
    case 'zip': if (!startsWith(head, [0x50, 0x4b])) throw mismatch(); break;
    case 'ole': if (!startsWith(head, [0xd0, 0xcf, 0x11, 0xe0])) throw mismatch(); break;
    case 'text': if (head.subarray(0, 512).includes(0)) throw mismatch(); break;
    default: break;
  }
  return { extension, mime: type.mime };
}

// ---------- Virus scanning ----------

export interface ScanResult { clean: boolean; scanner: string; detail?: string }
/** The virus scanner every file is shown to before it is kept or read. */
export interface VirusScanner { name: string; connected: boolean; scan(filePath: string): Promise<ScanResult>; scanBytes?(data: Buffer): Promise<ScanResult>; /** Whether it answers now. */ answers?(): Promise<boolean> }

/** Without a scanner on the server every file is let through and recorded as "not scanned", never as "clean". */
export const noScanner: VirusScanner = {
  name: 'none', connected: false,
  scan: async () => ({ clean: true, scanner: 'none', detail: 'No virus scanner is connected. This file was not scanned.' }),
};
let scanner: VirusScanner = env.CLAMAV_URL ? clamav(env.CLAMAV_URL) : noScanner;
export const setVirusScanner = (next: VirusScanner) => { scanner = next; };
export const virusScanner = () => scanner;

const UNCHECKED = () => new HttpError(503, 'scan_failed', 'The file could not be checked for viruses, so it was not saved. Try again in a few minutes.');
const INFECTED = () => badRequest('This file did not pass the virus check and was not saved. Do not open it. Tell your administrator.');
/** The answer about contents held in memory, without a decision. Rejects when the check itself failed. */
export async function scanBytes(data: Buffer): Promise<ScanResult> {
  if (!scanner.connected) return scanner.scan(''); if (scanner.scanBytes) return scanner.scanBytes(data);
  const tmp = path.join(root(), 'tmp', `${randomBytes(16).toString('hex')}.scan`); await mkdir(path.dirname(tmp), { recursive: true }); await writeFile(tmp, data, { mode: 0o600 });
  try { return await scanner.scan(tmp); } finally { await unlink(tmp).catch(() => undefined); }
}
/** Why a file that arrived by itself (an email, a text) is left out, in words for the message it came with. Null when it may be kept. */
export async function whyLeftOut(data: Buffer): Promise<string | null> { const scan = await scanBytes(data).catch(() => null); return !scan ? 'it could not be checked for viruses' : scan.clean ? null : 'it did not pass the virus check'; }
/** Refuses what did not pass the virus check. Every door that takes a file calls this, `keepBlob` or `keepUpload` before it reads or keeps it. */
export async function assertClean(file: Buffer | Pick<Received, 'tmpPath'>): Promise<ScanResult> {
  let scan: ScanResult; try { scan = Buffer.isBuffer(file) ? await scanBytes(file) : await scanner.scan(file.tmpPath); } catch { throw UNCHECKED(); }
  if (!scan.clean) throw INFECTED(); return scan;
}

// ---------- Blobs ----------

const root = () => path.resolve(env.UPLOAD_DIR);
const sha256Pattern = /^[0-9a-f]{64}$/;
const uuidPattern = /^[0-9a-f-]{36}$/i;

export function blobPath(agencyId: string, sha256: string): string {
  if (!sha256Pattern.test(sha256) || !uuidPattern.test(agencyId)) throw new Error('Bad storage key');
  return path.join(root(), agencyId, sha256.slice(0, 2), sha256);
}

export const sha256Of = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

export interface Received { tmpPath: string; sha256: string; size: number; head: Buffer; truncated: boolean }

/** Writes an incoming stream to a temporary file while hashing it. Nothing is kept until keepBlob() is called. */
export async function receive(stream: Readable & { truncated?: boolean }): Promise<Received> {
  const dir = path.join(root(), 'tmp');
  await mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, randomBytes(16).toString('hex'));
  const hash = createHash('sha256');
  let size = 0;
  const heads: Buffer[] = [];
  let headSize = 0;
  stream.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    size += chunk.length;
    if (headSize < 2048) { heads.push(chunk); headSize += chunk.length; }
  });
  try {
    await pipeline(stream, createWriteStream(tmpPath, { mode: 0o600 }));
  } catch (error) {
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
  return { tmpPath, sha256: hash.digest('hex'), size, head: Buffer.concat(heads).subarray(0, 2048), truncated: Boolean(stream.truncated) };
}

export const discard = (received: Pick<Received, 'tmpPath'>) => unlink(received.tmpPath).catch(() => undefined);

/** An infected file lies outside every agency's store, where no route reads, until an administrator removes it or 30 days have passed. */
const quarantinePath = (id: string) => path.join(root(), 'quarantine', id);
/** `tmpPath` is left out for a file that was already on record: it stays where it is, and readBlob refuses it. */
async function quarantine(agencyId: string, file: { sha256: string; size: number; name?: string | null; tmpPath?: string }, scan: ScanResult): Promise<void> {
  const [row] = await query<{ id: string }>(`insert into doc_quarantine (agency_id, name, sha256, size, found, scanner, sent_by, at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [agencyId, file.name ?? null, file.sha256, file.size, scan.detail?.slice(0, 200) ?? null, scan.scanner, scopeNow()?.user ?? null, now()]);
  if (file.tmpPath) {
    await mkdir(path.dirname(quarantinePath(row!.id)), { recursive: true, mode: 0o700 });
    await rename(file.tmpPath, quarantinePath(row!.id));
    await chmod(quarantinePath(row!.id), 0o000);
  }
  const admins = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'setup.customize' = any(r.permissions)`, [agencyId]);
  for (const a of admins) await query(`insert into notification (agency_id, user_id, kind, title, link, created_at) values ($1,$2,'action','A file with a virus was stopped','/admin/documents?tab=stopped',$3)`, [agencyId, a.user_id, now()]);
}
/** Deletes the bytes; the entry stays as the record of what was stopped. */
export async function removeQuarantined(agencyId: string, id: string, by: string | null): Promise<void> {
  const [row] = await query<{ id: string }>(`update doc_quarantine set removed_at = $3, removed_by = $4 where id = $1 and agency_id = $2 and removed_at is null returning id`, [id, agencyId, now(), by]);
  if (row) await unlink(quarantinePath(row.id)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
}

/** Files that were kept before a scanner was connected are checked one after the other. An infected one is taken out of reach. */
export async function scanWaiting(limit = 20): Promise<{ checked: number; infected: number }> {
  let checked = 0; let infected = 0;
  if (!scanner.connected) return { checked, infected };
  const rows = await query<{ agency_id: string; sha256: string; size: number }>(`select agency_id, sha256, size::int as size from doc_blob where scan_status = 'not_scanned' order by created_at limit $1`, [limit]);
  for (const r of rows) await inAgency(r.agency_id, async () => {
    // Read the way every reader does, so that an encrypted file is checked by its contents.
    const tmpPath = path.join(root(), 'tmp', randomBytes(16).toString('hex')); await mkdir(path.dirname(tmpPath), { recursive: true });
    try {
      const data = await readStored(r.agency_id, r.sha256); await writeFile(tmpPath, data, { mode: 0o600 });
      const scan = await scanner.scan(tmpPath); checked += 1;
      if (scan.clean) { await query(`update doc_blob set scan_status = 'clean', scan_detail = null where agency_id = $1 and sha256 = $2`, [r.agency_id, r.sha256]); return; }
      infected += 1;
      await query(`update doc_blob set scan_status = 'infected', scan_detail = $3 where agency_id = $1 and sha256 = $2`, [r.agency_id, r.sha256, scan.detail ?? null]);
      await quarantine(r.agency_id, { sha256: r.sha256, size: r.size }, scan);
    } finally { await unlink(tmpPath).catch(() => undefined); }
  });
  return { checked, infected };
}

/** The bytes of a stopped file are removed after 30 days; its entry stays. */
export async function sweepQuarantine(): Promise<void> {
  for (const q of await query<{ id: string; agency_id: string }>(`select id, agency_id from doc_quarantine where removed_at is null and at < $1`, [new Date(now().getTime() - 30 * 86400_000)])) await inAgency(q.agency_id, () => removeQuarantined(q.agency_id, q.id, null));
}

/** Scans a received file and moves it into the agency's store under its hash. */
export async function keepBlob(agencyId: string, received: Received, mime: string, name?: string): Promise<{ sha256: string; size: number; scan: ScanResult }> {
  if (received.truncated || received.size > MAX_FILE_BYTES) { await discard(received); throw badRequest('This file is larger than 50 MB. Split it or reduce its size, then try again.'); }
  if (received.size === 0) { await discard(received); throw badRequest('This file is empty.'); }
  let scan: ScanResult;
  try { scan = await scanner.scan(received.tmpPath); } catch { await discard(received); throw new HttpError(503, 'scan_failed', 'The file could not be checked for viruses, so it was not saved. Try again in a few minutes.'); }
  if (!scan.clean) {
    await quarantine(agencyId, { ...received, name }, scan);
    throw badRequest('This file did not pass the virus check and was not saved. Do not open it. Your administrator can see what was found.');
  }
  const target = blobPath(agencyId, received.sha256);
  await mkdir(path.dirname(target), { recursive: true });
  const exists = await stat(target).then(() => true, () => false);
  if (exists) await discard(received); else await rename(received.tmpPath, target);
  await query(
    `insert into doc_blob (agency_id, sha256, size, mime, scan_status, scan_detail, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, sha256) do update set scan_status = 'clean', scan_detail = null where excluded.scan_status = 'clean' and doc_blob.scan_status <> 'clean'`,
    [agencyId, received.sha256, received.size, mime, scanner.connected ? 'clean' : 'not_scanned', scan.detail ?? null, now()],
  );
  return { sha256: received.sha256, size: received.size, scan };
}

/** Checks and stores a file that came from outside and is already in memory (a fax, a scanner folder, photos of pages). A file with a virus goes where every stopped upload goes. */
export async function keepUpload(agencyId: string, data: Buffer, mime: string, name?: string): Promise<{ sha256: string; size: number }> {
  const { sha256, size } = await keepBlob(agencyId, await receive(Readable.from([data])), mime, name); return { sha256, size };
}
/** Stores content the server made itself (a generated letter, a signed copy). What came from outside goes through `keepUpload`. */
export async function keepBuffer(agencyId: string, data: Buffer | Uint8Array, mime: string): Promise<{ sha256: string; size: number }> {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const sha256 = sha256Of(buffer);
  const target = blobPath(agencyId, sha256);
  await mkdir(path.dirname(target), { recursive: true });
  const exists = await stat(target).then(() => true, () => false);
  if (!exists) {
    const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, buffer, { mode: 0o600 });
    await rename(tmp, target);
  }
  await query(
    `insert into doc_blob (agency_id, sha256, size, mime, scan_status, scan_detail, created_at) values ($1,$2,$3,$4,'made_by_system',null,$5) on conflict (agency_id, sha256) do nothing`,
    [agencyId, sha256, buffer.length, mime, now()],
  );
  return { sha256, size: buffer.length };
}

/** Removes something the server made for a while (an export), unless a document has the same contents. */
export async function dropBuffer(agencyId: string, sha256: string): Promise<void> {
  const used = await query(`select 1 from o_document where agency_id = $1 and sha256 = $2 union all select 1 from doc_version where agency_id = $1 and sha256 = $2 limit 1`, [agencyId, sha256]); if (used.length) return;
  await unlink(blobPath(agencyId, sha256)).catch(() => undefined); await query(`delete from doc_blob where agency_id = $1 and sha256 = $2 and scan_status = 'made_by_system'`, [agencyId, sha256]);
}

/** The contents as they were stored, also of a file that is sealed. Nobody reads the store in another way: a sealed file would come out unreadable. */
export const readStored = async (agencyId: string, sha256: string): Promise<Buffer> => openFile(agencyId, sha256, await readFile(blobPath(agencyId, sha256)));
/** Closes the contents of a tagged record's file with the second key, and drops its small picture. The same file on an ordinary record is read as before. It stays closed when a tag is taken off: whoever may open the record reads it the same way. */
export async function sealBlobs(agencyId: string, hashes: string[]): Promise<void> {
  for (const sha256 of new Set(hashes)) {
    const target = blobPath(agencyId, sha256); const data = await readFile(target).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; }); if (!data) continue;
    if (!isSealedFile(data)) { const tmp = `${target}.${randomBytes(6).toString('hex')}.tmp`; await writeFile(tmp, sealFile(agencyId, sha256, data), { mode: 0o600 }); await rename(tmp, target); }
    await query(`delete from doc_thumb where agency_id = $1 and sha256 = $2`, [agencyId, sha256]);
  }
}

/** Reads a stored file and refuses it when the bytes no longer match the hash they were stored under. */
export async function readBlob(agencyId: string, sha256: string): Promise<Buffer> {
  if ((await query(`select 1 from doc_blob where agency_id = $1 and sha256 = $2 and scan_status = 'infected'`, [agencyId, sha256])).length) throw new HttpError(409, 'infected', 'A virus was found in this file, so it cannot be opened. Tell your administrator.');
  let data: Buffer;
  try { data = await readStored(agencyId, sha256); } catch { throw new HttpError(404, 'file_missing', 'The contents of this file could not be found in storage. Tell your administrator.'); }
  if (sha256Of(data) !== sha256) {
    const { recordMismatch } = await import('./vault.js');
    await recordMismatch(agencyId, sha256);
    throw new HttpError(409, 'integrity', 'This file no longer matches its recorded hash. Stop and tell your administrator before using it.');
  }
  return data;
}

export async function blobExists(agencyId: string, sha256: string): Promise<boolean> {
  return stat(blobPath(agencyId, sha256)).then(() => true, () => false);
}
