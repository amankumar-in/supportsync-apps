// Where exchanged files are kept: on disk under UPLOAD_DIR/exchange/<agency id>/<hash>. A file is
// written once under its SHA-256 and never changed, so the copy on record is the copy that was
// received or sent. On disk it is encrypted with the agency's own key; its hash is the hash of the file itself.
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../env.js';
import { badRequest, HttpError } from '../../lib/errors.js';
import { virusScanner } from '../documents/storage.js';
import { openFile } from '../../db/tags.js';
import { sealedAlready } from '../../platform/kept-files.js';
import { openFor, sealFor } from '../migration/agency-key.js';

const MARK = Buffer.from('SSPLANFILE1\n');
sealedAlready(MARK);

export const sha256Of = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

function filePath(agencyId: string, sha256: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha256) || !/^[0-9a-f-]{36}$/i.test(agencyId)) throw new Error('Bad storage key');
  return path.join(path.resolve(env.UPLOAD_DIR), 'exchange', agencyId, sha256.slice(0, 2), sha256);
}

/** Keeps the bytes and returns their hash. Bytes already kept under the same hash are left untouched. */
export async function keepFile(agencyId: string, data: Buffer): Promise<{ sha256: string; size: number }> {
  const sha256 = sha256Of(data);
  const target = filePath(agencyId, sha256);
  const exists = await stat(target).then(() => true, () => false);
  if (!exists) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, sealFor(agencyId, sha256, data), { flag: 'wx', mode: 0o440 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  }
  return { sha256, size: data.length };
}

/** Reads a kept file and confirms it still matches its hash. */
export async function readKept(agencyId: string, sha256: string): Promise<Buffer> {
  const kept = await readFile(filePath(agencyId, sha256)); const data = kept.subarray(0, MARK.length).equals(MARK) ? await openFor(agencyId, sha256, kept.subarray(MARK.length)) : openFile(agencyId, sha256, kept);
  if (sha256Of(data) !== sha256) throw new Error('The stored file has changed since it was saved.');
  return data;
}

/** Before anything of a file from outside is read: its size, and the virus scanner when one is connected. Answers how it was checked, for the file's history. */
export async function checkIncoming(data: Buffer, maxMb: number): Promise<string> {
  if (data.length > maxMb * 1024 * 1024) throw badRequest(`The file is larger than ${maxMb} MB, the limit in the plan file settings.`);
  const scanner = virusScanner(); if (!scanner.connected) return 'Not checked for viruses: no scanner is connected.';
  const tmp = path.join(path.resolve(env.UPLOAD_DIR), 'tmp', `${sha256Of(data)}.plan.scan`); await mkdir(path.dirname(tmp), { recursive: true }); await writeFile(tmp, data, { mode: 0o600 });
  const result = await scanner.scan(tmp).catch(() => null); await unlink(tmp).catch(() => undefined);
  if (!result) throw new HttpError(503, 'scan_failed', 'The file could not be checked for viruses, so it was not opened. Try again in a few minutes.');
  if (!result.clean) throw badRequest('This file did not pass the virus check and was not opened or kept. Ask the plan to send it again.');
  return `Checked for viruses by ${result.scanner}.`;
}
