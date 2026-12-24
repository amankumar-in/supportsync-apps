// Page work for signing: several files become one, a signer who may see only some of them gets only those pages, and fields can be
// placed where the PDF already has words or boxes. pdf.ts draws; this file only joins, cuts and looks.
import { keepTags, saveTagged } from '../../lib/tagged-pdf.js';
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFRadioGroup, PDFSignature, PDFTextField } from '@cantoo/pdf-lib';
import { getDocumentProxy } from 'unpdf';
import { badRequest } from '../../lib/errors.js';

export interface Part { document_id: string; name: string; from: number; to: number }
export interface Box { page: number; x: number; y: number; w: number; h: number }

const load = (bytes: Uint8Array | Buffer) => PDFDocument.load(bytes).catch(() => { throw badRequest('One of the files could not be read as a PDF.'); });

export async function joinPdfs(files: Array<{ bytes: Uint8Array | Buffer; id: string; name: string }>): Promise<{ bytes: Uint8Array; parts: Part[] }> {
  const out = await PDFDocument.create(); const parts: Part[] = [];
  for (const file of files) {
    const source = await load(file.bytes); keepTags(source); const pages = await out.copyPages(source, source.getPageIndices());
    parts.push({ document_id: file.id, name: file.name, from: out.getPageCount() + 1, to: out.getPageCount() + pages.length });
    for (const page of pages) out.addPage(page);
  }
  out.setProducer('SupportSync');
  return { bytes: await saveTagged(out), parts };
}

/** The page numbers (from 1) a signer may see: all of them, or those of their documents. `total` includes pages added later (the certificate). */
export function pagesSeen(parts: Part[] | null, sees: number[] | null, total: number): number[] {
  const all = Array.from({ length: total }, (_, i) => i + 1);
  if (!parts?.length || !sees?.length) return all;
  const signedEnd = Math.max(...parts.map((p) => p.to));
  return all.filter((n) => n > signedEnd || sees.some((i) => parts[i] && n >= parts[i]!.from && n <= parts[i]!.to));
}
export async function onlyPages(bytes: Uint8Array | Buffer, pages: number[]): Promise<Buffer> {
  const source = await load(bytes);
  if (pages.length === source.getPageCount()) return Buffer.from(bytes);
  keepTags(source); const out = await PDFDocument.create();
  for (const page of await out.copyPages(source, pages.map((n) => n - 1))) out.addPage(page);
  return Buffer.from(await saveTagged(out));
}

/** Where a word or phrase stands on the pages ("anchor text"). The box starts just after the words, on the same line. */
export async function findText(bytes: Uint8Array | Buffer, anchor: string): Promise<Box[]> {
  const wanted = anchor.trim().toLowerCase(); if (wanted.length < 2) throw badRequest('Anchor text needs at least two characters.');
  const pdf = await getDocumentProxy(new Uint8Array(bytes)); const found: Box[] = [];
  for (let n = 1; n <= pdf.numPages && found.length < 100; n++) {
    const page = await pdf.getPage(n); const view = page.getViewport({ scale: 1 }); const content = await page.getTextContent();
    for (const item of content.items as Array<{ str?: string; transform?: number[]; width?: number; height?: number }>) {
      const text = (item.str ?? '').toLowerCase(); const at = text.indexOf(wanted); if (at < 0 || !item.transform) continue;
      const end = item.transform[4]! + (item.width ?? 0) * ((at + wanted.length) / Math.max(1, text.length));
      found.push({ page: n, x: Math.min(0.95, (end + 4) / view.width), y: Math.max(0, (view.height - item.transform[5]! - (item.height || 10)) / view.height), w: 0, h: 0 });
    }
  }
  return found;
}

export interface PdfBox extends Box { type: 'signature' | 'text' | 'checkbox' | 'dropdown' | 'radio'; label: string; options?: string[] }
/** The fillable boxes a PDF already has, so they become signer fields in the same places. */
export async function ownBoxes(bytes: Uint8Array | Buffer): Promise<PdfBox[]> {
  const doc = await load(bytes); const pages = doc.getPages(); const out: PdfBox[] = [];
  for (const field of doc.getForm().getFields()) {
    const type = field instanceof PDFSignature ? 'signature' : field instanceof PDFCheckBox ? 'checkbox' : field instanceof PDFDropdown ? 'dropdown' : field instanceof PDFRadioGroup ? 'radio' : field instanceof PDFTextField ? 'text' : null;
    if (!type) continue;
    const options = field instanceof PDFDropdown || field instanceof PDFRadioGroup ? field.getOptions() : undefined;
    // A group of round buttons is one question; it is placed at its first button.
    for (const widget of field.acroField.getWidgets().slice(0, type === 'radio' ? 1 : 20)) {
      const rect = widget.getRectangle(); const ref = widget.P();
      let index = pages.findIndex((p) => p.ref === ref);
      if (index < 0) index = pages.findIndex((p) => p.node.Annots()?.asArray().some((a) => doc.context.lookup(a) === widget.dict) ?? false);
      if (index < 0) continue;
      const { width, height } = pages[index]!.getSize();
      out.push({ type, label: field.getName().slice(0, 120), options, page: index + 1, x: Math.max(0, rect.x / width), y: Math.max(0, 1 - (rect.y + rect.height) / height), w: Math.min(1, rect.width / width), h: Math.min(1, rect.height / height) });
    }
  }
  return out.slice(0, 200);
}
