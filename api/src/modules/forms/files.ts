// Files sent as answers where the person is not signed in to the staff app (their link, or the member website): the same type, size and count
// limits and safety check as any upload, filed on the member as a document linked to the completed form. Also reads a barcode out of a photo.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { allFields, tr, type FormDefinition } from '../clinical/forms-eval.js';
import { createDocument } from '../documents/files.js';
import { acceptedType, cleanName, keepBlob, type Received } from '../documents/storage.js';
import { systemCtx } from '../workflow/store.js';

const engine = async (path: string) => new Uint8Array(await readFile(createRequire(import.meta.url).resolve(path))).buffer;
/** A QR code of a private link, drawn here: the link never goes to an outside service. */
export async function qrCode(text: string): Promise<{ svg: string }> {
  const { prepareZXingModule, writeBarcode } = await import('zxing-wasm/writer');
  prepareZXingModule({ overrides: { wasmBinary: await engine('zxing-wasm/writer/zxing_writer.wasm') } });
  return { svg: (await writeBarcode(text, { format: 'QRCode', scale: 4 })).svg };
}

const CAPTURE: Record<string, RegExp> = { photo: /^image\//, audio: /^audio\/|^video\/(webm|mp4)/, video: /^video\// };

export async function storeAnswerFile(row: { id: string; agency_id: string; member_id: string }, def: FormDefinition, key: string, fileName: string, received: Received): Promise<{ id: string; name: string; size: number; type: string }> {
  const field = allFields(def).find((f) => f.key === key && f.type === 'file');
  if (!field) throw badRequest('This question does not take files.');
  const v = field.validation ?? {};
  const name = cleanName(fileName);
  const { mime, extension } = await acceptedType(row.agency_id, name, received.head);
  const label = tr(field.label, 'en');
  if (v.fileTypes?.length && !v.fileTypes.some((t) => t.replace('.', '').toLowerCase() === extension || (t.endsWith('/*') && mime.startsWith(t.slice(0, -1))))) throw badRequest(`${label}: upload one of these file types: ${v.fileTypes.join(', ')}.`);
  if (field.capture && !CAPTURE[field.capture]!.test(mime)) throw badRequest(`${label}: upload a ${field.capture}.`);
  if (v.maxFileMb && received.size > v.maxFileMb * 1024 * 1024) throw badRequest(`${label}: each file can be up to ${v.maxFileMb} MB.`);
  const [n] = await query<{ n: number }>(`select count(*)::int as n from doc_link where agency_id = $1 and object = 'form_response' and record_id = $2`, [row.agency_id, row.id]);
  // A removed file stays on record, so the cap on what a link can send is wider than what one question keeps.
  if (n!.n >= 40) throw badRequest('Too many files were sent with this form. Ask your care team for help.');
  const kept = await keepBlob(row.agency_id, received, mime, name);
  if (!kept.scan.clean) throw badRequest('This file did not pass the safety check, so it was not saved.');
  const ctx = await systemCtx(row.agency_id);
  const doc = await createDocument(ctx, { name, sha256: kept.sha256, size: kept.size, mime, memberId: row.member_id, source: 'member_app', description: `Sent by the member with a form (${label}). Not verified.`, links: [{ object: 'member', recordId: row.member_id }, { object: 'form_response', recordId: row.id }] });
  await audit({ agencyId: row.agency_id, userName: 'Member (form)', action: 'create', object: 'document', recordId: doc.id, recordLabel: name, summary: 'Sent with a form' });
  await query(`update o_form_response set updated_at = $3 where id = $1 and agency_id = $2`, [row.id, row.agency_id, now()]);
  return { id: doc.id, name: doc.name, size: kept.size, type: mime };
}

/** The words of a barcode or QR code in a photo. */
export async function readCode(image: Buffer): Promise<{ text: string | null }> {
  const [{ prepareZXingModule, readBarcodes }, sharp] = await Promise.all([import('zxing-wasm/reader'), import('sharp').then((m) => m.default)]);
  // The library would fetch its engine from the internet; ours is the copy installed with it.
  prepareZXingModule({ overrides: { wasmBinary: await engine('zxing-wasm/reader/zxing_reader.wasm') } });
  const picture = await sharp(image).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  const [found] = await readBarcodes(new Uint8Array(picture), { tryHarder: true, tryRotate: true, maxNumberOfSymbols: 1, textMode: 'Plain' });
  return { text: found?.text?.slice(0, 500) ?? null };
}
