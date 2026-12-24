// Any script on a page of a PDF: each line fits its width, none is lost, and what the standard letters cannot write is drawn. Fictional text only.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { anyLine, drawLine, isWestern, linesFor } from '../../src/lib/any-script.js';

describe('text of any script on paper', () => {
  let doc: PDFDocument; let font: Awaited<ReturnType<PDFDocument['embedFont']>>;
  beforeAll(async () => { doc = await PDFDocument.create(); font = await doc.embedFont(StandardFonts.Helvetica); });
  const WORDS = { Chinese: '請在下面簽名並寫上日期', Vietnamese: 'Xin ký tên và ghi ngày tháng dưới đây', Arabic: 'يرجى التوقيع وكتابة التاريخ أدناه', Armenian: 'Խնդրում ենք ստորագրել ստորև', Korean: '아래에 서명하고 날짜를 쓰십시오', Khmer: 'សូមចុះហត្ថលេខាខាងក្រោម', Hindi: 'कृपया नीचे हस्ताक्षर करें', Russian: 'Подпишите ниже и укажите дату' };

  it('knows what the standard letters write', () => { expect(isWestern('María, 5 años. “Sí”')).toBe(true); for (const w of Object.values(WORDS)) expect(isWestern(w), w).toBe(false); });
  it.each(Object.entries(WORDS))('%s: draws every line inside the width and loses no word', (_name, words) => {
    const long = Array.from({ length: 8 }, () => words).join(' '); const lines = linesFor(long, font, 11, 180); expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('').replace(/\s/g, '')).toBe(long.replace(/\s/g, ''));
    for (const l of lines) { const drawn = anyLine(l, 11); expect(drawn.width).toBeLessThanOrEqual(180.5); expect(drawn.svg.length).toBeGreaterThan(20); }
  });
  it('knows which scripts run from the right', () => { expect(anyLine(WORDS.Arabic, 11).rtl).toBe(true); expect(anyLine(WORDS.Korean, 11).rtl).toBe(false); });
  it('breaks a long word instead of running off the page', () => { const lines = linesFor('x'.repeat(300), font, 11, 180); expect(lines.join('')).toBe('x'.repeat(300)); for (const l of lines) expect(font.widthOfTextAtSize(l, 11)).toBeLessThanOrEqual(180); });
  it('writes both kinds on one page', async () => { const page = doc.addPage(); drawLine(page, 'ZZTEST Lina', { x: 50, y: 700, size: 11, font }); drawLine(page, WORDS.Chinese, { x: 50, y: 680, size: 11, font }); expect((await doc.save()).length).toBeGreaterThan(1000); });
});
