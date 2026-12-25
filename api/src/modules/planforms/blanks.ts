// The plan's blank PDFs. They are the plan's documents, so they are not shipped with the product: each is fetched from
// the plan's own link the first time it is needed, checked against the fingerprint its field map was made for, and kept.
// A different fingerprint means the plan has posted a new edition: the form is held until its map is rebuilt.
import { keepFile } from '../../platform/kept-files.js';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { query, queryAs } from '../../db/client.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { templateBytes } from './library/store.js';
import { type FormDef, type FormSet } from './maps.js';
import './tables.js';

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const memory = new Map<string, Buffer>();

async function fromPublisher(form: FormDef): Promise<Buffer> {
  const host = new URL(form.url).host;
  let response: Response;
  // Some publishers do not serve their files to software. That is respected: a person downloads the blank once and
  // adds it, and its fingerprint is checked against the mapped edition.
  const needed = () => new HttpError(409, 'blank_needed', `${form.title} doesn’t allow automatic download of the “${host}” blank form. Download it from the publisher’s page and upload it here once.`);
  try { response = await fetch(form.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }); }
  catch { throw needed(); }
  if (!response.ok) throw needed();
  const bytes = Buffer.from(await response.arrayBuffer());
  // A challenge page or an error page is not the form.
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw needed();
  return bytes;
}

/** Another public document of a plan (its reference guide), or null when the publisher does not give it to software. Where blanks come from a local folder, the publisher's site is not called. */
export async function fetchPublished(url: string): Promise<Buffer | null> {
  if (process.env.PLANFORM_BLANK_DIR) return null;
  try { const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }); const bytes = r.ok ? Buffer.from(await r.arrayBuffer()) : null; return bytes?.subarray(0, 5).toString('latin1') === '%PDF-' ? bytes : null; } catch { return null; }
}

/** A blank kept in a local folder (several folders separated by ":"): by the form's name, else any PDF there with the
 *  mapped fingerprint. Used where the publisher's site is not to be called, such as tests. */
async function fromFolders(dirs: string, form: FormDef): Promise<Buffer> {
  let named: Buffer | null = null;
  for (const dir of dirs.split(':').filter(Boolean)) {
    const direct = await readFile(path.join(dir, `${form.id}.pdf`)).catch(() => null);
    if (direct) { if (sha(direct) === form.sha256) return direct; named ??= direct; continue; }
    for (const name of (await readdir(dir).catch(() => [])).filter((n) => n.toLowerCase().endsWith('.pdf'))) {
      const bytes = await readFile(path.join(dir, name)).catch(() => null);
      if (bytes && sha(bytes) === form.sha256) return bytes;
    }
  }
  if (named) return named;
  throw conflict(`The blank form for “${form.title}” wasn’t found.`);
}

/** The blank PDF for a form, exactly as the plan published the edition the map was made for. */
export async function blank(set: FormSet, form: FormDef): Promise<Buffer> {
  const key = form.sha256;
  const held = memory.get(key);
  if (held) return held;
  // Kept in the form library, for every edition that was ever put in use.
  const library = await templateBytes(form.sha256);
  if (library && sha(library) === form.sha256) { memory.set(key, library); return library; }
  const [row] = await query<{ bytes: Buffer; sha256: string }>(`select bytes, sha256 from plan_form_blank where form_set = $1 and form_id = $2`, [set.key, form.id]);
  if (row && row.sha256 === form.sha256) { memory.set(key, row.bytes); return row.bytes; }
  let bytes: Buffer; let source: string;
  const dir = process.env.PLANFORM_BLANK_DIR;
  if (dir) { bytes = await fromFolders(dir, form); source = 'local folder'; }
  else { bytes = await fromPublisher(form); source = form.url; }
  const found = sha(bytes);
  if (found !== form.sha256) {
    await query(
      `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256, message) values ($1,$2,false,$3,$4)
       on conflict (form_set, form_id) do update set checked_at = now(), matches = false, found_sha256 = excluded.found_sha256, message = excluded.message`,
      [set.key, form.id, found, 'The plan’s current file is not the edition this form was mapped from.']);
    throw conflict(`${set.plan} posted a new edition of “${form.title}” (not ${form.number || 'the one on record'}). The form is on hold until its field map is updated. Meanwhile, use the plan’s portal or current PDF.`);
  }
  await queryAs('controls', // A blank of the publisher is kept once for all agencies: a row without an agency is written only this way.
    `insert into plan_form_blank (form_set, form_id, sha256, bytes, source) values ($1,$2,$3,$4,$5)
     on conflict (form_set, form_id) do update set sha256 = excluded.sha256, bytes = excluded.bytes, source = excluded.source, fetched_at = now()`,
    [set.key, form.id, found, await keepFile(null, bytes), source]);
  await query(
    `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256) values ($1,$2,true,$3)
     on conflict (form_set, form_id) do update set checked_at = now(), matches = true, found_sha256 = excluded.found_sha256, message = null`, [set.key, form.id, found]);
  memory.set(key, bytes);
  return bytes;
}

/** The fingerprints of the blanks already kept. */
export async function storedBlanks(): Promise<Set<string>> {
  return new Set((await query<{ sha256: string }>(`select sha256 from plan_form_blank where agency_id is null union select sha256 from pf_template where bytes is not null`)).map((r) => r.sha256));
}

/** Keeps a blank a person downloaded from the publisher, only if it is the edition the map was made for. */
export async function storeBlank(set: FormSet, form: FormDef, bytes: Buffer, by: string): Promise<void> {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('That file is not a PDF.');
  const found = sha(bytes);
  if (found !== form.sha256) throw badRequest(`That file is not the edition this form was mapped from (${form.number || form.title}). Download the current blank from the publisher’s page without filling anything in. If the publisher has posted a new edition, the form stays on hold until its field map is updated.`);
  await queryAs('controls', // A blank of the publisher is kept once for all agencies: a row without an agency is written only this way.
    `insert into plan_form_blank (form_set, form_id, sha256, bytes, source) values ($1,$2,$3,$4,$5)
     on conflict (form_set, form_id) do update set sha256 = excluded.sha256, bytes = excluded.bytes, source = excluded.source, fetched_at = now()`, [set.key, form.id, found, await keepFile(null, bytes), `added by ${by}`]);
  await query(
    `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256) values ($1,$2,true,$3)
     on conflict (form_set, form_id) do update set checked_at = now(), matches = true, found_sha256 = excluded.found_sha256, message = null`, [set.key, form.id, found]);
  memory.set(form.sha256, bytes);
}

export const editionChecks = () => query<{ form_set: string; form_id: string; checked_at: Date; matches: boolean; message: string | null }>(`select form_set, form_id, checked_at, matches, message from plan_form_edition_check`);

/** For tests. */
export const forgetBlanks = () => memory.clear();
