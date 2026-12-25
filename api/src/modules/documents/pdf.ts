// Everything that makes or changes a PDF: letters from text, filling a publisher's form from a
// mapping, and sealing a signed document with its completion certificate. Uses pdf-lib only.
import { saveTagged, tagged } from '../../lib/tagged-pdf.js';
import { count } from '../../lib/words.js';
import {
  PDFButton, PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFSignature, PDFTextField, StandardFonts, rgb,
  type PDFFont, type PDFPage,
} from 'pdf-lib';
import { anyLine, anyLines, drawLine, handLine, isWestern, simplified } from '../../lib/any-script.js';
import { badRequest } from '../../lib/errors.js';
import { textIn } from '../planforms/library/inventory.js';
import { drawFoot, drawHead, footLines, type Letterhead } from './letterhead.js';
import { evaluateCondition, evaluateSource } from './template.js';

const LETTER: [number, number] = [612, 792];
const MARGIN = 64;

async function load(bytes: Uint8Array | Buffer, what = 'This PDF'): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (/encrypted/i.test(String(error))) throw badRequest(`${what} is locked with a password. Save an unlocked copy and upload that instead.`);
    throw badRequest(`${what} could not be read. It may be damaged.`);
  }
}

/** Standard PDF fonts cannot draw every character. Unknown ones become "?" instead of failing the whole document. */
function drawable(font: PDFFont): (value: string) => string {
  const known = new Set(font.getCharacterSet());
  return (value) => [...value.replace(/\t/g, '    ')].map((ch) => (ch === '\n' || ch === '\r' || known.has(ch.codePointAt(0)!) ? ch : ch === '\u00a0' ? ' ' : '?')).join('');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  if (!isWestern(text)) return anyLines(text, size, width);
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else { lines.push(line); line = word; }
    while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
  }
  if (line) lines.push(line);
  return lines;
}

// ---------- Letters and packets ----------

const isRow = (line: string | undefined): boolean => /^\s*\|.*\|\s*$/.test(line ?? '');

export interface LetterOptions {
  title: string; body: string; agencyName: string; footer?: string; fontSize?: number;
  /** The head and foot of the agency's paper. Without it the page starts with its text. */
  letterhead?: Letterhead;
  /** One labelled signature line (with a date box) is drawn after the text for each entry. */
  signatureLines?: string[];
  /** Questions the signer answers on the page: each is printed with one box per answer, after the text. */
  questions?: Array<{ key: string; text: string; answers: string[] }>;
  /** Printed after the questions and before the signature lines. */
  closing?: string;
  /** The small captions under a signature line, in the language of the document. */
  captions?: { signature: string; date: string };
  /** Leaves the page footer out, for pages that go into a larger file with its own numbers. */
  noFooter?: boolean;
}
/** Where a signature line was drawn, as fractions of its page from the top left. */
export interface SignatureAnchor { page: number; signature: { x: number; y: number; w: number; h: number }; date: { x: number; y: number; w: number; h: number } }

/**
 * Turns merged template text into a PDF. Lines starting "# " and "## " are headings, "- " are list
 * items, a line with only "---" starts a new page, **text** on its own line is bold, and lines of cells
 * between bars ("| a | b |") are a table whose first row is its head.
 */
export async function textToPdf(options: LetterOptions): Promise<Uint8Array> {
  return (await textToPdfWithAnchors(options)).bytes;
}

/** Where the box for one answer was drawn, as fractions of its page from the top left. */
export interface AnswerAnchor { key: string; answer: number; page: number; x: number; y: number; w: number; h: number }

export async function textToPdfWithAnchors(options: LetterOptions): Promise<{ bytes: Uint8Array; anchors: SignatureAnchor[]; answers: AnswerAnchor[] }> {
  const first = await layOut(options);
  // Signature lines that would stand alone on a page take the last words with them.
  return first.alone ? layOut(options, true) : first;
}

/** `keepTogether` starts a new page before the closing words (or the last paragraph), so that they stand above the signatures. */
async function layOut(options: LetterOptions, keepTogether = false): Promise<{ bytes: Uint8Array; anchors: SignatureAnchor[]; answers: AnswerAnchor[]; alone: boolean }> {
  const doc = await PDFDocument.create();
  doc.setTitle(options.title);
  doc.setProducer('SupportSync');
  doc.setCreator('SupportSync');
  const tags = tagged(doc);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const safe = simplified;
  const size = Math.min(Math.max(options.fontSize ?? 11, 9), 18);
  const width = LETTER[0] - MARGIN * 2;
  let page = doc.addPage(LETTER);
  const pen = { regular, bold, safe: drawable(regular), edge: MARGIN, width };
  let y = options.letterhead ? await drawHead(doc, page, options.letterhead, pen, LETTER[1] - 40) : LETTER[1] - MARGIN;
  const foot = footLines(options.letterhead, pen);
  const newPage = () => { page = doc.addPage(LETTER); y = LETTER[1] - MARGIN; };
  const draw = (line: string, font: PDFFont, fontSize: number, indent = 0) => {
    if (y - fontSize < MARGIN + 18) newPage();
    y -= fontSize;
    drawLine(page, line, { x: MARGIN + indent, y, size: fontSize, font, bold: font === bold, color: rgb(0.1, 0.1, 0.12), width: width - indent });
    y -= fontSize * 0.42;
  };
  /** Room a heading or a question needs with what follows it, down to the first line of its text, so that neither stands alone at the foot of a page. */
  const together = (lines: string[], from: number): number => {
    let need = 0;
    for (const l of lines.slice(from)) {
      const t = l.trim(); if (!t) { need += size * 0.7; continue; } if (/^-{3,}$/.test(t)) return need;
      const head = t.startsWith('# ') ? size + 6 : t.startsWith('## ') ? size + 2 : /^\*\*.+\*\*$/.test(t) ? size : 0;
      if (!head) return need + size * 1.42; need += wrap(t.replace(/^#+ |\*\*/g, ''), bold, head, width).length * head * 1.42 + 10;
    }
    return need;
  };
  /** A table: columns as wide as their words need, the head again on every page, and no row torn in two. */
  const table = (rows: string[][]) => {
    const small = Math.max(size - 1, 8); const pad = 5; const n = Math.max(...rows.map((r) => r.length)); const cell = (r: string[], i: number) => (r[i] ?? '').trim();
    const need = Array.from({ length: n }, (_, i) => Math.min(Math.max(...rows.map((r) => regular.widthOfTextAtSize(drawable(bold)(cell(r, i)), small) * 1.08)), width * 0.6) + pad * 2 + 2); const sum = need.reduce((a, b) => a + b, 0);
    const least = Math.min(48, width / n); const spare = need.reduce((a, w) => a + Math.max(w - least, 0), 0); const wide = sum <= width ? need.map((w) => w + (width - sum) / n) : need.map((w) => Math.min(w, least) + (Math.max(w - least, 0) * (width - need.reduce((a, x) => a + Math.min(x, least), 0))) / (spare || 1));
    const row = (r: string[], head: boolean): void => {
      const font = head ? bold : regular; const parts = wide.map((w, i) => wrap(cell(r, i), font, small, w - pad * 2)); const tall = Math.max(1, ...parts.map((p) => p.length)) * small * 1.35 + pad * 2;
      if (y - tall < MARGIN + 18 && y < LETTER[1] - MARGIN - 1 && tall < LETTER[1] / 2) { newPage(); if (!head) row(rows[0]!, true); }
      const many = Math.max(1, ...parts.map((p) => p.length)); if (head) page.drawRectangle({ x: MARGIN, y: y - tall, width, height: tall, color: rgb(0.95, 0.95, 0.96) });
      y -= pad; for (let k = 0; k < many; k++) { if (y - small < MARGIN + 18) newPage(); y -= small; let x = MARGIN; wide.forEach((w, i) => { const l = parts[i]![k]; if (l) drawLine(page, l, { x: x + pad, y: y + small * 0.12, size: small, font, bold: head, color: rgb(0.1, 0.1, 0.12), width: w - pad * 2 }); x += w; }); y -= small * 0.35; }
      y -= pad; page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + width, y }, thickness: 0.5, color: rgb(0.78, 0.78, 0.8) });
    };
    y -= 4; rows.forEach((r, i) => row(r, i === 0)); y -= size * 0.5;
  };
  const write = (text: string) => { let listed = false; const lines = safe(text).replace(/\r\n?/g, '\n').split('\n'); let after = ''; for (const [i, raw] of lines.entries()) {
    if (isRow(raw)) { if (isRow(lines[i - 1])) continue; const rows: string[][] = []; for (let k = i; isRow(lines[k]); k++) rows.push(lines[k]!.trim().slice(1, -1).split('|')); table(rows); after = ''; continue; }
    const line = raw.trimEnd(); if (listed && !/^[-•] /.test(line.trim())) { tags.now(null); listed = false; } const before = after; after = /^(#|\*\*)/.test(line) ? 'head' : line.trim() ? 'text' : '';
    if (/^(#{1,2} |\*\*.+\*\*$)/.test(line.trim())) { const need = together(lines, i); if (y - need < MARGIN + 18 && need < LETTER[1] / 2) newPage(); }
    if (/^-{3,}$/.test(line.trim())) { newPage(); continue; }
    if (!line.trim()) { y -= size * 0.7; continue; }
    if (line.startsWith('## ')) { y -= 4; tags.as('H2', () => { for (const l of wrap(line.slice(3), bold, size + 2, width)) draw(l, bold, size + 2); }); continue; }
    if (line.startsWith('# ')) { y -= 6; tags.as('H1', () => { for (const l of wrap(line.slice(2), bold, size + 6, width)) draw(l, bold, size + 6); }); y -= 4; continue; }
    const strong = /^\*\*(.+)\*\*$/.exec(line.trim());
    if (strong) { if (before === 'text') y -= size * 0.45; tags.as('H3', () => { for (const l of wrap(strong[1]!, bold, size, width)) draw(l, bold, size); }); continue; }
    if (/^[-•] /.test(line.trim())) {
      if (!listed) { tags.now('L'); listed = true; }
      tags.as('LI', () => wrap(line.trim().slice(2), regular, size, width - 16).forEach((l, i) => { if (i === 0) { if (y - size < MARGIN + 18) newPage(); page.drawText('•', { x: MARGIN + 4, y: y - size, size, font: regular }); } draw(l, regular, size, 16); }));
      continue;
    }
    tags.as('P', () => { for (const l of wrap(line, regular, size, width)) draw(l, regular, size); });
  } tags.now(null); };
  // Where the last paragraph of the text begins, for a page that would otherwise hold only signatures.
  const paragraphs = options.body.trim().split(/\n\s*\n/);
  if (keepTogether && !options.closing && paragraphs.length > 1) { write(paragraphs.slice(0, -1).join('\n\n')); newPage(); write(paragraphs.at(-1)!); }
  else write(options.body);
  const answers: AnswerAnchor[] = [];
  for (const question of options.questions ?? []) {
    const text = wrap(safe(question.text), bold, size, width);
    // A question and its boxes stay on one page.
    const needed = text.length * size * 1.42 + question.answers.length * (size + 10) + 16;
    if (y - needed < MARGIN + 18 && needed < LETTER[1] - MARGIN * 2) newPage();
    y -= 10;
    tags.as('P', () => { for (const l of text) draw(l, bold, size); });
    y -= 2;
    question.answers.forEach((answer, index) => {
      if (y - (size + 10) < MARGIN + 18) newPage();
      const box = 13;
      const bottom = y - box - 1;
      page.drawRectangle({ x: MARGIN + 4, y: bottom, width: box, height: box, borderWidth: 0.9, borderColor: rgb(0.3, 0.3, 0.35) });
      drawLine(page, answer, { x: MARGIN + 26, y: bottom + 3, size, font: regular, color: rgb(0.1, 0.1, 0.12) });
      answers.push({ key: question.key, answer: index, page: doc.getPageCount(), x: (MARGIN + 4) / LETTER[0], y: (LETTER[1] - bottom - box) / LETTER[1], w: box / LETTER[0], h: box / LETTER[1] });
      y = bottom - 6;
    });
  }
  if (options.closing) { if (keepTogether) newPage(); else y -= size * 0.7; write(options.closing); }
  const captions = options.captions ?? { signature: 'Signature', date: 'Date' };
  const anchors: SignatureAnchor[] = [];
  const lines = options.signatureLines ?? [];
  // The room below the text: the usual spacing where all the lines fit with it, else a tighter one that keeps them on the page.
  const room = y - MARGIN;
  const tight = lines.length * 88 > room && lines.length * 66 <= room;
  const [lead, high, after] = tight ? [13, 34, 14] : [22, 44, 16];
  const textEndsOn = doc.getPageCount();
  for (const caption of lines) {
    if (y - (tight ? 62 : 84) < MARGIN) newPage();
    y -= lead;
    drawLine(page, caption, { x: MARGIN, y, size: 9, font: regular, color: rgb(0.35, 0.35, 0.4) });
    const top = y - (tight ? 3 : 6);
    const bottom = top - high;
    page.drawLine({ start: { x: MARGIN, y: bottom }, end: { x: MARGIN + 300, y: bottom }, thickness: 0.75, color: rgb(0.3, 0.3, 0.35) });
    page.drawLine({ start: { x: MARGIN + 324, y: bottom }, end: { x: MARGIN + 464, y: bottom }, thickness: 0.75, color: rgb(0.3, 0.3, 0.35) });
    drawLine(page, captions.signature, { x: MARGIN, y: bottom - 10, size: 7.5, font: regular, color: rgb(0.45, 0.45, 0.5) });
    drawLine(page, captions.date, { x: MARGIN + 324, y: bottom - 10, size: 7.5, font: regular, color: rgb(0.45, 0.45, 0.5) });
    const fraction = (x: number, w: number) => ({ x: x / LETTER[0], y: (LETTER[1] - top) / LETTER[1], w: w / LETTER[0], h: high / LETTER[1] });
    anchors.push({ page: doc.getPageCount(), signature: fraction(MARGIN, 300), date: fraction(MARGIN + 324, 140) });
    y = bottom - after;
  }
  const pages = doc.getPages();
  if (!options.noFooter) pages.forEach((p, index) => {
    const footer = safe(`${options.agencyName}${options.footer ? ` · ${options.footer}` : ''} · Page ${index + 1} of ${pages.length}`);
    tags.quiet(() => { drawFoot(p, foot, pen, 36);
    drawLine(p, footer, { x: MARGIN, y: 36, size: 8, font: regular, color: rgb(0.45, 0.45, 0.5) }); });
  });
  return { bytes: await saveTagged(doc, { lang: options.captions && options.captions.signature === 'Firma' ? 'es-US' : 'en-US' }), anchors, answers, alone: !keepTogether && anchors.some((a) => a.page > textEndsOn) };
}

/** A picture becomes a one-page PDF so it can be signed or sent. The original picture is kept as it was. */
export async function imageToPdf(image: Buffer, mime: string, title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const tags = tagged(doc);
  const embedded = mime === 'image/png' ? await doc.embedPng(image) : await doc.embedJpg(image);
  const scale = Math.min((LETTER[0] - 72) / embedded.width, (LETTER[1] - 72) / embedded.height, 1);
  const page = doc.addPage(LETTER);
  const w = embedded.width * scale;
  const h = embedded.height * scale;
  tags.as('Figure', () => page.drawImage(embedded, { x: (LETTER[0] - w) / 2, y: LETTER[1] - 36 - h, width: w, height: h }), title);
  return saveTagged(doc);
}

export async function pageSizes(bytes: Uint8Array | Buffer): Promise<Array<{ width: number; height: number }>> {
  const doc = await load(bytes);
  return doc.getPages().map((p) => { const { width, height } = p.getSize(); return { width, height }; });
}

// ---------- Filling a publisher's PDF form ----------

export type ControlType = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'list' | 'signature' | 'button' | 'other';
export interface FormControl { name: string; type: ControlType; options?: string[]; preset?: string | boolean | null; readOnly: boolean }

function controlType(field: unknown): ControlType {
  if (field instanceof PDFSignature) return 'signature';
  if (field instanceof PDFTextField) return 'text';
  if (field instanceof PDFCheckBox) return 'checkbox';
  if (field instanceof PDFRadioGroup) return 'radio';
  if (field instanceof PDFDropdown) return 'dropdown';
  if (field instanceof PDFOptionList) return 'list';
  if (field instanceof PDFButton) return 'button';
  return 'other';
}

function currentValue(field: unknown): string | boolean | null {
  if (field instanceof PDFTextField) return textIn(field) || null;
  if (field instanceof PDFCheckBox) return field.isChecked();
  if (field instanceof PDFRadioGroup) return field.getSelected() ?? null;
  if (field instanceof PDFDropdown || field instanceof PDFOptionList) return field.getSelected()[0] ?? null;
  return null;
}

/** The controls a PDF form has, as its publisher named them. */
export async function inspectForm(bytes: Uint8Array | Buffer): Promise<FormControl[]> {
  const doc = await load(bytes, 'This form');
  return doc.getForm().getFields().map((field) => {
    const type = controlType(field);
    const options = field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList ? field.getOptions() : undefined;
    return { name: field.getName(), type, options, preset: currentValue(field), readOnly: field.isReadOnly() };
  });
}

export const TRANSFORMS = ['text', 'upper', 'mmddyyyy', 'phone', 'zip5', 'cin9', 'npi10', 'email', 'int', 'tick'] as const;
export type Transform = (typeof TRANSFORMS)[number];
/** mapped: the software writes it. staff_entry: a person types it during review. attested: a named reviewer ticks it. never_fill: always left for a person (signatures). */
export type MapRule = 'mapped' | 'staff_entry' | 'attested' | 'never_fill';
export interface MapRow {
  control: string; label?: string; rule: MapRule; source?: string; transform?: Transform;
  /** For tick boxes and choices: the value of the source that selects this control. */
  on_state?: string;
  /** A condition; when it is true the control is left blank even though a value exists. */
  blank_when?: string;
}

/** Checks the shape of a mapping (not yet against a particular form). Returns the cleaned rows. */
export function checkMapping(value: unknown): MapRow[] {
  if (!Array.isArray(value)) throw badRequest('The field mapping is invalid. Reload the template and try again.');
  if (value.length > 2000) throw badRequest('This mapping has too many rows.');
  const seen = new Set<string>();
  return value.map((raw, index) => {
    const row = (raw ?? {}) as Record<string, unknown>;
    const control = String(row.control ?? '').trim();
    const where = `Row ${index + 1}${control ? ` (${control})` : ''}`;
    if (!control) throw badRequest(`${where}: Select a form field.`);
    if (seen.has(control)) throw badRequest(`${where}: This form field is mapped twice.`);
    seen.add(control);
    const rule = String(row.rule ?? 'mapped') as MapRule;
    if (!['mapped', 'staff_entry', 'attested', 'never_fill'].includes(rule)) throw badRequest(`${where}: Select a fill method.`);
    const transform = row.transform ? (String(row.transform) as Transform) : undefined;
    if (transform && !TRANSFORMS.includes(transform)) throw badRequest(`${where}: “${transform}” is not a known format.`);
    const source = typeof row.source === 'string' ? row.source.trim() : '';
    const blankWhen = typeof row.blank_when === 'string' ? row.blank_when.trim() : '';
    const label = typeof row.label === 'string' ? row.label.trim().slice(0, 300) : undefined;
    if (rule === 'mapped') {
      if (!source) throw badRequest(`${where}: Source field is required (for example, member.first_name).`);
      if (looksLikeSignature({ control, label }, 'text')) throw badRequest(`${where}: this looks like a signature or initials. The software never fills those in. Set it to “A person completes it by hand”.`);
      try { evaluateSource(source, {}, '2000-01-01'); } catch (error) { throw badRequest(`${where}: ${(error as Error).message}`); }
      if (blankWhen) { try { evaluateCondition(blankWhen, { data: {}, parent: null }); } catch (error) { throw badRequest(`${where}: The “Leave blank when” rule is invalid. ${(error as Error).message}`); } }
    }
    return { control, label, rule, ...(source && rule === 'mapped' ? { source } : {}), ...(transform ? { transform } : {}), ...(row.on_state ? { on_state: String(row.on_state) } : {}), ...(blankWhen && rule === 'mapped' ? { blank_when: blankWhen } : {}) };
  });
}

const SIGNATURE_WORDS = /\bsign(ature|atures|ed|s|\s*here)?\b|\binitials?\b|\bfirma\b/i;
const ATTEST_WORDS = /attest|certif|acknowledg|agree|consent|authoriz|declar/i;
/** Signature and initials controls are never written by the software, whatever the mapping says. */
export const looksLikeSignature = (row: Pick<MapRow, 'control' | 'label'>, type: ControlType) => type === 'signature' || SIGNATURE_WORDS.test(row.label ?? '') || SIGNATURE_WORDS.test(row.control);
/** Tick boxes that state a promise are only ever ticked by the named person who makes it. */
export const looksLikeAttestation = (row: Pick<MapRow, 'control' | 'label'>, type: ControlType) => type === 'checkbox' && (ATTEST_WORDS.test(row.label ?? '') || ATTEST_WORDS.test(row.control));

export function validNpi(npi: string): boolean {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = `80840${npi}`.split('').map(Number);
  let sum = 0;
  digits.reverse().forEach((d, i) => { const v = i % 2 === 1 ? d * 2 : d; sum += v > 9 ? v - 9 : v; });
  return sum % 10 === 0;
}

/** Formats a value the way a form expects it. Returns null with a reason when the value does not fit. */
export function applyTransform(value: string, transform: Transform): { value: string } | { problem: string } {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  const digits = trimmed.replace(/\D/g, '');
  switch (transform) {
    case 'text': return { value: trimmed };
    case 'upper': return { value: trimmed.toUpperCase() };
    case 'mmddyyyy': {
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
      if (iso) return { value: `${iso[2]}/${iso[3]}/${iso[1]}` };
      return /^\d{2}\/\d{2}\/\d{4}$/.test(trimmed) ? { value: trimmed } : { problem: 'is not a date' };
    }
    case 'phone': { const d = digits.replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? { value: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` } : { problem: 'is not a 10-digit phone number' }; }
    case 'zip5': return /^\d{5}/.test(digits) && digits.length >= 5 ? { value: digits.slice(0, 5) } : { problem: 'is not a 5-digit ZIP code' };
    case 'cin9': { const cin = trimmed.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); return cin.length === 9 ? { value: cin } : { problem: 'is not 9 letters and digits' }; }
    case 'npi10': return validNpi(digits) ? { value: digits } : { problem: 'is not a valid 10-digit NPI' };
    case 'email': return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? { value: trimmed } : { problem: 'is not an email address' };
    case 'int': return /^-?\d+$/.test(trimmed) ? { value: trimmed } : { problem: 'is not a whole number' };
    case 'tick': return { value: trimmed };
  }
}

export interface FilledField {
  control: string; label: string; type: ControlType; rule: MapRule;
  status: 'filled' | 'blank' | 'left_for_person' | 'needs_entry' | 'needs_attestation' | 'preset_cleared';
  value: string | boolean | null; reason?: string;
}
export interface FillInput {
  blank: Uint8Array | Buffer; mapping: MapRow[]; data: Record<string, unknown>; today: string;
  /** What a named person typed during review, by control name. */
  staffEntries?: Record<string, { value: string | boolean; by: string; at: string }>;
  /** Tick boxes a named reviewer attested to, by control name. */
  attestations?: Record<string, { by: string; at: string }>;
  flatten?: boolean;
}

const truthyText = (value: string) => value !== '' && !/^(false|no|0)$/i.test(value);

/**
 * Fills a blank form. Writes only to controls the mapping names; a control name that is not in the
 * form fails the whole fill; signature controls are never written; attested boxes are ticked only
 * from a named reviewer's attestation; every written value is read back and must match.
 */
export async function fillForm(input: FillInput): Promise<{ bytes: Uint8Array; fields: FilledField[] }> {
  const doc = await load(input.blank, 'The blank form');
  const form = doc.getForm();
  const byName = new Map(form.getFields().map((f) => [f.getName(), f]));
  const seen = new Set<string>();
  const fields: FilledField[] = [];
  const intended = new Map<string, string | boolean>();

  for (const row of input.mapping) {
    const field = byName.get(row.control);
    if (!field) throw badRequest(`Field “${row.control}” isn’t on this form. Nothing was filled in. Correct the field mapping.`);
    if (seen.has(row.control) && !(field instanceof PDFRadioGroup)) throw badRequest(`Field “${row.control}” is mapped twice.`);
    seen.add(row.control);
    const type = controlType(field);
    const label = row.label || row.control;
    const base = { control: row.control, label, type, rule: row.rule };
    const clearPreset = (): boolean => {
      const preset = currentValue(field);
      if (preset === null || preset === '' || preset === false) return false;
      if (field instanceof PDFTextField) field.setText('');
      else if (field instanceof PDFCheckBox) field.uncheck();
      else if (field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList) field.clear();
      return true;
    };
    const blank = (reason: string, status: FilledField['status'] = 'blank') => {
      const cleared = clearPreset();
      fields.push({ ...base, status: cleared && status === 'blank' ? 'preset_cleared' : status, value: null, reason: cleared ? `${reason} The form came with a value already chosen here; it was cleared so a person chooses.` : reason });
    };

    if (row.rule === 'never_fill' || looksLikeSignature(row, type)) { blank('Complete this by hand. SupportSync never signs for anyone.', 'left_for_person'); continue; }
    if (type === 'button' || type === 'other' || field.isReadOnly()) { blank('This field can’t be filled in.', 'left_for_person'); continue; }

    let value: string | boolean | null = null;
    if (row.rule === 'attested' || (row.rule === 'mapped' && looksLikeAttestation(row, type))) {
      if (!(field instanceof PDFCheckBox)) { blank('Only checkboxes can be attested.', 'needs_attestation'); continue; }
      if (!input.attestations?.[row.control]) { blank('A reviewer must check this box. It is never filled automatically.', 'needs_attestation'); continue; }
      value = true;
    } else if (row.rule === 'staff_entry') {
      const entry = input.staffEntries?.[row.control];
      if (!entry || entry.value === '' || entry.value === null) { blank('Enter this during review.', 'needs_entry'); continue; }
      value = entry.value;
    } else {
      if (row.blank_when) {
        let leaveBlank: boolean;
        try { leaveBlank = evaluateCondition(row.blank_when, { data: input.data, parent: null }); } catch (error) { throw badRequest(`Control “${row.control}”: ${(error as Error).message}`); }
        if (leaveBlank) { blank(`Left blank on purpose: the rule “${row.blank_when}” applies.`); continue; }
      }
      const raw = evaluateSource(row.source ?? '', input.data, input.today);
      if (raw === '') { blank('Missing: not recorded.'); continue; }
      const result = applyTransform(raw, row.transform ?? 'text');
      if ('problem' in result) { blank(`Invalid value: “${raw}” ${result.problem}.`); continue; }
      value = result.value;
    }

    if (field instanceof PDFTextField) {
      const text = String(value);
      const max = field.getMaxLength();
      if (max !== undefined && text.length > max) { blank(`The value is longer than the ${count(max, 'character')} this box holds.`); continue; }
      field.setText(text);
      intended.set(row.control, text);
      fields.push({ ...base, status: 'filled', value: text });
    } else if (field instanceof PDFCheckBox) {
      const on = typeof value === 'boolean' ? value : row.on_state ? String(value).toLowerCase() === row.on_state.toLowerCase() : truthyText(String(value));
      if (on) { field.check(); intended.set(row.control, true); fields.push({ ...base, status: 'filled', value: true }); }
      else { const cleared = clearPreset(); fields.push({ ...base, status: cleared ? 'preset_cleared' : 'blank', value: false, reason: 'Not checked: the recorded value doesn’t match.' }); }
    } else if (field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList) {
      const wanted = String(value);
      const option = field.getOptions().find((o) => o.toLowerCase() === wanted.toLowerCase());
      if (!option) { blank(`Answer needed: “${wanted}” is not one of the choices printed on the form.`); continue; }
      field.select(option);
      intended.set(row.control, option);
      fields.push({ ...base, status: 'filled', value: option });
    }
  }

  // Read back: every value written must be exactly what was intended.
  for (const [name, wanted] of intended) {
    const got = currentValue(byName.get(name));
    if (got !== wanted) throw badRequest(`The form did not keep the value written to “${name}”. Nothing was saved. Tell your administrator.`);
  }
  if (input.flatten) {
    // Signature controls stay live so a person can still sign on paper or screen; everything else becomes plain page content.
    for (const field of form.getFields()) if (field instanceof PDFSignature) form.removeField(field);
    form.flatten();
  } else form.updateFieldAppearances();
  return { bytes: await doc.save(), fields };
}

/** A small fictional form with real form controls, used as the worked example of a mapping. Not any plan's form. */
export async function buildSampleForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('ZZTEST Community Plan: Service Request Form (fictional example)');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage(LETTER);
  const form = doc.getForm();
  const label = (text: string, x: number, y: number, f = font, size = 10) => page.drawText(text, { x, y, size, font: f, color: rgb(0.1, 0.1, 0.12) });
  label('ZZTEST Community Plan', 54, 740, bold, 16);
  label('Service Request Form: fictional example for testing, not a real plan form', 54, 722, font, 10);
  const textBox = (name: string, caption: string, x: number, y: number, w: number) => {
    label(caption, x, y + 22);
    const field = form.createTextField(name);
    field.addToPage(page, { x, y, width: w, height: 18, borderWidth: 0.75, font });
    return field;
  };
  textBox('Text1', 'Date of request*', 54, 660, 150);
  textBox('Text2', 'Member first name*', 220, 660, 160);
  textBox('Text3', 'Member last name*', 396, 660, 160);
  textBox('Text4', 'Date of birth*', 54, 610, 150);
  textBox('Text5', 'Member ID (9 characters)*', 220, 610, 160);
  textBox('Text6', 'Phone', 396, 610, 160);
  textBox('Text7', 'Street address (leave blank if no fixed address)', 54, 560, 326);
  textBox('Text8', 'ZIP code', 396, 560, 160);
  textBox('Text9', 'Member email (only if the member agreed to email)', 54, 510, 326);
  textBox('Text10', 'Agency name*', 54, 460, 326);
  textBox('Text11', 'Agency NPI', 396, 460, 160);
  label('Type of request*', 54, 430);
  const group = form.createRadioGroup('Group12');
  label('Routine', 90, 410);
  group.addOptionToPage('Routine', page, { x: 70, y: 407, width: 12, height: 12 });
  label('Urgent', 190, 410);
  group.addOptionToPage('Urgent', page, { x: 170, y: 407, width: 12, height: 12 });
  group.select('Urgent'); // The fictional publisher ships the form with a choice already made, like some real forms do.
  const interpreter = form.createCheckBox('Check13');
  interpreter.addToPage(page, { x: 54, y: 372, width: 12, height: 12 });
  label('Member needs an interpreter', 74, 375);
  const attest = form.createCheckBox('Check14');
  attest.addToPage(page, { x: 54, y: 342, width: 12, height: 12 });
  label('I attest that the member is not enrolled in a duplicate program (checked by the reviewer)', 74, 345);
  textBox('Text15', 'Reason for request (staff writes this)', 54, 270, 502).enableMultiline();
  textBox('Text16', 'Signature of staff member / credentials (sign by hand)', 54, 200, 326);
  textBox('Text17', 'Date signed', 396, 200, 160);
  label('Fictional form generated by SupportSync for demonstrations. Edition ZZ-0001.', 54, 60, font, 8);
  return doc.save();
}

/** The mapping that goes with buildSampleForm(). */
export const SAMPLE_MAPPING: MapRow[] = [
  { control: 'Text1', label: 'Date of request*', rule: 'mapped', source: 'today', transform: 'mmddyyyy' },
  { control: 'Text2', label: 'Member first name*', rule: 'mapped', source: 'member.first_name', transform: 'text' },
  { control: 'Text3', label: 'Member last name*', rule: 'mapped', source: 'member.last_name', transform: 'text' },
  { control: 'Text4', label: 'Date of birth*', rule: 'mapped', source: 'member.date_of_birth', transform: 'mmddyyyy' },
  { control: 'Text5', label: 'Member ID (9 characters)*', rule: 'mapped', source: 'member.cin', transform: 'cin9' },
  { control: 'Text6', label: 'Phone', rule: 'mapped', source: 'member.phone', transform: 'phone' },
  { control: 'Text7', label: 'Street address', rule: 'mapped', source: '{{member.street}}{{#if member.unit}} {{member.unit}}{{/if}}', transform: 'text', blank_when: 'member.no_fixed_address' },
  { control: 'Text8', label: 'ZIP code', rule: 'mapped', source: 'member.zip', transform: 'zip5', blank_when: 'member.no_fixed_address' },
  { control: 'Text9', label: 'Member email', rule: 'mapped', source: 'member.email', transform: 'email', blank_when: 'not member.ok_email' },
  { control: 'Text10', label: 'Agency name*', rule: 'mapped', source: 'agency.name', transform: 'text' },
  { control: 'Text11', label: 'Agency NPI', rule: 'mapped', source: 'agency.npi', transform: 'npi10' },
  { control: 'Group12', label: 'Type of request*', rule: 'staff_entry' },
  { control: 'Check13', label: 'Member needs an interpreter', rule: 'mapped', source: 'member.interpreter_needed', transform: 'tick' },
  { control: 'Check14', label: 'I attest that the member is not enrolled in a duplicate program', rule: 'attested' },
  { control: 'Text15', label: 'Reason for request', rule: 'staff_entry' },
  { control: 'Text16', label: 'Signature of staff member / credentials', rule: 'never_fill' },
  { control: 'Text17', label: 'Date signed', rule: 'never_fill' },
];

// ---------- Sealing a signed document ----------

export interface SealField {
  /** A signature, initials or tick is drawn; every other kind of box is its words. */
  type: string;
  page: number; x: number; y: number; w: number; h: number;
  value: string | null;
  /** PNG of a drawn or uploaded signature. */
  image?: Buffer | null;
  /** The handwriting the signer chose for a typed name. */
  style?: number | null;
  /** How the mark was made, printed under a signature. */
  caption?: string;
}
export interface CertificateSigner {
  name: string; role: string; method: string; signedAt: string | null; ip: string | null; identity: string; email?: string | null;
  status: string; note?: string | null; meaning?: string | null; attachments?: string[];
  /** On what basis they consented, as kept when they signed. */
  basis?: string | null;
}
export interface Certificate {
  agencyName: string; requestNumber: string; title: string; documentHash: string; createdBy: string; sent?: boolean; createdAt: string; completedAt: string; timezone: string;
  /** The ID of the document that was signed, printed on every page, and the template it was made from. */ documentNumber?: string; template?: string | null; templateHash?: string | null; sealed?: string | null;
  signers: CertificateSigner[];
  events: Array<{ at: string; kind: string; who: string; hash: string; detail?: string }>;
}

/**
 * Draws what each signer entered onto the pages, stamps the request number on every page and adds
 * the completion certificate at the end. Field positions are fractions of the page from its top left.
 */
export async function sealPdf(source: Uint8Array | Buffer, placed: SealField[], certificate: Certificate): Promise<Uint8Array> {
  const doc = await load(source, 'The document');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const script = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const safe = drawable(font);
  const ink = rgb(0.05, 0.1, 0.35);
  const grey = rgb(0.4, 0.4, 0.45);
  const pages = doc.getPages();

  for (const field of placed) {
    const page = pages[field.page - 1];
    if (!page || field.value === null || field.value === '') continue;
    const { width, height } = page.getSize();
    const x = field.x * width;
    const w = field.w * width;
    const h = field.h * height;
    const y = height - field.y * height - h;
    if (field.type === 'checkbox') {
      if (field.value === 'true') {
        const s = Math.min(w, h);
        page.drawLine({ start: { x: x + s * 0.15, y: y + s * 0.5 }, end: { x: x + s * 0.4, y: y + s * 0.2 }, thickness: 1.6, color: ink });
        page.drawLine({ start: { x: x + s * 0.4, y: y + s * 0.2 }, end: { x: x + s * 0.85, y: y + s * 0.85 }, thickness: 1.6, color: ink });
      }
      continue;
    }
    if (['signature', 'initials', 'drawing'].includes(field.type) && field.image) {
      const image = await doc.embedPng(field.image);
      const room = field.caption ? h * 0.78 : h;
      const scale = Math.min(w / image.width, room / image.height);
      page.drawImage(image, { x, y: y + (h - room) + (room - image.height * scale) / 2, width: image.width * scale, height: image.height * scale });
    } else {
      const face = field.type === 'signature' || field.type === 'initials' ? script : font;
      const hand = field.style ? handLine(field.value, field.style, 100) : null;
      if (hand) {
        const space = field.caption ? h * 0.74 : h; const size = Math.min(space * 0.85, 34, ((w - 4) / hand.width) * 100); const line = handLine(field.value, field.style!, size)!;
        page.drawSvgPath(line.svg, { x: x + 2, y: y + (h - space) + (space - size) / 2 + size * 0.28, color: ink }); if (field.caption) drawLine(page, field.caption, { x, y: y + 3, size: Math.max(4.5, Math.min(6.5, h * 0.16)), font, color: grey });
        continue;
      }
      const value = simplified(field.value); const wide = (at: number) => (isWestern(value) ? face.widthOfTextAtSize(value, at) : anyLine(value, at).width);
      const room = field.caption ? h * 0.7 : h;
      let size = Math.min(room * 0.8, field.type === 'signature' ? 26 : 12);
      while (size > 5 && wide(size) > w) size -= 0.5;
      drawLine(page, value, { x: x + 1, y: y + (h - room) + (room - size) / 2 + size * 0.2, size, font: face, color: ink });
    }
    if (field.caption) drawLine(page, field.caption, { x, y: y + 3, size: Math.max(4.5, Math.min(6.5, h * 0.16)), font, color: grey });
  }
  const stamp = safe(`SupportSync signature request ${certificate.requestNumber}${certificate.documentNumber ? `, document ${certificate.documentNumber}` : ''}`);
  for (const page of pages) page.drawText(stamp, { x: 18, y: 10, size: 6.5, font, color: grey });

  // Certificate of completion.
  tagged(doc);
  let page: PDFPage = doc.addPage(LETTER);
  let y = LETTER[1] - 56;
  const line = (text: string, options: { font?: PDFFont; size?: number; indent?: number; color?: ReturnType<typeof rgb>; gap?: number } = {}) => {
    const size = options.size ?? 9.5;
    for (const piece of wrap(simplified(text), options.font ?? font, size, LETTER[0] - 112 - (options.indent ?? 0))) {
      if (y < 60) { page = doc.addPage(LETTER); y = LETTER[1] - 56; }
      drawLine(page, piece, { x: 56 + (options.indent ?? 0), y, size, font: options.font ?? font, color: options.color ?? rgb(0.1, 0.1, 0.12) });
      y -= size + (options.gap ?? 4);
    }
  };
  line('Certificate of completion', { font: bold, size: 18, gap: 10 });
  line(certificate.agencyName, { size: 11, color: grey, gap: 12 });
  line(`Document: ${certificate.title}`, { font: bold });
  line(`Signature request: ${certificate.requestNumber}`);
  if (certificate.documentNumber) line(`Document ID: ${certificate.documentNumber}`);
  if (certificate.template) line(`Template: ${certificate.template}`);
  if (certificate.templateHash) line(`Template hash (SHA-256): ${certificate.templateHash}`);
  line(`Signed document hash (SHA-256): ${certificate.documentHash}`);
  line(`${certificate.sent === false ? 'Prepared by' : 'Sent by'}: ${certificate.createdBy} on ${certificate.createdAt}`);
  line(`Completed: ${certificate.completedAt} (${certificate.timezone})`, { gap: 12 });
  line('People who signed', { font: bold, size: 12, gap: 6 });
  for (const signer of certificate.signers) {
    line(`${signer.name} (${signer.role})`, { font: bold });
    if (signer.basis) line(`Consent basis: ${signer.basis}`, { indent: 12 });
    line(`Result: ${signer.status}${signer.signedAt ? ` on ${signer.signedAt}` : ''}`, { indent: 12 });
    line(`How: ${signer.method}`, { indent: 12 });
    line(`Identity verification: ${signer.identity}`, { indent: 12 });
    if (signer.email) line(`Sent to: ${signer.email}`, { indent: 12 });
    if (signer.ip) line(`Internet address: ${signer.ip}`, { indent: 12 });
    if (signer.meaning) line(`Meaning of the signature: ${signer.meaning}`, { indent: 12 });
    for (const file of signer.attachments ?? []) line(`Attached: ${file}`, { indent: 12 });
    if (signer.note) line(signer.note, { indent: 12 });
    y -= 4;
  }
  y -= 6;
  line('Audit trail', { font: bold, size: 12, gap: 6 });
  for (const event of certificate.events) line(`${event.at}  ·  ${event.kind}  ·  ${event.who}${event.detail ? `  ·  ${event.detail}` : ''}  ·  ${event.hash.slice(0, 12)}`, { size: 8.5 });
  y -= 8;
  line('Each event includes the hash of the previous event, so any change can be detected. SupportSync added this page. It is not a person’s signature. The signatures on the earlier pages were made by the people named, by their own action.', { size: 8.5, color: grey });
  if (certificate.sealed) line(`${certificate.sealed}. SupportSync’s seal covers the whole file.`, { size: 8.5, color: grey });
  doc.setProducer('SupportSync');
  return saveTagged(doc);
}
