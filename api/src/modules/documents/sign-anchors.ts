// The daily copies of each agency's newest signing trail hash, kept outside the database (FORM-225): one small file per day that is
// written once and never opened for writing again. ANCHOR_DIR puts them on storage of their own, best one that itself refuses changes.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../env.js';

export interface Anchor { agencyId: string; day: string; hash: string; events: number; at: string }
const folder = (agencyId: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(agencyId)) throw new Error('Not an agency.');
  return path.join(path.resolve(process.env.ANCHOR_DIR?.trim() || path.join(env.UPLOAD_DIR, 'anchors')), agencyId);
};
/** A day that is already kept stays as it is. */
export async function keepAnchor(a: Anchor): Promise<void> {
  const at = folder(a.agencyId); await mkdir(at, { recursive: true });
  await writeFile(path.join(at, `${a.day}.json`), `${JSON.stringify(a)}\n`, { flag: 'wx', mode: 0o444 }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e; });
}
/** Every copy on file. One that cannot be read counts as changed. */
export async function keptAnchors(agencyId: string): Promise<Array<{ day: string; hash: string }>> {
  const at = folder(agencyId); const names = await readdir(at).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return [] as string[]; throw e; });
  return Promise.all(names.filter((n) => n.endsWith('.json')).sort().map(async (n) => {
    const day = n.slice(0, -5); const kept = await readFile(path.join(at, n), 'utf8').then((v) => JSON.parse(v) as Anchor, () => null);
    return { day, hash: kept?.day === day ? kept.hash : '' };
  }));
}
