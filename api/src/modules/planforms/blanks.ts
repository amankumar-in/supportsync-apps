// The plan's blank PDFs. They are the plan's documents, so they are not shipped with the product: each is fetched from
// the plan's own link the first time it is needed, checked against the fingerprint its field map was made for, and kept.
// A different fingerprint means the plan has posted a new edition: the form is held until its map is rebuilt.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../../db/client.js';
import { conflict } from '../../lib/errors.js';
import { formSets, type FormDef, type FormSet } from './maps.js';
import './tables.js';

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const memory = new Map<string, Buffer>();

async function fromPublisher(form: FormDef): Promise<Buffer> {
  const host = new URL(form.url).host;
  let response: Response;
  try { response = await fetch(form.url, { redirect: 'follow', signal: AbortSignal.timeout(30_000) }); }
  catch { throw conflict(`The blank form could not be fetched from ${host}. Check the connection and try again.`); }
  if (!response.ok) throw conflict(`The plan’s site answered ${response.status} for this form. The plan may have moved or replaced it.`);
  return Buffer.from(await response.arrayBuffer());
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
  if (dir) { bytes = await readFile(path.join(dir, `${form.id}.pdf`)); source = 'local folder'; }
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
