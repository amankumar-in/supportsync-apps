// The plan's blank PDFs. They are the plan's documents, so they are not shipped with the product: each is fetched from
// the plan's own link the first time it is needed, checked against the fingerprint its field map was made for, and kept.
// A different fingerprint means the plan has posted a new edition: the form is held until its map is rebuilt.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../../db/client.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { formSets, type FormDef, type FormSet } from './maps.js';
import './tables.js';

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const memory = new Map<string, Buffer>();

async function fromPublisher(form: FormDef): Promise<Buffer> {
  const host = new URL(form.url).host;
  let response: Response;
  // Some publishers do not serve their files to software. That is respected: a person downloads the blank once and
  // adds it, and its fingerprint is checked against the mapped edition.
  const needed = () => new HttpError(409, 'blank_needed', `The blank for “${form.title}” could not be fetched from ${host}, which does not serve it to software. Download it from the publisher’s page and add it here once; its fingerprint is checked against the edition this form was mapped from.`);
  try { response = await fetch(form.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }); }
  catch { throw needed(); }
  if (!response.ok) throw needed();
  const bytes = Buffer.from(await response.arrayBuffer());
  // A challenge page or an error page is not the form.
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw needed();
  return bytes;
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
  throw conflict(`The blank for “${form.title}” is not in the local folder.`);
}

/** The blank PDF for a form, exactly as the plan published the edition the map was made for. */
export async function blank(set: FormSet, form: FormDef): Promise<Buffer> {
  const key = `${set.key}/${form.id}`;
  const held = memory.get(key);
  if (held) return held;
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
    throw conflict(`${set.plan} has posted a different edition of “${form.title}” than ${form.number || 'the one on record'}. The form is on hold until its field map is updated to the new edition; use the plan’s portal or the plan’s current PDF meanwhile.`);
  }
  await query(
    `insert into plan_form_blank (form_set, form_id, sha256, bytes, source) values ($1,$2,$3,$4,$5)
     on conflict (form_set, form_id) do update set sha256 = excluded.sha256, bytes = excluded.bytes, source = excluded.source, fetched_at = now()`,
    [set.key, form.id, found, bytes, source]);
  await query(
    `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256) values ($1,$2,true,$3)
     on conflict (form_set, form_id) do update set checked_at = now(), matches = true, found_sha256 = excluded.found_sha256, message = null`, [set.key, form.id, found]);
  memory.set(key, bytes);
  return bytes;
}

/** Blanks already kept, by "set/form". */
export async function storedBlanks(): Promise<Set<string>> {
  return new Set((await query<{ form_set: string; form_id: string }>(`select form_set, form_id from plan_form_blank where agency_id is null`)).map((r) => `${r.form_set}/${r.form_id}`));
}

/** Keeps a blank a person downloaded from the publisher, only if it is the edition the map was made for. */
export async function storeBlank(set: FormSet, form: FormDef, bytes: Buffer, by: string): Promise<void> {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw badRequest('That file is not a PDF.');
  const found = sha(bytes);
  if (found !== form.sha256) throw badRequest(`That file is not the edition this form was mapped from (${form.number || form.title}). Download the current blank from the publisher’s page without filling anything in. If the publisher has posted a new edition, the form stays on hold until its field map is updated.`);
  await query(
    `insert into plan_form_blank (form_set, form_id, sha256, bytes, source) values ($1,$2,$3,$4,$5)
     on conflict (form_set, form_id) do update set sha256 = excluded.sha256, bytes = excluded.bytes, source = excluded.source, fetched_at = now()`, [set.key, form.id, found, bytes, `added by ${by}`]);
  await query(
    `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256) values ($1,$2,true,$3)
     on conflict (form_set, form_id) do update set checked_at = now(), matches = true, found_sha256 = excluded.found_sha256, message = null`, [set.key, form.id, found]);
  memory.set(`${set.key}/${form.id}`, bytes);
}

/** Looks at the plan's links again and records whether each still serves the mapped edition. Run daily. */
export async function checkEditions(): Promise<{ checked: number; changed: string[] }> {
  const changed: string[] = [];
  let checked = 0;
  for (const set of formSets()) for (const form of set.forms) {
    let found: string | null = null; let message: string | null = null;
    try { found = sha(await fromPublisher(form)); } catch (e) { message = (e as Error).message; }
    const matches = found === form.sha256;
    if (found && !matches) { message = 'The plan’s current file is not the edition this form was mapped from.'; changed.push(`${set.key}/${form.id}`); }
    // A site that could not be reached says nothing about the edition, so the last known answer is kept.
    if (found) await query(
      `insert into plan_form_edition_check (form_set, form_id, matches, found_sha256, message) values ($1,$2,$3,$4,$5)
       on conflict (form_set, form_id) do update set checked_at = now(), matches = excluded.matches, found_sha256 = excluded.found_sha256, message = excluded.message`,
      [set.key, form.id, matches, found, message]);
    checked++;
  }
  return { checked, changed };
}

export const editionChecks = () => query<{ form_set: string; form_id: string; checked_at: Date; matches: boolean; message: string | null }>(`select form_set, form_id, checked_at, matches, message from plan_form_edition_check`);

/** For tests. */
export const forgetBlanks = () => memory.clear();
