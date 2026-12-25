// Files that belong to an agency lie on the disk sealed with its key (db/tags.ts), whichever module keeps them. Nobody reads or writes them in another way: a file read from its path
// comes out unreadable. A file that was kept before 2026-12-24 opens as it is, and is sealed in the background, a few at a time.
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../db/client.js';
import { keptFolder, keptPath, newFileId, referenceTo } from '../db/files.js';
import { NOBODY } from '../db/keyring.js';
import { inAgency } from '../db/scope.js';
import { fileSealer, isSealedFile, openFile, tagKeyReady } from '../db/tags.js';
import { env } from '../env.js';
import { endsAsking } from '../lib/ask-first.js';

const nameOf = (file: string) => path.basename(file);
/** The folders with an agency's files. Its own holds documents by their fingerprint, and the sealed staging area of a migration; `kept` those that a column names (`keepFile`). */
export const agencyFolders = (agencyId: string) => [...['', 'exchange', 'reports', 'messaging'].map((f) => path.join(path.resolve(env.UPLOAD_DIR), f, agencyId)), keptFolder(agencyId)];

/** Writes a sealed file beside its place and moves it there, so that a stop in the middle leaves the old one. A large source is read in pieces. */
export async function keepSealed(agencyId: string, file: string, source: Buffer | { from: string }, mode = 0o600): Promise<void> {
  endsAsking();
  await mkdir(path.dirname(file), { recursive: true }); const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`; const { head, cipher } = fileSealer(agencyId, nameOf(file)); const out = await open(tmp, 'wx', mode);
  try {
    await out.write(Buffer.concat([head, Buffer.alloc(16)])); let at = head.length + 16; const put = async (b: Buffer) => { if (b.length) { await out.write(b, 0, b.length, at); at += b.length; } };
    if (Buffer.isBuffer(source)) await put(cipher.update(source)); else for await (const piece of createReadStream(source.from)) await put(cipher.update(piece as Buffer));
    await put(cipher.final()); await out.write(cipher.getAuthTag(), 0, 16, head.length); await out.sync(); await out.close(); await rename(tmp, file);
  } catch (error) { await out.close().catch(() => undefined); await unlink(tmp).catch(() => undefined); throw error; }
}
/** Puts a file into the store and answers the reference that stands in its column (platform/file-columns.ts). Reading the column gives the file back as a Buffer. The file goes when its row does. Without an agency it belongs to everybody, such as a health plan's blank form. */
export async function keepFile(agencyId: string | null, data: Buffer): Promise<string> { const of = agencyId ?? NOBODY; const id = newFileId(); await keepSealed(of, keptPath(of, id), data); return referenceTo(of, '1', id); }
export const readSealed = async (agencyId: string, file: string): Promise<Buffer> => openFile(agencyId, nameOf(file), await readFile(file));

async function headOf(file: string): Promise<Buffer> { const f = await open(file, 'r'); try { const b = Buffer.alloc(64); const { bytesRead } = await f.read(b, 0, 64, 0); return b.subarray(0, bytesRead); } finally { await f.close(); } }
export async function* filesOf(agencyId: string): AsyncGenerator<string> {
  for (const [i, dir] of agencyFolders(agencyId).entries()) for (const e of await readdir(dir, { recursive: true, withFileTypes: true }).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; })) {
    // A migration's staging area seals its files itself (migration/files.ts).
    const file = path.join(e.parentPath, e.name); if (e.isFile() && !e.name.endsWith('.tmp') && !(i === 0 && path.relative(dir, file).startsWith(`staging${path.sep}`))) yield file;
  }
}
const done = new Set<string>();
/** Seals what still lies there in the clear. Answers how many were sealed; an agency without any left is not looked at again while the server runs. */
export async function sealOldFiles(most = 200): Promise<number> {
  if (!tagKeyReady()) return 0; let n = 0;
  for (const { id } of await query<{ id: string }>(`select id from agency order by created_at`)) if (!done.has(id)) await inAgency(id, async () => {
    for await (const file of filesOf(id)) {
      if (n >= most) return; const head = await headOf(file); if (isSealedFile(head) || KNOWN.some((m) => head.subarray(0, m.length).equals(m))) continue;
      await keepSealed(id, file, { from: file }, (await stat(file)).mode & 0o777); n += 1;
    }
    done.add(id);
  });
  return n;
}
/** Marks of a file that a module sealed in its own way before, and still opens. */
const KNOWN: Buffer[] = []; export const sealedAlready = (mark: Buffer) => { KNOWN.push(mark); };
