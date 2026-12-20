// Where exchanged files are kept: on disk under UPLOAD_DIR/exchange/<agency id>/<hash>. A file is
// written once under its SHA-256 and never changed, so the copy on record is the copy that was
// received or sent.
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../env.js';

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
    await writeFile(target, data, { flag: 'wx', mode: 0o440 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  }
  return { sha256, size: data.length };
}

/** Reads a kept file and confirms it still matches its hash. */
export async function readKept(agencyId: string, sha256: string): Promise<Buffer> {
  const data = await readFile(filePath(agencyId, sha256));
  if (sha256Of(data) !== sha256) throw new Error('The stored file no longer matches its fingerprint.');
  return data;
}
