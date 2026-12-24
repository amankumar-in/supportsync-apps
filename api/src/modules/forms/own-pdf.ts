// The agency's own PDF with the answers of a completed form in it: in the PDF's own boxes by name, or at the places somebody chose on its pages.
// A signature is drawn only where that person signed: members, helpers and people outside sign on this very PDF through the signing engine
// (`signaturePlaces`), and staff once their signature is on the response. Precedent: Jotform (PDF editor, map fields to an uploaded PDF).
import { count } from '../../lib/words.js';
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFRadioGroup, PDFTextField, StandardFonts, rgb, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { query } from '../../db/client.js';
import { drawLine, linesFor } from '../../lib/any-script.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { allFields, isEmpty, isSignature, otherKey, tr, type FormDefinition, type FormField, type PrintPayload } from '../clinical/forms-eval.js';
import { printResponse } from '../clinical/forms.js';
import { getDocument } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { rulesOf, type PdfMap } from './rules.js';

/** What the product knows without a question. The words are the labels of the printed page's header. */
export const KNOWN = { '@member': 'Member', '@dob': 'Date of birth', '@cin': 'Medi-Cal ID (CIN)', '@date': 'Date given', '@number': 'Form number', '@agency': 'Agency', '@staff': 'Signed by', '@staff_date': 'Date signed by staff' } as const;
type Place = PdfMap['fields'][number];
const INK = rgb(0.08, 0.1, 0.2);

export async function definitionOf(agencyId: string, response: Record<string, unknown>): Promise<FormDefinition | null> {
  const [v] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and form_id = $2 and (id = $3 or version = $4) order by (id = $3) desc limit 1`, [agencyId, response.form_id, response.form_version_id ?? null, response.version]);
  return v?.definition ?? null;
}

/** The PDF can take what the map asks of it: the pages exist and stand upright, the boxes are there, and the questions are on the form. */
export async function checkMap(ctx: Ctx, map: PdfMap, defs: Array<FormDefinition | null | undefined>): Promise<void> {
  const source = await getDocument(ctx, map.documentId);
  if (source.mime !== 'application/pdf') throw badRequest('Choose a PDF.');
  if (source.member_id || source.sensitive) throw badRequest('This file belongs to a member. Choose an empty form from the agency’s own files.');
  let doc: PDFDocument;
  try { doc = await PDFDocument.load(await readBlob(ctx.agency.id, source.sha256)); } catch { throw badRequest('This PDF could not be read. It may be protected with a password. Save it without one and choose it again.'); }
  const pages = doc.getPages(); const form = doc.getForm();
  const known = new Set([...Object.keys(KNOWN), ...defs.flatMap((d) => (d ? allFields(d).map((f) => f.key) : []))]);
  for (const to of map.fields) {
    if (!known.has(to.field)) throw badRequest(`The question “${to.field}” is no longer on this form. Remove its box from the PDF.`);
    if (to.control) { if (!form.getFieldMaybe(to.control)) throw badRequest(`This PDF has no box named “${to.control}”.`); continue; }
    if (to.page === undefined) throw badRequest('Choose where each answer goes on the PDF.');
    if (to.page > pages.length) throw badRequest(`This PDF has ${count(pages.length, 'page')}. Remove the boxes on page ${to.page}.`);
    if (pages[to.page - 1]!.getRotation().angle % 360) throw badRequest(`Page ${to.page} of this PDF is stored sideways. Save the PDF with upright pages and choose it again.`);
  }
}

/** Where the people other than staff sign, when each of them has a place on the PDF. Null when one has none: then the form is signed on the page with all answers. */
export function signaturePlaces(map: PdfMap | null | undefined, asked: FormField[]): Array<Place & { type: 'signature' | 'initials' | 'date'; signer: string }> | null {
  if (!map || !asked.length) return null;
  const places = asked.map((f) => ({ f, at: map.fields.filter((p) => p.field === f.key && p.page !== undefined) }));
  if (places.some((p) => !p.at.length)) return null;
  return places.flatMap(({ f, at }) => at.map((p) => ({ ...p, type: p.option === 'date' ? 'date' as const : f.type === 'initials' ? 'initials' as const : 'signature' as const, signer: f.signer ?? 'member' })));
}

const fits = (value: string, font: PDFFont, w: number, h: number, wanted: number) => {
  for (let size = wanted; size >= 6; size -= 0.5) { const lines = linesFor(value, font, size, w); if (lines.length * size * 1.18 <= Math.max(h, size * 1.18)) return { size, lines }; }
  return null;
};

function tick(page: PDFPage, x: number, y: number, w: number, h: number): void {
  const s = Math.min(w, h); const left = x + (w - s) / 2; const low = y + (h - s) / 2;
  for (const [a, b] of [[[0.2, 0.2], [0.8, 0.8]], [[0.2, 0.8], [0.8, 0.2]]] as const) page.drawLine({ start: { x: left + s * a[0], y: low + s * a[1] }, end: { x: left + s * b[0], y: low + s * b[1] }, thickness: Math.max(1, s * 0.1), color: INK });
}

const day = (iso: string | null, zone: string) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: zone, month: '2-digit', day: '2-digit', year: 'numeric' }).format(new Date(iso)) : '');

async function fill(ctx: Ctx, map: PdfMap, def: FormDefinition, answers: Record<string, unknown>, payload: PrintPayload): Promise<Uint8Array> {
  const source = await getDocument(ctx, map.documentId, { viaRecord: true });
  const doc = await PDFDocument.load(await readBlob(ctx.agency.id, source.sha256));
  const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold); const script = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const rows = new Map(payload.pages.flatMap((p) => p.sections.flatMap((s) => s.rows.map((r) => [r.key, r] as const))));
  const fields = new Map(allFields(def).map((f) => [f.key, f])); const signed = payload.signatures[0];
  const about = (label: string) => payload.header.find((x) => x.label === label)?.value ?? '';
  const over: Array<{ label: string; value: string }> = [];
  const write = (page: PDFPage, to: Place, value: string, label: string, face = font) => {
    const { width, height } = page.getSize(); const x = (to.x ?? 0) * width; const w = (to.w ?? 0.4) * width; const h = (to.h ?? 0.03) * height; const top = height - (to.y ?? 0) * height;
    let put = fits(value, face, w - 4, h, to.size ?? 11);
    // Nothing is cut off without a word: what does not fit stands in full on a page at the end, and the box says so.
    if (!put) { over.push({ label, value }); put = fits('See the last page', face, w - 4, h, 9) ?? { size: 6, lines: ['See the last page'] }; }
    const { size, lines } = put; const tall = lines.length * size * 1.18; const start = lines.length === 1 ? top - (h - size) / 2 - size * 0.8 : top - Math.min(2, Math.max(0, (h - tall) / 2)) - size;
    lines.forEach((line, i) => drawLine(page, line, { x: x + 2, y: start - i * size * 1.18, size, font: face, color: INK, width: w }));
  };
  const chosen = (f: FormField, option: string) => {
    if (rows.get(f.key)?.value === 'Restricted' && f.sensitive) return false;
    const a = answers[f.key]; if (isEmpty(a)) return false;
    if (f.type === 'yes_no') return (['yes', 'true', 'y'].includes(String(a).toLowerCase()) ? 'yes' : 'no') === option;
    return Array.isArray(a) ? a.map(String).includes(option) : String(a) === option;
  };
  for (const to of map.fields) {
    const page = to.page === undefined ? undefined : doc.getPages()[to.page - 1];
    if (to.field.startsWith('@')) {
      const value = to.field === '@staff' ? [signed?.name, signed?.credentials].filter(Boolean).join(', ') : to.field === '@staff_date' ? day(signed?.signedAt ?? null, ctx.agency.timezone) : about(KNOWN[to.field as keyof typeof KNOWN] ?? '');
      if (page && value) write(page, to, value, KNOWN[to.field as keyof typeof KNOWN]);
      continue;
    }
    const f = fields.get(to.field); const row = rows.get(to.field); if (!f || !row) continue;
    if (isSignature(f) || f.type === 'initials') {
      // Everybody but staff signs on the page itself, in the signing record.
      if (f.signer !== 'staff' || !signed || !page) continue;
      write(page, { ...to, size: 16 }, to.option === 'date' ? day(signed.signedAt, ctx.agency.timezone) : f.type === 'initials' ? signed.name.split(/\s+/).map((n) => n[0]).join('') : signed.name, '', to.option === 'date' ? font : script);
      continue;
    }
    if (to.control) {
      const box = doc.getForm().getFieldMaybe(to.control);
      if (box instanceof PDFCheckBox) { if (to.option ? chosen(f, to.option) : ['Yes', 'Accepted'].includes(row.value) || chosen(f, 'yes')) box.check(); }
      else if (box instanceof PDFRadioGroup || box instanceof PDFDropdown) { const a = String(answers[f.key] ?? ''); const said = box.getOptions().find((o) => o === a || o === row.value); if (said && row.value !== 'Restricted') box.select(said); }
      else if (box instanceof PDFTextField && row.value) {
        // The box is written on the page as words, in any script; the PDF's own fonts know Western letters only.
        const at = box.acroField.getWidgets()[0]; const rect = at?.getRectangle(); const on = at && (doc.getPages().find((p) => p.ref === at.P()) ?? doc.getPages()[0]);
        const western = /^[\n\x20-\x7e¡-ÿ“”‘’–—…•]*$/.test(row.value);
        if (western && (!box.getMaxLength() || row.value.length <= box.getMaxLength()!)) { if (row.value.includes('\n')) box.enableMultiline(); box.setText(row.value); }
        else if (rect && on) { const { width, height } = on.getSize(); write(on, { field: to.field, x: rect.x / width, y: (height - rect.y - rect.height) / height, w: rect.width / width, h: rect.height / height }, row.value, row.label); }
      }
      continue;
    }
    if (!page) continue;
    if (to.option) { if (chosen(f, to.option)) { const { width, height } = page.getSize(); const h = (to.h ?? 0.02) * height; tick(page, (to.x ?? 0) * width, height - (to.y ?? 0) * height - h, (to.w ?? 0.02) * width, h); } continue; }
    if (row.value) write(page, to, row.value, row.label);
  }
  if (over.length || payload.amendments.length) {
    let page = doc.addPage([612, 792]); let y = 738;
    const line = (text: string, size: number, face: PDFFont) => { for (const l of linesFor(text, face, size, 504)) { if (y < 60) { page = doc.addPage([612, 792]); y = 738; } drawLine(page, l, { x: 54, y, size, font: face, color: INK, bold: face === bold, width: 504 }); y -= size * 1.35; } };
    if (over.length) { line('Answers that did not fit in their boxes', 13, bold); y -= 8; }
    for (const o of over) { line(o.label, 10, bold); line(o.value, 10, font); y -= 8; }
    if (payload.amendments.length) { line('Amendments', 13, bold); y -= 8; }
    for (const a of payload.amendments) { line(`${a.by}, ${day(a.at, ctx.agency.timezone)}: ${a.reason}`, 10, bold); line(a.text, 10, font); y -= 8; }
  }
  // The answers become part of the page: a box that could still be typed in would let anybody change what was answered.
  if (doc.getForm().getFields().length) { doc.getForm().updateFieldAppearances(font); doc.getForm().flatten(); }
  return doc.save();
}

/** The filled PDF of one response, or null when its form has no PDF of its own. */
export async function filledPdf(ctx: Ctx, responseId: string): Promise<{ bytes: Uint8Array; map: PdfMap; def: FormDefinition; sensitive: boolean } | null> {
  const response = await getRecord(ctx, 'form_response', responseId, { system: true });
  const map = rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).pdf;
  if (!map?.fields.length) return null;
  const def = await definitionOf(ctx.agency.id, response); if (!def) return null;
  const payload = await printResponse(ctx, responseId); const answers = (response.answers ?? {}) as Record<string, unknown>;
  const placed = new Set(map.fields.map((f) => f.field));
  return { bytes: await fill(ctx, map, def, answers, payload), map, def, sensitive: allFields(def).some((f) => f.sensitive && placed.has(f.key) && !isEmpty(answers[f.key] ?? answers[otherKey(f.key)])) };
}

/** The PDF with a made-up answer in every place, to look at before anybody uses it. */
export async function samplePdf(ctx: Ctx, map: PdfMap, def: FormDefinition): Promise<Uint8Array> {
  await checkMap(ctx, map, [def]);
  const answers: Record<string, unknown> = {}; const shown: Record<string, string> = {};
  for (const f of allFields(def)) {
    const first = f.options?.[0];
    if (f.type === 'yes_no') { answers[f.key] = 'yes'; shown[f.key] = 'Yes'; } else if (first) { answers[f.key] = f.type === 'multi_choice' ? [first.value] : first.value; shown[f.key] = tr(first.label, 'en'); }
    else shown[f.key] = f.type === 'date' ? 'Jan 15, 1980' : ['number', 'currency', 'calculated', 'score'].includes(f.type) ? '12' : f.type === 'phone' ? '(805) 555-0100' : f.type === 'long_text' ? 'Sample answer. This is how a longer answer is written in this box, on as many lines as it has room for.' : 'Sample answer';
    if (answers[f.key] === undefined) answers[f.key] = shown[f.key];
  }
  const payload = {
    title: tr(def.title, 'en'), header: Object.entries({ Member: 'Sample Member', 'Date of birth': 'Jan 15, 1980', 'Medi-Cal ID (CIN)': '90000000A', 'Date given': 'Dec 1, 2026', 'Form number': 'FR-1001', Agency: ctx.agency.name }).map(([label, value]) => ({ label, value })),
    pages: [{ title: '', sections: [{ title: '', description: '', rows: allFields(def).map((f) => ({ key: f.key, number: null, label: tr(f.label, 'en'), value: shown[f.key]!, note: '', kind: f.type })) }] }],
    amendments: [], signatures: [{ role: 'Signed by', name: 'Sample Staff', credentials: null, signedAt: '2026-12-01T18:00:00Z' }],
  } as unknown as PrintPayload;
  return fill(ctx, map, def, answers, payload);
}
