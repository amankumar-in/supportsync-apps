// The fixed copy of a document as a PDF that reads like its page on screen: the letterhead, who it is about, the sections in the same order, the rows of
// a table, and the signatures with who, how and when. Precedent: the signed note of Epic, which prints as it was read. Letters made from a template
// are pdf.ts. A signature is written out from the record and never drawn as handwriting.
import { saveTagged, tagged, type Tag } from '../../lib/tagged-pdf.js';
import { anyLine, drawLine as drawAny, isWestern, simplified } from '../../lib/any-script.js';
import { withOwnWords, type OwnWords } from '../../lib/nouns.js';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { DocNode } from './signed-doc.js';
import { drawFoot, drawHead, footLines, type Letterhead } from './letterhead.js';

export type Block =
  | { kind: 'heading'; text: string }
  /** Words with their form. `lead` stands bold in front of the first line, `large` is the member's own words. */
  | { kind: 'words'; blocks: DocNode[]; lead?: string; large?: boolean }
  /** One quiet line about what stands above it. */
  | { kind: 'about'; text: string }
  /** Columns by share of the width. The head is written again on the next page. */
  | { kind: 'table'; head: string[]; share: number[]; rows: string[][] }
  | { kind: 'signatures'; people: Array<{ name: string; role: string; lines: string[]; signed: boolean }> };
export interface DocumentPdf { title: string; agency: string; about?: string | null; facts: Array<[string, string | null | undefined]>; blocks: Block[]; footer: string; letterhead?: Letterhead }

const PAGE: [number, number] = [612, 792]; const EDGE = 60; const WIDTH = PAGE[0] - EDGE * 2; const LINE = 1.45;
const INK = rgb(0.04, 0.12, 0.23); const TEXT = rgb(0.13, 0.17, 0.24); const QUIET = rgb(0.36, 0.42, 0.5); const RULE = rgb(0.84, 0.87, 0.91);
type Style = 'regular' | 'bold' | 'italic' | 'both'; interface Run { text: string; style: Style; line?: 'under' | 'through' }
/** Plain words as paragraphs. */
export const plainBlocks = (text: unknown): DocNode[] => String(text ?? '').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim()).map((l) => ({ type: 'paragraph', content: [{ type: 'text', text: l }] }));

/** The headings and labels in the agency's own words. What people wrote stays as they wrote it. */
const worded = (d: DocumentPdf, words: OwnWords): DocumentPdf => { const own = (t: string) => withOwnWords(words, t, true); return { ...d, facts: d.facts.map(([k, v]) => [own(k), v]), blocks: d.blocks.map((b): Block => (b.kind === 'heading' ? { ...b, text: own(b.text) } : b.kind === 'table' ? { ...b, head: b.head.map(own) } : b.kind === 'signatures' ? { ...b, people: b.people.map((p) => ({ ...p, role: own(p.role) })) } : b.kind === 'words' && b.lead ? { ...b, lead: own(b.lead) } : b)) }; };

/** Words, spaces and line ends; a script without spaces breaks where its reader sees a word end. */
const breakable = (text: string) => text.split(/(\n| +)/).flatMap((p) => (isWestern(p) ? [p] : [...new Intl.Segmenter('und', { granularity: 'word' }).segment(p)].map((x) => x.segment)));

export async function documentToPdf(given: DocumentPdf): Promise<Uint8Array> {
  const d = given.letterhead?.words ? worded(given, given.letterhead.words) : given;
  const doc = await PDFDocument.create(); doc.setTitle(d.title); doc.setProducer('SupportSync'); doc.setCreator('SupportSync'); doc.setLanguage('en-US'); const tags = tagged(doc);
  const fonts: Record<Style, PDFFont> = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), italic: await doc.embedFont(StandardFonts.HelveticaOblique), both: await doc.embedFont(StandardFonts.HelveticaBoldOblique) };
  const known = new Set(fonts.regular.getCharacterSet());
  // The head and foot are written with the standard fonts, which hold Western letters only; the text itself can be in any script.
  const western = (v: string) => [...simplified(v)].map((c) => (c === '\n' || known.has(c.codePointAt(0)!) ? c : '?')).join('');
  const safe = simplified;
  const pen = { regular: fonts.regular, bold: fonts.bold, safe: western, edge: EDGE, width: WIDTH }; const foot = footLines(d.letterhead, pen); const FOOT = 56 + foot.length * 10.5;
  let page: PDFPage = doc.addPage(PAGE); let y = PAGE[1] - EDGE;
  const turn = () => { page = doc.addPage(PAGE); y = PAGE[1] - EDGE; }; const need = (h: number) => { if (y - h < FOOT && y < PAGE[1] - EDGE) turn(); };
  const wide = (r: Run, size: number) => (isWestern(r.text) ? fonts[r.style].widthOfTextAtSize(r.text, size) : anyLine(r.text, size).width);

  /** Words of one paragraph into lines no wider than `width`; a word longer than a line is cut. */
  const linesOf = (runs: Run[], size: number, width: number): Run[][] => {
    const out: Run[][] = []; let line: Run[] = []; let used = 0; const end = () => { const last = line.at(-1); if (last) last.text = last.text.replace(/ +$/, ''); out.push(line); line = []; used = 0; };
    const put = (r: Run) => { const last = line.at(-1); if (last && last.style === r.style && last.line === r.line) last.text += r.text; else line.push({ ...r }); used += wide(r, size); };
    for (const r of runs) for (const piece of breakable(r.text)) {
      if (!piece) continue; if (piece === '\n') { end(); continue; } let word: Run = { ...r, text: piece }; if (/^ +$/.test(piece)) { if (line.length) put({ ...word, text: ' ' }); continue; }
      if (used + wide(word, size) > width && line.length) end();
      while (wide(word, size) > width && word.text.length > 1) { let cut = word.text.length - 1; while (cut > 1 && wide({ ...word, text: word.text.slice(0, cut) }, size) > width) cut -= 1; put({ ...word, text: word.text.slice(0, cut) }); end(); word = { ...word, text: word.text.slice(cut) }; }
      put(word);
    }
    if (line.length || !out.length) end(); return out;
  };
  const drawLine = (line: Run[], x: number, at: number, size: number, color = TEXT) => { let cx = x; for (const r of line) { if (!r.text) continue; const w = wide(r, size); drawAny(page, r.text, { x: cx, y: at, size, font: fonts[r.style], bold: r.style === 'bold' || r.style === 'both', color }); if (r.line) page.drawLine({ start: { x: cx, y: r.line === 'under' ? at - 1.5 : at + size * 0.28 }, end: { x: cx + w, y: r.line === 'under' ? at - 1.5 : at + size * 0.28 }, thickness: 0.6, color }); cx += w; } };
  const paragraph = (runs: Run[], o: { size?: number; indent?: number; mark?: string; color?: typeof TEXT; tag?: Tag } = {}) => tags.as(o.tag ?? (o.mark ? 'LI' : 'P'), () => {
    const size = o.size ?? 10.5; const indent = o.indent ?? 0; linesOf(runs, size, WIDTH - indent).forEach((line, i) => { need(size * LINE); y -= size * LINE; if (i === 0 && o.mark) page.drawText(o.mark, { x: EDGE + indent - 14, y, size, font: fonts.regular, color: TEXT }); drawLine(line, EDGE + indent, y, size, o.color); });
  });
  const plain = (text: string, style: Style = 'regular'): Run[] => [{ text: safe(text), style }];

  const runsOf = (n: DocNode): Run[] => (n.content ?? []).flatMap((c): Run[] => {
    if (c.type === 'hardBreak') return [{ text: '\n', style: 'regular' }]; if (c.type !== 'text') return runsOf(c); const has = (m: string) => (c.marks ?? []).some((x) => x.type === m);
    // Words that were only suggested are not part of a finished copy.
    if (has('insertion')) return []; return [{ text: safe(c.text ?? ''), style: has('bold') ? (has('italic') ? 'both' : 'bold') : has('italic') ? 'italic' : 'regular', ...(has('strike') ? { line: 'through' as const } : has('underline') || has('link') ? { line: 'under' as const } : {}) }];
  });
  const table = (head: string[] | null, share: number[], rows: Run[][][], size = 9.5) => tags.as('Table', () => {
    const sum = share.reduce((a, b) => a + b, 0); const widths = share.map((s) => (s / sum) * WIDTH); const left = widths.map((_, i) => EDGE + widths.slice(0, i).reduce((a, b) => a + b, 0));
    const row = (cells: Run[][], color = TEXT) => { const lines = cells.map((c, i) => linesOf(c, size, widths[i]! - 10)); const h = Math.max(...lines.map((l) => l.length)) * size * LINE + 9; if (y - h < FOOT && y < PAGE[1] - EDGE) { turn(); if (head && color === TEXT) tags.quiet(top); } const from = y - 3; tags.as('TR', () => lines.forEach((ls, i) => tags.as(color === QUIET ? 'TH' : 'TD', () => ls.forEach((l, k) => drawLine(l, left[i]!, from - size * LINE * (k + 1) + 2, size, color))))); y -= h; page.drawLine({ start: { x: EDGE, y }, end: { x: EDGE + WIDTH, y }, thickness: 0.6, color: RULE }); };
    const top = () => row(head!.map((h) => plain(h)), QUIET); if (head) { need(size * LINE * 4); top(); } for (const r of rows) row(r);
  });
  const block = (n: DocNode, o: { large?: boolean; lead?: Run[] } = {}, indent = 0): void => {
    if ((n.marks ?? []).some((m) => m.type === 'insertion')) return; const size = o.large ? 12.5 : 10.5;
    if (n.type === 'bulletList' || n.type === 'orderedList') { tags.as('L', () => (n.content ?? []).forEach((item, i) => (item.content ?? []).forEach((c, k) => { if (c.type === 'paragraph') paragraph(runsOf(c), { indent: indent + 16, ...(k === 0 ? { mark: n.type === 'orderedList' ? `${i + 1}.` : '•' } : {}) }); else block(c, {}, indent + 16); }))); return; }
    if (n.type === 'table') { const rows = (n.content ?? []).map((r) => (r.content ?? []).map((c) => runsOf(c))); const many = Math.max(1, ...rows.map((r) => r.length)); table(null, Array.from({ length: many }, () => 1), rows.map((r) => Array.from({ length: many }, (_, i) => r[i] ?? []))); return; }
    if (n.type === 'blockquote') { for (const c of n.content ?? []) block(c, o, indent + 12); return; }
    if (n.type === 'horizontalRule') { need(12); y -= 8; page.drawLine({ start: { x: EDGE, y }, end: { x: EDGE + WIDTH, y }, thickness: 0.6, color: RULE }); return; }
    const runs = [...(o.lead ?? []), ...runsOf(n)]; if (runs.length) paragraph(n.type === 'heading' ? runs.map((r) => ({ ...r, style: 'bold' })) : runs, { size, indent, ...(n.type === 'heading' ? { tag: 'H3' as const } : {}), ...(o.large ? { color: INK } : {}) });
  };

  // The head of the paper
  if (d.letterhead) y = await drawHead(doc, page, d.letterhead, pen, PAGE[1] - 40, d.about) + 2;
  else { page.drawText(western(d.agency), { x: EDGE, y: y - 10, size: 10, font: fonts.bold, color: INK }); if (d.about) { const t = western(d.about); page.drawText(t, { x: EDGE + WIDTH - fonts.regular.widthOfTextAtSize(t, 10), y: y - 10, size: 10, font: fonts.regular, color: QUIET }); }
  y -= 20; page.drawLine({ start: { x: EDGE, y }, end: { x: EDGE + WIDTH, y }, thickness: 1.4, color: INK }); y -= 12; }
  paragraph(plain(d.title, 'bold'), { size: 18, color: INK, tag: 'H1' }); y -= 14;
  const facts = d.facts.filter((f): f is [string, string] => Boolean(f[1])); const col = WIDTH / 3;
  for (let i = 0; i < facts.length; i += 3) { const row = facts.slice(i, i + 3).map(([k, v]) => ({ k: western(k), v: linesOf(plain(v, 'bold'), 10, col - 12) })); const h = 12 + Math.max(...row.map((r) => r.v.length)) * 14 + 8; need(h); row.forEach((r, n) => tags.as('P', () => { page.drawText(r.k, { x: EDGE + n * col, y: y - 9, size: 8.5, font: fonts.regular, color: QUIET }); r.v.forEach((l, k) => drawLine(l, EDGE + n * col, y - 22 - k * 14, 10, INK)); })); y -= h; }

  d.blocks.forEach((b, i) => {
    if (b.kind === 'heading') { y -= 14; const next = d.blocks[i + 1]; need(16 + (next?.kind === 'about' ? 50 : 34)); paragraph(plain(b.text, 'bold'), { size: 13, color: INK, tag: 'H2' }); y -= 3; }
    else if (b.kind === 'about') { paragraph(plain(b.text), { size: 9.5, color: QUIET }); y -= 2; }
    else if (b.kind === 'words') { y -= 3; b.blocks.forEach((n, k) => { block(n, { large: b.large, ...(k === 0 && b.lead ? { lead: plain(`${b.lead} `, 'bold') } : {}) }); y -= 3; }); }
    else if (b.kind === 'table') { y -= 4; table(b.head, b.share, b.rows.map((r) => r.map((c) => plain(c)))); y -= 4; }
    else {
      const each = WIDTH / 3; for (let n = 0; n < b.people.length; n += 3) { const row = b.people.slice(n, n + 3).map((p) => ({ p, name: linesOf(plain(p.name || 'Not recorded', 'bold'), 10, each - 16), more: [p.role, ...p.lines].flatMap((l) => linesOf(plain(l), 8.5, each - 16)) })); const h = 24 + Math.max(...row.map((r) => r.name.length * 14 + r.more.length * 12)); need(h); const top = y - 14;
        row.forEach((r, k) => tags.as('P', () => { const x = EDGE + k * each; page.drawLine({ start: { x, y: top }, end: { x: x + each - 16, y: top }, thickness: r.p.signed ? 0.9 : 0.6, color: r.p.signed ? INK : RULE, ...(r.p.signed ? {} : { dashArray: [3, 3] }) }); let at = top - 14; for (const l of r.name) { drawLine(l, x, at, 10, INK); at -= 13; } for (const l of r.more) { drawLine(l, x, at, 8.5, QUIET); at -= 12; } })); y -= h; }
    }
  });
  const pages = doc.getPages(); pages.forEach((p, i) => tags.quiet(() => { drawFoot(p, foot, pen, 34); p.drawText(western(`${d.agency}, ${d.footer}. Page ${i + 1} of ${pages.length}`), { x: EDGE, y: 34, size: 8, font: fonts.regular, color: QUIET }); })); return saveTagged(doc);
}
