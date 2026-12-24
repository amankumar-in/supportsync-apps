// Reads a plan's blank PDF: every box that can be filled with its page, exact name, type, on-value, place, limits and the words printed to its left, right and above.
// A PDF without boxes is "flat": it is filled by hand, and its text is kept to compare it with the next edition. The file is read as data and never run.
import { createHash } from 'node:crypto';
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFSignature, PDFTextField } from '@cantoo/pdf-lib';
import { getDocumentProxy } from 'unpdf';
import { badRequest } from '../../../lib/errors.js';
import { protectionOf } from '../pdf.js';

export interface Box { page: number; name: string; type: 'text' | 'check' | 'choice' | 'signature' | 'button'; on?: string; x: number; y: number; w: number; h: number; left: string; right: string; above: string; max?: number; multiline?: boolean; options?: string[]; /** What the plan's blank already holds in this box. */ preset?: string; /** The heading the box stands under. */ section?: string }
export interface Inventory { sha256: string; pages: number; boxes: Box[]; flat: boolean; protected: boolean; fillable: boolean; text: string[]; title: string }

export const isPdf = (bytes: Uint8Array) => Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const tidy = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(); // eslint-disable-line no-control-regex
/** One key per place to fill: a group of choices has one for each. */
export const boxKey = (b: { name: string; on?: string }) => (b.on ? `${b.name}|${b.on}` : b.name);
/** The words a person reads for this box: beside a tick box to its right, before a text box to its left, else over it. */
export const labelOf = (b: Pick<Box, 'type' | 'left' | 'right' | 'above'>) => (b.type === 'check' ? b.right || b.left || b.above : b.left || b.above || b.right);

/** The words to match for each box. A choice such as "Phone" or "Yes" says nothing alone: the question of its group does. */
export function asked(boxes: Box[]): string[] {
  const groups = new Map<string, Box[]>(); for (const b of boxes) if (b.type === 'check') groups.set(b.name, [...(groups.get(b.name) ?? []), b]);
  return boxes.map((b) => { const own = labelOf(b); const first = groups.get(b.name)?.[0]; if (b.type !== 'check' || groups.get(b.name)!.length < 2 || own.split(/\s+/).length > 2) return own; return first!.left || own; });
}

/** What a text box holds. A rich-text box is read by its plain value: the library refuses to read its formatted one. */
export function textIn(field: { acroField: { getValue(): unknown } }): string { const v = field.acroField.getValue(); return v && typeof v === 'object' && 'decodeText' in v && typeof v.decodeText === 'function' ? String(v.decodeText()) : ''; }

interface Piece { x: number; y: number; w: number; h: number; s: string }
export async function inventory(bytes: Buffer): Promise<Inventory> {
  if (!isPdf(bytes)) throw badRequest('That file is not a PDF.');
  const protection = protectionOf(bytes); let doc: PDFDocument;
  try { doc = await PDFDocument.load(bytes, protection ? { password: '', updateMetadata: false } : { updateMetadata: false }); } catch { throw badRequest('This PDF could not be opened. It may be damaged or protected with a password.'); }
  const pageOf = new Map<string, number>(); const pages = doc.getPages(); pages.forEach((p, i) => { pageOf.set(p.ref.toString(), i + 1); for (const a of p.node.Annots()?.asArray() ?? []) pageOf.set(a.toString(), i + 1); });
  const boxes: Box[] = [];
  for (const field of doc.getForm().getFields()) {
    const type = field instanceof PDFTextField ? 'text' : field instanceof PDFCheckBox || field instanceof PDFRadioGroup ? 'check' : field instanceof PDFDropdown || field instanceof PDFOptionList ? 'choice' : field instanceof PDFSignature ? 'signature' : 'button';
    const max = field instanceof PDFTextField ? field.getMaxLength() : undefined; const chosen = field.acroField.dict.lookup(PDFName.of('V'));
    for (const widget of field.acroField.getWidgets()) {
      const r = widget.getRectangle(); const ref = doc.context.getObjectRef(widget.dict); const page = (ref && pageOf.get(ref.toString())) ?? (widget.P() && pageOf.get(widget.P()!.toString())) ?? 1; const on = type === 'check' ? widget.getOnValue()?.decodeText() : undefined;
      const preset = type === 'check' ? (chosen instanceof PDFName && chosen.decodeText() !== 'Off' && chosen.decodeText() === on ? on : undefined) : type === 'text' ? textIn(field as PDFTextField) || undefined : undefined;
      boxes.push({ page, name: field.getName(), type, ...(on ? { on } : {}), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), left: '', right: '', above: '', ...(max !== undefined ? { max } : {}), ...(field instanceof PDFTextField && field.isMultiline() ? { multiline: true } : {}), ...(field instanceof PDFDropdown || field instanceof PDFOptionList ? { options: field.getOptions() } : {}), ...(preset ? { preset } : {}) });
    }
  }
  const pdf = await getDocumentProxy(new Uint8Array(bytes)); const text: string[] = []; const words: Piece[][] = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const items = (await (await pdf.getPage(n)).getTextContent()).items.filter((i): i is typeof i & { str: string; transform: number[]; width: number; height: number } => 'str' in i && Boolean((i as { str: string }).str.trim()));
      words.push(items.map((i) => ({ x: i.transform[4]!, y: i.transform[5]!, w: i.width, h: i.height || Math.abs(i.transform[3]!) || 9, s: i.str }))); text.push(tidy(items.map((i) => i.str).join(' ')));
    }
  } finally { await pdf.loadingTask.destroy(); }
  const heads = headings(words); for (const b of boxes) { const s = heads.filter((x) => x.page < b.page || (x.page === b.page && x.y > b.y)).at(-1); if (s) b.section = s.text; }
  for (const b of boxes) Object.assign(b, labels(b, boxes.filter((o) => o !== b && o.page === b.page), words[b.page - 1] ?? []));
  boxes.sort((a, b) => a.page - b.page || (Math.abs(a.y + a.h / 2 - b.y - b.h / 2) < 6 ? a.x - b.x : b.y - a.y));
  return { sha256: sha256(bytes), pages: pages.length, boxes, flat: !boxes.length, protected: Boolean(protection), fillable: !protection || protection.fillingForms, text, title: tidy((text[0] ?? '').slice(0, 160)) };
}
/** The headings of the form in reading order: lines that say "Section 2" or "3.", or stand in capitals. */
function headings(pages: Piece[][]): Array<{ page: number; y: number; text: string }> {
  return pages.flatMap((words, i) => {
    const lines: Piece[][] = []; for (const w of [...words].sort((a, b) => b.y - a.y || a.x - b.x)) { const l = lines.at(-1); if (l && Math.abs(l[0]!.y - w.y) < 3) l.push(w); else lines.push([w]); }
    return lines.map((l) => ({ page: i + 1, y: l[0]!.y, text: tidy(l.sort((a, b) => a.x - b.x).map((w) => w.s).join(' ')) })).filter(({ text }) => { const letters = text.replace(/[^A-Za-z]/g, ''); return text.length < 120 && letters.length > 7 && (/^(section|part)\s+[\dA-Z]/i.test(text) || (/[A-Z]{4}/.test(text) && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7)); });
  });
}
/** The printed words around a box, cut where another box begins: the words beyond it belong to that one. */
function labels(b: Box, others: Box[], words: Piece[]): Pick<Box, 'left' | 'right' | 'above'> {
  const middle = b.y + b.h / 2; const tall = b.h > 24; const line = (w: Piece) => (tall ? w.y + w.h / 2 < b.y + b.h + 2 && w.y + w.h / 2 > b.y + b.h - 16 : w.y - 3 <= middle && w.y + w.h + 3 >= middle);
  const row = others.filter((o) => o.y < b.y + b.h && o.y + o.h > b.y); const from = Math.max(0, ...row.filter((o) => o.x + o.w <= b.x + 1).map((o) => o.x + o.w - 1)); const to = Math.min(9999, ...row.filter((o) => o.x >= b.x + b.w - 1).map((o) => o.x));
  const join = (list: Piece[]) => tidy([...list].sort((p, q) => p.x - q.x).map((p) => p.s).join(' ')).slice(0, 300); const beside = words.filter(line);
  const left = join(beside.filter((w) => w.x + w.w <= b.x + 4 && w.x >= from - 2)); const right = join(beside.filter((w) => w.x >= b.x + b.w - 4 && w.x < to));
  const over = words.filter((w) => w.y >= b.y + b.h - 2 && w.y < b.y + b.h + 26 && w.x < b.x + b.w && w.x + w.w > b.x - 2); const nearest = Math.min(...over.map((w) => w.y)); return { left, right, above: join(over.filter((w) => w.y - nearest < 4)) };
}
/** What changed between two editions, box by box. */
export function compare(before: Box[], after: Box[]): { same: string[]; relabeled: Array<{ key: string; page: number; from: string; to: string }>; added: Array<{ key: string; page: number; label: string }>; removed: Array<{ key: string; page: number; label: string }> } {
  const old = new Map(before.map((b) => [boxKey(b), b])); const now = new Map(after.map((b) => [boxKey(b), b])); const out: ReturnType<typeof compare> = { same: [], relabeled: [], added: [], removed: [] };
  for (const [key, b] of now) { const was = old.get(key); if (!was || was.type !== b.type) out.added.push({ key, page: b.page, label: labelOf(b) }); else if (labelOf(was) !== labelOf(b)) out.relabeled.push({ key, page: b.page, from: labelOf(was), to: labelOf(b) }); else out.same.push(key); }
  for (const [key, b] of old) if (!now.has(key) || now.get(key)!.type !== b.type) out.removed.push({ key, page: b.page, label: labelOf(b) }); return out;
}
