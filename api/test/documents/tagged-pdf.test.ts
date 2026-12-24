import { PDFDict, PDFDocument, PDFName, StandardFonts, type PDFHexString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { saveTagged, tagged } from '../../src/lib/tagged-pdf.js';
import { drawLine } from '../../src/lib/any-script.js';
import { listAs, pagesOf } from '../../src/modules/reports/export.js';

/** What a screen reader finds, as names in reading order. */
async function outline(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes); const root = doc.catalog.lookup(PDFName.of('StructTreeRoot'), PDFDict);
  const walk = (o: unknown): string[] => { const v = o as { asArray?: () => unknown[] }; if (v?.asArray) return v.asArray().flatMap((k) => walk(doc.context.lookup(k as never))); if (!(o instanceof PDFDict) || !o.has(PDFName.of('S'))) return [];
    const kids = walk(o.lookup(PDFName.of('K'))); const alt = o.lookup(PDFName.of('Alt')) as { decodeText?: () => string } | undefined; return [`${String(o.get(PDFName.of('S'))).slice(1)}${alt?.decodeText ? `=${alt.decodeText()}` : ''}${kids.length ? `(${kids.join(' ')})` : ''}`]; };
  return walk(root.lookup(PDFName.of('K'))).join(' ');
}
async function letter(): Promise<Uint8Array> {
  const doc = await PDFDocument.create(); const tags = tagged(doc); const font = await doc.embedFont(StandardFonts.Helvetica); const bold = await doc.embedFont(StandardFonts.HelveticaBold); let page = doc.addPage([612, 792]);
  page.drawText('ZZTEST letter', { x: 50, y: 700, size: 18, font: bold }); page.drawText('Dear ZZTEST', { x: 50, y: 670, size: 11, font });
  tags.now('Table'); tags.as('TR', () => { tags.as('TH', () => page.drawText('Date', { x: 50, y: 640, size: 10, font: bold })); tags.as('TH', () => page.drawText('Visit', { x: 150, y: 640, size: 10, font: bold })); });
  tags.quiet(() => page.drawText('Page 1', { x: 500, y: 30, size: 8, font })); page = doc.addPage([612, 792]);
  tags.as('TR', () => { tags.as('TD', () => page.drawText('Dec 1, 2026', { x: 50, y: 700, size: 10, font })); tags.as('TD', () => page.drawText('Home', { x: 150, y: 700, size: 10, font })); }); tags.now(null);
  tags.as('Figure', () => page.drawRectangle({ x: 50, y: 500, width: 20, height: 20 }), 'Logo'); return saveTagged(doc);
}
const LETTER = 'H1 P Table(TR(TH TH) TR(TD TD)) Figure=Logo';

describe('PDFs for a screen reader', () => {
  it('names title, paragraph, table over two pages and picture, and leaves page numbers out', async () => { expect(await outline(await letter())).toBe(`Document(${LETTER})`); });
  it('keeps the names when letters go into one packet with a page of somebody else', async () => {
    const packet = await PDFDocument.create(); tagged(packet);
    for (let i = 0; i < 2; i += 1) { const one = await PDFDocument.load(await letter()); for (const p of await packet.copyPages(one, one.getPageIndices())) packet.addPage(p); }
    const plain = await PDFDocument.create(); plain.addPage().drawText('Scan'); const from = await PDFDocument.load(await plain.save()); for (const p of await packet.copyPages(from, [0])) packet.addPage(p);
    expect(await outline(await saveTagged(packet))).toBe(`Document(${LETTER} ${LETTER} P)`);
  });
  it('gives the words of a line in another script, which is drawn as outlines', async () => {
    const doc = await PDFDocument.create(); tagged(doc); const page = doc.addPage(); drawLine(page, '你好 ZZTEST', { x: 50, y: 700, size: 11, font: await doc.embedFont(StandardFonts.Helvetica) }); const out = await PDFDocument.load(await saveTagged(doc));
    const spoken = out.context.enumerateIndirectObjects().flatMap(([, o]) => (o instanceof PDFDict && o.has(PDFName.of('ActualText')) ? [(o.lookup(PDFName.of('ActualText')) as PDFHexString).decodeText()] : [])); expect(spoken).toEqual(['你好 ZZTEST']);
  });
  it('names the head cells of a report and repeats no head over pages', async () => {
    const made = await listAs({ title: 'ZZTEST list', header: ['Name', 'Units'], types: ['text', 'number'], rows: Array.from({ length: 90 }, (_, i) => [`ZZTEST ${i}`, i]), phi: false, agencyName: 'ZZTEST Agency', preparedBy: 'ZZTEST Person', timezone: 'America/Los_Angeles' }, 'pdf');
    const text = await outline(made); expect(text.startsWith('Document(H1 P')).toBe(true); expect(text.match(/TR\(/g)).toHaveLength(91); expect(text.match(/TH/g)).toHaveLength(2);
    const part = await outline(await pagesOf(made, 2, 2)); expect(part).toMatch(/^Document\(Table\(TR\(TD TD\)/); expect(part).not.toContain('H1');
  });
});
