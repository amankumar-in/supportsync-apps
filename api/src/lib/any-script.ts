// Words in any script on a PDF page. The built-in PDF fonts write Western Latin letters only; everything else (Chinese, Arabic, Khmer, Vietnamese
// accents) is drawn here as the outlines of the Noto Sans letters, shaped and in reading order, where it would otherwise read "????".
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as fontkit from 'fontkit';

interface Outline { transform(a: number, b: number, c: number, d: number, e: number, f: number): Outline; toSVG(): string }
interface Face { unitsPerEm: number; hasGlyphForCodePoint(code: number): boolean; layout(text: string): { glyphs: Array<{ path: Outline }>; positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }>; advanceWidth: number } }

/** One form for each letter and space, so that the same words always measure the same. */
export const simplified = (s: string) => s.normalize('NFC').replace(/[−‑]/g, '-').replace(/\t/g, '    ').replace(/[\u00a0\u202f\u2009]/g, ' ').replace(/[\u200b\ufeff]/g, '');
const WESTERN = /^[\n\r\x20-\x7e\u00a1-\u00ff“”‘’„‚–—…•€™ŠšŽžŒœŸƒ†‡‰‹›ˆ˜]*$/;
/** Whether the built-in fonts can write this. */
export const isWestern = (s: string) => WESTERN.test(s);

const FAMILIES = ['noto-sans', 'noto-sans-arabic', 'noto-sans-armenian', 'noto-sans-khmer', 'noto-sans-lao', 'noto-sans-thai', 'noto-sans-devanagari', 'noto-sans-gurmukhi', 'noto-sans-kr', 'noto-sans-jp', 'noto-sans-sc', 'noto-sans-tc'];
interface Part { file: string; ranges: Array<[number, number]>; script: boolean }
const find = createRequire(import.meta.url);
let parts: Part[] | null = null;
function allParts(): Part[] {
  parts ??= FAMILIES.flatMap((family) => {
    const list = find.resolve(`@fontsource/${family}/unicode.json`); const folder = path.join(path.dirname(list), 'files');
    return Object.entries(JSON.parse(readFileSync(list, 'utf8')) as Record<string, string>).filter(([name]) => family === 'noto-sans' ? !['devanagari'].includes(name) : !/^(latin|vietnamese|cyrillic|greek)/.test(name)).map(([name, ranges]) => ({
      file: path.join(folder, `${family}-${name.replace(/[[\]]/g, '')}-400-normal.woff`), script: family !== 'noto-sans',
      ranges: ranges.split(',').map((r) => { const [from, to] = r.trim().replace(/^U\+/i, '').split('-'); return [parseInt(from!, 16), parseInt(to ?? from!, 16)] as [number, number]; }),
    }));
  });
  return parts;
}
const faces = new Map<string, Face>();
const faceOf = (file: string): Face => { let f = faces.get(file); if (!f) { f = fontkit.create(readFileSync(file)) as unknown as Face; faces.set(file, f); } return f; };
const covers = (p: Part, code: number) => p.ranges.some(([a, b]) => code >= a && code <= b);

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
/** Characters that lean on the one before them and take its font. */
const LEANS = /[\p{M}\u200c\u200d]/u;
interface Run { file: string; text: string }
function runsOf(text: string): Run[] {
  const out: Run[] = [];
  for (const c of text) {
    const code = c.codePointAt(0)!; const last = out.at(-1);
    if (last && LEANS.test(c)) { last.text += c; continue; }
    const now = last && allParts().find((p) => p.file === last.file);
    const part = now && covers(now, code) ? now : allParts().find((p) => covers(p, code));
    const file = part?.file ?? last?.file ?? allParts().find((p) => p.file.includes('noto-sans-latin-400'))!.file;
    if (last?.file === file) last.text += c; else out.push({ file, text: c });
  }
  return out;
}
const lengthOf = (text: string, size: number) => runsOf(text).reduce((n, r) => { const f = faceOf(r.file); return n + (f.layout(r.text).advanceWidth * size) / f.unitsPerEm; }, 0);

/** Pieces a line may break between: words where there are spaces, and what a reader sees as a word where there are none. */
function pieces(text: string): string[] {
  return text.split(/(\s+)/).filter(Boolean).flatMap((w) => (/[\u0e00-\u0eff\u1780-\u17ff\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/.test(w) ? [...new Intl.Segmenter('und', { granularity: 'word' }).segment(w)].map((s) => s.segment) : [w]));
}
/** The text in lines no wider than the space given. */
export function anyLines(value: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const paragraph of simplified(value).split(/\r?\n/)) {
    let line = ''; let used = 0;
    for (const piece of pieces(paragraph)) {
      const w = lengthOf(piece, size);
      if (used + w <= width || !line.trim()) {
        if (w <= width) { line += piece; used += w; continue; }
        // One piece wider than the line is broken between its letters.
        for (const { segment } of new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(piece)) { const one = lengthOf(segment, size); if (used + one > width && line) { out.push(line); line = ''; used = 0; } line += segment; used += one; }
        continue;
      }
      out.push(line.trimEnd()); line = piece.trim() ? piece : ''; used = line ? w : 0;
    }
    out.push(line.trimEnd());
  }
  return out;
}

export interface AnyLine { /** One outline of the whole line; its start is at 0, 0 on the baseline and it is drawn downwards as SVG does. */ svg: string; width: number; rtl: boolean }
/** One line as an outline. In a right-to-left line the words run from the right, and a number or Latin word inside it still reads from the left. */
export function anyLine(value: string, size: number): AnyLine {
  const text = simplified(value); const rtl = RTL.test(text); let words = text.split(/(\s+)/).filter(Boolean);
  if (rtl) {
    // Neighbouring words that read left to right keep their order among themselves.
    const groups: string[][] = [];
    for (const w of words) { const last = groups.at(-1); if (last && !RTL.test(w) && !RTL.test(last.join('')) && /\S/.test(last[0]!)) last.push(w); else groups.push([w]); }
    words = groups.reverse().flatMap((g) => { const tail: string[] = []; while (g.length > 1 && !g.at(-1)!.trim()) tail.push(g.pop()!); return [...tail, ...g]; });
  }
  let x = 0; const svg: string[] = [];
  for (const word of words) for (const run of runsOf(word)) {
    const face = faceOf(run.file); const s = size / face.unitsPerEm; const laid = face.layout(run.text);
    laid.glyphs.forEach((g, i) => { const p = laid.positions[i]!; const d = g.path.transform(s, 0, 0, -s, x + p.xOffset * s, -p.yOffset * s).toSVG(); if (d) svg.push(d); x += p.xAdvance * s; });
  }
  return { svg: svg.join(''), width: x, rtl };
}

/** The handwriting a typed signature can have. The page of the signer shows the same letters. */
const HANDS = ['dancing-script', 'caveat', 'great-vibes'] as const;
/** A typed name in the handwriting chosen (1 to 3), or null when these letters are not in it. */
export function handLine(value: string, style: number, size: number): { svg: string; width: number } | null {
  const hand = HANDS[style - 1]; if (!hand) return null;
  const folder = path.join(path.dirname(find.resolve(`@fontsource/${hand}/latin-400.css`)), 'files'); const [latin, more] = ['latin', 'latin-ext'].map((part) => faceOf(path.join(folder, `${hand}-${part}-400-normal.woff`))) as [Face, Face];
  // Neighbouring letters of one font stay together, so that they join as they should.
  const runs: Array<{ face: Face; text: string }> = [];
  for (const c of simplified(value)) {
    const code = c.codePointAt(0)!; const face = [latin, more].find((f) => f.hasGlyphForCodePoint(code)); if (!face) return null;
    const last = runs.at(-1); if (last?.face === face) last.text += c; else runs.push({ face, text: c });
  }
  let x = 0; const svg: string[] = [];
  for (const { face, text } of runs) {
    const s = size / face.unitsPerEm; const laid = face.layout(text);
    laid.glyphs.forEach((g, i) => { const p = laid.positions[i]!; const d = g.path.transform(s, 0, 0, -s, x + p.xOffset * s, -p.yOffset * s).toSVG(); if (d) svg.push(d); x += p.xAdvance * s; });
  }
  return { svg: svg.join(''), width: x };
}

/** The part of a PDF page that is needed here: the same in both PDF libraries in use. */
interface Page { drawText(text: string, options: never): void; drawSvgPath(path: string, options: never): void }
interface Font { widthOfTextAtSize(text: string, size: number): number }
/** Writes one line on a page: with the font given when it can, and as outlines when it cannot. In a right-to-left line `width` says where the right edge is. */
export function drawLine(page: unknown, text: string, o: { x: number; y: number; size: number; font: unknown; color?: unknown; bold?: boolean; width?: number }): void {
  const p = page as Page; const value = simplified(text);
  if (isWestern(value)) { p.drawText(value, { x: o.x, y: o.y, size: o.size, font: o.font, ...(o.color ? { color: o.color } : {}) } as never); return; }
  const line = anyLine(value, o.size); if (!line.svg) return;
  p.drawSvgPath(line.svg, { /** For a screen reader (tagged-pdf.ts): the outline has no letters. */ words: value, x: line.rtl && o.width ? o.x + o.width - line.width : o.x, y: o.y, color: o.color ?? { type: 'RGB', red: 0, green: 0, blue: 0 }, ...(o.bold ? { borderColor: o.color ?? { type: 'RGB', red: 0, green: 0, blue: 0 }, borderWidth: o.size / 40 } : {}) } as never);
}
/** Text in lines, measured the way `drawLine` will write it. */
export function linesFor(value: string, font: unknown, size: number, width: number): string[] {
  const f = font as Font; const out: string[] = [];
  for (const paragraph of simplified(value).split(/\r?\n/)) {
    if (!isWestern(paragraph)) { out.push(...anyLines(paragraph, size, width)); continue; }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = word;
      while (f.widthOfTextAtSize(line, size) > width && line.length > 1) { let cut = line.length - 1; while (cut > 1 && f.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--; out.push(line.slice(0, cut)); line = line.slice(cut); }
    }
    out.push(line);
  }
  return out;
}
