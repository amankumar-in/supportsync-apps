// No file is kept in the database. Its contents lie in the file store, sealed like every other file (db/tags.ts), and the column holds only a reference to them:
//   {{sealed1:<agency>:<version of the key>:f<kind>:<id of the file>:<mark>}}
// The mark is made with the agency's key, so that nobody can write a reference to a file of somebody else into a text. A question that asks for the column gets the contents, the same way as it
// gets the words of a sealed value, so that whoever may read the row reads the file and nobody else does. How a module keeps one: `keepFile` in platform/kept-files.ts, or `file: true` on a field.
//  - f0: a text that is a file (a claim file, a table to download). f1: anything else, which arrives as a Buffer. f2: a picture or other file inside a larger value (`data:...;base64,...`); `query`
//    takes it out by itself, whoever writes it, because such a value comes from many places (a form with a picture, a message with a drawing).
// Precedent: what PostgreSQL and AWS recommend for large objects, a reference in the row and the object in a store.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, utimesSync, writeSync } from 'node:fs';
import path from 'node:path';
import { env } from '../env.js';
import { HttpError } from '../lib/errors.js';
import { keyOfVersion, NOBODY, sealingKeyOf } from './keyring.js';
import { KeyMissing, openFile, sealFile } from './tags.js';

/** What a reference leads to: a text, bytes, or a file that was taken out of a larger value. */
export type Kept = '0' | '1' | '2';
const REFERENCE = /\{\{sealed1:([0-9a-f-]{36}):(\d{1,9}):f([012]):([0-9a-f]{32}):([0-9a-f]{64})\}\}/gi;
const WHOLE = new RegExp(`^${REFERENCE.source}$`, 'i');
const SOME = /:f[012]:[0-9a-f]{32}:/i;
export const hasFile = (value: string): boolean => SOME.test(value);
/** What such a reference looks like for the database. `$1` of `regexp_matches` is the ID of the file. */
export const REFERENCE_SQL = String.raw`\{\{sealed1:[0-9a-f-]{36}:[0-9]{1,9}:f[012]:([0-9a-f]{32}):[0-9a-f]{64}\}\}`;

/** The folder of an agency's files that belong to a row, or of those that belong to no agency (`NOBODY`). */
export const keptFolder = (agencyId: string): string => path.join(keptRoot(), agencyId.toLowerCase());
/** Inside the upload folder, unless KEPT_DIR names another place on a volume that lasts as long as the database. */
export const keptRoot = (): string => path.resolve(process.env.KEPT_DIR?.trim() || path.join(env.UPLOAD_DIR, 'kept'));
export const keptPath = (agencyId: string, id: string): string => path.join(keptFolder(agencyId), id.slice(0, 2), id);
const keyFor = (agencyId: string, version: number): Buffer => { const k = keyOfVersion(agencyId, version); if (!k) throw new KeyMissing(agencyId, version); return k.subarray(32); };
const markOf = (key: Buffer, agencyId: string, kind: string, id: string) => createHmac('sha256', key).update(`file:${agencyId.toLowerCase()}:f${kind}:${id}`).digest('hex');
const current = (agencyId: string) => { const k = sealingKeyOf(agencyId); if (!k) throw new Error('The key for protected files is not at hand, so this file is not saved'); return k; };
/** The reference to a file that lies in the store. */
export function referenceTo(agencyId: string, kind: Kept, id: string): string { const { version, key } = current(agencyId); return `{{sealed1:${agencyId.toLowerCase()}:${version}:f${kind}:${id}:${markOf(key.subarray(32), agencyId, kind, id)}}}`; }
export const newFileId = (): string => randomBytes(16).toString('hex');

/** A picture inside a larger value is kept once for an agency: what is saved again and again, such as a form with a picture, makes no second file. The file of a column belongs to that one row. */
const idOf = (agencyId: string, data: Buffer): string => createHmac('sha256', keyFor(agencyId, current(agencyId).version)).update(data).digest('hex').slice(0, 32);
function put(agencyId: string, data: Buffer, id = idOf(agencyId, data)): string {
  const file = keptPath(agencyId, id); const at = new Date();
  // It is there already: marked as used now, so that the nightly clearing leaves it (platform/file-sweep.ts).
  try { utimesSync(file, at, at); return id; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`; const out = openSync(tmp, 'wx', 0o600);
  try { const sealed = sealFile(agencyId, id, data); for (let n = 0; n < sealed.length;) n += writeSync(out, sealed, n); fsyncSync(out); } catch (error) { closeSync(out); unlinkSync(tmp); throw error; }
  closeSync(out); renameSync(tmp, file); return id;
}
/** Puts a text into the file store and answers what stands in the column for it. Nothing stays nothing. */
export const textFile = <T extends string | null | undefined>(agencyId: string, text: T): T | string => (text === null || text === undefined || text === '' || WHOLE.test(text) ? text : referenceTo(agencyId, '0', put(agencyId, Buffer.from(text, 'utf8'), newFileId())));

/** Files that go out with a message, in the form in which the list is stored. */
export const attachedFiles = <T extends { content: string }>(agencyId: string, files: T[] | null | undefined): T[] => (files ?? []).map((f) => ({ ...f, content: textFile(agencyId, f.content) }));

/** The file is not where it was put. The row is never answered without it, because a save would then write the gap back. */
export class FileMissing extends HttpError { constructor(readonly agency: string, readonly file: string) { super(404, 'file_missing', 'This file is no longer in the file store. Ask SupportSync support to restore it.'); } }
// A list or a page that only shows records stands without a lost file and says which row lost it (`showingGaps`). Everything else is refused, so that nothing
// is sent, filed or saved with a gap in it. The answers of the database are read away from the work that asked, so the reading leaves a mark and `withGaps` decides.
const GAP = '\u0001file-missing\u0001';
const shows = new AsyncLocalStorage<boolean>();
export const showingGaps = <T>(work: () => Promise<T>): Promise<T> => shows.run(true, work);
let answering = 0; let lost = 0; let last = { agency: '', id: '' };
export const lostFiles = (): number => lost;
export function readingAnswers<T>(work: () => T): T { answering += 1; try { return work(); } finally { answering -= 1; } }
const isGap = (v: unknown) => (typeof v === 'string' ? v.includes(GAP) : Buffer.isBuffer(v) ? v.length === GAP.length && v.toString('utf8') === GAP : Boolean(v) && typeof v === 'object' && !(v instanceof Date) && JSON.stringify(v).includes('file-missing'));
/** The rows of an answer during whose reading a file was not there. */
export function withGaps<T>(rows: T[]): T[] {
  for (const row of rows as Array<Record<string, unknown>>) for (const [key, value] of Object.entries(row)) {
    if (!isGap(value)) continue;
    if (!shows.getStore()) throw new FileMissing(last.agency, last.id);
    row[key] = null; row._file_missing = true;
  }
  return rows;
}
function read(agencyId: string, id: string): Buffer {
  let data: Buffer; try { data = readFileSync(keptPath(agencyId, id)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; console.error('A kept file is missing', { agency: agencyId, file: id }); if (!answering) throw new FileMissing(agencyId, id); lost += 1; last = { agency: agencyId, id }; return Buffer.from(GAP); }
  return openFile(agencyId, id, data);
}
export interface Reference { agency: string; version: number; kind: Kept; id: string }
function checked(agency: string, version: string, kind: string, id: string, mark: string): Reference | null {
  const is = Buffer.from(markOf(keyFor(agency, Number(version)), agency, kind, id.toLowerCase()), 'hex'); return timingSafeEqual(is, Buffer.from(mark, 'hex')) ? { agency: agency.toLowerCase(), version: Number(version), kind: kind as Kept, id: id.toLowerCase() } : null;
}
/** The reference that a stored value is, or nothing when it is something else. */
export function referenceIn(value: string): Reference | null { const m = WHOLE.exec(value); return m ? checked(m[1]!, m[2]!, m[3]!, m[4]!, m[5]!) : null; }
/** What a column holds that is one reference and nothing else: the file, or nothing when the value is something else. */
export function fileIn(value: string): string | Buffer | null { const r = referenceIn(value); if (!r) return null; const data = read(r.agency, r.id); return r.kind === '1' ? data : data.toString('utf8'); }
/** A longer text with every file put back in its place. A reference that somebody made up stays what it is and opens nothing. */
export const withFiles = (value: string): string => (SOME.test(value) ? value.replace(REFERENCE, (all, ...m: string[]) => { const r = checked(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!); return r && r.kind !== '1' ? read(r.agency, r.id).toString('utf8') : all; }) : value);
/** Every reference in a stored text, and what stands there instead; null leaves it. For work on the store itself (platform/replace-keys.ts, platform/file-sweep.ts). */
export const referencesIn = (stored: string, again: (r: Reference) => string | null): string => (SOME.test(stored) ? stored.replace(REFERENCE, (all, ...m: string[]) => { const r = checked(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!); return r ? again(r) ?? all : all; }) : stored);

// ----- Files inside a larger value -----
/** A file written out in letters, as a browser gives a picture that somebody dropped into a text. */
const WRITTEN = /data:[a-z]+\/[a-z0-9.+-]+(?:;[a-z0-9._=+-]+)*;base64,[a-z0-9+/]{16,}={0,2}/gi;
export const holdsFile = (text: string): boolean => text.includes(';base64,') && text.search(WRITTEN) >= 0;
/** Whether a text is a file or has one in it, however it was written there. For an answer that is kept as it was given. */
export const looksLikeFile = (text: string): boolean => holdsFile(text) || /[a-z0-9+/]{400,}/i.test(text) || /(^|")(ISA[*|~^]|BEGIN:V|%PDF-|MSH\||<\?xml)/.test(text);
/** The same text with a word where a file stood, for a place that may keep none. */
export const withoutFiles = (text: string): string => text.replace(WRITTEN, '(file)');
/** Takes the files out of a text: each goes into the store, and its reference stands in its place. */
export function filesOut(agencyId: string | null, text: string): string { return text.includes(';base64,') ? text.replace(WRITTEN, (all) => referenceTo(agencyId ?? NOBODY, '2', put(agencyId ?? NOBODY, Buffer.from(all, 'utf8')))) : text; }
/** The same for anything that is given to a question as a value. What holds no file is given on as it is. */
export function filesOutOf(agencyId: string | null, value: unknown): unknown {
  if (typeof value === 'string') return filesOut(agencyId, value); if (!value || typeof value !== 'object' || Buffer.isBuffer(value) || value instanceof Date) return value;
  if (Array.isArray(value)) { let same = true; const out = value.map((v: unknown) => { const n = filesOutOf(agencyId, v); if (n !== v) same = false; return n; }); return same ? value : out; }
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  let same = true; const out = Object.fromEntries(Object.entries(value).map(([k, v]) => { const n = filesOutOf(agencyId, v); if (n !== v) same = false; return [k, n]; })); return same ? value : out;
}
