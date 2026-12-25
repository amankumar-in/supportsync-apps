// Notices that a plan or the state published a new edition. A check is one plain request for the file, started by a person: no cookies, no sign-in, no second try, no way around a site that
// does not serve software. Whatever is not the plain file goes to a person. A changed file waits as a new edition and is used by nobody until its boxes are confirmed.
import { keepFile } from '../../../platform/kept-files.js';
import { query } from '../../../db/client.js';
import { dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict } from '../../../lib/errors.js';
import type { Operator } from '../../platform-console/access.js';
import { isPdf, sha256 } from './inventory.js';
import { log, template, type Template } from './store.js';
import { addTemplate, Details } from './work.js';

const LIMIT = 40 * 1024 * 1024; const BLOCKED = new Set([401, 403, 407, 429, 503]); const CHALLENGE = ['captcha', 'cf-challenge', 'just a moment', 'access denied', 'are you a robot', 'incapsula'];
export interface Answer { status: number; url: string; bytes: Buffer; type: string }
export type Fetcher = (url: string) => Promise<Answer>;
const plain: Fetcher = async (url) => {
  const r = await fetch(url, { redirect: 'follow', credentials: 'omit', headers: { 'user-agent': 'SupportSync-FormCheck/1.0', accept: 'application/pdf' }, signal: AbortSignal.timeout(30_000) }); const size = Number(r.headers.get('content-length') ?? 0); if (size > LIMIT) { await r.body?.cancel(); return { status: r.status, url: r.url, bytes: Buffer.alloc(LIMIT + 1), type: '' }; }
  const parts: Uint8Array[] = []; let n = 0; if (r.body) for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { parts.push(c); n += c.length; if (n > LIMIT) break; } return { status: r.status, url: r.url, bytes: Buffer.concat(parts), type: r.headers.get('content-type') ?? '' };
};
let fetcher = plain; /** For tests. */ export const setFetcher = (f: Fetcher | null) => { fetcher = f ?? plain; };

export type Found = 'unchanged' | 'found' | 'person_needed' | 'already_here';
/** Why this answer is not the plain file, or null. */
export function notTheFile(asked: string, a: Answer): string | null {
  if (BLOCKED.has(a.status)) return `The site blocks automated downloads (${a.status})`; if (new URL(asked).hostname !== new URL(a.url).hostname) return `The address leads to another site (${new URL(a.url).hostname})`; if (a.status !== 200) return `No file at the address (${a.status})`; if (!a.bytes.length) return 'The file is empty'; if (a.bytes.length > LIMIT) return 'The file is too large';
  const start = a.bytes.subarray(0, 4000).toString('latin1').toLowerCase(); if (!isPdf(a.bytes)) return CHALLENGE.some((c) => start.includes(c)) ? 'The site requires human verification' : 'No PDF at this address'; return null;
}
export async function check(o: Operator, id: string): Promise<{ found: Found; id: string | null; why: string | null }> {
  const t = await template(id); if (t.status !== 'active') throw conflict('Only a form in use is checked.'); if (t.watch !== 'automatic') throw conflict('Check this one manually: the publisher blocks automated downloads.'); if (!t.url?.startsWith('https://')) throw badRequest('Only a secure address (https) is checked.');
  // One request for each file a day, whoever asks.
  const [ran] = await query(`select 1 from pf_log where template_id = $1 and kind in ('unchanged', 'found', 'person_needed') and at > $2`, [id, new Date(now().getTime() - 20 * 3_600_000)]); if (ran) throw conflict('This file was already checked today.');
  let a: Answer; try { a = await fetcher(t.url); } catch { await log(id, o.user.name, 'person_needed', 'The site couldn’t be reached. Open it in a browser.'); return { found: 'person_needed', id: null, why: 'The site could not be reached' }; }
  const why = notTheFile(t.url, a); const facts = { address: t.url, final: a.url, status: a.status, size: a.bytes.length }; if (why) { await log(id, o.user.name, 'person_needed', `${why}. Open it in a browser to check.`, facts); return { found: 'person_needed', id: null, why }; } return take(o, t, a.bytes, 'automatic', facts);
}
/** The file a person saved in an ordinary browser. */
export const compareFile = async (o: Operator, id: string, bytes: Buffer) => { const t = await template(id); if (t.status !== 'active') throw conflict('Only a form in use is checked.'); if (!isPdf(bytes)) throw badRequest('That file is not a PDF.'); return take(o, t, bytes, 'person', { size: bytes.length }); };
async function take(o: Operator, t: Template, bytes: Buffer, how: 'automatic' | 'person', facts: Record<string, unknown>): Promise<{ found: Found; id: string | null; why: string | null }> {
  const hash = sha256(bytes); const day = dayIn(null, now()); await query(`update pf_template set visited_on = $2, visited_by_name = $3, linked = true where id = $1`, [t.id, day, o.user.name]); if (hash === t.sha256) { await query(`update pf_template set bytes = coalesce(bytes, $2), size = $3 where id = $1`, [t.id, await keepFile(null, bytes), bytes.length]); await log(t.id, o.user.name, 'unchanged', 'No change: this edition is current', { ...facts, sha256: hash }); return { found: 'unchanged', id: null, why: null }; }
  const [there] = await query<{ id: string }>(`select id from pf_template where set_key = $1 and form_key = $2 and sha256 = $3`, [t.set_key, t.form_key, hash]); if (there) return { found: 'already_here', id: there.id, why: null };
  const made = await addTemplate(o, Details.parse({ ...t, number: null, edition: null, provenance: null }), bytes, { replaces: t.id, how }); await log(t.id, o.user.name, 'found', 'File changed: saved as a new edition for review', { ...facts, sha256: hash, before: t.sha256, waiting: made.id }); return { found: 'found', id: made.id, why: null };
}
/** A person looked at the publisher's page and it still links this edition. */
export async function visited(o: Operator, id: string, linked: boolean): Promise<void> { const t = await template(id); await query(`update pf_template set visited_on = $2, visited_by_name = $3, linked = $4 where id = $1`, [id, dayIn(null, now()), o.user.name, linked]); await log(t.id, o.user.name, linked ? 'unchanged' : 'person_needed', linked ? 'The publisher’s page still links this edition' : 'The publisher’s page no longer links this edition'); }
/** Checks that the stored files are still the bytes that were stored. */
export async function verifyFiles(): Promise<{ checked: number; wrong: string[] }> {
  const wrong: string[] = []; let checked = 0; const ids = await query<{ id: string }>(`select id from pf_template where bytes is not null`);
  for (const { id } of ids) { const [t] = await query<{ bytes: Buffer; sha256: string; title: string }>(`select bytes, sha256, title from pf_template where id = $1`, [id]); checked++; if (!t || sha256(t.bytes) !== t.sha256 || !isPdf(t.bytes)) { wrong.push(id); await log(id, null, 'damaged', 'The stored file doesn’t match its hash. It won’t be used until someone reviews it.'); } } return { checked, wrong };
}
