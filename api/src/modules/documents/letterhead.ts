// The head and the foot of the agency's paper, drawn the same way on letters and on copies of records. What stands in them is chosen under Admin > Agency profile (modules/setup/brand.ts).
import { described } from '../../lib/tagged-pdf.js';
import type { OwnWords } from '../../lib/nouns.js';
import { rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';

export interface Letterhead { name: string; /** Address, phone and fax, or the agency's own words. */ line: string; footer: string | null; color: string | null; logo: Buffer | null; /** The logo holds the name, so the name is not printed beside it. */ named?: boolean; /** The agency's own words for the headings and labels of a copy. */ words?: OwnWords | null }
interface Pen { regular: PDFFont; bold: PDFFont; safe: (text: string) => string; edge: number; width: number }
const INK = rgb(0.04, 0.12, 0.23); const QUIET = rgb(0.36, 0.42, 0.5); const SMALL = 8.5;
const fit = (text: string, font: PDFFont, size: number, width: number): string[] => { const out: string[] = []; let line = ''; for (const word of text.split(/\s+/).filter(Boolean)) { const next = line ? `${line} ${word}` : word; if (line && font.widthOfTextAtSize(next, size) > width) { out.push(line); line = word; } else line = next; } return line ? [...out, line] : out; };

/** "Address · Phone · Fax" breaks between the facts, so that no number is cut in two. */
const facts = (text: string, font: PDFFont, width: number): string[] => { const out: string[] = []; for (const part of text.split(' · ')) { const last = out.at(-1); const next = last ? `${last} · ${part}` : part; if (last && font.widthOfTextAtSize(next, SMALL) > width) out.push(part); else if (last) out[out.length - 1] = next; else out.push(part); } return out.flatMap((l) => fit(l, font, SMALL, width)); };
/** Draws the head from `top` down and says where the page goes on. `aside` stands at the right of the name. */
export async function drawHead(doc: PDFDocument, page: PDFPage, head: Letterhead, pen: Pen, top: number, aside?: string | null): Promise<number> {
  const picture = head.logo ? await doc.embedPng(head.logo) : null; const scale = picture ? Math.min(150 / picture.width, 44 / picture.height, 1) : 0; const [w, h] = picture ? [picture.width * scale, picture.height * scale] : [0, 0];
  const x = pen.edge + (picture ? w + 14 : 0); const right = pen.edge + pen.width; const beside = aside ? pen.safe(aside) : ''; const taken = beside ? pen.regular.widthOfTextAtSize(beside, 10) + 16 : 0;
  const names = picture && head.named ? [] : fit(pen.safe(head.name), pen.bold, 12, right - x - taken); const lines = facts(pen.safe(head.line), pen.regular, right - x); const words = names.length * 15 + lines.length * 12; const high = Math.max(h, words);
  if (picture) described(doc, head.name, () => page.drawImage(picture, { x: pen.edge, y: top - (high + h) / 2, width: w, height: h }));
  let y = top - (high - words) / 2; for (const t of names) { y -= 15; page.drawText(t, { x, y: y + 3.5, size: 12, font: pen.bold, color: INK }); } for (const t of lines) { y -= 12; page.drawText(t, { x, y: y + 3, size: SMALL, font: pen.regular, color: QUIET }); }
  if (beside) page.drawText(beside, { x: right - pen.regular.widthOfTextAtSize(beside, 10), y: top - 11.5, size: 10, font: pen.regular, color: QUIET });
  const rule = top - high - 9; const c = /^#[0-9a-f]{6}$/i.test(head.color ?? '') ? [1, 3, 5].map((i) => parseInt(head.color!.slice(i, i + 2), 16) / 255) : null;
  page.drawLine({ start: { x: pen.edge, y: rule }, end: { x: right, y: rule }, thickness: 1.4, color: c ? rgb(c[0]!, c[1]!, c[2]!) : INK }); return rule - 14;
}
/** The agency's own words at the foot, above the line with the page number. At most three lines. */
export const footLines = (head: Letterhead | null | undefined, pen: Pen): string[] => (head?.footer ? fit(pen.safe(head.footer.replace(/\s*\n\s*/g, ' ')), pen.regular, 8, pen.width).slice(0, 3) : []);
export function drawFoot(page: PDFPage, lines: string[], pen: Pen, above: number): void {
  lines.forEach((t, i) => page.drawText(t, { x: pen.edge, y: above + (lines.length - i) * 10.5 + 1, size: 8, font: pen.regular, color: QUIET }));
}
